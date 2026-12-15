process.env.TUTOR_ENV_ID = 'test-fixture';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { main, validate, estimateCost, isPermanent } = require('../functions/tutor-worker/index.js');
const { readMailConfig, sendSubmissionMail } = require('../functions/tutor-worker/submission-mail');

const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tok = sub => b64url({ alg: 'none' }) + '.' + b64url({ sub }) + '.' + 'sig';
const TOKEN = tok('studentFixtureA');
const SID = '11111111-1111-1111-1111-111111111111';
const TASK = '22222222-2222-2222-2222-222222222222';
const RUN = '33333333-3333-3333-3333-333333333333';
const USAGE = '44444444-4444-4444-4444-444444444444';

const setup = () => { process.env.CLOUDBASE_API_KEY = 'admin'; process.env.DEEPSEEK_API_KEY = 'ds'; };
const claim = (extra = {}) => ({
  claimed: true, task_id: TASK, submission_id: SID, student_id: 'studentFixtureA',
  run_id: RUN, usage_id: USAGE, attempts: 1, price_input: 2, price_output: 8, ...extra,
});
const jpegBody = () => new Response(new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70]), { status: 200 });
const aiResult = (n = 1) => JSON.stringify({
  comment: '总体尚可',
  questions: Array.from({ length: n }, (_, i) => ({
    number: String(i + 1), image_index: 0, question: '题干' + i, student_answer: '2',
    correct_answer: '4', judgment: 'incorrect', knowledge: '欧姆定律',
    error_type: '公式使用错误', explanation: '解析',
  })),
});

test('提交邮件只发给配置的教师，从独立队列确认成功投递', async t => {
  assert.equal(readMailConfig({}), null);
  const config = readMailConfig({
    TUTOR_SITE_URL: 'https://example.org', TUTOR_MAIL_FROM: 'sender@example.org', TUTOR_MAIL_TO: 'teacher@example.org',
    TUTOR_MAIL_PASSWORD: 'test-token', TUTOR_MAIL_TEACHER_UID: '12345',
    TUTOR_MAIL_START_AT: '2026-12-14T20:00:00+08:00',
  });
  const rpc = t.mock.fn(async name => name === 'tutor_claim_submission_mail'
    ? { submission_id: SID, lease_id: RUN } : true);
  const nodemailer = require('../functions/tutor-worker/node_modules/nodemailer');
  const sendMail = t.mock.fn(async () => ({ accepted: [config.to] }));
  const transport = t.mock.method(nodemailer, 'createTransport', () => ({ sendMail }));
  await sendSubmissionMail(rpc, config);
  assert.equal(transport.mock.calls[0].arguments[0].secure, true);
  assert.deepEqual(rpc.mock.calls.map(call => call.arguments), [
    ['tutor_claim_submission_mail', { target_teacher: '12345', enabled_since: '2026-12-14T12:00:00.000Z' }],
    ['tutor_finish_submission_mail', { target: SID, lease: RUN, delivered: true }],
  ]);
  assert.equal(sendMail.mock.calls[0].arguments[0].to, config.to);
  assert.equal(sendMail.mock.calls[0].arguments[0].attachments, undefined);
});

test('百分制优先使用卷面分值与步骤分，历史判卷可估分', async () => {
  const { summarizeAiScore } = await import('../frontend/src/grading-score.mjs');
  const question = JSON.parse(aiResult()).questions[0];
  const { questions } = validate({ questions: [
    { ...question, judgment: 'correct', max_score: 3 },
    { ...question, judgment: 'partial', score: 2, max_score: 6 },
    { ...question, judgment: 'incorrect', score: 1, max_score: 1 },
  ] }, 1);
  assert.deepEqual(summarizeAiScore(questions), { percent: 50, estimated: false, unscored: 0 });
  assert.deepEqual(summarizeAiScore([
    { judgment: 'correct' }, { judgment: 'partial' }, { judgment: 'incorrect' }, { judgment: 'uncertain' },
  ]), { percent: 50, estimated: true, unscored: 1 });
  assert.equal(summarizeAiScore([{ judgment: 'uncertain', score: 0, max_score: 4 }]), null);
});

