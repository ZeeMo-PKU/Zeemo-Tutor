process.env.TUTOR_ENV_ID = 'test-fixture';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { main, mondayOf } = require('../functions/tutor-learn/index.js');

const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tok = sub => b64url({ alg: 'none' }) + '.' + b64url({ sub }) + '.sig';
const TEACHER = tok('teacherFixture');
const setup = () => { process.env.CLOUDBASE_API_KEY = 'admin'; process.env.DEEPSEEK_API_KEY = 'ds'; };
const caller = r => new Response(JSON.stringify([{ uid: 'teacherFixture', role: 'teacher' }]), { status: 200 });

test('mondayOf 返回 YYYY-MM-DD 格式', () => {
  assert.match(mondayOf(0), /^\d{4}-\d{2}-\d{2}$/);
});

test('教师不能为名下之外的学生生成周报', async () => {
  const old = global.fetch; setup();
  global.fetch = async url => {
    url = String(url);
    if (url.includes('select=uid,role')) return caller();
    if (url.includes('select=uid&uid=eq.stu999')) return new Response(JSON.stringify([]), { status: 200 });
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: TEACHER, action: 'weekly_report', student_id: 'stu999' });
    assert.equal(r.ok, false);
  } finally { global.fetch = old; }
});

test('生成周报：据实快照 + AI 正文 + 写新版本', async () => {
  const old = global.fetch; setup();
  let rpcCalled = false, deepseekPrompt = '', posted = null;
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('select=uid,role')) return caller();
    if (url.includes('select=uid&uid=eq.studentFixtureA')) return new Response(JSON.stringify([{ uid: 'studentFixtureA' }]), { status: 200 });
    if (url.includes('rpc/tutor_weekly_snapshot')) {
      assert.equal(opts.headers.Authorization, 'Bearer admin');
      assert.equal(body.target, 'studentFixtureA');
      assert.match(body.ws, /^\d{4}-\d{2}-\d{2}$/);
      rpcCalled = true;
      return new Response(JSON.stringify({ submission_count: 2, question_count: 10, correct_count: 7, accuracy: 0.7, prev_accuracy: 0.5, new_wrong_count: 3 }), { status: 200 });
    }
    if (url.includes('tutor_weekly_reports?select=version')) return new Response(JSON.stringify([]), { status: 200 });
    if (url.includes('tutor_wrong_questions?')) return new Response(JSON.stringify([{ subject: '物理', knowledge: '欧姆定律', error_type: '公式使用错误', question_text: '求电压', correct_answer: '10V', status: 'unreviewed' }]), { status: 200 });
    if (url.includes('tutor_learning_profiles?select=content')) return new Response(JSON.stringify([{ content: { summary: '旧画像' } }]), { status: 200 });
    if (url.includes('api.deepseek.com')) {
      deepseekPrompt = body.messages[1].content;
      assert.equal(deepseekPrompt.includes('欧姆定律'), true);
      assert.equal(deepseekPrompt.includes('data:image'), false);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: '本周概况', improved: ['计算更熟练'], unresolved: ['欧姆定律'], recommend_review: ['欧姆定律-公式使用'], next_focus: '欧姆定律' }) }, finish_reason: 'stop' }] }), { status: 200 });
    }
    if (url.includes('tutor_weekly_reports') && opts.method === 'POST') { posted = body; return new Response(null, { status: 204 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: TEACHER, action: 'weekly_report', student_id: 'studentFixtureA', week_start: '2026-12-07' });
    assert.equal(r.ok, true);
    assert.equal(r.version, 1);
    assert.equal(r.week_start, '2026-12-07');
    assert.equal(rpcCalled, true);
    assert.equal(posted.student_id, 'studentFixtureA');
    assert.equal(posted.data.question_count, 10);        // 快照据实写入
    assert.equal(posted.content.summary, '本周概况');
    assert.equal(posted.status, 'draft');
  } finally { global.fetch = old; }
});

test('生成备课方案：基于画像+错题+统计', async () => {
  const old = global.fetch; setup();
  let deepseekPrompt = '', posted = null;
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('select=uid,role')) return caller();
    if (url.includes('select=uid&uid=eq.studentFixtureA')) return new Response(JSON.stringify([{ uid: 'studentFixtureA' }]), { status: 200 });
    if (url.includes('tutor_learning_profiles?select=content')) return new Response(JSON.stringify([{ content: { summary: '薄弱欧姆定律', weak: ['欧姆定律'], high_freq_errors: [], next_focus: '' } }]), { status: 200 });
    if (url.includes('tutor_knowledge_stats?')) return new Response(JSON.stringify([{ subject: '物理', knowledge: '欧姆定律', practice_count: 5, correct_count: 3, incorrect_count: 2 }]), { status: 200 });
    if (url.includes('tutor_wrong_questions?')) return new Response(JSON.stringify([{ subject: '物理', knowledge: '欧姆定律', error_type: '公式使用错误', question_text: '求电压', correct_answer: '10V' }]), { status: 200 });
    if (url.includes('api.deepseek.com')) {
      deepseekPrompt = body.messages[1].content;
      assert.equal(deepseekPrompt.includes('欧姆定律'), true);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ goal: '掌握欧姆定律', focus: ['欧姆定律'], review_wrong: [], plan: '先复习', exercises: [], homework: '练习' }) }, finish_reason: 'stop' }] }), { status: 200 });
    }
    if (url.includes('tutor_lesson_plans') && opts.method === 'POST') { posted = body; return new Response(null, { status: 204 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: TEACHER, action: 'lesson_plan', student_id: 'studentFixtureA' });
    assert.equal(r.ok, true);
    assert.equal(posted.student_id, 'studentFixtureA');
    assert.equal(posted.teacher_id, 'teacherFixture');
    assert.equal(posted.content.goal, '掌握欧姆定律');
    assert.equal(posted.status, 'draft');
  } finally { global.fetch = old; }
});

test('针对错题生成举一反三练习题', async () => {
  const old = global.fetch; setup();
  const wrongId = '12345678-1234-1234-1234-123456789abc';
  let inserted = [];
  global.fetch = async (url, opts) => {
    url = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (url.includes('select=uid,role')) return caller();
    if (url.includes('select=uid&uid=eq.studentFixtureA')) return new Response(JSON.stringify([{ uid: 'studentFixtureA' }]), { status: 200 });
    if (url.includes('tutor_wrong_questions?select=id,subject')) return new Response(JSON.stringify([{ id: wrongId, subject: '物理', knowledge: '欧姆定律', error_type: '公式使用错误', question_text: '求电压', correct_answer: '10V', student_id: 'studentFixtureA' }]), { status: 200 });
    if (url.includes('api.deepseek.com')) {
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: [{ question: '新题1', answer: '20V', explanation: '解析1', difficulty: '中等' }, { question: '新题2', answer: '30V', explanation: '解析2', difficulty: '中等' }] }) }, finish_reason: 'stop' }] }), { status: 200 });
    }
    if (url.includes('tutor_practice_questions') && opts.method === 'POST') { inserted.push(body); return new Response(null, { status: 204 }); }
    throw Error('unexpected ' + url);
  };
  try {
    const r = await main({ access_token: TEACHER, action: 'generate_practice', student_id: 'studentFixtureA', source_wrong_id: wrongId, count: 2 });
    assert.equal(r.ok, true);
    assert.equal(r.inserted, 2);
    assert.equal(inserted[0].source_wrong_id, wrongId);
    assert.equal(inserted[0].subject, '物理');
    assert.equal(inserted[0].status, 'draft');
  } finally { global.fetch = old; }
});
