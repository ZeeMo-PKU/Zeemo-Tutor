<template>
  <div class="stack">
    <section class="panel">
      <div class="heading">
        <h2>系统设置 · AI 任务与费用</h2>
        <button class="quiet" :disabled="busy" @click="load">刷新</button>
      </div>
      <p class="muted">AI 判卷由服务端持久化任务队列执行：提交作业即自动入列，关闭网页后仍会继续；失败会自动有限重试，配额与预算在服务端强制生效。</p>
      <div v-if="error" class="alert" role="alert">{{ error }}</div>
      <div v-if="info" class="success" role="status">{{ info }}</div>
      <div v-if="!st" class="empty">正在读取运行状态…</div>

      <template v-else>
        <!-- 套餐到期提醒 -->
        <div v-if="expire" class="notice" :class="expire.urgent ? 'notice-warn' : ''">
          <b>CloudBase 套餐到期：{{ expire.date }}</b>
          <span>剩余 {{ expire.days }} 天。请在到期前续费，避免业务中断或数据丢失；建议同时按 README 的备份流程导出一份完整数据。</span>
        </div>

        <!-- 本月用量 -->
        <h3>本月用量（{{ st.month }}）</h3>
        <div class="metrics">
          <div class="metric"><span>AI 调用次数</span><strong>{{ st.usage.calls }}</strong><small>上限 {{ st.budget.monthly_call_cap }}</small></div>
          <div class="metric"><span>估算费用</span><strong>¥{{ fmt(st.usage.est_cost_cny) }}</strong><small>预算 ¥{{ fmt(st.budget.monthly_budget_cny) }}</small></div>
          <div class="metric"><span>预算余量</span><strong>¥{{ fmt(st.usage.remaining_cny) }}</strong><small>{{ st.usage.over_budget ? '已超预算' : '正常' }}</small></div>
          <div class="metric"><span>Token 用量</span><strong>{{ fmtInt(st.usage.prompt_tokens + st.usage.completion_tokens) }}</strong><small>输入 {{ fmtInt(st.usage.prompt_tokens) }} / 输出 {{ fmtInt(st.usage.completion_tokens) }}</small></div>
        </div>
        <div v-if="st.usage.paused || st.usage.over_budget || st.usage.over_cap" class="notice notice-warn">
          自动 AI 调用已暂停或达到上限。学生仍可正常上传作业，教师仍可人工批改与复核；恢复后任务队列会自动继续处理。
        </div>
        <p class="muted tiny">费用为按 DeepSeek 官方高峰单价做的保守估算，不是账单金额，请以 DeepSeek 控制台实际账单为准。单价可在下方核对调整。</p>

        <!-- 预算配置 -->
        <h3>预算与配额</h3>
        <form class="form-grid" @submit.prevent="saveBudget">
          <label>每月费用预算（元）<input type="number" min="1" max="10000" step="0.01" v-model.number="form.monthly_budget_cny"></label>
          <label>全站每月 AI 次数上限<input type="number" min="1" max="100000" step="1" v-model.number="form.monthly_call_cap"></label>
          <label>每生每日 AI 次数上限<input type="number" min="1" max="1000" step="1" v-model.number="form.daily_student_cap"></label>
          <label class="check"><input type="checkbox" v-model="form.auto_paused"> 暂停 AI 自动调用（上传与人工批改不受影响）</label>
          <button class="primary" :disabled="busy">保存配置</button>
        </form>

        <!-- 任务队列 -->
        <h3>任务队列</h3>
        <div class="metrics">
          <div v-for="(n, k) in queueCards" :key="k" class="metric">
            <span>{{ k }}</span><strong>{{ n }}</strong>
          </div>
        </div>
        <div class="row-actions">
          <button class="quiet" :disabled="busy" @click="tick">立即处理一个任务</button>
          <span class="muted tiny">定时触发器每分钟自动运行一次；单次最多处理 1 个任务，避免超时。</span>
        </div>

        <!-- 失败任务 -->
        <h3>需要关注的任务</h3>
        <p v-if="!troubled.length" class="muted">没有失败或终止的任务。</p>
        <div v-for="t in troubled" :key="t.id" class="entry">
          <span class="entry-main">
            <span>
              <b>{{ titleOf(t.submission_id) }}</b>
              <small>{{ stateLabel(t.status) }} · 已尝试 {{ t.attempts }} 次 · {{ t.last_error || '—' }}</small>
            </span>
          </span>
          <span class="entry-actions">
            <button class="quiet" :disabled="busy" @click="retry(t)">重新排队</button>
          </span>
        </div>

        <!-- 资源用量 -->
        <h3>资源用量</h3>
        <div class="metrics">
          <div class="metric"><span>作业总数</span><strong>{{ st.storage.submissions }}</strong></div>
          <div class="metric"><span>作业照片数</span><strong>{{ st.storage.photos }}</strong></div>
          <div class="metric"><span>AI 平均耗时</span><strong>{{ fmtMs(st.runtime.avg_duration_ms) }}</strong><small>近 30 天已完成任务</small></div>
          <div class="metric"><span>AI 最长耗时</span><strong>{{ fmtMs(st.runtime.max_duration_ms) }}</strong><small>云函数超时上限 120s</small></div>
        </div>
        <p class="muted tiny">{{ st.storage.note }}。{{ st.runtime.note }}。云存储容量与云函数资源用量的精确数值请在腾讯云控制台查看。</p>
      </template>
    </section>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { opsStatus, setBudget, retryAi, tickNow } from './ops.js';

