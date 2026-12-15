<script>
import { ref, computed } from 'vue';
import { createStudent, resetPassword, setStudentActive, deleteStudent, createParent, resetParentPassword, setParentActive } from './learn.js';

export default {
  props: { db: Object, app: Object, auth: Object, uid: String, people: Array, reloadProfiles: Function, refresh: Function },
  setup(props) {
    const nName = ref(''), nUsername = ref(''), nPassword = ref('');
    const busy = ref(false), error = ref(''), msg = ref('');
    const students = computed(() => (props.people || []).filter(p => p.role === 'student'));
    const parents = computed(() => Object.fromEntries((props.people || [])
      .filter(p => p.role === 'parent').map(p => [p.parent_student_id, p])));
    const parentForm = ref(null);

    function run(fn) {
      return async () => {
        if (busy.value) return;
        busy.value = true; error.value = ''; msg.value = '';
        try { await fn(); } catch (e) { error.value = e.message || String(e); } finally { busy.value = false; }
      };
    }
    const doCreate = run(async () => {
      if (!nName.value.trim()) throw Error('请填写学生姓名');
      if (!nUsername.value.trim()) throw Error('请填写登录用户名');
      if (!nPassword.value || nPassword.value.length < 8) throw Error('密码需至少 8 位');
      await createStudent(props.app, props.auth, { username: nUsername.value.trim(), password: nPassword.value, display_name: nName.value.trim() });
      msg.value = '已创建学生「' + nName.value.trim() + '」，用户名 ' + nUsername.value.trim();
      nName.value = ''; nUsername.value = ''; nPassword.value = '';
      await props.reloadProfiles();
    });
    const doReset = p => run(async () => {
      const np = window.prompt('为「' + p.display_name + '」设置新密码（8~32 位）：');
      if (np === null) return;
      if (np.length < 8) throw Error('密码需至少 8 位');
      await resetPassword(props.app, props.auth, p.uid, np);
      msg.value = '已重置「' + p.display_name + '」的密码';
    })();
    const doToggle = p => run(async () => {
      const to = !p.active;
      const act = window.confirm((to ? '启用' : '停用') + '学生「' + p.display_name + '」？' + (to ? '' : '停用后将无法登录与访问数据。'));
      if (!act) return;
      await setStudentActive(props.app, props.auth, p.uid, to);
      msg.value = '已' + (to ? '启用' : '停用') + '「' + p.display_name + '」';
      await props.reloadProfiles();
    })();

    const doDelete = p => run(async () => {
      const account = '「' + p.display_name + '」';
      const parent = parents.value[p.uid] ? '及绑定的家长账号' : '';
      if (!p.deleting && !window.confirm('永久删除' + account + parent + '？该学生的作业、照片、参考答案和学习记录将一并清理，且无法恢复。')) return;
      msg.value = '正在清理' + account + '的账号和文件…';
      try {
        let result;
        do {
          result = await deleteStudent(props.app, props.auth, p.uid);
        } while (result.pending);
        msg.value = '已永久删除' + account + '及关联资料。';
      } catch (e) {
        msg.value = '';
        throw e;
      } finally {
        await props.reloadProfiles();
        await props.refresh();
      }
    })();

    function openParentForm(studentId, reset = false) {
      error.value = ''; msg.value = '';
      parentForm.value = { studentId, reset, name: '', username: '', password: '' };
    }

    const saveParent = run(async () => {
      const form = parentForm.value;
      if (form.reset) {
        await resetParentPassword(props.app, props.auth, form.studentId, form.password);
        msg.value = '家长密码已重置。';
      } else {
        await createParent(props.app, props.auth, form.studentId, {
          username: form.username.trim(), password: form.password, display_name: form.name.trim(),
        });
        msg.value = '家长账号已创建并绑定。';
        await props.reloadProfiles();
      }
      parentForm.value = null;
    });

    const toggleParent = p => run(async () => {
      const to = !parents.value[p.uid].active;
      if (!window.confirm((to ? '恢复' : '暂停') + '「' + p.display_name + '」的家长查看权限？')) return;
      await setParentActive(props.app, props.auth, p.uid, to);
      msg.value = to ? '已恢复家长查看权限。' : '已暂停家长查看权限。';
      await props.reloadProfiles();
    })();

    return { nName, nUsername, nPassword, busy, error, msg, students, doCreate, doReset, doToggle, doDelete,
      parents, parentForm, openParentForm, saveParent, toggleParent };
  },
};
</script>
<template>
  <section class="panel">
    <div class="heading"><h2>学生管理</h2></div>
    <p>管理学生账号，并为每位学生单独开通家长查看权限。</p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="msg" class="success" role="status">{{ msg }}</p>

    <div class="subpanel">
      <h3>新建学生账号</h3>
      <div class="add-form">
        <label>学生姓名<input v-model="nName" maxlength="80" placeholder="例如：小明"></label>
        <label>登录用户名<input v-model="nUsername" maxlength="64" placeholder="字母/数字开头，如 stu004"></label>
        <label>初始密码<input type="password" v-model="nPassword" maxlength="32" placeholder="8~32 位"></label>
        <button class="primary inline" :disabled="busy" @click="doCreate">创建账号</button>
      </div>
      <p class="hint">密码将用于学生登录，建议同时包含大小写字母与数字，并当面告知学生。</p>
    </div>

    <p v-if="!students.length" class="empty">暂无学生账号，可从上方创建。</p>
    <template v-for="p in students" :key="p.uid">
    <div class="entry">
      <span class="entry-main">
        <b>{{ p.display_name }}</b>
        <small>{{ p.uid }} · {{ p.deleting ? '待完成删除' : p.active ? '正常' : '已停用' }}</small>
      </span>
      <span class="entry-actions">
        <button v-if="!p.deleting" class="quiet" :disabled="busy" @click="doReset(p)">重置密码</button>
        <button v-if="!p.deleting" class="quiet" :disabled="busy" @click="doToggle(p)">{{ p.active ? '停用' : '启用' }}</button>
        <button class="quiet delete-account" :disabled="busy" @click="doDelete(p)">{{ p.deleting ? '继续删除' : '永久删除' }}</button>
      </span>
    </div>
    <div v-if="!p.deleting" class="parent-account">
      <div v-if="parents[p.uid]" class="parent-state">
        <span><b>家长</b> {{ parents[p.uid].display_name }} · {{ parents[p.uid].parent_username }} · {{ parents[p.uid].active ? '已开通' : '已暂停' }}</span>
        <span class="entry-actions">
          <button class="quiet" :disabled="busy" @click="openParentForm(p.uid, true)">重设家长密码</button>
          <button class="quiet" :disabled="busy" @click="toggleParent(p)">{{ parents[p.uid].active ? '暂停查看' : '恢复查看' }}</button>
        </span>
      </div>
      <button v-else class="quiet" :disabled="busy" @click="openParentForm(p.uid)">开通家长账号</button>
      <form v-if="parentForm?.studentId === p.uid" class="subpanel add-form" @submit.prevent="saveParent">
        <label v-if="!parentForm.reset">家长称呼<input v-model="parentForm.name" maxlength="80" required></label>
        <label v-if="!parentForm.reset">家长登录用户名<input v-model="parentForm.username" maxlength="64" autocomplete="off" required></label>
        <label>{{ parentForm.reset ? '家长新密码' : '家长初始密码' }}
          <input v-model="parentForm.password" type="password" autocomplete="new-password" minlength="8" maxlength="32" required>
        </label>
        <span class="entry-actions">
          <button class="primary inline" :disabled="busy">{{ parentForm.reset ? '重设密码' : '创建并绑定' }}</button>
          <button class="quiet" type="button" :disabled="busy" @click="parentForm = null">取消</button>
        </span>
      </form>
    </div>
    </template>
  </section>
</template>

<style scoped>
.parent-account { padding: 8px 0 12px 16px; }
.parent-state, .parent-account .entry-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.parent-state { justify-content: space-between; }
.parent-account .add-form { margin-top: 10px; }
.delete-account { color: #9e2b25; }
</style>
