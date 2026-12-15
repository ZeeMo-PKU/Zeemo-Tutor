process.env.TUTOR_ENV_ID = 'test-fixture';
const { test } = require('node:test');
const assert = require('node:assert/strict');

// mock @cloudbase/manager-node（本地未安装，通过 Module._load 拦截注入）
const Module = require('module');
const mockApp = {
  user: {
    createUser: async () => ({ Data: { Uid: 'new-student-uid' } }),
    modifyUser: async () => ({ Data: { Success: true } }),
  },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@cloudbase/manager-node') return { init: () => mockApp };
  return origLoad.apply(this, arguments);
};

const { main } = require('../functions/tutor-admin/index.js');

const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tok = sub => b64url({ alg: 'none' }) + '.' + b64url({ sub }) + '.sig';

test('非教师不能创建学生', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  global.fetch = async url => {
    if (String(url).includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'studentFixtureA', role: 'student' }]), { status: 200 });
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('studentFixtureA'), action: 'create_student', username: 'x', password: 'Abc12345', display_name: 'x' });
    assert.equal(r.ok, false);
  } finally { global.fetch = old; }
});

test('教师创建学生：Auth 建号 + 插入档案', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  let posted = null;
  let createCalled = false;
  mockApp.user.createUser = async o => { createCalled = true; assert.equal(o.type, 'externalUser'); assert.equal(o.name, 'stu003'); return { Data: { Uid: 'new-student-uid' } }; };
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'teacherFixture', role: 'teacher' }]), { status: 200 });
    if (url.endsWith('/tutor_profiles') && opts.method === 'POST') { posted = body; return new Response(null, { status: 204 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('teacherFixture'), action: 'create_student', username: 'stu003', password: 'Abc12345', display_name: '小测' });
    assert.equal(r.ok, true);
    assert.equal(r.uid, 'new-student-uid');
    assert.equal(createCalled, true);
    assert.equal(posted.role, 'student');
    assert.equal(posted.teacher_id, 'teacherFixture');
    assert.equal(posted.active, true);
  } finally { global.fetch = old; }
});

test('教师不能重置非名下学生密码', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  global.fetch = async url => {
    url = String(url);
    if (url.includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'teacherFixture', role: 'teacher' }]), { status: 200 });
    if (url.includes('tutor_profiles?select=uid&uid=eq.stu999')) return new Response(JSON.stringify([]), { status: 200 });
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('teacherFixture'), action: 'reset_password', student_id: 'stu999', new_password: 'Abc12345' });
    assert.equal(r.ok, false);
  } finally { global.fetch = old; }
});

test('教师停用学生：数据层 active=false + Auth BLOCKED', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  let patched = null, blockStatus = null;
  mockApp.user.modifyUser = async o => { blockStatus = o.userStatus; return { Data: { Success: true } }; };
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'teacherFixture', role: 'teacher' }]), { status: 200 });
    if (url.includes('tutor_profiles?select=uid&uid=eq.studentFixtureA')) return new Response(JSON.stringify([{ uid: 'studentFixtureA' }]), { status: 200 });
    if (url.includes('tutor_profiles?uid=eq.studentFixtureA') && opts.method === 'PATCH') { patched = body; return new Response(null, { status: 204 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('teacherFixture'), action: 'set_student_active', student_id: 'studentFixtureA', active: false });
    assert.equal(r.ok, true);
    assert.equal(patched.active, false);
    assert.equal(blockStatus, 'BLOCKED');
  } finally { global.fetch = old; }
});

test('教师只能为名下学生开通独立家长账号', async t => {
  process.env.CLOUDBASE_API_KEY = 'admin';
  const token = tok('teacherFixture');
  const makeAccount = t.mock.method(mockApp.user, 'createUser', async () => ({ Data: { Uid: 'parent-uid' } }));
  let posted;
  t.mock.method(global, 'fetch', async (url, opts) => {
    const query = new URL(url).searchParams;
    if (query.get('select') === 'uid,role') return Response.json([{ uid: 'teacherFixture', role: 'teacher' }]);
    if (query.get('uid') === 'eq.stu999') return Response.json([]);
    if (query.get('uid') === 'eq.studentFixtureA') return Response.json([{ uid: 'studentFixtureA' }]);
    if (query.has('parent_student_id')) return Response.json([]);
    if (opts.method === 'POST') {
      assert.equal(opts.headers.Authorization, 'Bearer admin');
      posted = JSON.parse(opts.body);
      return new Response(null, { status: 204 });
    }
    throw Error('unexpected ' + url);
  });
  const input = { access_token: token, action: 'create_parent', username: 'guardian1',
    password: 'Fixture123', display_name: '家长甲' };
  assert.equal((await main({ ...input, student_id: 'stu999' })).ok, false);
  assert.equal(makeAccount.mock.callCount(), 0);
  assert.equal((await main({ ...input, student_id: 'studentFixtureA' })).ok, true);
  assert.equal(makeAccount.mock.callCount(), 1);
  assert.deepEqual(posted, {
    uid: 'parent-uid', display_name: '家长甲', role: 'parent', parent_student_id: 'studentFixtureA', parent_username: 'guardian1',
  });
});

