<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';

const props = defineProps({ app: Object, db: Object, teacher: Boolean, people: Array, submissions: Array, refreshSubmissions: Function });
const emit = defineEmits(['submit-task', 'view-submission']);
const subjects = ['数学', '物理', '化学', '英语', '语文', '其他'];
const tasks = ref([]);
const student = ref('');
const title = ref('');
const subject = ref('物理');
const instructions = ref('');
const opens = ref('');
const due = ref('');
const now = ref(Date.now());
const busy = ref(false);
const error = ref('');
const notice = ref('');
const students = computed(() => props.people.filter(p => p.role === 'student' && p.active && !p.deleting));
const submitted = computed(() => new Map(props.submissions.filter(row => row.assignment_id)
  .map(row => [row.assignment_id, row])));
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const formatTime = value => clock.format(new Date(value));
let timer;

function status(task) {
  if (submitted.value.has(task.id)) return '已提交';
  if (now.value < Date.parse(task.opens_at)) return '未开放';
  if (now.value >= Date.parse(task.due_at)) return '已截止';
  return '待完成';
}

const visibleTasks = computed(() => [...tasks.value].sort((first, second) => {
  const rank = { 待完成: 0, 未开放: 1, 已截止: 2, 已提交: 3 };
  return rank[status(first)] - rank[status(second)] || Date.parse(first.due_at) - Date.parse(second.due_at);
}));

async function load() {
  const [{ data, error: failure }] = await Promise.all([
    props.db.from('tutor_assignments').select('*').order('due_at'),
    props.refreshSubmissions(),
  ]);
  if (failure) throw Error(failure.message);
  tasks.value = data ?? [];
}

async function run(action) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try { await action(); }
  catch (failure) { error.value = failure.message || String(failure); }
  finally { busy.value = false; }
}

function openPaper(task) {
  return run(async () => {
    const { data, error } = await props.app.storage.from('tutor-papers').createSignedUrl(task.paper_path, 600);
    const url = data?.fullSignedURL || data?.signedUrl;
    if (error || !url) throw Error('无法获取试卷，请刷新后重试。');
    window.location.assign(url);
  });
}

async function publish() {
  await run(async () => {
    if (!title.value.trim()) throw Error('请填写任务名称。');
    const deadline = new Date(due.value + '+08:00');
    const starts = opens.value ? new Date(opens.value + '+08:00') : new Date();
    if (!(deadline > starts && deadline.getTime() > Date.now())) throw Error('截止时间必须晚于开放时间和当前时间。');
    const { data, error: failure } = await props.db.from('tutor_assignments').insert({
      student_id: student.value, title: title.value.trim(), subject: subject.value,
      instructions: instructions.value.trim(), opens_at: starts.toISOString(), due_at: deadline.toISOString(),
    }).select('*');
    if (failure) throw Error(failure.message);
    tasks.value = [...(data ?? []), ...tasks.value];
    title.value = '';
    instructions.value = '';
    opens.value = '';
    due.value = '';
    notice.value = '任务已布置。';
  });
}

onMounted(() => {
  run(load);
  timer = setInterval(() => { now.value = Date.now(); }, 1000);
});
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section class="panel">
    <div class="heading">
      <h2>{{ teacher ? '布置任务' : '待完成任务' }}</h2>
      <button class="quiet" :disabled="busy" @click="run(load)">刷新</button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="notice" class="success" role="status">{{ notice }}</p>
    <form v-if="teacher" class="assignment-form" @submit.prevent="publish">
      <label>学生
        <select v-model="student" required>
          <option value="" disabled>请选择学生</option>
          <option v-for="p in students" :key="p.uid" :value="p.uid">{{ p.display_name }}</option>
        </select>
      </label>
      <label>任务名称<input v-model="title" maxlength="100" required></label>
      <label>科目<select v-model="subject"><option v-for="item in subjects" :key="item">{{ item }}</option></select></label>
      <label>任务要求<textarea v-model="instructions" rows="3" maxlength="1000"></textarea></label>
      <div class="assignment-dates">
        <label>开放时间（留空则立即开放）<input v-model="opens" type="datetime-local"></label>
        <label>截止时间<input v-model="due" type="datetime-local" required></label>
      </div>
      <p class="hint">时间按北京时间填写。</p>
      <button class="primary" :disabled="busy || !students.length">布置任务</button>
    </form>
    <h3 v-if="teacher">已布置的任务</h3>
    <p v-if="!busy && !visibleTasks.length" class="empty">{{ teacher ? '还没有布置任务。' : '老师还没有布置任务。' }}</p>
    <article v-for="task in visibleTasks" :key="task.id" class="assignment">
      <div class="heading">
        <h3>{{ task.title }}</h3>
        <span class="entry-state">{{ status(task) }}</span>
      </div>
      <p>{{ task.subject }}<template v-if="teacher"> · {{ people.find(p => p.uid === task.student_id)?.display_name }}</template></p>
      <p class="hint">{{ formatTime(task.opens_at) }} 开放 · {{ formatTime(task.due_at) }} 截止（北京时间）</p>
      <p v-if="task.instructions" class="assignment-instructions">{{ task.instructions }}</p>
      <button v-if="task.paper_path && (teacher || status(task) !== '未开放')" class="quiet" :disabled="busy" @click="openPaper(task)">打开试卷（PDF）</button>
      <button v-if="submitted.has(task.id)" class="quiet" @click="emit('view-submission', submitted.get(task.id))">查看提交</button>
      <button v-else-if="!teacher && status(task) === '待完成'" class="primary" @click="emit('submit-task', task)">去提交</button>
    </article>
  </section>
</template>

<style scoped>
.assignment-form { margin: 16px 0 24px; }
.assignment-dates { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.assignment { padding: 14px 0; border-top: 1px solid #e1e7ee; }
.assignment h3, .assignment p { margin: 0 0 8px; }
.assignment-instructions { white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 640px) { .assignment-dates { grid-template-columns: 1fr; } }
</style>
