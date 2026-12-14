<script setup>
import {ref,onMounted,onUnmounted,computed} from 'vue';
import {requestAi} from './ops.js';
import {summarizeAiScore} from './grading-score.mjs';
const props=defineProps(['app','auth','db','row','task','teacher','photos']);
const emit=defineEmits(['changed']);
const status=ref(null),strokes=ref({}),savedStrokes=ref({}),questions=ref([]),final=ref(false),busy=ref(false),msg=ref(''),bad=ref(false),page=ref(0),tool=ref('pen'),drawing=ref(null),overlay=ref(null),redo=ref([]);
const labels={correct:'正确',incorrect:'错误',partial:'部分正确',uncertain:'待确认'};
const unwrap=r=>{if(r.error)throw Error(r.error.message||JSON.stringify(r.error));return r.data};
const list=async table=>unwrap(await props.db.from(table).select('*').eq('submission_id',props.row.id))||[];
const copy=v=>JSON.parse(JSON.stringify(v));
async function run(fn){if(busy.value)return;busy.value=true;msg.value='';bad.value=false;try{await fn()}catch(e){bad.value=true;msg.value=e.message||String(e)}finally{busy.value=false}}
const observedTask = ref(null);
const aiTask = computed(() => observedTask.value ?? props.task);
let pollTimer;
let closed = false;
const gradingState = computed(() => {
  const task = aiTask.value?.status;
  const state = status.value?.status;
  if (state === 'done') return '已完成';
  const states = { pending: '排队中', running: '批改中', done: '已完成', failed: '待重试', dead: '已终止', paused: '已暂停' };
  return states[task || state] || (props.row.ai_consent ? '尚未批改' : '');
});
const canRetryAi = computed(() => props.teacher && props.row.ai_consent &&
  status.value?.status !== 'done' && (status.value?.attempts ?? 0) < 2 &&
  (aiTask.value?.status === 'failed' || (!aiTask.value && !status.value)));
const displayedSolutions = computed(() => final.value ? questions.value : status.value?.result?.questions ?? []);
const aiScore = computed(() => summarizeAiScore(status.value?.result?.questions ?? []));
const loadedPhoto = ref(null);
const failedPhoto = ref(null);
const currentPhoto = computed(() => props.photos[page.value]);
const photoReady = computed(() => Boolean(currentPhoto.value && loadedPhoto.value === currentPhoto.value));
const incorrect = computed(() => displayedSolutions.value.filter(q => q.judgment !== 'correct'));
const correct = computed(() => displayedSolutions.value.filter(q => q.judgment === 'correct'));
const markedPages = computed(() => props.photos.flatMap((url, index) =>
  savedStrokes.value[index]?.length ? [{ url, index, marks: savedStrokes.value[index] }] : []));

async function load() {
  const [a,b,c]=await Promise.all(['tutor_ai_reviews','tutor_annotations','tutor_question_reviews'].map(list));
  status.value=a[0]||null;savedStrokes.value=b[0]?.strokes||{};strokes.value=copy(savedStrokes.value);final.value=!!c[0];
  questions.value=copy(c[0]?.questions??a[0]?.result?.questions??[]);
}

async function upsert(table,fields){const exist=await list(table);const query=exist.length?props.db.from(table).update(fields).eq('submission_id',props.row.id):props.db.from(table).insert({submission_id:props.row.id,...fields});unwrap(await query)}

async function refreshGrading() {
  observedTask.value = (await list('tutor_ai_tasks'))[0] ?? null;
  await load();
  emit('changed');
}

function scheduleGradingCheck() {
  if (closed || !props.row.ai_consent || status.value?.status === 'done' ||
      ['dead', 'paused'].includes(aiTask.value?.status)) return;
  pollTimer = setTimeout(checkGrading, 10000);
}

