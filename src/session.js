export async function restoreSession(auth) {
  const { data, error } = await auth.getSession();
  if (!error) return { data, expired: false };

  const invalidCode = [error.code, error.status].some(code =>
    ['invalid_grant', 'invalid_refresh_token', 'refresh_token_expired'].includes(code));
  const invalidMessage = /\binvalid refresh token\b|\brefresh token (?:has )?expired\b/i.test(error.message);
  if (!invalidCode && !invalidMessage) throw error;

  try {
    // Clear only this application's SDK credentials, without refreshing or revoking remotely.
    await auth.setCredentials(null);
  } catch {
    // The login form must remain usable even when the browser blocks storage access.
    console.warn('无法清理本机保存的旧登录会话');
  }
  return { data: null, expired: true };
}
