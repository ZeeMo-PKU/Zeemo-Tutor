<script setup>
import { ref, computed, onMounted } from 'vue';
const props = defineProps(['db', 'uid']);
const unwrap = r => { if (r.error) throw Error(r.error.message || JSON.stringify(r.error)); return r.data; };
const SUBJECTS = ['数学', '物理', '化学', '英语', '语文', '其他'];
const list = ref([]);
const busy = ref(false), error = ref(''), msg = ref('');
const fSubject = ref('');
const nName = ref(''), nSubject = ref('物理'), nAliases = ref(''), nParent = ref('');

async function load() {
  busy.value = true; error.value = '';
  try { list.value = unwrap(await props.db.from('tutor_knowledge_points').select('*').eq('teacher_id', props.uid).order('subject').order('name')) || []; }
  catch (e) { error.value = e.message || String(e); }
  finally { busy.value = false; }
}
const grouped = computed(() => {
  const g = {};
  for (const p of list.value) { if (fSubject.value && p.subject !== fSubject.value) continue; (g[p.subject] ||= []).push(p); }
  return g;
});
const parentOptions = computed(() => list.value.filter(p => p.subject === nSubject.value));
const nameOf = id => list.value.find(p => p.id === id)?.name || '';

async function add() {
  if (!nName.value.trim()) { msg.value = '请填写知识点名称'; return; }
  const aliases = nAliases.value.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  unwrap(await props.db.from('tutor_knowledge_points').insert({
    teacher_id: props.uid, subject: nSubject.value, name: nName.value.trim(),
    parent_id: nParent.value || null, aliases,
  }));
  nName.value = ''; nAliases.value = ''; nParent.value = ''; msg.value = '已新增知识点。';
  await load();
}
async function saveAliases(p) {
  unwrap(await props.db.from('tutor_knowledge_points').update({ aliases: p.aliases }).eq('id', p.id));
  msg.value = '已保存「' + p.name + '」的同义词。';
}
async function remove(p) {
  if (!confirm('确定删除知识点「' + p.name + '」？已归档的统计与错题不受影响，仅影响后续归一化。')) return;
  unwrap(await props.db.from('tutor_knowledge_points').delete().eq('id', p.id));
  msg.value = '已删除。可点击「回填」重新归一化历史数据。';
  await load();
}
onMounted(load);
</script>

<template>
  <section class="panel">
    <div class="heading">
      <h2>知识点管理</h2>
      <button class="quiet" :disabled="busy" @click="load">刷新</button>
    </div>
    <p>AI 识别到知识点时会优先匹配这里的名称或同义词，避免标签泛滥。修改后可在「学情分析」页点击「回填历史数据」重新归一化。</p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="msg" class="success" role="status">{{ msg }}</p>

    <div class="add-form">
      <select v-model="nSubject"><option v-for="s in SUBJECTS" :key="s">{{ s }}</option></select>
      <input v-model="nName" maxlength="60" placeholder="知识点名称，如：欧姆定律">
      <input v-model="nAliases" placeholder="同义词，逗号分隔，如：欧姆定律计算,欧姆定律应用">
      <select v-model="nParent"><option value="">（顶级，无父级）</option><option v-for="p in parentOptions" :key="p.id" :value="p.id">{{ p.name }}</option></select>
      <button class="primary inline" :disabled="busy" @click="add">新增</button>
    </div>

    <label>按学科筛选 <select v-model="fSubject"><option value="">全部</option><option v-for="s in SUBJECTS" :key="s">{{ s }}</option></select></label>

    <p v-if="!busy && !list.length" class="empty">尚未建立知识点体系。可从上方新增。</p>
    <div v-for="(points, subject) in grouped" :key="subject" class="subj">
      <h3>{{ subject }}</h3>
      <article v-for="p in points" :key="p.id" class="kp">
        <div class="kp-head">
          <b>{{ p.name }}</b>
          <small v-if="p.parent_id">属于：{{ nameOf(p.parent_id) }}</small>
          <button class="quiet" @click="remove(p)">删除</button>
        </div>
        <div class="kp-alias">
          <input :value="(p.aliases || []).join('、')" @change="e => p.aliases = e.target.value.split(/[,，、]/).map(s => s.trim()).filter(Boolean)" placeholder="同义词（逗号分隔）">
          <button class="quiet" @click="saveAliases(p)">保存同义词</button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.add-form{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.add-form input{flex:1;min-width:160px;width:auto}.add-form select{width:auto}
.inline{width:auto;margin:0}
.subj h3{border-bottom:1px solid #e1e7ee;padding-bottom:6px;margin:18px 0 8px}
.kp{border:1px solid #e4eaf2;border-radius:10px;padding:12px;margin:8px 0}
.kp-head{display:flex;align-items:center;gap:12px}.kp-head small{color:#63758b}.kp-head .quiet{margin-left:auto}
.kp-alias{display:flex;gap:8px;margin-top:8px}.kp-alias input{flex:1}
.empty{color:#63758b;padding:20px 0;text-align:center}
</style>