test('仅用调用者令牌读取已发布答案，对可见图片签发 60 秒链接', async t => {
  setup();
  const path = '123/aabb.jpg';
  const signed = 'https://example.test/reference.jpg';
  const requests = t.mock.method(global, 'fetch', async (url, opts) => {
    const target = new URL(url);
    if (target.pathname.endsWith('/tutor_answer_keys')) {
      assert.equal(opts.headers.Authorization, 'Bearer ' + TOKEN);
      assert.equal(target.searchParams.get('submission_id'), 'eq.' + SID);
      assert.equal(target.searchParams.get('published_to_student'), 'eq.true');
      return Response.json([{ answer_text: '参考解法', image_paths: [path] }]);
    }
    assert.ok(target.pathname.endsWith('/tutor-answers/' + path));
    assert.equal(opts.headers.Authorization, 'Bearer admin');
    assert.deepEqual(JSON.parse(opts.body), { expiresIn: 60 });
    return Response.json({ signedURL: signed });
  });
  const result = await main({ action: 'read_published_answer', access_token: TOKEN, submission_id: SID });
  assert.deepEqual(result, { ok: true, answer: { text: '参考解法', images: [signed] } });
  assert.equal(requests.mock.callCount(), 2);
});

test('不可见的参考答案不签发图片链接', async t => {
  setup();
  const requests = t.mock.method(global, 'fetch', async () => Response.json([]));
  const result = await main({ action: 'read_published_answer', access_token: TOKEN, submission_id: SID });
  assert.deepEqual(result, { ok: true, answer: null });
  assert.equal(requests.mock.callCount(), 1);
});

// ---------- 纯函数 ----------
test('estimateCost 按真实 usage 与官方高峰单价估算，不编造', () => {
  const c = estimateCost({ prompt_tokens: 12000, completion_tokens: 2000 }, 2, 8);
  assert.equal(c.prompt, 12000);
  assert.equal(c.completion, 2000);
  assert.equal(c.cost, (12000 / 1e6) * 2 + (2000 / 1e6) * 8);
  assert.equal(c.model, 'deepseek-flash');
  // 缺失 usage 时按 0 处理，不得产生负费用
  assert.equal(estimateCost(undefined, 2, 8).cost, 0);
  assert.equal(estimateCost({ prompt_tokens: -5, completion_tokens: -5 }, 2, 8).cost, 0);
});

test('validate 与 V0.2 一致：拒绝越界 image_index 与非法判定', () => {
  assert.equal(validate({ comment: 'x', questions: [{ image_index: 0, question: 'q', judgment: 'correct' }] }, 1).questions.length, 1);
  assert.throws(() => validate({ questions: [{ image_index: 3, question: 'q', judgment: 'correct' }] }, 1));
  assert.throws(() => validate({ questions: [{ image_index: 0, question: 'q', judgment: 'made-up' }] }, 1));
  assert.throws(() => validate({ questions: [] }, 1));
});

test('isPermanent 区分可重试网络错误与永久数据错误', () => {
  assert.equal(isPermanent('非法图片路径'), true);
  assert.equal(isPermanent('AI返回题目格式不正确'), true);
  assert.equal(isPermanent('DeepSeek 请求失败 HTTP 500'), false);
  assert.equal(isPermanent('读取图片失败'), false);
});

// ---------- tick：定时触发 ----------
test('定时触发（Type=Timer）被识别为 tick，空队列优雅返回', async () => {
  const old = global.fetch; setup();
  let claimCalled = false;
  global.fetch = async (url, opts) => {
    url = String(url);
    if (url.includes('rpc/tutor_claim_task')) {
      claimCalled = true;
      assert.equal(opts.headers.Authorization, 'Bearer admin'); // service_role 驱动
      return new Response(JSON.stringify({ claimed: false, reason: 'empty' }), { status: 200 });
    }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ Type: 'Timer', TriggerName: 'zeemoAiTaskTick', Time: '2026-12-11T00:00:00Z' });
    assert.equal(r.ok, true);
    assert.equal(r.processed, 0);
    assert.equal(r.reason, 'empty');
    assert.equal(claimCalled, true);
  } finally { global.fetch = old; }
});