test('并发绑定冲突时封禁未绑定的新 Auth 账号，并保留已绑定账号', async t => {
  process.env.CLOUDBASE_API_KEY = 'admin';
  t.mock.method(mockApp.user, 'createUser', async () => ({ Data: { Uid: 'unbound-parent' } }));
  const modify = t.mock.method(mockApp.user, 'modifyUser', async () => ({}));
  let conflict = false;
  t.mock.method(global, 'fetch', async (url, opts) => {
    const query = new URL(url).searchParams;
    if (query.get('select') === 'uid,role') return Response.json([{ uid: 'teacherFixture', role: 'teacher' }]);
    if (query.get('uid') === 'eq.studentFixtureA') return Response.json([{ uid: 'studentFixtureA' }]);
    if (query.has('parent_student_id')) return Response.json(conflict ? [{ uid: 'existing-parent' }] : []);
    if (opts.method === 'POST') {
      conflict = true;
      return new Response(null, { status: 409 });
    }
    throw Error('unexpected ' + url);
  });
  const result = await main({ access_token: tok('teacherFixture'), action: 'create_parent',
    student_id: 'studentFixtureA', username: 'guardian2', password: 'Fixture123', display_name: '家长乙' });
  assert.equal(result.ok, false);
  assert.match(result.error, /已绑定/);
  assert.deepEqual(modify.mock.calls[0].arguments, [{ uid: 'unbound-parent', userStatus: 'BLOCKED' }]);
});

test('暂停仅修改绑定的家长档案，重置密码仅修改对应 Auth 账号', async t => {
  process.env.CLOUDBASE_API_KEY = 'admin';
  const modify = t.mock.method(mockApp.user, 'modifyUser', async () => ({}));
  let patched;
  t.mock.method(global, 'fetch', async (url, opts) => {
    const query = new URL(url).searchParams;
    if (query.get('select') === 'uid,role') return Response.json([{ uid: 'teacherFixture', role: 'teacher' }]);
    if (query.get('uid') === 'eq.studentFixtureA') return Response.json([{ uid: 'studentFixtureA' }]);
    if (query.has('parent_student_id')) return Response.json([{ uid: 'parent-uid' }]);
    if (query.get('uid') === 'eq.parent-uid' && opts.method === 'PATCH') {
      patched = JSON.parse(opts.body);
      return new Response(null, { status: 204 });
    }
    throw Error('unexpected ' + url);
  });
  const input = { access_token: tok('teacherFixture'), student_id: 'studentFixtureA' };
  assert.equal((await main({ ...input, action: 'set_parent_active', active: false })).ok, true);
  assert.deepEqual(patched, { active: false });
  assert.equal((await main({ ...input, action: 'reset_parent_password', new_password: 'Fixture456' })).ok, true);
  assert.deepEqual(modify.mock.calls[0].arguments, [{ uid: 'parent-uid', password: 'Fixture456' }]);
});

test('永久删除只处理所属学生，文件清空后删除学生、家长登录和档案', async t => {
  process.env.CLOUDBASE_API_KEY = 'admin';
  const homework = new Set(['studentFixtureA/main.jpg', 'studentFixtureA/unsubmitted.jpg']);
  const answers = new Set(['teacherFixture/answer.jpg']);
  const calls = [];
  const users = mockApp.user;
  users.describeUserList = async ({ uidList }) => {
    assert.deepEqual(uidList, ['studentFixtureA', 'parent001']);
    return { Data: { UserList: [{ Uid: 'studentFixtureA' }, { Uid: 'parent001' }, { Uid: 'other' }] } };
  };
  users.deleteUsers = async ({ uids }) => {
    calls.push('auth');
    assert.deepEqual(uids, ['studentFixtureA', 'parent001']);
    return { Data: { SuccessCount: 2 } };
  };
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url.includes('tutor_profiles?select=uid,role')) return Response.json([{ uid: 'teacherFixture', role: 'teacher' }]);
    const body = JSON.parse(opts.body);
    assert.equal(opts.headers.Authorization, 'Bearer admin');
    if (url.endsWith('/rpc/tutor_delete_student')) {
      assert.equal(body.teacher, 'teacherFixture');
      if (body.target !== 'studentFixtureA') return Response.json({ state: 'unavailable' });
      if (body.finalize) {
        calls.push('finalize');
        return Response.json({ state: 'deleted' });
      }
      return Response.json({ state: 'cleaning', homework: [...homework], answers: [...answers], parent_uid: 'parent001' });
    }
    const bucket = url.endsWith('/tutor-homework') ? homework : answers;
    assert.equal(opts.method, 'DELETE');
    assert.deepEqual(body.prefixes, [...bucket]);
    calls.push(bucket === homework ? 'homework' : 'answers');
    bucket.clear();
    return Response.json([]);
  });
  const input = { access_token: tok('teacherFixture'), action: 'delete_student' };
  assert.equal((await main({ ...input, student_id: 'other' })).ok, false);
  assert.deepEqual(calls, []);
  assert.equal((await main({ ...input, student_id: 'studentFixtureA' })).ok, true);
  assert.deepEqual(calls, ['homework', 'answers', 'auth', 'finalize']);
});

test('云存储仍有待删除文件时保留账号档案以供重试', async t => {
  process.env.CLOUDBASE_API_KEY = 'admin';
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url.includes('tutor_profiles?select=uid,role')) return Response.json([{ uid: 'teacherFixture', role: 'teacher' }]);
    if (opts.method === 'DELETE') return Response.json([]);
    assert.equal(JSON.parse(opts.body).finalize, false);
    return Response.json({ state: 'cleaning', homework: ['studentFixtureA/unsubmitted.jpg'], answers: [], parent_uid: null });
  });
  const result = await main({ access_token: tok('teacherFixture'), action: 'delete_student', student_id: 'studentFixtureA' });
  assert.equal(result.ok, false);
  assert.match(result.error, /部分文件未删除/);
});