const props = defineProps(['app', 'auth', 'db']);
const busy = ref(false), error = ref(''), info = ref('');
const st = ref(null), troubled = ref([]), submissions = ref([]);
const form = reactive({
  monthly_budget_cny: 20, monthly_call_cap: 100, daily_student_cap: 5, auto_paused: false,
});
const unwrap = r => { if (r.error) throw new Error(r.error.message || JSON.stringify(r.error)); return r.data; };
const fmt = v => Number(v || 0).toFixed(2);
const fmtInt = v => Number(v || 0).toLocaleString('zh-CN');
const fmtMs = v => { const n = Number(v || 0); return n ? (n >= 1000 ? (n / 1000).toFixed(1) + 's' : n + 'ms') : '—'; };

const STATES = {
  pending: '排队中', running: '批改中', done: '已完成',
  failed: '待重试', dead: '已终止', paused: '已暂停',
};
const stateLabel = s => STATES[s] || s;
const queueCards = computed(() => {
  const out = {};
  for (const k of Object.keys(STATES)) out[stateLabel(k)] = st.value?.tasks?.[k] || 0;
  return out;
});
const titleOf = id => (submissions.value.find(s => s.id === id) || {}).title || '（作业已删除）';
const expire = computed(() => {
  const raw = st.value?.budget?.plan_expires_at;
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const days = Math.ceil((d.getTime() - Date.now()) / 86400000);
  return { date: d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }), days, urgent: days <= 30 };
});

async function run(fn) {
  if (busy.value) return;
  busy.value = true; error.value = ''; info.value = '';
  try { await fn(); } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
function syncForm() {
  const b = st.value?.budget; if (!b) return;
  form.monthly_budget_cny = Number(b.monthly_budget_cny);
  form.monthly_call_cap = Number(b.monthly_call_cap);
  form.daily_student_cap = Number(b.daily_student_cap);
  form.auto_paused = !!b.auto_paused;
}
async function load() {
  await run(async () => {
    st.value = await opsStatus(props.app, props.auth);
    syncForm();
    const [ts, ss] = await Promise.all([
      unwrap(await props.db.from('tutor_ai_tasks').select('id,submission_id,status,attempts,last_error,next_run_at')
        .in('status', ['failed', 'dead', 'paused']).order('updated_at', { ascending: false }).limit(50)),
      unwrap(await props.db.from('tutor_submissions').select('id,title').limit(200)),
    ]);
    troubled.value = ts || [];
    submissions.value = ss || [];
  });
}
async function saveBudget() {
  await run(async () => {
    st.value = await setBudget(props.app, props.auth, { ...form });
    syncForm();
    info.value = '配置已保存，立即生效。';
  });
}
async function tick() {
  await run(async () => {
    const r = await tickNow(props.app, props.auth);
    info.value = r.processed
      ? (r.failed ? '任务处理失败，已按重试策略排队，稍后自动重试。' : '已处理 1 个任务，AI 初判完成。')
      : ('队列暂无可处理任务' + (r.reason ? '（' + r.reason + '）' : '') + '。');
    await load();
  });
}
async function retry(t) {
  await run(async () => {
    const ok = await retryAi(props.app, props.auth, t.submission_id);
    info.value = ok ? '已重新排队，稍后自动处理。' : '该任务当前状态不允许重试（可能已完成或正在处理）。';
    await load();
  });
}
onMounted(load);
</script>

<style scoped>
.stack { display: flex; flex-direction: column; gap: 16px; }
.muted { color: var(--ink-3, #64748b); font-size: 13px; line-height: 1.6; }
.tiny { font-size: 12px; }
h3 { margin: 24px 0 12px; font-size: 15px; font-weight: 650; color: var(--ink-1, #1a3a5c); }
.notice { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; margin: 14px 0; border-radius: 10px; background: #eef4fb; border: 1px solid #d6e4f2; font-size: 13px; line-height: 1.6; }
.notice-warn { background: #fff6e8; border-color: #f5d9a8; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px 16px; align-items: end; }
.form-grid .check { grid-column: 1 / -1; }
.row-actions { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-top: 12px; }
@media (max-width: 640px) { .metrics { grid-template-columns: repeat(2, 1fr); } }
</style>
