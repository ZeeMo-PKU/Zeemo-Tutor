<script setup>
import { ref, computed, onMounted } from 'vue';
import { weeklyReport } from './learn.js';
const props = defineProps(['db', 'app', 'auth', 'teacher', 'target', 'people']);
const unwrap = r => { if (r.error) throw Error(r.error.message || JSON.stringify(r.error)); return r.data; };
const nameOf = id => (props.people || []).find(p => p.uid === id)?.display_name || id;

const reports = ref([]);
const weekInput = ref('');
const busy = ref(false), error = ref(''), msg = ref('');
const expanded = ref({});
const editing = ref({});   // id -> { summary, improved, unresolved, recommend_review, next_focus }
const draft = ref({});

function fmtDate(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function monday(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return fmtDate(d);
}
function weekRange(ws) {
  const d = new Date(ws + 'T00:00:00');
  d.setDate(d.getDate() + 6);
  return ws + ' ~ ' + fmtDate(d);
}
function pct(v) { return v == null ? '—' : (v * 100).toFixed(1) + '%'; }

async function load() {
  busy.value = true; error.value = '';
  try {
    let q = props.db.from('tutor_weekly_reports').select('*').eq('student_id', props.target).order('week_start', { ascending: false }).order('version', { ascending: false });
    if (!props.teacher) q = q.eq('status', 'published');
    reports.value = unwrap(await q) || [];
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
function toggle(x) { expanded.value[x.id] = !expanded.value[x.id]; }
function startEdit(x) {
  const c = x.content || {};
  editing.value[x.id] = {
    summary: c.summary || '',
    improved: (c.improved || []).join('\n'),
    unresolved: (c.unresolved || []).join('\n'),
    recommend_review: (c.recommend_review || []).join('\n'),
    next_focus: c.next_focus || '',
  };
}
function cancelEdit(x) { delete editing.value[x.id]; }
async function saveEdit(x) {
  const e = editing.value[x.id];
  if (!e) return;
  const content = {
    summary: e.summary, improved: e.improved.split('\n').map(s => s.trim()).filter(Boolean),
    unresolved: e.unresolved.split('\n').map(s => s.trim()).filter(Boolean),
    recommend_review: e.recommend_review.split('\n').map(s => s.trim()).filter(Boolean),
    next_focus: e.next_focus,
  };
  unwrap(await props.db.from('tutor_weekly_reports').update({ content, updated_at: new Date().toISOString() }).eq('id', x.id));
  x.content = content; delete editing.value[x.id];
  msg.value = '周报已保存。';
}
async function publish(x) {
  unwrap(await props.db.from('tutor_weekly_reports').update({ status: 'published', updated_at: new Date().toISOString() }).eq('id', x.id));
  x.status = 'published'; msg.value = '周报已发布给学生。';
}
async function generate() {
  if (!weekInput.value) { error.value = '请先选择周起始日'; return; }
  busy.value = true; error.value = ''; msg.value = '';
  try {
    const ws = monday(weekInput.value);
    const r = await weeklyReport(props.app, props.auth, props.target, ws);
    msg.value = '周报已生成（版本 ' + r.version + '）。';
    weekInput.value = ws;
    await load();
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
onMounted(() => { weekInput.value = monday(new Date()); load(); });
</script>

<template>
  <section class="panel">
    <div class="heading">
      <h2>{{ teacher ? nameOf(target) + ' · 学习周报' : '我的学习报告' }}</h2>
      <button class="quiet" :disabled="busy" @click="load">刷新</button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="msg" class="success" role="status">{{ msg }}</p>

    <div v-if="teacher" class="gen-bar">
      <label>周起始日 <input type="date" v-model="weekInput"></label>
      <button class="primary inline" :disabled="busy" @click="generate">{{ busy ? '生成中…' : '生成周报' }}</button>
    </div>

    <p v-if="!busy && !reports.length" class="empty">
      {{ teacher ? '尚未生成周报。选择周起始日后点击「生成周报」，AI 会据实统计并撰写分析。' : '老师尚未发布学习周报。' }}
    </p>

    <article v-for="x in reports" :key="x.id" class="report">
      <button class="entry report-head" @click="toggle(x)">
        <span><b>{{ weekRange(x.week_start) }}</b><small>版本 {{ x.version }} · {{ new Date(x.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}</small></span>
        <span class="badge" :class="'st-' + x.status">{{ x.status === 'published' ? '已发布' : '草稿' }}</span>
      </button>
      <div v-if="expanded[x.id]" class="report-body">
        <div v-if="x.data && Object.keys(x.data).length" class="snap">
          <div class="snap-item"><small>作业数</small><strong>{{ x.data.submission_count ?? '—' }}</strong></div>
          <div class="snap-item"><small>照片数</small><strong>{{ x.data.photo_count ?? '—' }}</strong></div>
          <div class="snap-item"><small>练习题数</small><strong>{{ x.data.question_count ?? '—' }}</strong></div>
          <div class="snap-item"><small>本周正确率</small><strong>{{ pct(x.data.accuracy) }}</strong></div>
          <div class="snap-item"><small>较上周</small><strong :class="x.data.accuracy_delta > 0 ? 'up' : (x.data.accuracy_delta < 0 ? 'down' : '')">{{ x.data.accuracy_delta == null ? '—' : (x.data.accuracy_delta > 0 ? '+' : '') + (x.data.accuracy_delta * 100).toFixed(1) + '%' }}</strong></div>
          <div class="snap-item"><small>新增错题</small><strong>{{ x.data.new_wrong_count ?? '—' }}</strong></div>
        </div>
        <div v-if="x.data?.top_error_knowledge?.length" class="snap-tags"><b>高频错误知识点：</b><span v-for="k in x.data.top_error_knowledge" :key="k.knowledge" class="tag err">{{ k.knowledge }} ×{{ k.count }}</span></div>
        <div v-if="x.data?.top_error_types?.length" class="snap-tags"><b>高频错误类型：</b><span v-for="t in x.data.top_error_types" :key="t.type" class="tag weak">{{ t.type }} ×{{ t.count }}</span></div>

        <div v-if="editing[x.id]">
          <label>总体情况<textarea v-model="editing[x.id].summary" rows="3"></textarea></label>
          <label>已改善（每行一条）<textarea v-model="editing[x.id].improved" rows="2"></textarea></label>
          <label>尚未解决（每行一条）<textarea v-model="editing[x.id].unresolved" rows="2"></textarea></label>
          <label>推荐复习（每行一条）<textarea v-model="editing[x.id].recommend_review" rows="2"></textarea></label>
          <label>下次家教重点<textarea v-model="editing[x.id].next_focus" rows="2"></textarea></label>
          <div class="toolbar"><button class="primary" @click="saveEdit(x)">保存</button><button class="quiet" @click="cancelEdit(x)">取消</button></div>
        </div>
        <div v-else class="content">
          <p class="summary">{{ x.content?.summary }}</p>
          <p v-if="x.content?.improved?.length"><b>已改善：</b>{{ x.content.improved.join('；') }}</p>
          <p v-if="x.content?.unresolved?.length"><b>尚未解决：</b>{{ x.content.unresolved.join('；') }}</p>
          <p v-if="x.content?.recommend_review?.length"><b>推荐复习：</b>{{ x.content.recommend_review.join('；') }}</p>
          <p v-if="x.content?.next_focus" class="focus"><b>下次家教重点：</b>{{ x.content.next_focus }}</p>
        </div>
        <div v-if="teacher" class="toolbar">
          <button class="quiet" @click="startEdit(x)">编辑</button>
          <button v-if="x.status !== 'published'" class="primary" @click="publish(x)">发布给学生</button>
        </div>
      </div>
    </article>
  </section>
</template>

<style scoped>
.gen-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin:12px 0}.gen-bar label{display:flex;flex-direction:column;gap:4px}.gen-bar input{width:auto}
.inline{width:auto;margin:0}
.report{border:1px solid #dfe5ec;border-radius:10px;margin:10px 0;overflow:hidden}
.report-head{display:flex;justify-content:space-between;align-items:center;width:100%;background:#fff;border:none;text-align:left}
.badge{font-size:12px;padding:3px 10px;border-radius:20px}.st-published{background:#dcfce7;color:#166534}.st-draft{background:#fef3c7;color:#92400e}
.report-body{padding:12px 16px;border-top:1px solid #eef2f7}
.snap{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px;margin-bottom:10px}
.snap-item{background:#f5f9ff;border:1px solid #e1e7ee;border-radius:8px;padding:10px;text-align:center}.snap-item strong{display:block;font-size:20px}.snap-item small{color:#63758b}
.snap-item .up{color:#16a34a}.snap-item .down{color:#b91c1c}
.snap-tags{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
.tag{font-size:13px;padding:2px 10px;border-radius:20px}.err{background:#fef3c7;color:#92400e}.weak{background:#fee2e2;color:#991b1b}
.content p{white-space:pre-wrap}.summary{background:#f5f9ff;border:1px solid #e1e7ee;border-radius:8px;padding:10px}
.focus{background:#eef6ff;border-left:3px solid #225ea0;padding:10px 12px;border-radius:6px}
.toolbar{display:flex;gap:8px;margin-top:12px}.toolbar .quiet{margin:0}
label{display:block;margin:8px 0}
.empty{color:#63758b;padding:24px 0;text-align:center}
</style>
