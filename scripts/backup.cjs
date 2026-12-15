#!/usr/bin/env node
'use strict';
// ============================================================
// ZEEMO Homestudy · 全量业务数据备份（零额外云资源）
//   - 通过 service_role 从 CloudBase PostgreSQL REST 导出全部业务表为 JSON
//   - 生成图片清单（image_paths，含私有桶位置），供单独归档云存储
//   - 生成 manifest.json：时间、每张表行数、环境 ID、套餐到期日
//   - 不做任何写操作、不删除任何数据；可安全重复运行
//
// 在本地安全环境设置 TUTOR_ENV_ID 和 CLOUDBASE_API_KEY 后运行 node scripts/backup.cjs。
//   恢复流程见 DEPLOYMENT.md「数据备份与恢复」章节。
// ============================================================
const fs = require('fs');
const path = require('path');

const ENV_ID = process.env.TUTOR_ENV_ID;
if (!/^[a-z0-9][a-z0-9-]{1,99}$/i.test(ENV_ID || '')) throw Error('请设置 TUTOR_ENV_ID');
const BASE = `https://${ENV_ID}.api.tcloudbasegateway.com`;
const REST = BASE + '/v1/rdb/rest/';
const KEY = process.env.CLOUDBASE_API_KEY;

// 全部业务表（与 cloudbase/migrations 一致，按依赖顺序排列，便于恢复）
const TABLES = [
  'tutor_profiles',
  'tutor_submissions',
  'tutor_reviews',
  'tutor_answer_keys',
  'tutor_ai_reviews',
  'tutor_ai_usage',
  'tutor_annotations',
  'tutor_question_reviews',
  'tutor_knowledge_points',
  'tutor_wrong_questions',
  'tutor_knowledge_stats',
  'tutor_error_stats',
  'tutor_weekly_stats',
  'tutor_learning_profiles',
  'tutor_weekly_reports',
  'tutor_lesson_plans',
  'tutor_practice_questions',
  'tutor_ai_budget',
  'tutor_ai_tasks',
  'tutor_answer_files', 'tutor_paper_keys', 'tutor_assignments', 'tutor_submission_mail',
];
const PAGE = 1000;

async function fetchPage(table, offset) {
  const url = `${REST}${table}?select=*&order=id.asc&limit=${PAGE}&offset=${offset}`;
  // 复合主键表没有 id 列，按 created_at 排序兜底
  const candidates = [
    url,
    `${REST}${table}?select=*&limit=${PAGE}&offset=${offset}`,
  ];
  let lastErr;
  for (const u of candidates) {
    try {
      const r = await fetch(u, {
        headers: { Authorization: 'Bearer ' + KEY, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(20000), redirect: 'error',
      });
      if (!r.ok) { lastErr = new Error('HTTP ' + r.status); continue; }
      return r.status === 204 ? [] : await r.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('读取失败');
}

async function dumpTable(table) {
  let all = [], offset = 0;
  for (let i = 0; i < 200; i++) { // 上限 20 万行/表，防失控
    const rows = await fetchPage(table, offset);
    if (!Array.isArray(rows)) throw new Error('返回格式异常: ' + table);
    all = all.concat(rows);
    if (rows.length < PAGE) break;
    offset += PAGE;
  }
  return all;
}

function imageManifest(submissions, answerKeys) {
  const out = [];
  for (const s of submissions) {
    for (const p of (s.image_paths || [])) out.push({ bucket: 'tutor-homework', path: p, submission_id: s.id });
  }
  for (const k of answerKeys) {
    for (const p of (k.image_paths || [])) out.push({ bucket: 'tutor-answers', path: p, submission_id: k.submission_id });
  }
  return out;
}

async function main() {
  if (!KEY) {
    console.error('请在本地安全环境设置 CLOUDBASE_API_KEY。');
    process.exit(1);
  }
  // 目录名用北京时间，便于按本地日期归档（Asia/Shanghai = UTC+8，无夏令时）
  const bj = new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('Z', '+08-00');
  const stamp = bj.replace(/[:.]/g, '-');
  const root = path.resolve(__dirname, '..', 'backups', stamp);
  fs.mkdirSync(root, { recursive: true });

  const manifest = {
    generated_at: new Date().toISOString(),
    generated_at_beijing: new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('Z', '+08:00'),
    env_id: ENV_ID,
    plan_expires_at: null,
    note: 'CloudBase 套餐到期前请务必续费并另行归档本备份；恢复流程见 DEPLOYMENT.md。',
    tables: {},
  };
  let total = 0;
  const data = {};
  for (const t of TABLES) {
    try {
      const rows = await dumpTable(t);
      data[t] = rows;
      if (t === 'tutor_ai_budget') manifest.plan_expires_at = rows[0]?.plan_expires_at ?? null;
      fs.writeFileSync(path.join(root, t + '.json'), JSON.stringify(rows, null, 2), 'utf8');
      manifest.tables[t] = rows.length;
      total += rows.length;
      console.log(`  ${t.padEnd(30)} ${String(rows.length).padStart(6)} 行`);
    } catch (e) {
      manifest.tables[t] = 'ERROR: ' + String(e.message || e);
      console.error(`  ${t.padEnd(30)} 失败: ${e.message || e}`);
    }
  }
  // 图片清单（不下载图片本体；私有桶图片需单独从控制台导出或按清单逐个取签名链接）
  const images = imageManifest(data.tutor_submissions || [], data.tutor_answer_keys || []);
  for (const paper of data.tutor_paper_keys || []) {
    images.push({ bucket: 'tutor-papers', path: paper.paper_path });
    for (const path of paper.image_paths || []) images.push({ bucket: 'tutor-answers', path });
  }
  fs.writeFileSync(path.join(root, 'images-manifest.json'), JSON.stringify(images, null, 2), 'utf8');
  manifest.image_objects = images.length;
  manifest.total_rows = total;
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  console.log('\n备份完成：' + root);
  console.log('业务数据行数：' + total + '，图片对象：' + images.length + '（清单见 images-manifest.json）');
  console.log('提示：图片本体位于私有云存储桶，未包含在 JSON 备份中；恢复时请另行归档。');
}

main().catch(e => { console.error('备份失败：', e.message || e); process.exit(1); });
