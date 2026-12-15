<script setup>
import { ref, computed, onMounted } from 'vue';
import { exportWrongBook } from './export.js';
const props = defineProps(['db', 'app', 'teacher', 'uid', 'target', 'people']);
const unwrap = r => { if (r.error) throw Error(r.error.message || JSON.stringify(r.error)); return r.data; };
const statusLabel = { unreviewed: '未复习', reviewing: '复习中', mastered: '已掌握', resolved: '已撤销' };
const list = ref([]);
const subs = ref({});
const photos = ref({});           // questionKey -> 签名URL（懒加载）
const fSubject = ref(''), fKnowledge = ref(''), fError = ref(''), fStatus = ref('');
const showResolved = ref(false);
const busy = ref(false), error = ref('');
const expanded = ref({});
const nameOf = id => (props.people || []).find(p => p.uid === id)?.display_name || id;

async function load() {
  busy.value = true; error.value = '';
  try {
    const wq = unwrap(await props.db.from('tutor_wrong_questions').select('*').eq('student_id', props.target).order('created_at', { ascending: false })) || [];
    list.value = wq;
    const s = unwrap(await props.db.from('tutor_submissions').select('id,image_paths,title,subject,created_at').eq('student_id', props.target)) || [];
    subs.value = Object.fromEntries(s.map(x => [x.id, x]));
  } catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}

const subjects = computed(() => [...new Set(list.value.map(x => x.subject))]);
const knowledges = computed(() => [...new Set(list.value.filter(x => !fSubject.value || x.subject === fSubject.value).map(x => x.knowledge))]);
const errorTypes = computed(() => [...new Set(list.value.map(x => x.error_type))]);
const visible = computed(() => list.value.filter(x => {
  if (!showResolved.value && x.status === 'resolved') return false;
  if (fSubject.value && x.subject !== fSubject.value) return false;
  if (fKnowledge.value && x.knowledge !== fKnowledge.value) return false;
  if (fError.value && x.error_type !== fError.value) return false;
  const reviewStatus = x.status === 'pending' ? 'unreviewed' : x.status;
  if (fStatus.value && reviewStatus !== fStatus.value) return false;
  return true;
}));

async function showPhoto(x) {
  const key = x.submission_id + ':' + x.image_index;
  if (photos.value[key] || expanded.value[x.id]) return;
  const s = subs.value[x.submission_id];
  const path = s?.image_paths?.[x.image_index];
  if (!path) return;
  const d = unwrap(await props.app.storage.from('tutor-homework').createSignedUrl(path, 600));
  photos.value[key] = d.fullSignedURL || d.signedUrl;
}
async function toggle(x) {
  expanded.value[x.id] = !expanded.value[x.id];
  if (expanded.value[x.id]) await showPhoto(x);
}
async function mark(x, status) {
  unwrap(await props.db.from('tutor_wrong_questions').update({ status }).eq('id', x.id));
  x.status = status;
}
async function review(x) {
  const patch = { review_count: (x.review_count || 0) + 1, last_reviewed_at: new Date().toISOString() };
  if (x.status === 'pending' || x.status === 'mastered') patch.status = 'reviewing';
  unwrap(await props.db.from('tutor_wrong_questions').update(patch).eq('id', x.id));
  x.review_count = patch.review_count; x.last_reviewed_at = patch.last_reviewed_at;
  if (patch.status) x.status = patch.status;
}
function exportBook(withAnswers) {
  try { exportWrongBook(visible.value, { withAnswers, studentName: props.teacher ? nameOf(props.target) : '' }); }
  catch (e) { error.value = e.message || String(e); }
}
onMounted(load);
</script>

