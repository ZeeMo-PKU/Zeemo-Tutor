const { test } = require('node:test');
const assert = require('node:assert/strict');

test('截图中的失效令牌只清除本地会话', async t => {
  const { restoreSession } = await import('../frontend/src/session.js');
  const getSession = t.mock.fn(async () => ({
    data: { session: null },
    error: Object.assign(new Error('invalid refresh token. for it may be has been refreshed by other process'), {
      code: 'unauthenticated',
    }),
  }));
  const setCredentials = t.mock.fn(async () => {});
  assert.deepEqual(await restoreSession({ getSession, setCredentials }), { data: null, expired: true });
  assert.deepEqual(setCredentials.mock.calls.map(call => call.arguments), [[null]]);
});

test('识别结构化失效码，普通网络错误保留原样', async t => {
  const { restoreSession } = await import('../frontend/src/session.js');
  const setCredentials = t.mock.fn(async () => {});
  const networkError = new Error('Network request failed');
  await assert.rejects(restoreSession({ getSession: async () => ({ error: networkError }), setCredentials }),
    error => error === networkError);
  assert.equal(setCredentials.mock.callCount(), 0);
  assert.deepEqual(await restoreSession({
    getSession: async () => ({ error: { code: 'invalid_refresh_token', message: '刷新失败' } }),
    setCredentials,
  }), { data: null, expired: true });
  assert.equal(setCredentials.mock.callCount(), 1);
});

test('正常登录和未登录会话均保持原样', async t => {
  const { restoreSession } = await import('../frontend/src/session.js');
  const setCredentials = t.mock.fn(async () => {});
  for (const data of [{ session: { user: { id: 'example' } } }, { session: null }]) {
    assert.deepEqual(await restoreSession({ getSession: async () => ({ data, error: null }), setCredentials }),
      { data, expired: false });
  }
  assert.equal(setCredentials.mock.callCount(), 0);
});