async function checkGrading() {
  try {
    if (busy.value || document.hidden) return;
    const [task] = await list('tutor_ai_tasks');
    if (closed || busy.value) return;
    observedTask.value = task ?? null;
    if (!task || task.status === 'done') {
      const [review] = await list('tutor_ai_reviews');
      if (closed || busy.value || !review) return;
      status.value = review;
      if (!final.value && !questions.value.length) questions.value = copy(review.result?.questions ?? []);
    }
  } catch {
    // A background read can retry without changing the displayed results.
  } finally {
    scheduleGradingCheck();
  }
}

async function ai() {
  await run(async () => {
    try { await requestAi(props.app, props.auth, props.row.id); }
    finally { await refreshGrading(); }
    msg.value = 'AI判卷已加入后台队列，关闭页面也会继续。';
  });
}

function selectPhoto(index) {
  if (page.value === index) return;
  loadedPhoto.value = null;
  failedPhoto.value = null;
  drawing.value = null;
  redo.value = [];
  page.value = index;
}
function photoLoaded(event) {
  const url = event.currentTarget.getAttribute('src');
  if (url === currentPhoto.value) loadedPhoto.value = url;
}
function photoFailed(event) {
  const url = event.currentTarget.getAttribute('src');
  if (url === currentPhoto.value) failedPhoto.value = url;
}
const active=computed(()=>strokes.value[String(page.value)]||[]);
function put(v){strokes.value={...strokes.value,[String(page.value)]:v};}
function pt(e){let r=overlay.value.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]}
function begin(e){if(!props.teacher||busy.value||e.button!==0)return;e.preventDefault();const p=pt(e);redo.value=[];if(tool.value==='check'||tool.value==='cross'){put([...active.value,{type:tool.value,points:[p]}]);return}overlay.value.setPointerCapture(e.pointerId);drawing.value={type:'pen',points:[p]};}
function move(e){if(!drawing.value||drawing.value.points.length>=1500)return;drawing.value.points.push(pt(e))}
function end(){if(drawing.value){put([...active.value,drawing.value]);drawing.value=null}}
function undo(){if(active.value.length){redo.value.push(active.value.at(-1));put(active.value.slice(0,-1))}}
function redoOne(){if(redo.value.length)put([...active.value,redo.value.pop()])}
function path(s){if(s.type==='pen')return s.points.map((p,i)=>(i?'L':'M')+(p[0]*1000)+' '+(p[1]*1000)).join(' ')+(s.points.length===1?' l0.01 0':'');let [x,y]=s.points[0].map(v=>v*1000);return s.type==='check'?`M${x-20} ${y} l14 14 25 -32`:`M${x-15} ${y-15} l30 30 M${x+15} ${y-15} l-30 30`}
async function saveMarks(){await run(async()=>{const saved = copy(strokes.value);await upsert('tutor_annotations',{strokes:saved});savedStrokes.value=saved;msg.value='红笔批改已保存，学生可以查看。'})}
function add(){questions.value.push({id:crypto.randomUUID(),number:String(questions.value.length+1),image_index:page.value,question:'',student_answer:'',correct_answer:'',judgment:'uncertain',knowledge:'待分类',error_type:'',explanation:''})}
async function saveQuestions(){await run(async()=>{if(!questions.value.length||questions.value.length>100||questions.value.some(q=>!q.question.trim()))throw Error('请填写1至100道题的题干');for(const q of questions.value){const a=q.score===''||q.score==null?null:Number(q.score),b=q.max_score===''||q.max_score==null?null:Number(q.max_score);if((a===null)!==(b===null)||a!==null&&(!Number.isFinite(a)||!Number.isFinite(b)||a<0||b<=0||a>b))throw Error('请检查第'+q.number+'题得分和满分');q.score=a;q.max_score=b}await upsert('tutor_question_reviews',{questions:copy(questions.value)});final.value=true;emit('changed');msg.value='逐题人工复核已发布。'})}
onMounted(async () => {
  await run(load);
  scheduleGradingCheck();
});
onUnmounted(() => {
  closed = true;
  clearTimeout(pollTimer);
});
</script>
<template>
<div class="grade-panel">
<section class="subpanel grading-results">
  <div class="heading">
    <h2>判卷结果</h2>
    <p v-if="aiScore" class="ai-score">
      {{ aiScore.estimated ? 'AI 估分' : 'AI 得分' }} <strong>{{ aiScore.percent }}</strong> / 100
      <small v-if="aiScore.unscored">（{{ aiScore.unscored }} 题待确认）</small>
    </p>
  </div>
  <p v-if="!displayedSolutions.length" role="status">
    {{ gradingState && gradingState !== '已完成' ? gradingState : '暂无判卷结果。' }}
  </p>
  <button v-if="canRetryAi" class="quiet" :disabled="busy" @click="ai">
    {{ aiTask ? '重试批改' : '加入批改队列' }}
  </button>
  <div v-if="displayedSolutions.length" class="result-columns">
    <section>
      <h3>错题（{{ incorrect.length }}）</h3>
      <p v-if="!incorrect.length">没有错题。</p>
      <article v-for="(q, i) in incorrect" :key="q.id ?? i" class="question">
        <h4>第 {{ q.number }} 题 <small v-if="q.judgment !== 'incorrect'">{{ labels[q.judgment] }}</small></h4>
        <p><b>{{ q.judgment === 'uncertain' ? '学生答案' : '错误答案' }}：</b>{{ q.student_answer?.trim() || '未识别到作答' }}</p>
        <p><b>正确答案：</b>{{ q.correct_answer?.trim() || '待确认' }}</p>
        <p><b>解释：</b>{{ q.explanation?.trim() || '暂无解释' }}</p>
      </article>
    </section>
    <details class="correct-results">
      <summary>正确作答（{{ correct.length }}）</summary>
      <p v-if="!correct.length">暂无答对的题目。</p>
      <article v-for="(q, i) in correct" :key="q.id ?? i" class="question">
        <h4>第 {{ q.number }} 题</h4>
        <p><b>正确答案：</b>{{ q.correct_answer?.trim() || q.student_answer?.trim() || '待确认' }}</p>
        <p v-if="q.explanation?.trim()"><b>解释：</b>{{ q.explanation }}</p>
      </article>
    </details>
  </div>
