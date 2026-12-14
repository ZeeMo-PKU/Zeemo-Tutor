// V1.0 运维客户端封装：持久化 AI 任务队列 + 费用控制
// 说明：tick 是幂等的「推进队列」操作，不接受任何 student_id/submission_id，
// 后端也不信任前端传入的身份；真正的归属校验、配额、预算全在数据库 RPC 原子锁内。
async function call(app, data) {
  const res = await app.callFunction({ name: 'tutor-worker', data });
  if (res.error) throw new Error(res.error.message || '云函数调用失败');
  let result = res.result ?? res.data?.result ?? res.data;
  if (typeof result === 'string') result = JSON.parse(result);
  if (!result?.ok) throw new Error(result?.error || '操作失败');
  return result;
}
async function tokenOf(auth) {
  const session = await auth.getSession();
  if (session.error) throw new Error(session.error.message);
  const token = session.data?.session?.access_token || session.data?.session?.accessToken;
  if (!token) throw new Error('请重新登录后再操作');
  return token;
}

export async function readPublishedAnswer(app, auth, submissionId) {
  const result = await call(app, {
    action: 'read_published_answer', access_token: await tokenOf(auth), submission_id: submissionId,
  });
  return result.answer;
}

// 提交作业后「加速」一次队列推进。故意不等待、失败静默忽略：
// 任务已由数据库触发器持久化，定时触发器会兜底，关网页也照常完成。
export function kickWorker(app) {
  return call(app, { action: 'tick' }).catch(() => null);
}

// 请求对指定作业进行 AI 判卷（学生提交后 / 教师手动重判的统一入口）。
// 服务端用调用者令牌走 RLS 校验归属，因此不传 student_id。
export async function requestAi(app, auth, submissionId) {
  const r = await call(app, { action: 'enqueue', access_token: await tokenOf(auth), submission_id: submissionId });
  // 入队成功后顺手加速一次（失败也无所谓，定时器兜底）
  kickWorker(app);
  return r.enqueued;
}

// 教师端：查询运维状态
export async function opsStatus(app, auth) {
  const r = await call(app, { action: 'status', access_token: await tokenOf(auth) });
  return r.status;
}
// 教师端：更新预算配置
export async function setBudget(app, auth, patch) {
  const r = await call(app, { action: 'set_budget', access_token: await tokenOf(auth), patch });
  return r.status;
}
// 教师端：重试失败/终止的任务
export async function retryAi(app, auth, submissionId) {
  const r = await call(app, { action: 'retry', access_token: await tokenOf(auth), submission_id: submissionId });
  return r.retried;
}
// 教师端：立即推进一次队列
export async function tickNow(app, auth) {
  return call(app, { action: 'tick', access_token: await tokenOf(auth) });
}