<template>
  <section class="panel">
    <div class="heading">
      <h2>{{ teacher ? nameOf(target) + ' · 错题本' : '我的错题本' }}</h2>
      <button class="quiet" :disabled="busy" @click="load">刷新</button>
      <button class="quiet" :disabled="busy || !visible.length" @click="exportBook(!!teacher)">导出练习册</button>
      <button v-if="teacher" class="quiet" :disabled="busy || !visible.length" @click="exportBook(false)">导出学生版</button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <div class="filters">
      <select v-model="fSubject"><option value="">全部学科</option><option v-for="s in subjects" :key="s" :value="s">{{ s }}</option></select>
      <select v-model="fKnowledge"><option value="">全部知识点</option><option v-for="k in knowledges" :key="k" :value="k">{{ k }}</option></select>
      <select v-model="fError"><option value="">全部错误类型</option><option v-for="e in errorTypes" :key="e" :value="e">{{ e }}</option></select>
      <select v-model="fStatus"><option value="">全部状态</option><option v-for="(v, k) in statusLabel" :key="k" :value="k">{{ v }}</option></select>
      <label class="check"><input type="checkbox" v-model="showResolved"> 显示已撤销/历史错题</label>
    </div>
    <p v-if="!busy && !visible.length" class="empty">暂无错题记录。判卷后，错题会自动归入这里。</p>
    <article v-for="x in visible" :key="x.id" class="wrong">
      <button class="entry wrong-head" @click="toggle(x)">
        <span>
          <b>{{ x.subject }} · {{ x.knowledge }}</b>
          <small>{{ x.error_type }} · 同类出现 {{ x.wrong_count }} 次 · 已复习 {{ x.review_count }} 次<template v-if="x.last_reviewed_at"> · 最近 {{ new Date(x.last_reviewed_at).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}</template></small>
        </span>
        <span v-if="statusLabel[x.status]" class="badge" :class="'st-' + x.status">{{ statusLabel[x.status] }}</span>
      </button>
      <div v-if="expanded[x.id]" class="wrong-body">
        <img v-if="photos[x.submission_id + ':' + x.image_index]" :src="photos[x.submission_id + ':' + x.image_index]" referrerpolicy="no-referrer" alt="原题" class="photo">
        <p class="qtext">{{ x.question_text || '（无题干）' }}</p>
        <p><b>学生答案：</b>{{ x.student_answer || '（未作答）' }}</p>
        <p><b>正确答案：</b>{{ x.correct_answer || '（无）' }}</p>
        <p v-if="x.explanation"><b>解析：</b>{{ x.explanation }}</p>
        <div v-if="!teacher && x.status !== 'resolved'" class="toolbar">
          <button class="primary" :disabled="busy" @click="review(x)">再复习一次</button>
          <button class="quiet" v-if="x.status !== 'mastered'" @click="mark(x, 'mastered')">标记已掌握</button>
          <button class="quiet" v-if="x.status === 'mastered'" @click="mark(x, 'reviewing')">回到复习中</button>
        </div>
      </div>
    </article>
  </section>
</template>

<style scoped>
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}.filters select{width:auto;min-width:120px}.filters .check{display:flex;align-items:center;gap:6px;font-weight:400}.filters .check input{width:auto}
.empty{color:#63758b;padding:24px 0;text-align:center}
.wrong{border:1px solid #dfe5ec;border-radius:10px;margin:10px 0;overflow:hidden}
.wrong-head{display:flex;justify-content:space-between;align-items:center;width:100%;background:#fff;border:none;text-align:left}
.badge{font-size:12px;padding:3px 10px;border-radius:20px;white-space:nowrap}
.st-unreviewed{background:#eaf2fb;color:#225ea0}.st-reviewing{background:#fff4e0;color:#b06a00}.st-mastered{background:#e8f5ec;color:#1e7a46}.st-resolved{background:#f0f2f5;color:#7a8ba1}
.wrong-body{padding:12px 16px;border-top:1px solid #eef2f7}
.photo{width:100%;max-width:480px;display:block;margin:8px 0;border:1px solid #e1e7ee;border-radius:8px}
.qtext{white-space:pre-wrap;font-weight:600}
.wrong-body p{white-space:pre-wrap}
</style>