// ---------- tick：预算超限 ----------
test('预算/次数/暂停：claim 拒绝时绝不调用 DeepSeek', async () => {
  for (const reason of ['budget', 'monthly_cap', 'paused', 'daily_cap']) {
    const old = global.fetch; setup();
    let dsCalled = false;
    global.fetch = async (url) => {
      url = String(url);
      if (url.includes('rpc/tutor_claim_task')) return new Response(JSON.stringify({ claimed: false, reason }), { status: 200 });
      if (url.includes('api.deepseek.com')) { dsCalled = true; return new Response('{}', { status: 200 }); }
      throw Error('unexpected ' + url);
    };
    try {
      const r = await main({ action: 'tick' });
      assert.equal(r.ok, true);
      assert.equal(r.processed, 0);
      assert.equal(r.reason, reason);
      assert.equal(dsCalled, false, reason + ' 不应调用付费 API');
    } finally { global.fetch = old; }
  }
});

// ---------- tick：成功路径 ----------
test('认领成功后：写回 tutor_ai_reviews(done) + 据实回填 token/费用，且不重发历史照片', async () => {
  const old = global.fetch; setup();
  const posted = [], patched = [], imageSigns = [];
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('rpc/tutor_claim_task')) return new Response(JSON.stringify(claim()), { status: 200 });
    if (url.includes('tutor_submissions?')) return new Response(JSON.stringify([{ id: SID, subject: '物理', image_paths: ['100001/a.jpg'], ai_consent: true }]), { status: 200 });
    if (url.includes('tutor_answer_keys?')) return new Response(JSON.stringify([]), { status: 200 });
    if (url.includes('/storages/object/sign/')) {
      imageSigns.push(url);
      return new Response(JSON.stringify({ fullSignedURL: 'https://signed.example.com/photo.jpg' }), { status: 200 });
    }
    if (url.includes('signed.example.com')) return jpegBody();
    if (url.includes('api.deepseek.com')) {
      // 只发送本次作业的 1 张图，不得携带任何历史照片或学生个人信息字段
      const imgs = body.messages[1].content.filter(c => c.type === 'image_url');
      assert.equal(imgs.length, 1);
      assert.equal(JSON.stringify(body).includes('studentFixtureA'), false, '不得把学生标识发给 AI');
      return new Response(JSON.stringify({
        usage: { prompt_tokens: 12000, completion_tokens: 2000 },
        choices: [{ message: { content: aiResult() }, finish_reason: 'stop' }],
      }), { status: 200 });
    }
    if (url.includes('tutor_ai_reviews?') && opts.method === 'PATCH') {
      patched.push(body); return new Response(null, { status: 204 });
    }
    if (url.includes('rpc/tutor_finish_task')) { posted.push(body); return new Response('true', { status: 200 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ action: 'tick' });
    assert.equal(r.ok, true);
    assert.equal(r.processed, 1);
    assert.equal(r.tokens, 14000);
    assert.ok(r.est_cost_cny > 0);
    assert.equal(imageSigns.length, 1, '只读取本次作业图片');
    assert.equal(patched.length, 1);
    assert.equal(patched[0].status, 'done');
    assert.equal(patched[0].result.questions[0].knowledge, '欧姆定律');
    assert.equal(posted.length, 1);
    assert.equal(posted[0].p_task, TASK);
    assert.equal(posted[0].p_ok, true);
    assert.equal(posted[0].p_prompt, 12000);
    assert.equal(posted[0].p_completion, 2000);
    assert.equal(posted[0].p_model, 'deepseek-flash');
  } finally { global.fetch = old; }
});

