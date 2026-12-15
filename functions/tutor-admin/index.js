'use strict';
// tutor-admin：学生与家长账号管理（仅教师）
// - action=create_student：创建学生账号（Auth 用户名密码 + tutor_profiles 档案）
// - action=reset_password：重置学生密码
// - action=set_student_active：停用/启用学生（数据层 active + Auth 封禁/解封）
// 身份校验：调用者必须为教师；操作对象必须为其名下学生。
// Auth 用户管理通过 @cloudbase/manager-node 完成；数据层通过 service_role（CLOUDBASE_API_KEY）维护。
const CloudBase = require('@cloudbase/manager-node');

const ENV_ID = process.env.TUTOR_ENV_ID;
if (!/^[a-z0-9][a-z0-9-]{1,99}$/i.test(ENV_ID || '')) throw Error('请设置 TUTOR_ENV_ID');
const BASE = `https://${ENV_ID}.api.tcloudbasegateway.com`;
const REST = BASE + '/v1/rdb/rest/';
const UID = /^[0-9a-zA-Z_-]{1,128}$/;
const USERNAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const text = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const validPassword = value => typeof value === 'string' && value.length >= 8 && value.length <= 32;

async function req(url, token, opts = {}) {
  const r = await fetch(url, {
    ...opts,
    headers: { Authorization: 'Bearer ' + token, ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (!r.ok) throw Error('云端请求失败 HTTP ' + r.status);
  return r;
}
async function json(url, token, opts) {
  const r = await req(url, token, opts);
  return r.status === 204 ? null : r.json();
}
function jwtSub(token) {
  try {
    const p = token.split('.')[1];
    const b = Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const sub = JSON.parse(b).sub;
    return typeof sub === 'string' && UID.test(sub) ? sub : null;
  } catch { return null; }
}
async function callerProfile(token) {
  const rows = await json(REST + 'tutor_profiles?select=uid,role&uid=eq.' + encodeURIComponent(jwtSub(token)), token);
  return Array.isArray(rows) ? rows[0] : null;
}
async function ensureStudent(token, me, student) {
  if (typeof student !== 'string' || !UID.test(student)) throw Error('学生参数无效');
  const rel = await json(REST + 'tutor_profiles?select=uid&uid=eq.' + encodeURIComponent(student) +
    '&teacher_id=eq.' + encodeURIComponent(me.uid) + '&role=eq.student', token);
  if (!Array.isArray(rel) || rel.length !== 1) throw Error('无权为该学生操作');
}
async function findParent(token, student) {
  const rows = await json(REST + 'tutor_profiles?select=uid&role=eq.parent&parent_student_id=eq.' +
    encodeURIComponent(student), token);
  return rows?.[0] || null;
}
function manager() {
  const secretId = process.env.CLOUDBASE_SECRET_ID;
  const secretKey = process.env.CLOUDBASE_SECRET_KEY;
  const opts = secretId && secretKey ? { secretId, secretKey, envId: ENV_ID } : { envId: ENV_ID };
  if (typeof CloudBase.init === 'function') return CloudBase.init(opts);
  if (typeof CloudBase === 'function') return new CloudBase(opts);
  throw Error('无法初始化 Manager SDK');
}
// 创建 Auth 账号（兼容新旧 API），返回新用户 UID
async function createAuthUser(app, username, password, nickName, type = 'internalUser') {
  if (app.user && typeof app.user.createUser === 'function') {
    const r = await app.user.createUser({ name: username, password, type, nickName });
    const uid = r && r.Data && (r.Data.Uid || r.Data.UID);
    if (uid) return uid;
    throw Error('创建账号未返回 UID');
  }
  if (app.user && typeof app.user.createEndUser === 'function') {
    const r = await app.user.createEndUser({ username, password });
    const uid = r && r.User && (r.User.UUId || r.User.UUID);
    if (uid) return uid;
    throw Error('创建账号未返回 UID');
  }
  throw Error('Manager SDK 不支持创建用户');
}
// 修改 Auth 账号（密码 / 状态），兼容新旧 API
async function modifyAuthUser(app, opts) {
  if (app.user && typeof app.user.modifyUser === 'function') {
    return await app.user.modifyUser(opts);
  }
  if (opts.password !== undefined && app.user && typeof app.user.modifyEndUser === 'function') {
    return await app.user.modifyEndUser({ uuid: opts.uid, password: opts.password });
  }
  if (opts.userStatus !== undefined && app.user && typeof app.user.setEndUserStatus === 'function') {
    return await app.user.setEndUserStatus({ uuid: opts.uid, status: opts.userStatus === 'BLOCKED' ? 'DISABLE' : 'ENABLE' });
  }
  throw Error('Manager SDK 不支持修改用户');
}

async function removeAuthUsers(user, uids) {
  const find = async () => {
    const result = await user.describeUserList({ uidList: uids, pageSize: uids.length });
    if (!Array.isArray(result?.Data?.UserList)) throw Error('无法确认登录账号状态');
    return result.Data.UserList.map(row => row.Uid).filter(uid => uids.includes(uid));
  };
  const existing = await find();
  if (existing.length === 0) return;
  const result = await user.deleteUsers({ uids: existing });
  if (result?.Data?.SuccessCount !== existing.length && (await find()).length) {
    throw Error('部分登录账号未删除，请继续删除');
  }
}

async function purgeStudent(admin, teacher, student) {
  if (typeof student !== 'string' || !UID.test(student)) throw Error('学生参数无效');
  const cleanup = finalize => json(REST + 'rpc/tutor_delete_student', admin, {
    method: 'POST', body: JSON.stringify({ target: student, teacher, finalize }),
  });
  const batch = await cleanup(false);
  if (batch?.state === 'unavailable') throw Error('无权删除该学生，或账号已删除');
  if (batch?.state === 'grading') throw Error('已停用账号，正在等待本次 AI 批改结束。请稍后点击继续删除。');
  if (batch?.state !== 'cleaning') throw Error('无法读取待删除文件');

  for (const [bucket, paths] of [['tutor-homework', batch.homework], ['tutor-answers', batch.answers]]) {
    if (!Array.isArray(paths)) throw Error('无法读取待删除文件');
    if (paths.length) {
      await req(BASE + '/v1/storages/object/' + bucket, admin, {
        method: 'DELETE', body: JSON.stringify({ prefixes: paths }),
      });
    }
  }
  // A new read verifies the Storage API removed the entire batch before proceeding.
  const remaining = await cleanup(false);
  if (remaining?.state !== 'cleaning') throw Error('无法确认文件清理状态，请刷新学生列表');
  for (const key of ['homework', 'answers']) {
    if (remaining[key].some(path => batch[key].includes(path))) {
      throw Error('部分文件未删除，请继续删除');
    }
  }
  if (remaining.homework.length || remaining.answers.length) return { ok: true, pending: true };

  await removeAuthUsers(manager().user, [student, remaining.parent_uid].filter(Boolean));
  const result = await cleanup(true);
  if (result?.state === 'deleted' || result?.state === 'unavailable') return { ok: true };
  if (result?.state === 'cleaning') return { ok: true, pending: true };
  throw Error('账号清理尚未完成，请继续删除');
}

exports.main = async (event = {}) => {
  try {
    const admin = process.env.CLOUDBASE_API_KEY;
    if (!admin) return { ok: false, error: '云函数尚未设置服务端密钥' };
    const token = event.access_token, action = event.action;
    if (typeof token !== 'string' || token.split('.').length !== 3) return { ok: false, error: '登录参数无效' };
    const me = await callerProfile(token);
    if (!me) return { ok: false, error: '无权访问或账号未绑定' };
    if (me.role !== 'teacher') return { ok: false, error: '仅教师可执行此操作' };

    if (action === 'delete_student') return await purgeStudent(admin, me.uid, event.student_id);

    // ---- 创建学生账号 ----
    if (action === 'create_student') {
      const username = text(event.username, 64);
      const password = event.password;
      const displayName = text(event.display_name, 80);
      if (!USERNAME.test(username)) return { ok: false, error: '用户名需以字母/数字开头，1~64 位，仅含字母、数字、.、_、-' };
      if (!validPassword(password)) return { ok: false, error: '密码需 8~32 位' };
      if (!displayName) return { ok: false, error: '请填写学生姓名' };
      const app = manager();
      const uid = await createAuthUser(app, username, password, displayName, 'externalUser');
      await req(REST + 'tutor_profiles', admin, { method: 'POST', body: JSON.stringify({ uid, display_name: displayName, role: 'student', teacher_id: me.uid, active: true }) });
      return { ok: true, uid, username };
    }

    // ---- 重置学生密码 ----
    if (action === 'reset_password') {
      const student = event.student_id;
      const password = event.new_password;
      await ensureStudent(token, me, student);
      if (!validPassword(password)) return { ok: false, error: '密码需 8~32 位' };
      const app = manager();
      await modifyAuthUser(app, { uid: student, password });
      return { ok: true };
    }

    // ---- 停用 / 启用学生 ----
    if (action === 'set_student_active') {
      const student = event.student_id;
      const active = event.active !== false;
      await ensureStudent(token, me, student);
      await req(REST + 'tutor_profiles?uid=eq.' + encodeURIComponent(student), admin, { method: 'PATCH', body: JSON.stringify({ active }) });
      const app = manager();
      await modifyAuthUser(app, { uid: student, userStatus: active ? 'ACTIVE' : 'BLOCKED' });
      return { ok: true, active };
    }

    if (['create_parent', 'reset_parent_password', 'set_parent_active'].includes(action)) {
      const student = event.student_id;
      await ensureStudent(token, me, student);
      const parent = await findParent(token, student);

      if (action === 'create_parent') {
        if (parent) throw Error('该学生已绑定家长账号');
        const username = typeof event.username === 'string' ? event.username.trim() : '';
        const displayName = text(event.display_name, 80);
        if (!USERNAME.test(username)) throw Error('用户名需以字母/数字开头，1~64 位，仅含字母、数字、.、_、-');
        if (!validPassword(event.password)) throw Error('密码需 8~32 位');
        if (!displayName) throw Error('请填写家长称呼');
        const app = manager();
        const uid = await createAuthUser(app, username, event.password, displayName);
        try {
          await req(REST + 'tutor_profiles', admin, { method: 'POST', body: JSON.stringify({
            uid, display_name: displayName, role: 'parent', parent_student_id: student, parent_username: username,
          }) });
        } catch {
          // 写入可能已成功但响应丢失。先读取状态，避免封禁已经绑定的账号。
          const bound = await findParent(token, student).catch(() => undefined);
          if (bound?.uid === uid) return { ok: true, uid, username };
          if (bound !== undefined) {
            await modifyAuthUser(app, { uid, userStatus: 'BLOCKED' }).catch(() => {});
          }
          throw Error(bound ? '该学生已绑定家长账号' : '家长绑定未确认，请刷新学生列表后核对。如仍未绑定，请使用新的登录用户名重试');
        }
        return { ok: true, uid, username };
      }

      if (!parent) throw Error('该学生尚未绑定家长账号');
      if (action === 'reset_parent_password') {
        if (!validPassword(event.new_password)) throw Error('密码需 8~32 位');
        await modifyAuthUser(manager(), { uid: parent.uid, password: event.new_password });
        return { ok: true };
      }

      if (typeof event.active !== 'boolean') throw Error('家长查看状态无效');
      await req(REST + 'tutor_profiles?uid=eq.' + encodeURIComponent(parent.uid), admin, {
        method: 'PATCH', body: JSON.stringify({ active: event.active }),
      });
      return { ok: true, active: event.active };
    }

    return { ok: false, error: '未知操作' };
  } catch (e) {
    return { ok: false, error: text(String(e.message || '处理失败'), 200) };
  }
};
