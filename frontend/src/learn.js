// 客户端封装：调用 tutor-learn 云函数（回填 / 画像 / 周报 / 备课 / 举一反三）
async function call(app, auth, data) {
  const session = await auth.getSession();
  if (session.error) throw Error(session.error.message);
  const token = session.data?.session?.access_token || session.data?.session?.accessToken;
  if (!token) throw Error('请重新登录后再操作');
  const res = await app.callFunction({ name: 'tutor-learn', data: { ...data, access_token: token } });
  if (res.error) throw Error(res.error.message || '云函数调用失败');
  let result = res.result ?? res.data?.result ?? res.data;
  if (typeof result === 'string') result = JSON.parse(result);
  if (!result?.ok) throw Error(result?.error || '操作未完成，请稍后重试');
  return result;
}
export function backfill(app, auth) { return call(app, auth, { action: 'backfill' }); }
export function updateProfile(app, auth, studentId) { return call(app, auth, { action: 'profile', student_id: studentId }); }
export function weeklyReport(app, auth, studentId, weekStart) { return call(app, auth, { action: 'weekly_report', student_id: studentId, week_start: weekStart }); }
export function lessonPlan(app, auth, studentId, title) { return call(app, auth, { action: 'lesson_plan', student_id: studentId, title }); }
export function generatePractice(app, auth, params) { return call(app, auth, { action: 'generate_practice', ...params }); }

// 调用 tutor-admin 云函数（学生管理）
async function callAdmin(app, auth, data) {
  const session = await auth.getSession();
  if (session.error) throw Error(session.error.message);
  const token = session.data?.session?.access_token || session.data?.session?.accessToken;
  if (!token) throw Error('请重新登录后再操作');
  const res = await app.callFunction({ name: 'tutor-admin', data: { ...data, access_token: token } });
  if (res.error) throw Error(res.error.message || '云函数调用失败');
  let result = res.result ?? res.data?.result ?? res.data;
  if (typeof result === 'string') result = JSON.parse(result);
  if (!result?.ok) throw Error(result?.error || '操作未完成，请稍后重试');
  return result;
}
export function createStudent(app, auth, { username, password, display_name }) { return callAdmin(app, auth, { action: 'create_student', username, password, display_name }); }
export function resetPassword(app, auth, studentId, newPassword) { return callAdmin(app, auth, { action: 'reset_password', student_id: studentId, new_password: newPassword }); }
export function setStudentActive(app, auth, studentId, active) { return callAdmin(app, auth, { action: 'set_student_active', student_id: studentId, active }); }
export function deleteStudent(app, auth, studentId) { return callAdmin(app, auth, { action: 'delete_student', student_id: studentId }); }
export function createParent(app, auth, studentId, { username, password, display_name }) {
  return callAdmin(app, auth, { action: 'create_parent', student_id: studentId, username, password, display_name });
}
export function resetParentPassword(app, auth, studentId, password) {
  return callAdmin(app, auth, { action: 'reset_parent_password', student_id: studentId, new_password: password });
}
export function setParentActive(app, auth, studentId, active) {
  return callAdmin(app, auth, { action: 'set_parent_active', student_id: studentId, active });
}