// ---------- tick：失败路径 ----------
test('AI 失败：标记 review failed + finish_task(p_ok=false)，不删除任何作业数据', async () => {
  const old = global.fetch; setup();
  let finish = null, reviewPatch = null, anyDelete = false;
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (opts && opts.method === 'DELETE') anyDelete = true;
    if (url.includes('rpc/tutor_claim_task')) return new Response(JSON.stringify(claim()), { status: 200 });
    if (url.includes('tutor_submissions?')) return new Response(JSON.stringify([{ id: SID, subject: '物理', image_paths: ['100001/a.jpg'], ai_consent: true }]), { status: 200 });
    if (url.includes('tutor_answer_keys?')) return new Response(JSON.stringify([]), { status: 200 });
    if (url.includes('/storages/object/sign/')) return new Response(JSON.stringify({ fullSignedURL: 'https://signed.example.com/photo.jpg' }), { status: 200 });
    if (url.includes('signed.example.com')) return jpegBody();
    if (url.includes('api.deepseek.com')) return new Response('{}', { status: 500 });
    if (url.includes('tutor_ai_reviews?') && opts.method === 'PATCH') { reviewPatch = body; return new Response(null, { status: 204 }); }
    if (url.includes('rpc/tutor_finish_task')) { finish = body; return new Response('true', { status: 200 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ action: 'tick' });
    assert.equal(r.ok, true);           // AI 失败不影响整体流程
    assert.equal(r.failed, true);
    assert.equal(reviewPatch.status, 'failed');
    assert.equal(finish.p_ok, false);   // 交由数据库按 attempts 有限重试
    assert.equal(finish.p_cost, 0);     // 失败不计费
    assert.equal(anyDelete, false, '不得删除作业数据');
    assert.match(finish.p_error, /DeepSeek 请求失败/);
  } finally { global.fetch = old; }
});

test('永久性错误带 [永久失败] 标记，便于运维识别不再无意义重试', async () => {
  const old = global.fetch; setup();
  let finish = null;
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('rpc/tutor_claim_task')) return new Response(JSON.stringify(claim()), { status: 200 });
    if (url.includes('tutor_submissions?')) return new Response(JSON.stringify([{ id: SID, subject: '物理', image_paths: ['bad.jpg'], ai_consent: true }]), { status: 200 });
    if (url.includes('tutor_answer_keys?')) return new Response(JSON.stringify([]), { status: 200 });
    if (url.includes('/storages/object/sign/')) return new Response(JSON.stringify({ fullSignedURL: 'https://signed.example.com/p.jpg' }), { status: 200 });
    if (url.includes('rpc/tutor_finish_task')) { finish = body; return new Response('true', { status: 200 }); }
    if (url.includes('tutor_ai_reviews?') && opts.method === 'PATCH') return new Response(null, { status: 204 });
    throw Error('unexpected ' + url);
  };
  try {
    await main({ action: 'tick' });
    assert.match(finish.p_error, /^\[永久失败\] 非法图片路径/);
  } finally { global.fetch = old; }
});

test('模型输出被截断时记录已消耗额度并标记停止重试', async t => {
  setup();
  let finish;
  const fetchMock = t.mock.method(global, 'fetch', async (url, opts) => {
    url = String(url);
    if (url.includes('rpc/tutor_claim_task')) return Response.json(claim());
    if (url.includes('tutor_submissions?')) return Response.json([{ subject: '物理', image_paths: ['100001/a.jpg'], ai_consent: true }]);
    if (url.includes('tutor_answer_keys?')) return Response.json([]);
    if (url.includes('/storages/object/sign/')) return Response.json({ fullSignedURL: 'https://signed.example.com/p.jpg' });
    if (url.includes('signed.example.com')) return jpegBody();
    if (url.includes('api.deepseek.com')) {
      return Response.json({ choices: [{ finish_reason: 'length' }], usage: { prompt_tokens: 1000, completion_tokens: 6000 } });
    }
    if (url.includes('tutor_ai_reviews?')) return new Response(null, { status: 204 });
    if (url.includes('rpc/tutor_finish_task')) {
      finish = JSON.parse(opts.body);
      return Response.json(true);
    }
    throw Error('unexpected ' + url);
  });
  assert.equal((await main({ action: 'tick' })).failed, true);
  assert.equal(fetchMock.mock.calls.filter(call => String(call.arguments[0]).includes('api.deepseek.com')).length, 1);
  assert.match(finish.p_error, /^\[永久失败\] AI输出超长/);
  assert.deepEqual([finish.p_prompt, finish.p_completion, finish.p_cost], [1000, 6000, 0.05]);
});

