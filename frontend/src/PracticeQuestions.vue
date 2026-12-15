<script setup>
import { ref, computed, onMounted } from 'vue';
import { generatePractice } from './learn.js';
const props = defineProps(['db', 'app', 'auth', 'teacher', 'target', 'uid', 'people']);
const unwrap = r => { if (r.error) throw Error(r.error.message || JSON.stringify(r.error)); return r.data; };
const nameOf = id => (props.people || []).find(p => p.uid === id)?.display_name || id;

const list = ref([]);
const wrongs = ref([]);
const mode = ref('wrong');   // 'wrong' | 'knowledge'
const selWrong = ref('');
const nSubject = ref('物理'), nKnowledge = ref(''), nDifficulty = ref('中等'), nCount = ref(2);
const fStatus = ref('');
const busy = ref(false), error = ref(''), msg = ref('');
const expanded = ref({});
const answers = ref({});
const SUBJECTS = ['数学', '物理', '化学', '英语', '语文', '其他'];
const DIFFS = ['简单', '中等', '较难'];
const statusLabel = { draft: '草稿(待布置)', assigned: '待做', submitted: '待复核', reviewed: '已复核' };
const judgmentLabel = { correct: '正确', incorrect: '错误', partial: '部分对', uncertain: '不确定' };

async function load() {
  busy.value = true; error.value = '';
  try {
    let q = props.db.from('tutor_practice_questions').select('*').eq('student_id', props.target).order('created_at', { ascending: false });
    if (!props.teacher) q = q.neq('status', 'draft');
    list.value = unwrap(await q) || [];
    if (props.teacher) wrongs.value = unwrap(await props.db.from('tutor_wrong_questions').select('id,subject,knowledge,error_type,question_text').eq('student_id', props.target).neq('status', 'resolved')) || [];
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
const visible = computed(() => list.value.filter(x => !fStatus.value || x.status === fStatus.value));
function toggle(x) { expanded.value[x.id] = !expanded.value[x.id]; }

async function generate() {
  busy.value = true; error.value = ''; msg.value = '';
  try {
    let params = { student_id: props.target, count: nCount.value, difficulty: nDifficulty.value };
    if (mode.value === 'wrong') {
      if (!selWrong.value) throw Error('请选择一道错题');
      params.source_wrong_id = selWrong.value;
    } else {
      if (!nKnowledge.value.trim()) throw Error('请输入知识点');
      params.subject = nSubject.value; params.knowledge = nKnowledge.value.trim();
    }
    const r = await generatePractice(props.app, props.auth, params);
    msg.value = '已生成 ' + r.inserted + ' 道练习题（草稿）。';
    await load();
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
async function assign(x) {
  unwrap(await props.db.from('tutor_practice_questions').update({ status: 'assigned' }).eq('id', x.id));
  x.status = 'assigned'; msg.value = '已布置给学生。';
}
async function submit(x) {
  const ans = (answers.value[x.id] || '').trim();
  if (!ans) { error.value = '请先填写答案再提交'; return; }
  busy.value = true; error.value = '';
  try {
    const r = await props.db.rpc('tutor_submit_practice', { p_id: x.id, answer: ans });
    if (r.error) throw Error(r.error.message || '提交失败');
    x.status = 'submitted'; x.student_answer = ans; msg.value = '答案已提交，等待老师复核。';
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
async function review(x, judgment) {
  unwrap(await props.db.from('tutor_practice_questions').update({ judgment, status: 'reviewed', reviewed_at: new Date().toISOString() }).eq('id', x.id));
  x.judgment = judgment; x.status = 'reviewed'; msg.value = '已复核。';
}
onMounted(load);
</script>

<template>
  <section class="panel">
    <div class="heading">
      <h2>{{ teacher ? nameOf(target) + ' · 举一反三' : '我的练习' }}</h2>
      <button class="quiet" :disabled="busy" @click="load">刷新</button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="msg" class="success" role="status">{{ msg }}</p>

    <div v-if="teacher" class="gen-bar">
      <label class="seg">
        <button type="button" :class="['quiet', mode === 'wrong' && 'on']" @click="mode = 'wrong'">针对错题</button>
        <button type="button" :class="['quiet', mode === 'knowledge' && 'on']" @click="mode = 'knowledge'">按知识点</button>
      </label>
      <template v-if="mode === 'wrong'">
        <select v-model="selWrong"><option value="">选择一道错题…</option><option v-for="w in wrongs" :key="w.id" :value="w.id">{{ w.subject }} · {{ w.knowledge }} · {{ w.error_type }}</option></select>
      </template>
      <template v-else>
        <select v-model="nSubject"><option v-for="s in SUBJECTS" :key="s">{{ s }}</option></select>
        <input v-model="nKnowledge" maxlength="60" placeholder="知识点，如：欧姆定律">
      </template>
      <select v-model="nDifficulty"><option v-for="d in DIFFS" :key="d">{{ d }}</option></select>
      <label class="cnt">数量<select v-model.number="nCount"><option v-for="n in [1,2,3,4,5]" :key="n" :value="n">{{ n }}</option></select></label>
      <button class="primary inline" :disabled="busy" @click="generate">{{ busy ? '生成中…' : '生成练习题' }}</button>
    </div>

    <label v-if="teacher">按状态筛选 <select v-model="fStatus"><option value="">全部</option><option v-for="(v, k) in statusLabel" :key="k" :value="k">{{ v }}</option></select></label>

    <p v-if="!busy && !visible.length" class="empty">
      {{ teacher ? '尚未生成练习题。可针对错题或知识点生成举一反三练习。' : '老师尚未布置练习。' }}
    </p>

    <article v-for="x in visible" :key="x.id" class="pq">
      <button class="entry pq-head" @click="toggle(x)">
        <span><b>{{ x.subject }} · {{ x.knowledge }}</b><small>{{ x.difficulty }} · {{ statusLabel[x.status] }}</small></span>
        <span class="badge" :class="'st-' + x.status">{{ statusLabel[x.status] }}</span>
      </button>
      <div v-if="expanded[x.id]" class="pq-body">
        <p class="qtext">{{ x.question_text }}</p>
        <div v-if="x.status === 'assigned' && !teacher" class="answer-box">
          <textarea v-model="answers[x.id]" rows="3" placeholder="写下你的答案…"></textarea>
          <button class="primary" :disabled="busy" @click="submit(x)">提交答案</button>
        </div>
        <div v-else>
          <p v-if="x.student_answer"><b>学生答案：</b>{{ x.student_answer }}</p>
          <p v-if="x.answer"><b>参考答案：</b>{{ x.answer }}</p>
          <p v-if="x.explanation"><b>解析：</b>{{ x.explanation }}</p>
          <p v-if="x.status === 'reviewed'" class="judge" :class="'j-' + x.judgment"><b>判定：</b>{{ judgmentLabel[x.judgment] || x.judgment }}</p>
        </div>
        <div v-if="teacher" class="toolbar">
          <button v-if="x.status === 'draft'" class="primary" @click="assign(x)">布置给学生</button>
          <template v-if="x.status === 'submitted'">
            <button class="quiet" @click="review(x, 'correct')">判对</button>
            <button class="quiet" @click="review(x, 'partial')">部分对</button>
            <button class="quiet" @click="review(x, 'incorrect')">判错</button>
            <button class="quiet" @click="review(x, 'uncertain')">不确定</button>
          </template>
        </div>
      </div>
    </article>
  </section>
</template>

<style scoped>
.gen-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}.gen-bar select,.gen-bar input{width:auto;min-width:130px}.gen-bar input{flex:1;min-width:160px}
.cnt{display:flex;align-items:center;gap:6px}.cnt select{min-width:60px}
.seg{display:flex;gap:0}.seg button{margin:0;border-radius:0}.seg button:first-child{border-radius:8px 0 0 8px}.seg .on{background:#e0e7ff;color:#3730a3}
.inline{width:auto;margin:0}
.pq{border:1px solid #dfe5ec;border-radius:10px;margin:10px 0;overflow:hidden}
.pq-head{display:flex;justify-content:space-between;align-items:center;width:100%;background:#fff;border:none;text-align:left}
.badge{font-size:12px;padding:3px 10px;border-radius:20px}
.st-draft{background:#fef3c7;color:#92400e}.st-assigned{background:#e0e7ff;color:#3730a3}.st-submitted{background:#fee2e2;color:#991b1b}.st-reviewed{background:#dcfce7;color:#166534}
.pq-body{padding:12px 16px;border-top:1px solid #eef2f7}
.qtext{white-space:pre-wrap;font-weight:600;margin:0 0 10px}
.pq-body p{white-space:pre-wrap;margin:6px 0}
.answer-box textarea{width:100%;margin-bottom:8px}
.judge{display:inline-block;padding:4px 12px;border-radius:8px}.j-correct{background:#dcfce7;color:#166534}.j-incorrect{background:#fee2e2;color:#991b1b}.j-partial{background:#fef3c7;color:#92400e}.j-uncertain{background:#e5e7eb;color:#6b7280}
.toolbar{display:flex;gap:8px;margin-top:12px}.toolbar .quiet{margin:0}
.empty{color:#63758b;padding:24px 0;text-align:center}
</style>
