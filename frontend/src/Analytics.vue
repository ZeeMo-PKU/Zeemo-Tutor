<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import * as echarts from 'echarts/core';
import { LineChart, BarChart, PieChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, TitleComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { updateProfile, backfill } from './learn.js';
echarts.use([LineChart, BarChart, PieChart, GridComponent, TooltipComponent, LegendComponent, TitleComponent, CanvasRenderer]);

const props = defineProps(['db', 'app', 'auth', 'teacher', 'target', 'people']);
const unwrap = r => { if (r.error) throw Error(r.error.message || JSON.stringify(r.error)); return r.data; };
const nameOf = id => (props.people || []).find(p => p.uid === id)?.display_name || id;

const stats = ref([]), statsAi = ref([]), errors = ref([]), weekly = ref([]), profile = ref(null), subs = ref([]), topWrong = ref([]);
const busy = ref(false), error = ref(''), msg = ref('');
const weeklyEl = ref(null), knowledgeEl = ref(null), errorEl = ref(null);
const charts = [];

const effStats = computed(() => stats.value.length ? stats.value : statsAi.value);
const totalPractice = computed(() => effStats.value.reduce((n, s) => n + (s.practice_count || 0), 0));
const totalCorrect = computed(() => effStats.value.reduce((n, s) => n + (s.correct_count || 0), 0));
const overallAcc = computed(() => totalPractice.value ? (totalCorrect.value / totalPractice.value * 100).toFixed(1) + '%' : '—');

function pct(a, b) { return b ? (a / b * 100).toFixed(1) + '%' : '—'; }

async function load() {
  busy.value = true; error.value = '';
  try {
    const [s, sa, e, w, p, sub, tw] = await Promise.all([
      props.db.from('tutor_knowledge_stats').select('*').eq('student_id', props.target).eq('source', 'teacher').order('practice_count', { ascending: false }),
      props.db.from('tutor_knowledge_stats').select('*').eq('student_id', props.target).eq('source', 'ai').order('practice_count', { ascending: false }),
      props.db.from('tutor_error_stats').select('*').eq('student_id', props.target).order('count', { ascending: false }),
      props.db.from('tutor_weekly_stats').select('*').eq('student_id', props.target).order('week_start', { ascending: true }),
      props.db.from('tutor_learning_profiles').select('*').eq('student_id', props.target).order('version', { ascending: false }).limit(1),
      props.db.from('tutor_submissions').select('id,title,subject,created_at').eq('student_id', props.target).order('created_at', { ascending: false }),
      props.db.from('tutor_wrong_questions').select('subject,knowledge,error_type,wrong_count').eq('student_id', props.target).neq('status', 'resolved').order('wrong_count', { ascending: false }).limit(8),
    ]);
    stats.value = unwrap(s) || []; statsAi.value = unwrap(sa) || []; errors.value = unwrap(e) || [];
    weekly.value = unwrap(w) || []; profile.value = (unwrap(p) || [])[0] || null;
    subs.value = unwrap(sub) || []; topWrong.value = unwrap(tw) || [];
    renderCharts();
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}

function renderCharts() {
  disposeCharts();
  if (weeklyEl.value) {
    const c = echarts.init(weeklyEl.value);
    charts.push(c);
    c.setOption({
      tooltip: { trigger: 'axis', valueFormatter: v => v + '%' },
      grid: { left: 40, right: 16, top: 30, bottom: 28 },
      xAxis: { type: 'category', data: weekly.value.map(w => w.week_start), boundaryGap: false },
      yAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' } },
      series: [{ type: 'line', smooth: true, areaStyle: { opacity: 0.12 }, data: weekly.value.map(w => w.practice_count ? +(w.correct_count / w.practice_count * 100).toFixed(1) : null), name: '正确率' }],
    });
  }
  if (knowledgeEl.value && effStats.value.length) {
    const top = [...effStats.value].sort((a, b) => (b.practice_count || 0) - (a.practice_count || 0)).slice(0, 12);
    const c = echarts.init(knowledgeEl.value);
    charts.push(c);
    c.setOption({
      tooltip: { trigger: 'axis' },
      grid: { left: 40, right: 16, top: 30, bottom: 90 },
      xAxis: { type: 'category', data: top.map(s => s.subject + '/' + s.knowledge), axisLabel: { rotate: 30, interval: 0, fontSize: 11 } },
      yAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' } },
      series: [{ type: 'bar', name: '正确率', data: top.map(s => s.practice_count ? +(s.correct_count / s.practice_count * 100).toFixed(1) : 0) }],
    });
  }
  if (errorEl.value && errors.value.length) {
    const c = echarts.init(errorEl.value);
    charts.push(c);
    c.setOption({
      tooltip: { trigger: 'item' },
      legend: { bottom: 0, type: 'scroll' },
      series: [{ type: 'pie', radius: ['35%', '65%'], data: errors.value.map(e => ({ name: e.error_type, value: e.count })) }],
    });
  }
}
function disposeCharts() { charts.forEach(c => c.dispose()); charts.length = 0; }

async function doProfile() {
  busy.value = true; msg.value = '';
  try { const r = await updateProfile(props.app, props.auth, props.target); msg.value = r.skipped ? r.message : '学习画像已更新（版本 ' + r.version + '）。'; await load(); }
  catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
async function doBackfill() {
  busy.value = true; msg.value = '';
  try { const r = await backfill(props.app, props.auth); msg.value = '已回填 ' + (r.students ?? 0) + ' 名学生的数据。'; await load(); }
  catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}

onMounted(load);
onBeforeUnmount(disposeCharts);
</script>

<template>
  <section class="panel">
    <div class="heading">
      <h2>{{ teacher ? nameOf(target) + ' · 学情分析' : '我的学情' }}</h2>
      <span>
        <button v-if="teacher" class="quiet" :disabled="busy" @click="doBackfill">回填历史数据</button>
        <button v-if="teacher" class="primary inline" :disabled="busy" @click="doProfile">{{ busy ? '处理中…' : '更新AI画像' }}</button>
      </span>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="msg" class="success" role="status">{{ msg }}</p>

    <div class="metrics kpi">
      <div class="panel"><small>累计作业</small><strong>{{ subs.length }}</strong></div>
      <div class="panel"><small>累计练习题</small><strong>{{ totalPractice }}</strong></div>
      <div class="panel"><small>总体正确率</small><strong>{{ overallAcc }}</strong></div>
    </div>

    <p v-if="!busy && !totalPractice && !subs.length" class="empty">暂无学情数据。学生完成作业并由老师复核后，这里会自动生成分析。</p>
    <template v-else>
      <div class="chart-block"><h3>每周正确率</h3><div ref="weeklyEl" class="chart"></div></div>
      <div class="chart-block"><h3>知识点正确率（教师确认{{ stats.length ? '' : '，暂无则回退AI初判' }}）</h3><div ref="knowledgeEl" class="chart"></div></div>
      <div class="chart-block"><h3>错误类型分布</h3><div ref="errorEl" class="chart"></div></div>

      <div class="chart-block" v-if="topWrong.length">
        <h3>高频错题</h3>
        <article v-for="(w, i) in topWrong" :key="i" class="wrong-row">
          <b>{{ w.subject }} · {{ w.knowledge }}</b><span>{{ w.error_type }}</span><em>×{{ w.wrong_count }}</em>
        </article>
      </div>

      <div class="chart-block" v-if="profile">
        <h3>AI 综合学习画像 <small>（版本 {{ profile.version }} · {{ new Date(profile.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}）</small></h3>
        <p class="summary">{{ profile.content.summary }}</p>
        <div class="tag-list" v-if="profile.content.weak?.length"><b>薄弱知识点：</b><span v-for="k in profile.content.weak" :key="k" class="tag weak">{{ k }}</span></div>
        <div class="tag-list" v-if="profile.content.mastered?.length"><b>已掌握：</b><span v-for="k in profile.content.mastered" :key="k" class="tag ok">{{ k }}</span></div>
        <div class="tag-list" v-if="profile.content.high_freq_errors?.length"><b>高频错误：</b><span v-for="k in profile.content.high_freq_errors" :key="k" class="tag err">{{ k }}</span></div>
        <p v-if="profile.content.recent_progress"><b>近期变化：</b>{{ profile.content.recent_progress }}</p>
        <p v-if="profile.content.next_focus" class="focus"><b>下次家教重点：</b>{{ profile.content.next_focus }}</p>
        <ul v-if="profile.content.suggestions?.length"><li v-for="(s, i) in profile.content.suggestions" :key="i">{{ s }}</li></ul>
      </div>
      <p v-else-if="!busy" class="empty">尚未生成学习画像。{{ teacher ? '点击「更新AI画像」基于当前数据生成。' : '老师可为你生成。' }}</p>
    </template>
  </section>
</template>

<style scoped>
.kpi{grid-template-columns:repeat(3,1fr);margin-bottom:16px}
.chart-block{margin:20px 0}
.chart{width:100%;height:280px}
.wrong-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid #eef2f7}
.wrong-row span{color:#53677d;flex:1}.wrong-row em{font-style:normal;color:#b91c1c;font-weight:700}
.summary{white-space:pre-wrap;background:#f5f9ff;border:1px solid #e1e7ee;border-radius:10px;padding:12px}
.tag-list{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}
.tag{font-size:13px;padding:3px 12px;border-radius:20px}.weak{background:#fee2e2;color:#991b1b}.ok{background:#dcfce7;color:#166534}.err{background:#fef3c7;color:#92400e}
.focus{background:#eef6ff;border-left:3px solid #225ea0;padding:10px 12px;border-radius:6px}
ul{margin:8px 0;padding-left:20px}
.empty{color:#63758b;padding:24px 0;text-align:center}
.inline{width:auto;margin:0 0 0 8px}
</style>
