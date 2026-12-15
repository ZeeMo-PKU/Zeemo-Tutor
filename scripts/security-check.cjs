#!/usr/bin/env node
'use strict';
// ============================================================
// ZEEMO Homestudy · 安全审计（只读，不写任何业务数据）
//   覆盖：匿名访问、RPC 越权、私有图片、密钥泄露、上传限制、提示词注入防护
//   设置 TUTOR_ENV_ID 和 TUTOR_SITE_URL 后运行 node scripts/security-check.cjs
//   说明：脚本无法模拟「已登录学生 B」的令牌，跨学生越权需在浏览器实测，
//         脚本末尾会打印人工验收清单。
// ============================================================
const fs = require('fs');
const path = require('path');

const ENV_ID = process.env.TUTOR_ENV_ID;
if (!/^[a-z0-9][a-z0-9-]{1,99}$/i.test(ENV_ID || '')) throw Error('请设置 TUTOR_ENV_ID');
const SITE = process.env.TUTOR_SITE_URL;
if (!SITE || new URL(SITE).protocol !== 'https:') throw Error('请设置 TUTOR_SITE_URL');
const REST = `https://${ENV_ID}.api.tcloudbasegateway.com/v1/rdb/rest/`;

const ROOT = path.resolve(__dirname, '..');
const { execFileSync } = require('child_process');

// 全部业务表（匿名一律不可读）
const TABLES = [
  'tutor_profiles', 'tutor_submissions', 'tutor_reviews', 'tutor_answer_keys',
  'tutor_ai_reviews', 'tutor_ai_usage', 'tutor_annotations', 'tutor_question_reviews',
  'tutor_knowledge_points', 'tutor_wrong_questions', 'tutor_knowledge_stats',
  'tutor_error_stats', 'tutor_weekly_stats', 'tutor_learning_profiles',
  'tutor_weekly_reports', 'tutor_lesson_plans', 'tutor_practice_questions',
  'tutor_ai_budget', 'tutor_ai_tasks', 'tutor_answer_files', 'tutor_paper_keys', 'tutor_assignments', 'tutor_submission_mail',
];
// 需要认证或服务端身份的 RPC（匿名一律不可调用）
const RPCS = [
  'tutor_claim_ai', 'tutor_claim_task', 'tutor_finish_task', 'tutor_recompute_all',
  'tutor_recompute_student', 'tutor_delete_submission', 'tutor_ops_status',
  'tutor_set_budget', 'tutor_retry_ai', 'tutor_submit_practice', 'tutor_weekly_snapshot',
  'tutor_parent_dashboard',
];

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
async function status(url, opts = {}) {
  try {
    const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000), redirect: 'error' });
    return r.status;
  } catch { return 0; }
}

async function checkAnonymous() {
  console.log('\n[1] 匿名访问数据层（期望 401/403）');
  let ok = 0;
  for (const t of TABLES) {
    const c = await status(`${REST}${t}?select=*&limit=1`);
    const pass = c === 401 || c === 403;
    if (pass) ok++;
    record(`匿名读取 ${t}`, pass, 'HTTP ' + c);
  }
  console.log(`  → ${ok}/${TABLES.length} 张表拒绝匿名访问`);
}