// ---------- enqueue：归属校验 ----------
test('enqueue 必须用调用者令牌走 RLS 校验，无权访问则拒绝且不入队', async () => {
  const old = global.fetch; setup();
  let retryCalled = false;
  global.fetch = async (url, opts) => {
    url = String(url);
    if (url.includes('tutor_submissions?')) {
      assert.equal(opts.headers.Authorization, 'Bearer ' + TOKEN, '必须用用户令牌，不能用 service_role 绕过 RLS');
      return new Response(JSON.stringify([]), { status: 200 }); // RLS 过滤后查不到 => 越权
    }
    if (url.includes('rpc/tutor_retry_ai')) { retryCalled = true; return new Response('true', { status: 200 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ action: 'enqueue', access_token: TOKEN, submission_id: SID });
    assert.equal(r.ok, false);
    assert.equal(retryCalled, false);
  } finally { global.fetch = old; }
});

test('enqueue 未授权 AI 的作业不排队', async () => {
  const old = global.fetch; setup();
  let retryCalled = false;
  global.fetch = async (url) => {
    url = String(url);
    if (url.includes('tutor_submissions?')) return new Response(JSON.stringify([{ id: SID, ai_consent: false }]), { status: 200 });
    if (url.includes('rpc/tutor_retry_ai')) { retryCalled = true; return new Response('true', { status: 200 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ action: 'enqueue', access_token: TOKEN, submission_id: SID });
    assert.equal(r.ok, false);
    assert.equal(retryCalled, false);
  } finally { global.fetch = old; }
});

test('enqueue 合法作业：用 service_role 幂等重置任务', async () => {
  const old = global.fetch; setup();
  let retryBody = null, retryAuth = '';
  global.fetch = async (url, opts) => {
    url = String(url);
    if (url.includes('tutor_submissions?')) return new Response(JSON.stringify([{ id: SID, ai_consent: true }]), { status: 200 });
    if (url.includes('rpc/tutor_retry_ai')) {
      retryAuth = opts.headers.Authorization; retryBody = JSON.parse(opts.body);
      return new Response('true', { status: 200 });
    }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ action: 'enqueue', access_token: TOKEN, submission_id: SID });
    assert.equal(r.ok, true);
    assert.equal(retryAuth, 'Bearer admin');
    assert.equal(retryBody.target, SID);
  } finally { global.fetch = old; }
});

// ---------- 教师操作需登录 ----------
test('status / set_budget / retry 拒绝无效登录参数', async () => {
  setup();
  for (const action of ['status', 'set_budget', 'retry']) {
    const r = await main({ action, access_token: 'a.b.c' });
    assert.equal(r.ok, false, action + ' 应拒绝无效 token');
  }
  const noTok = await main({ action: 'status' });
  assert.equal(noTok.ok, false);
});

test('set_budget 只透传白名单配置字段，不接受任意参数', async () => {
  const old = global.fetch; setup();
  let posted = null;
  global.fetch = async (url, opts) => {
    url = String(url);
    if (url.includes('rpc/tutor_set_budget')) { posted = JSON.parse(opts.body); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ action: 'set_budget', access_token: TOKEN, patch: { monthly_budget_cny: 15, role: 'student', plan_expires_at: '2000-01-01' } });
    assert.equal(r.ok, true);
    assert.deepEqual(posted.p, { monthly_budget_cny: 15 });
  } finally { global.fetch = old; }
});

// ---------- 缺少密钥 ----------
test('服务端密钥缺失时安全失败，不裸奔调用', async () => {
  const k1 = process.env.CLOUDBASE_API_KEY, k2 = process.env.DEEPSEEK_API_KEY;
  delete process.env.CLOUDBASE_API_KEY; delete process.env.DEEPSEEK_API_KEY;
  try {
    const r = await main({ action: 'tick' });
    assert.equal(r.ok, false);
    assert.match(r.error, /密钥/);
  } finally {
    process.env.CLOUDBASE_API_KEY = k1; process.env.DEEPSEEK_API_KEY = k2;
  }
});