</section>
<div class="heading"><h2>照片批改画板</h2><button class="quiet" :disabled="busy" @click="run(refreshGrading)">刷新批改状态</button></div>
<div class="toolbar"><button v-for="(_,i) in photos" :key="i" :class="page===i?'primary':'quiet'" :aria-pressed="page===i" @click="selectPhoto(i)">第{{i+1}}张</button></div>
<div v-if="teacher" class="toolbar"><button v-for="[k,v] in [['pen','红笔'],['check','√'],['cross','×']]" :key="k" :class="tool===k?'primary':'quiet'" @click="tool=k">{{v}}</button><button class="quiet" @click="undo">撤销</button><button class="quiet" @click="redoOne">重做</button><button class="quiet" @click="put([]);redo=[]">清空本页</button><button class="primary" :disabled="busy" @click="saveMarks">保存红笔批改</button></div>
<p v-if="currentPhoto && !photoReady" class="photo-status" role="status">
  {{ failedPhoto === currentPhoto ? '第 ' + (page + 1) + ' 张加载失败，请关闭作业详情后重新打开。' : '正在加载第 ' + (page + 1) + ' 张…' }}
</p>
<div v-if="currentPhoto" class="photo-board">
  <img :key="currentPhoto" v-show="photoReady" :src="currentPhoto" referrerpolicy="no-referrer"
    :alt="'作业原始照片第 ' + (page + 1) + ' 张'" @load="photoLoaded" @error="photoFailed">
  <svg v-if="teacher && photoReady" ref="overlay" viewBox="0 0 1000 1000" preserveAspectRatio="none" :class="{drawing:teacher}" @pointerdown="begin" @pointermove="move" @pointerup="end" @pointercancel="end"><path v-for="(s,i) in [...active,...(drawing?[drawing]:[])]" :key="i" :d="path(s)" fill="none" stroke="#dc2626" stroke-width="3" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></svg>
