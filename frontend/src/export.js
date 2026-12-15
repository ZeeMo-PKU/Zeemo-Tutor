// 导出工具：Excel 成绩统计表 + 错题练习册（打印视图导出 PDF）
const unwrap = r => { if (r.error) throw Error(r.error.message || JSON.stringify(r.error)); return r.data; };

// 导出作业成绩统计表（.xlsx）。教师导出全部学生，学生导出自己。
export async function exportGrades(db, teacher, target) {
  const XLSX = await import('xlsx');   // 懒加载，避免 xlsx 进入主包
  let q = db.from('tutor_submissions').select('id,student_id,title,subject,note,image_paths,created_at').order('created_at', { ascending: false });
  if (!teacher) q = q.eq('student_id', target);
  const subs = unwrap(await q) || [];
  const reviews = unwrap(await db.from('tutor_reviews').select('*')) || [];
  const profiles = unwrap(await db.from('tutor_profiles').select('uid,display_name')) || [];
  const nameOf = id => (profiles.find(p => p.uid === id) || {}).display_name || id;
  const reviewMap = Object.fromEntries(reviews.map(r => [r.submission_id, r]));

  const rows = subs.map(s => {
    const r = reviewMap[s.id];
    const score = r?.score ?? null, max = r?.max_score ?? null;
    return {
      '学生': nameOf(s.student_id),
      '作业标题': s.title,
      '科目': s.subject,
      '提交时间': new Date(s.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
      '照片数': s.image_paths.length,
      '得分': score ?? '',
      '满分': max ?? '',
      '得分率': (score != null && max) ? (score / max * 100).toFixed(1) + '%' : '',
      '评语': r?.comment || '',
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [{ wch: 10 }, { wch: 20 }, { wch: 6 }, { wch: 20 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 10 }, { wch: 40 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '成绩统计');
  XLSX.writeFile(wb, `作业成绩统计_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// 导出错题练习册（打印视图 → 浏览器另存为 PDF）。withAnswers 控制是否含答案与解析。
export function exportWrongBook(rows, { withAnswers, studentName }) {
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const items = rows.map((x, i) => `
    <div class="q">
      <div class="q-head">${i + 1}. ${esc(x.subject)} · ${esc(x.knowledge)} <span class="err">${esc(x.error_type)}</span></div>
      <div class="q-body">${esc(x.question_text || '（无题干）')}</div>
      ${withAnswers ? `
        <div class="a"><b>学生答案：</b>${esc(x.student_answer || '（未作答）')}</div>
        <div class="a"><b>正确答案：</b>${esc(x.correct_answer || '（无）')}</div>
        ${x.explanation ? `<div class="a"><b>解析：</b>${esc(x.explanation)}</div>` : ''}
      ` : `<div class="blank"></div>`}
    </div>`).join('');
  const title = (studentName ? studentName + ' · ' : '') + '错题练习册';
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>
    body{font-family:-apple-system,'Segoe UI','Microsoft YaHei',sans-serif;margin:32px;color:#111;font-size:14px;line-height:1.7}
    h1{font-size:20px;margin:0 0 4px}.meta{color:#666;font-size:12px;margin-bottom:20px}
    .q{border:1px solid #ccc;border-radius:8px;padding:14px;margin:12px 0;page-break-inside:avoid}
    .q-head{font-weight:700;margin-bottom:6px}.q-head .err{color:#b91c1c;font-weight:400;margin-left:8px}
    .q-body{white-space:pre-wrap}.a{margin-top:6px;color:#333}
    .blank{height:120px;border-top:1px dashed #bbb;margin-top:12px}
    @media print{body{margin:0}.q{border-color:#999}}
  </style></head><body><h1>${esc(title)}</h1>
  <div class="meta">${withAnswers ? '教师版（含答案与解析）' : '学生练习版（不含答案）'} · 共 ${rows.length} 题 · 生成于 ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</div>
  ${items}</body></html>`;
  const w = window.open('', '_blank');
  if (!w) throw Error('浏览器拦截了弹窗，请允许弹窗后重试');
  w.document.write(html);
  w.document.close();
  setTimeout(() => w.print(), 300);
}
