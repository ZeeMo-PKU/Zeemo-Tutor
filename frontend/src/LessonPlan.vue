<script setup>
import { ref, onMounted } from 'vue';
import { lessonPlan } from './learn.js';
const props = defineProps(['db', 'app', 'auth', 'teacher', 'target', 'people']);
const unwrap = r => { if (r.error) throw Error(r.error.message || JSON.stringify(r.error)); return r.data; };
const nameOf = id => (props.people || []).find(p => p.uid === id)?.display_name || id;

const plans = ref([]);
const title = ref('');
const busy = ref(false), error = ref(''), msg = ref('');
const expanded = ref({});
const editing = ref({});

async function load() {
  busy.value = true; error.value = '';
  try {
    let q = props.db.from('tutor_lesson_plans').select('*').eq('student_id', props.target).order('updated_at', { ascending: false });
    if (!props.teacher) q = q.eq('status', 'published');
    plans.value = unwrap(await q) || [];
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
function toggle(x) { expanded.value[x.id] = !expanded.value[x.id]; }
function startEdit(x) {
  const c = x.content || {};
  editing.value[x.id] = {
    goal: c.goal || '', focus: (c.focus || []).join('\n'), review_wrong: (c.review_wrong || []).join('\n'),
    plan: c.plan || '', exercises: (c.exercises || []).join('\n'), homework: c.homework || '',
  };
}
async function saveEdit(x) {
  const e = editing.value[x.id]; if (!e) return;
  const content = {
    goal: e.goal, focus: e.focus.split('\n').map(s => s.trim()).filter(Boolean),
    review_wrong: e.review_wrong.split('\n').map(s => s.trim()).filter(Boolean),
    plan: e.plan, exercises: e.exercises.split('\n').map(s => s.trim()).filter(Boolean), homework: e.homework,
  };
  unwrap(await props.db.from('tutor_lesson_plans').update({ content, title: x.title, updated_at: new Date().toISOString() }).eq('id', x.id));
  x.content = content; delete editing.value[x.id]; msg.value = '备课方案已保存。';
}
async function publish(x) {
  unwrap(await props.db.from('tutor_lesson_plans').update({ status: 'published', updated_at: new Date().toISOString() }).eq('id', x.id));
  x.status = 'published'; msg.value = '备课方案已发布给学生。';
}
async function generate() {
  busy.value = true; error.value = ''; msg.value = '';
  try {
    await lessonPlan(props.app, props.auth, props.target, title.value.trim());
    msg.value = '备课方案已生成。';
    title.value = '';
    await load();
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
onMounted(load);
</script>

<template>
  <section class="panel">
    <div class="heading">
      <h2>{{ teacher ? nameOf(target) + ' · AI 辅助备课' : '我的学习计划' }}</h2>
      <button class="quiet" :disabled="busy" @click="load">刷新</button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="msg" class="success" role="status">{{ msg }}</p>

    <div v-if="teacher" class="gen-bar">
      <input v-model="title" maxlength="80" placeholder="课程标题（可选），如：欧姆定律专题复习">
      <button class="primary inline" :disabled="busy" @click="generate">{{ busy ? '生成中…' : 'AI 生成备课方案' }}</button>
    </div>

    <p v-if="!busy && !plans.length" class="empty">
      {{ teacher ? '尚未生成备课方案。点击「AI 生成备课方案」，基于学生画像、错题与统计自动备课。' : '老师尚未发布学习计划。' }}
    </p>

    <article v-for="x in plans" :key="x.id" class="plan">
      <button class="entry plan-head" @click="toggle(x)">
        <span><b>{{ x.title || '备课方案' }}</b><small>{{ new Date(x.updated_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}</small></span>
        <span class="badge" :class="'st-' + x.status">{{ x.status === 'published' ? '已发布' : '草稿' }}</span>
      </button>
      <div v-if="expanded[x.id]" class="plan-body">
        <div v-if="editing[x.id]">
          <label>教学目标<textarea v-model="editing[x.id].goal" rows="2"></textarea></label>
          <label>重点讲解知识点（每行一条）<textarea v-model="editing[x.id].focus" rows="2"></textarea></label>
          <label>建议复习错题（每行一条）<textarea v-model="editing[x.id].review_wrong" rows="2"></textarea></label>
          <label>教学安排<textarea v-model="editing[x.id].plan" rows="4"></textarea></label>
          <label>课堂练习题（每行一条）<textarea v-model="editing[x.id].exercises" rows="3"></textarea></label>
          <label>课后作业建议<textarea v-model="editing[x.id].homework" rows="2"></textarea></label>
          <div class="toolbar"><button class="primary" @click="saveEdit(x)">保存</button></div>
        </div>
        <div v-else class="content">
          <p v-if="x.content?.goal"><b>教学目标：</b>{{ x.content.goal }}</p>
          <div v-if="x.content?.focus?.length" class="block"><b>重点讲解：</b><span v-for="k in x.content.focus" :key="k" class="tag ok">{{ k }}</span></div>
          <div v-if="x.content?.review_wrong?.length" class="block"><b>建议复习错题：</b><span v-for="k in x.content.review_wrong" :key="k" class="tag weak">{{ k }}</span></div>
          <p v-if="x.content?.plan" class="block"><b>教学安排：</b>{{ x.content.plan }}</p>
          <div v-if="x.content?.exercises?.length" class="block"><b>课堂练习：</b><ol><li v-for="e in x.content.exercises" :key="e">{{ e }}</li></ol></div>
          <p v-if="x.content?.homework"><b>课后作业：</b>{{ x.content.homework }}</p>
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
.gen-bar{display:flex;gap:10px;margin:12px 0}.gen-bar input{flex:1}
.inline{width:auto;margin:0}
.plan{border:1px solid #dfe5ec;border-radius:10px;margin:10px 0;overflow:hidden}
.plan-head{display:flex;justify-content:space-between;align-items:center;width:100%;background:#fff;border:none;text-align:left}
.badge{font-size:12px;padding:3px 10px;border-radius:20px}.st-published{background:#dcfce7;color:#166534}.st-draft{background:#fef3c7;color:#92400e}
.plan-body{padding:12px 16px;border-top:1px solid #eef2f7}
.content p,.block{white-space:pre-wrap;margin:8px 0}.block{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline}
.tag{font-size:13px;padding:2px 10px;border-radius:20px}.ok{background:#dcfce7;color:#166534}.weak{background:#fee2e2;color:#991b1b}
ol{margin:4px 0;padding-left:20px;width:100%}
.toolbar{display:flex;gap:8px;margin-top:12px}.toolbar .quiet{margin:0}
label{display:block;margin:8px 0}
.empty{color:#63758b;padding:24px 0;text-align:center}
</style>
