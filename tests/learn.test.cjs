process.env.TUTOR_ENV_ID = 'test-fixture';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { main, jwtSub } = require('../functions/tutor-learn/index.js');

const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tok = sub => b64url({ alg: 'none' }) + '.' + b64url({ sub }) + '.sig';

test('jwtSub 正确解出 uid', () => {
  assert.equal(jwtSub(tok('teacherFixture')), 'teacherFixture');
  assert.equal(jwtSub('a.b.c'), null); // 非法负载
});

test('缺少密钥不能调用付费 AI', async () => {
  delete process.env.CLOUDBASE_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  assert.equal((await main({ access_token: tok('teacherFixture'), action: 'profile' })).ok, false);
});

test('非教师不能回填', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  process.env.DEEPSEEK_API_KEY = 'ds';
  global.fetch = async url => {
    url = String(url);
    if (url.includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'studentFixtureA', role: 'student' }]), { status: 200 });
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('studentFixtureA'), action: 'backfill' });
    assert.equal(r.ok, false);
  } finally { global.fetch = old; }
});

test('教师回填调用 service_role RPC', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  process.env.DEEPSEEK_API_KEY = 'ds';
  let rpc = 0;
  global.fetch = async (url, opts) => {
    url = String(url);
    if (url.includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'teacherFixture', role: 'teacher' }]), { status: 200 });
    if (url.includes('rpc/tutor_recompute_all')) { assert.equal(opts.headers.Authorization, 'Bearer admin'); rpc++; return new Response(JSON.stringify(3), { status: 200 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('teacherFixture'), action: 'backfill' });
    assert.equal(r.ok, true);
    assert.equal(r.students, 3);
    assert.equal(rpc, 1);
  } finally { global.fetch = old; }
});

test('教师不能为名下之外的学生生成画像', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  process.env.DEEPSEEK_API_KEY = 'ds';
  global.fetch = async url => {
    url = String(url);
    if (url.includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'teacherFixture', role: 'teacher' }]), { status: 200 });
    if (url.includes('tutor_profiles?select=uid&uid=eq.')) return new Response(JSON.stringify([]), { status: 200 }); // 无归属关系
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('teacherFixture'), action: 'profile', student_id: 'stu999' });
    assert.equal(r.ok, false);
  } finally { global.fetch = old; }
});

test('教师为学生生成画像：仅传文本、写新版本', async () => {
  const old = global.fetch;
  process.env.CLOUDBASE_API_KEY = 'admin';
  process.env.DEEPSEEK_API_KEY = 'ds';
  let deepseekBody = null, posted = null;
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('tutor_profiles?select=uid,role')) return new Response(JSON.stringify([{ uid: 'teacherFixture', role: 'teacher' }]), { status: 200 });
    if (url.includes('tutor_profiles?select=uid&uid=eq.studentFixtureA')) return new Response(JSON.stringify([{ uid: 'studentFixtureA' }]), { status: 200 });
    if (url.includes('tutor_knowledge_stats?') && url.includes('source=eq.teacher')) return new Response(JSON.stringify([{ subject: '物理', knowledge: '欧姆定律', practice_count: 5, correct_count: 4, partial_count: 0, incorrect_count: 1, uncertain_count: 0 }]), { status: 200 });
    if (url.includes('tutor_knowledge_stats?') && url.includes('source=eq.ai')) return new Response(JSON.stringify([]), { status: 200 });
    if (url.includes('tutor_error_stats?')) return new Response(JSON.stringify([{ error_type: '公式使用错误', count: 1 }]), { status: 200 });
    if (url.includes('tutor_wrong_questions?')) return new Response(JSON.stringify([{ subject: '物理', knowledge: '欧姆定律', error_type: '公式使用错误', question_text: '求电压', correct_answer: '10V', explanation: '', status: 'unreviewed' }]), { status: 200 });
    if (url.includes('tutor_learning_profiles?select=')) return new Response(JSON.stringify([{ version: 1, content: { summary: '旧画像' } }]), { status: 200 });
    if (url.includes('tutor_submissions?')) return new Response(JSON.stringify([{ id: '12345678-1234-1234-1234-123456789abc', title: '欧姆定律练习', subject: '物理', created_at: new Date().toISOString() }]), { status: 200 });
    if (url.includes('api.deepseek.com')) {
      assert.equal(opts.headers.Authorization, 'Bearer ds');
      deepseekBody = body;
      const prompt = body.messages[1].content;
      assert.equal(prompt.includes('欧姆定律'), true);          // 含真实统计
      assert.equal(prompt.includes('旧画像'), true);            // 含上一次摘要
      assert.equal(prompt.includes('data:image'), false);       // 绝不重发图片
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: '总体', mastered: [], weak: ['欧姆定律'], high_freq_errors: [], confusions: [], error_patterns: [], recent_progress: '', unresolved: [], suggestions: [], next_focus: '' }) }, finish_reason: 'stop' }] }), { status: 200 });
    }
    if (url.includes('tutor_learning_profiles') && opts.method === 'POST') { posted = body; return new Response(null, { status: 204 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: tok('teacherFixture'), action: 'profile', student_id: 'studentFixtureA' });
    assert.equal(r.ok, true);
    assert.equal(r.version, 2);                 // 上一次 version=1 → 新版本 2
    assert.equal(posted.student_id, 'studentFixtureA');
    assert.equal(posted.version, 2);
    assert.equal(posted.basis.prev_version, 1);
    assert.equal(deepseekBody.model, 'deepseek-flash');
  } finally { global.fetch = old; }
});