async function checkRpc() {
  console.log('\n[2] 匿名调用服务端 RPC（期望 401/403/400，不能 200 带数据）');
  let ok = 0;
  for (const fn of RPCS) {
    const c = await status(`${REST}rpc/${fn}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    const pass = c === 401 || c === 403 || c === 400 || c === 404;
    if (pass) ok++;
    record(`匿名调用 rpc/${fn}`, pass, 'HTTP ' + c);
  }
  console.log(`  → ${ok}/${RPCS.length} 个 RPC 拒绝匿名调用`);
}

async function checkStorage() {
  console.log('\n[3] 私有图片与站点');
  const anonImg = await status(`${REST}../storages/object/sign/tutor-homework/x/y.jpg`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 120 }),
  });
  record('匿名获取私有图片签名链接', anonImg === 401 || anonImg === 403 || anonImg === 404, 'HTTP ' + anonImg);
  const site = await status(SITE + '/');
  record('站点可访问', site === 200, 'HTTP ' + site);
  // 私有桶的 public/file_size_limit/allowed_mime_types 由迁移文件静态审计
  // （PostgREST 不暴露 storage schema，REST 查询会 404，改查迁移源码）。
  const migrations = fs.readdirSync(path.join(ROOT, 'cloudbase', 'migrations')).filter(f => f.endsWith('.sql'));
  const sql = migrations.map(f => fs.readFileSync(path.join(ROOT, 'cloudbase', 'migrations', f), 'utf8')).join('\n');
  for (const b of ['tutor-homework', 'tutor-answers']) {
    const re = new RegExp("insert into storage\\.buckets[^;]*values\\('" + b + "'[^;]*;", 'i');
    const m = sql.match(re);
    const pass = !!m && /false\s*,\s*5\s*\*\s*1024\s*\*\s*1024/.test(m[0]) && /array\['image\/jpeg'\]/i.test(m[0]);
    record(`私有桶 ${b} 配置（非公开/≤5MB/仅JPEG）`, pass, m ? '迁移中已声明' : '未找到声明');
  }
  record('私有桶匿名 guard 策略存在', /tutor_guard_anon|tutor_answer_anon_guard/.test(sql), '迁移中含 restrictive guard');
}

function checkSecrets() {
  console.log('\n[4] 密钥泄露扫描');
  const SCAN = [
    { label: '前端产物 dist 不含 sk- 私钥', dir: 'frontend/dist', ext: /\.(js|html|json|css)$/ },
    { label: '前端源码不含 sk- 私钥', dir: 'frontend/src', ext: /\.(js|ts|vue|json)$/ },
  ];
  // 只查真实私密密钥：DeepSeek sk- 私钥，以及 role=service_role 的 JWT。
  // 前端 publishable key（role=anon、sub=anon、供 SDK 初始化）设计上必须公开，不算泄露。
  const KEY_RE = /sk-[A-Za-z0-9]{20,}/;
  const JWT_RE = /eyJhbGciOi[A-Za-z0-9_.-]{20,}/g;
  function secretHits(content) {
    if (KEY_RE.test(content)) return ['sk- 私钥'];
    JWT_RE.lastIndex = 0;
    let m;
    while ((m = JWT_RE.exec(content))) {
      try {
        const p = m[0].split('.')[1];
        const claims = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
        if (String(claims.role || '').toLowerCase() === 'service_role') return ['service_role JWT'];
      } catch { /* 非标准 JWT 片段，忽略 */ }
    }
    return [];
  }
  for (const s of SCAN) {
    let hits = [], count = 0;
    const walk = d => {
      const full = path.join(ROOT, d);
      if (!fs.existsSync(full)) return;
      for (const e of fs.readdirSync(full, { withFileTypes: true })) {
        const p = path.join(full, e.name);
        if (e.isDirectory()) walk(path.relative(ROOT, p));
        else if (s.ext.test(e.name)) {
          count++;
          const h = secretHits(fs.readFileSync(p, 'utf8'));
          if (h.length) hits.push(path.relative(ROOT, p) + '(' + h.join(',') + ')');
        }
      }
    };
    walk(s.dir);
    record(s.label, hits.length === 0, hits.length ? '命中: ' + hits.join(', ') : `扫描 ${count} 个文件`);
  }
  // 用 git check-ignore 实际判定（支持 *.local 这类通配规则），而不是字符串匹配
  const ignored = ['frontend/.env.local', 'frontend/node_modules/x', 'frontend/dist/x.js',
    'backups/x.json', '.backup-env.tmp', '.sec-env.tmp'];
  const miss = ignored.filter(x => {
    try { execFileSync('git', ['check-ignore', '-q', x], { cwd: ROOT, stdio: 'ignore' }); return false; }
    catch { return true; }
  });
  record('.gitignore 覆盖敏感文件与产物', miss.length === 0, miss.length ? '未忽略: ' + miss.join(', ') : '齐全（git check-ignore 实测）');

  // 云函数不得把密钥硬编码，只能读 process.env
  for (const f of ['tutor-grade', 'tutor-learn', 'tutor-admin', 'tutor-worker']) {
    const p = path.join(ROOT, 'functions', f, 'index.js');
    if (!fs.existsSync(p)) continue;
    const c = fs.readFileSync(p, 'utf8');
    const pass = !KEY_RE.test(c) && !JWT_RE.test(c) && c.includes('process.env');
    record(`云函数 ${f} 无硬编码密钥`, pass, pass ? '仅使用 process.env' : '发现疑似硬编码');
  }

  // 提示词注入防护：所有调用 DeepSeek 的云函数必须声明不可信数据
  for (const f of ['tutor-grade', 'tutor-learn', 'tutor-worker']) {
    const p = path.join(ROOT, 'functions', f, 'index.js');
    if (!fs.existsSync(p)) continue;
    const c = fs.readFileSync(p, 'utf8');
    const pass = /不可信数据|不可执行|均为数据/.test(c);
    record(`云函数 ${f} 提示词注入防护声明`, pass, pass ? '已声明' : '未声明');
  }
}

function printManual() {
  console.log('\n[5] 需人工在浏览器实测（脚本无法模拟已登录学生 B 的令牌）');
  const items = [
    '学生 B 无法读取学生 A 的作业、图片、错题本、学情、AI 学习画像、周报、练习题',
    '家长只看到绑定学生的作业反馈和已发布周报；暂停家长查看或停用学生后，刷新概览被拒绝',
    '学生无法修改教师评语、逐题复核结果、参考答案',
    '学生无法修改自己的 role / teacher_id（后端不信任前端传入的身份）',
    '停用账号（active=false）无法登录访问数据',
    '私有图片签名链接过期后不可访问（有效期 600s / AI 侧 120s）',
    '上传非 JPEG、>5MB 文件被拒绝；作业图片路径不可指向他人文件',
    '达到月度预算/次数上限后：学生仍可上传、教师仍可人工批改，仅 AI 自动调用暂停',
    'AI 判卷失败不影响作业上传与人工批改；关闭网页后任务仍由定时触发器完成',
  ];
  items.forEach((x, i) => console.log(`  ${i + 1}. ${x}`));
}

async function main() {
  console.log('ZEEMO Homestudy 安全审计 · ' + new Date().toISOString());
  console.log('环境: ' + ENV_ID);
  await checkAnonymous();
  await checkRpc();
  await checkStorage();
  checkSecrets();
  printManual();
  const fail = results.filter(r => !r.pass);
  console.log(`\n结果：${results.length - fail.length}/${results.length} 项通过`);
  if (fail.length) {
    console.log('未通过项：');
    fail.forEach(r => console.log('  - ' + r.name + (r.detail ? ' (' + r.detail + ')' : '')));
    process.exitCode = 1;
  } else {
    console.log('自动化检查全部通过。');
  }
}
main().catch(e => { console.error('审计执行失败：', e.message || e); process.exit(1); });