</div>
<details v-if="teacher" class="subpanel"><summary>人工判卷</summary><p v-if="!questions.length">暂无逐题记录。</p><article v-for="(q,i) in questions" :key="q.id" class="question"><div class="heading"><b>第{{q.number}}题 · 第{{q.image_index+1}}张</b><button v-if="teacher" class="quiet" @click="questions.splice(i,1)">移除</button></div><template v-if="teacher"><label>题号<input v-model="q.number"></label><label>题干<textarea v-model="q.question" rows="2"></textarea></label><label>学生答案<input v-model="q.student_answer"></label><label>正确答案<input v-model="q.correct_answer"></label><label>判定<select v-model="q.judgment"><option v-for="(v,k) in labels" :value="k">{{v}}</option></select></label><div class="scores"><label>单题得分<input type="number" min="0" step="any" v-model="q.score"></label><label>单题满分<input type="number" min="0.01" step="any" v-model="q.max_score"></label></div><label>知识点<input v-model="q.knowledge"></label><label>错误原因<input v-model="q.error_type"></label><label>解析<textarea v-model="q.explanation" rows="2"></textarea></label></template></article><div v-if="teacher" class="toolbar"><button class="quiet" @click="add">新增题目</button><button class="primary" :disabled="busy" @click="saveQuestions">保存人工判卷</button></div></details>
<Teleport defer to="#teacher-pen-notes">
  <div v-if="markedPages.length" class="pen-notes">
    <h3>红笔评注</h3>
    <details v-for="marked in markedPages" :key="marked.index">
      <summary>第 {{ marked.index + 1 }} 张</summary>
      <div class="photo-board">
        <img :src="marked.url" loading="lazy" referrerpolicy="no-referrer" :alt="'第 ' + (marked.index + 1) + ' 张红笔评注'">
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <path v-for="(mark, index) in marked.marks" :key="index" :d="path(mark)" fill="none"
            stroke="#dc2626" stroke-width="3" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
    </details>
  </div>
</Teleport>
<p v-if="msg" :class="bad?'alert':'success'" role="status">{{msg}}</p>
</div>
</template>
<style scoped>
.photo-status{padding:24px 12px;background:#f8fafc;text-align:center}
.grade-panel{margin:20px 0}.subpanel{border-top:1px solid #e1e7ee;padding-top:18px;margin-top:24px}.toolbar{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.toolbar button{width:auto;margin:0}.photo-board{position:relative;width:100%;line-height:0;background:#f8fafc}.photo-board img{width:100%;height:auto;max-height:none;display:block;margin:0;border:0;border-radius:0}.photo-board svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.photo-board svg.drawing{pointer-events:auto;touch-action:none;cursor:crosshair}.question{border:1px solid #dfe5ec;border-radius:10px;padding:14px;margin:10px 0}.question p{white-space:pre-wrap}.question label{margin:8px 0}.grade-panel textarea{width:100%}
.result-columns{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:18px;align-items:start}
.grading-results{border-top:0;padding-top:0}
.ai-score{margin:0;color:#315992;white-space:nowrap}
.ai-score strong{font-size:1.4em}
.correct-results,.pen-notes details{padding:12px;border:1px solid #dfe5ec;border-radius:10px}
.correct-results summary,.pen-notes summary,.grade-panel details>summary{font-weight:700;cursor:pointer}
.result-columns h3,.question h4{margin:0 0 8px}
.result-columns .question p{overflow-wrap:anywhere;margin:6px 0}
.pen-notes{margin-top:14px}
.pen-notes .photo-board{margin-top:10px}
@media(max-width:700px){.result-columns{grid-template-columns:minmax(0,1fr)}}
</style>
