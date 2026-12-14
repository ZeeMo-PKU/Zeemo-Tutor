<script>
import {ref,computed,onMounted,defineAsyncComponent,nextTick} from 'vue';
import cloudbase from '@cloudbase/js-sdk';
import './style.css';
import Grading from './Grading.vue';
import WrongBook from './WrongBook.vue';
import KnowledgePoints from './KnowledgePoints.vue';
import WeeklyReport from './WeeklyReport.vue';
import LessonPlan from './LessonPlan.vue';
import PracticeQuestions from './PracticeQuestions.vue';
import StudentsAdmin from './StudentsAdmin.vue';
import Assignments from './Assignments.vue';
import Calendar from './Calendar.vue';
import ParentDashboard from './ParentDashboard.vue';
const Analytics=defineAsyncComponent(()=>import('./Analytics.vue'));
import {kickWorker} from './ops.js';
import {exportGrades} from './export.js';
import SystemSettings from './SystemSettings.vue';
import { restoreSession } from './session.js';
import { filterHomework } from './homework.js';
const env = import.meta.env.VITE_CLOUDBASE_ENV;
const accessKey = import.meta.env.VITE_CLOUDBASE_PUBLISHABLE_KEY;
const app = env && accessKey ? cloudbase.init({env, region:'ap-shanghai', accessKey}) : null;
const auth = app?.auth ?? {
  getSession: async () => ({data: null}),
  signInWithPassword: async () => ({error: {message: '界面预览模式，请先配置自己的 CloudBase 环境。'}}),
};
const db = app?.rdb();
const bucket={upload:(...args)=>app.storage.from('tutor-homework').upload(...args),createSignedUrl:(...args)=>app.storage.from('tutor-homework').createSignedUrl(...args),delete:(...args)=>app.storage.from('tutor-homework').delete(...args)};
const unwrap=r=>{if(r.error)throw new Error(r.error.message||JSON.stringify(r.error));return r.data};
async function jpeg(file){if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024)throw Error('请选择20MB以内的JPG、PNG或WebP图片');const bitmap=await createImageBitmap(file);try{let scale=Math.min(1,2200/Math.max(bitmap.width,bitmap.height));let c=document.createElement('canvas');c.width=Math.round(bitmap.width*scale);c.height=Math.round(bitmap.height*scale);let ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);let b=await new Promise(r=>c.toBlob(r,'image/jpeg',.85));if(!b||b.size>5*1024*1024)throw Error('图片压缩失败或过大');return b}finally{bitmap.close()}}
export default {components:{Grading,WrongBook,Analytics,KnowledgePoints,WeeklyReport,LessonPlan,PracticeQuestions,StudentsAdmin,Assignments,Calendar,SystemSettings,ParentDashboard},setup(){const user=ref(null),me=ref(null),view=ref('home'),studentSel=ref(null),username=ref(''),password=ref(''),busy=ref(false),error=ref(''),info=ref(''),rows=ref([]),people=ref([]),reviews=ref({}),filter=ref(''),selected=ref(null),photos=ref([]),title=ref(''),subject=ref('物理'),note=ref(''),files=ref([]),consent=ref(false),comment=ref(''),score=ref(''),max=ref(''),tasks=ref({});
const reviewStatus = ref('all'), homeworkQuery = ref('');
const uploadHeading = ref(null), homeworkHeading = ref(null), detailHeading = ref(null);
const activeAssignment = ref(null);
const visible = computed(() => filterHomework(rows.value, {
  studentId: filter.value, status: reviewStatus.value, query: homeworkQuery.value,
}, row => Boolean(reviews.value[row.id])));
const pendingCount = computed(() => rows.value.filter(row => !reviews.value[row.id]).length);
const hasHomeworkFilters = computed(() => filter.value || reviewStatus.value !== 'all' || homeworkQuery.value.trim());
function resetHomeworkFilters() {
  filter.value = '';
  reviewStatus.value = 'all';
  homeworkQuery.value = '';
}
async function showPending() {
  resetHomeworkFilters();
  reviewStatus.value = 'pending';
  await nextTick();
  homeworkHeading.value?.focus();
}
async function showStudentHomework(studentId) {
  resetHomeworkFilters();
  filter.value = studentId;
  selected.value = null;
  photos.value = [];
  await nextTick();
  homeworkHeading.value?.focus();
}
async function goToHomeworkSection(section) {
  view.value = 'home';
  await nextTick();
  const heading = section === 'upload' ? uploadHeading : homeworkHeading;
  heading.value?.focus();
}
function clearAssignment() {
  activeAssignment.value = null;
  title.value = '';
}
async function submitTask(task) {
  activeAssignment.value = task;
  title.value = task.title;
  subject.value = task.subject;
  await goToHomeworkSection('upload');
}
async function openTaskSubmission(row) {
  view.value = 'home';
  await nextTick();
  await openHomework(row);
}
async function openHomework(row) {
  await detail(row);
  if (selected.value?.id === row.id) {
    await nextTick();
    detailHeading.value?.focus();
  }
}
const teacher=computed(()=>me.value?.role==='teacher');const parent=computed(()=>me.value?.role==='parent');const nameOf=id=>people.value.find(p=>p.uid===id)?.display_name||id;async function run(fn){if(busy.value)return;busy.value=true;error.value='';info.value='';try{await fn()}catch(e){error.value=e.message||String(e)}finally{busy.value=false}}
async function load() {
  const { data, expired } = await restoreSession(auth);
  if (!data?.session) {
    clearSessionState();
    if (expired) error.value = '登录已过期，请重新登录';
    return;
  }
  const uid = data.user?.id || data.session.user?.id || data.session.sub;
  if (!uid) throw Error('登录会话缺少UID');
  if (user.value !== uid) {
    view.value = 'home';
    studentSel.value = null;
  }
  user.value = uid;
  await reloadProfiles();
  if (!me.value) throw Error('账号尚未绑定或已暂停，请联系教师');
  if (!parent.value) await refresh();
}
async function refresh(){rows.value=unwrap(await db.from('tutor_submissions').select('*').order('created_at',{ascending:false}))||[];const r=unwrap(await db.from('tutor_reviews').select('*'))||[];reviews.value=Object.fromEntries(r.map(x=>[x.submission_id,x]));const t=unwrap(await db.from('tutor_ai_tasks').select('submission_id,status,attempts,last_error'))||[];tasks.value=Object.fromEntries(t.map(x=>[x.submission_id,x]));}async function login(){await run(async()=>{unwrap(await auth.signInWithPassword({username:username.value.trim(),password:password.value}));password.value='';await load()})}
function clearSessionState() {
  user.value = null;
  me.value = null;
  view.value = 'home';
  studentSel.value = null;
  tasks.value = {};
  rows.value = [];
  people.value = [];
  reviews.value = {};
  selected.value = null;
  photos.value = [];
  filter.value = '';
  reviewStatus.value = 'all';
  homeworkQuery.value = '';
  files.value = [];
  title.value = '';
  note.value = '';
  comment.value = '';
  score.value = '';
  max.value = '';
  consent.value = false;
  activeAssignment.value = null;

}
async function logout() {
  await run(async () => {
    unwrap(await auth.signOut());
    clearSessionState();
  });
}
function choose(e){files.value=Array.from(e.target.files||[]).slice(0,10);e.target.value=''}async function upload() {
  await run(async () => {
    if (!title.value.trim() || !files.value.length || !consent.value) throw Error('请填写作业名称、选择图片并确认授权');
    const assignment = activeAssignment.value;
    const checkWindow = () => {
      if (!assignment) return;
      const now = Date.now();
      if (now < Date.parse(assignment.opens_at)) throw Error('任务还未开放。');
      if (now >= Date.parse(assignment.due_at)) throw Error('任务已截止。');
    };
    const paths = [];
    for (const file of files.value) {
      checkWindow();
      const blob = await jpeg(file);
      const path = user.value + '/' + crypto.randomUUID() + '.jpg';
      unwrap(await bucket.upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
      paths.push(path);
    }
    checkWindow();
    const result = await db.from('tutor_submissions').insert({
      student_id: user.value, title: title.value.trim(), subject: subject.value, note: note.value,
      image_paths: paths, ai_consent: true, ...(assignment ? { assignment_id: assignment.id } : {}),
    }).select('id');
    if (assignment && result.error?.code === '23505') throw Error('这项任务已有一份提交。请到待完成任务查看。');
    if (assignment && result.error?.code === '42501') throw Error('当前无法提交这项任务，请核对提交时间。');
    unwrap(result);
    files.value = [];
    clearAssignment();
    note.value = '';
    consent.value = false;
    kickWorker(app);
    await refresh();
    info.value = '作业已提交并保存；AI 判卷已在后台排队，关闭页面也会继续处理。';
  });
}
async function detail(row){await run(async()=>{selected.value=null;photos.value=[];let urls=[];for(let path of row.image_paths){let d=unwrap(await bucket.createSignedUrl(path,600));let url=d.fullSignedURL||d.signedUrl;if(!url)throw Error('获取私有图片链接失败');urls.push(url)}selected.value=row;photos.value=urls;let r=reviews.value[row.id];comment.value=r?.comment||'';score.value=r?.score??'';max.value=r?.max_score??''})}async function save(){await run(async()=>{let s=score.value===''?null:Number(score.value),m=max.value===''?null:Number(max.value);if((s===null)!==(m===null)||s!==null&&(!Number.isFinite(s)||!Number.isFinite(m)||s<0||m<=0||s>m))throw Error('请输入有效得分和满分，或两项都留空');const v={submission_id:selected.value.id,comment:comment.value,score:s,max_score:m,updated_at:new Date().toISOString()};const query=reviews.value[selected.value.id]?db.from('tutor_reviews').update({comment:v.comment,score:v.score,max_score:v.max_score,updated_at:v.updated_at}).eq('submission_id',selected.value.id):db.from('tutor_reviews').insert(v);unwrap(await query);await refresh();info.value='教师评语已保存'})}async function deleteSubmission(row){if(!window.confirm('确定删除作业「'+row.title+'」吗？照片与批改记录将一并删除，不可恢复。'))return;await run(async()=>{if(row.image_paths&&row.image_paths.length){try{await bucket.delete(row.image_paths)}catch(e){throw Error('删除图片失败：'+e.message)}}unwrap(await db.rpc('tutor_delete_submission',{target:row.id}));if(selected.value&&selected.value.id===row.id){selected.value=null;photos.value=[]}await refresh();info.value='作业已删除'})}const calendar=computed(()=>{const m={};for(const r of rows.value){const k=new Date(r.created_at).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});m[k]=(m[k]||0)+1}return m});async function reloadProfiles(){const uid=user.value;const profiles=unwrap(await db.from('tutor_profiles').select('*'))||[];if(user.value!==uid)return;people.value=profiles;me.value=profiles.find(p=>p.uid===uid)||null}function go(v){view.value=v}function goStudent(p,v){studentSel.value=p.uid;view.value=v}const taskState=id=>{const t=tasks.value[id];if(!t)return '';return{pending:'AI排队中',running:'AI批改中',failed:'AI待重试',dead:'AI已终止',paused:'AI已暂停'}[t.status]||t.status};async function exportGradesData(){await run(async()=>{await exportGrades(db,teacher.value,user.value)})}onMounted(()=>run(load));return{app,auth,db,jpeg,user,me,view,studentSel,go,goStudent,reloadProfiles,username,password,busy,error,info,rows,people,reviews,filter,visible,teacher,reviewStatus,homeworkQuery,uploadHeading,homeworkHeading,detailHeading,goToHomeworkSection,activeAssignment,clearAssignment,submitTask,openTaskSubmission,pendingCount,hasHomeworkFilters,resetHomeworkFilters,showPending,showStudentHomework,openHomework,parent,nameOf,selected,photos,title,subject,note,files,consent,comment,score,max,login,logout,choose,upload,detail,save,run,refresh,exportGradesData,deleteSubmission,calendar,tasks,taskState}}};
</script>
<template>
<div class="app">
  <header class="topbar">
    <div class="brand">作业批改</div>
    <div class="topbar-right" v-if="user">
      <span class="topbar-user" v-if="me">{{me.display_name}} · <b>{{teacher?'教师':parent?'家长':'学生'}}</b></span>
      <button class="quiet" :disabled="busy" @click="logout">退出</button>
    </div>
  </header>

  <!-- 登录页 -->
  <div v-if="!user" class="content">
    <div v-if="error" class="alert" role="alert">{{error}}</div>
    <section class="login panel">
      <div class="eyebrow">PRIVATE LEARNING STUDIO</div>
      <h1>欢迎回来</h1>
      <p>{{ app ? "使用教师、学生或家长账号登录。" : "当前为界面预览，尚未连接云端。" }}</p>
      <a v-if="!app" href="https://zeemo-pku.github.io/zeemo-homestudy-ui/">打开交互演示</a><form v-else @submit.prevent="login">
        <label>用户名<input v-model="username" autocomplete="username" required></label>
        <label>密码<input type="password" v-model="password" autocomplete="current-password" required></label>
        <button class="primary" :disabled="busy">{{busy?'处理中…':'登录'}}</button>
      </form>
    </section>
  </div>

  <!-- 未绑定档案 -->
  <div v-else-if="!me" class="content">
    <section class="panel" role="alert">{{error || '账号尚未绑定或已暂停，请联系教师。'}}</section>
  </div>

  <ParentDashboard v-else-if="parent" :key="user" :db="db"/>

  <!-- 教师与学生侧边栏 -->
  <div v-else class="layout">
    <aside class="sidebar">
      <div v-if="teacher" class="sidebar-label">教学管理</div>
      <button v-if="teacher" class="nav-item" :class="{on:view==='home'}" @click="go('home')"><span class="dot"></span>工作台</button>
      <template v-else>
        <button class="nav-item" @click="goToHomeworkSection('upload')"><span class="dot"></span>提交作业</button>
        <button class="nav-item" @click="goToHomeworkSection('results')"><span class="dot"></span>批改结果</button>
      </template>
      <button class="nav-item" :class="{on:view==='assignments'}" @click="go('assignments')">
        <span class="dot"></span>{{ teacher ? '布置任务' : '待完成任务' }}
      </button>
      <button v-if="teacher" class="nav-item" :class="{on:view==='students'}" @click="go('students')"><span class="dot"></span>学生管理</button>
      <button v-if="teacher" class="nav-item" :class="{on:view==='knowledge'}" @click="go('knowledge')"><span class="dot"></span>知识点管理</button>
      <button class="nav-item" :class="{on:view==='wrongbook'}" @click="go('wrongbook')"><span class="dot"></span>{{teacher?'学生错题本':'错题本'}}</button>
      <button class="nav-item" :class="{on:view==='analytics'}" @click="go('analytics')"><span class="dot"></span>{{teacher?'学情分析':'我的学情'}}</button>
      <button class="nav-item" :class="{on:view==='weekly'}" @click="go('weekly')"><span class="dot"></span>{{teacher?'学习周报':'学习报告'}}</button>
      <button v-if="teacher" class="nav-item" :class="{on:view==='lesson'}" @click="go('lesson')"><span class="dot"></span>AI 辅助备课</button>
      <button class="nav-item" :class="{on:view==='practice'}" @click="go('practice')"><span class="dot"></span>{{teacher?'举一反三':'我的练习'}}</button>
      <button v-if="teacher" class="nav-item" :class="{on:view==='settings'}" @click="go('settings')"><span class="dot"></span>系统设置</button>
    </aside>

    <main class="content">
      <div v-if="error" class="alert" role="alert">{{error}}</div>
      <div v-if="info" class="success" role="status">{{info}}</div>

      <!-- 工作台 / 学习首页 -->
      <div v-if="view==='home'">
        <div class="intro">
          <h1>{{teacher?'教学管理':'我的作业'}}</h1>
        </div>
        <div class="metrics">
          <div class="panel"><small>{{teacher?'学生人数':'累计作业'}}</small><strong>{{teacher?people.filter(p=>p.role==='student').length:rows.length}}</strong></div>
          <button v-if="teacher" type="button" class="panel queue-metric" @click="showPending">
            <small>待人工评价</small><strong>{{pendingCount}}</strong>
          </button>
          <div v-else class="panel"><small>作业照片</small><strong>{{rows.reduce((n,r)=>n+r.image_paths.length,0)}}</strong></div>
          <div class="panel"><small>已人工评价</small><strong>{{Object.keys(reviews).length}}</strong></div>
        </div>

        <!-- 教师：我的学生 -->
        <section v-if="teacher" class="panel">
          <div class="heading">
            <h2>我的学生</h2>
            <button class="quiet" @click="go('students')">管理学生</button>
          </div>
          <p v-if="!people.some(p=>p.role==='student')">尚未绑定学生账号，可到「学生管理」创建。</p>
          <div v-for="p in people.filter(x=>x.role==='student')" :key="p.uid" class="entry">
            <button class="entry-main" @click="showStudentHomework(p.uid)">
              <span><b>{{p.display_name}}</b><small>{{p.active?'正常':'停用'}}</small></span>
            </button>
            <span class="entry-actions">
              <button class="quiet" @click="goStudent(p,'wrongbook')">错题本</button>
              <button class="quiet" @click="goStudent(p,'analytics')">学情</button>
            </span>
          </div>
        </section>

        <!-- 学生：上传作业 -->
        <section v-if="!teacher" class="panel">
          <h2 ref="uploadHeading" tabindex="-1">提交作业</h2>
          <div v-if="activeAssignment" class="heading">
            <p>任务截止 {{ new Date(activeAssignment.due_at).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai' }) }}（北京时间）</p>
            <button class="quiet" @click="clearAssignment">取消关联任务</button>
          </div>
          <p v-if="activeAssignment?.instructions">{{ activeAssignment.instructions }}</p>
          <form @submit.prevent="upload">
            <label>作业名称<input v-model="title" :readonly="!!activeAssignment" maxlength="100" required placeholder="例如：欧姆定律练习"></label>
            <label>科目<select v-model="subject" :disabled="!!activeAssignment"><option v-for="s in ['数学','物理','化学','英语','语文','其他']" :key="s">{{s}}</option></select></label>
            <label>备注<textarea v-model="note" maxlength="1000" rows="2"></textarea></label>
            <label class="upload">拍照 / 选择照片（最多10张）<input type="file" multiple accept="image/jpeg,image/png,image/webp" @change="choose"></label>
            <p>{{files.length}} 张待上传</p>
            <div v-for="(f,i) in files" :key="i" class="file">{{f.name}} <button type="button" class="quiet" @click="files.splice(i,1)">移除</button></div>
            <label class="check"><input type="checkbox" v-model="consent">确认已获得必要的监护人同意，照片不含无关个人信息。提交后，作业照片将自动发送给 DeepSeek 进行 AI 初判。</label>
            <button class="primary" :disabled="busy">{{busy?'上传中…':'提交作业'}}</button>
          </form>
        </section>


        <!-- 学生：作业日历 -->
        <section v-if="!teacher" class="panel">
          <h2>作业日历</h2>
          <Calendar :marks="calendar"/>
        </section>

        <!-- 历史作业 -->
        <section class="panel">
          <div class="heading">
            <h2 ref="homeworkHeading" tabindex="-1">{{teacher ? '作业批改' : '批改结果'}}</h2>
            <span>
              <button class="quiet" :disabled="busy" @click="exportGradesData">导出成绩表</button>
              <button class="quiet" :disabled="busy" @click="run(refresh)">刷新</button>
            </span>
          </div>
          <div class="homework-filters">
            <label v-if="teacher">学生<select v-model="filter"><option value="">全部学生</option><option v-for="p in people.filter(x=>x.role==='student')" :key="p.uid" :value="p.uid">{{p.display_name}}</option></select></label>
            <label>评价状态
              <select v-model="reviewStatus"><option value="all">全部状态</option><option value="pending">待评价</option><option value="reviewed">已评价</option></select>
            </label>
            <label>搜索作业<input v-model="homeworkQuery" type="search" placeholder="作业名称或科目"></label>
            <button v-if="hasHomeworkFilters" class="quiet" @click="resetHomeworkFilters">清除筛选</button>
          </div>
          <p v-if="hasHomeworkFilters && visible.length" class="hint" role="status">找到 {{visible.length}} 份作业</p>
          <p v-if="!visible.length" class="empty" role="status">{{hasHomeworkFilters ? '没有符合条件的作业。' : '暂时没有提交记录。'}}</p>
          <div v-for="r in visible" :key="r.id" class="entry">
            <button class="entry-main" :disabled="busy" @click="openHomework(r)">
              <span>
                <b>{{r.title}}</b>
                <small>{{teacher?nameOf(r.student_id)+' · ':''}}{{r.subject}} · {{new Date(r.created_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}}</small>
              </span>
            </button>
            <span class="entry-actions">
              <span class="entry-state">{{reviews[r.id]?'已评价':'待评价'}} · {{r.image_paths.length}} 张<span v-if="taskState(r.id)" class="task-flag"> · {{taskState(r.id)}}</span></span>
              <button v-if="!teacher" class="quiet danger" :disabled="busy" @click="deleteSubmission(r)">删除</button>
            </span>
          </div>
        </section>

        <!-- 作业详情 -->
        <section v-if="selected" class="panel">
          <div class="heading">
            <h2 ref="detailHeading" tabindex="-1">{{selected.title}}</h2>
            <button class="quiet" @click="selected=null;photos=[]">关闭</button>
          </div>
          <p>{{selected.note}}</p>
          <Grading :key="selected.id" :app="app" :auth="auth" :db="db" :row="selected" :task="tasks[selected.id]" :teacher="teacher" :photos="photos" @changed="refresh"/>
          <h2>教师评价</h2>
          <div id="teacher-pen-notes"></div>
          <form v-if="teacher" @submit.prevent="save">
            <div class="scores">
              <label>得分<input type="number" min="0" step="any" v-model="score"></label>
              <label>满分<input type="number" min="0.01" step="any" v-model="max"></label>
            </div>
            <label>评语<textarea v-model="comment" rows="5" maxlength="6000"></textarea></label>
            <button class="primary" :disabled="busy">保存评价</button>
          </form>
          <template v-else>
            <p v-if="!reviews[selected.id]">等待老师评价。</p>
            <p v-else>{{reviews[selected.id].score===null?'未设置分数':reviews[selected.id].score+' / '+reviews[selected.id].max_score}}<br>{{reviews[selected.id].comment}}</p>
          </template>
        </section>
      </div>

      <Assignments :app="app" v-else-if="view==='assignments'" :db="db" :teacher="teacher" :people="people" :submissions="rows"
        :refresh-submissions="refresh"
        @submit-task="submitTask" @view-submission="openTaskSubmission"/>

      <!-- 学生管理 -->
      <div v-else-if="view==='students'&&teacher">
        <StudentsAdmin :db="db" :app="app" :auth="auth" :uid="user" :people="people" :reload-profiles="reloadProfiles" :refresh="refresh"/>
      </div>

      <!-- 错题本 -->
      <div v-else-if="view==='wrongbook'">
        <section v-if="teacher&&!studentSel" class="panel">
          <h2>选择学生</h2>
          <p v-if="!people.some(p=>p.role==='student')">尚未绑定学生账号。</p>
          <button v-for="p in people.filter(x=>x.role==='student')" :key="p.uid" class="entry" @click="goStudent(p,'wrongbook')"><span><b>{{p.display_name}}</b></span><span>查看错题本 →</span></button>
        </section>
        <div v-else>
          <WrongBook :db="db" :app="app" :auth="auth" :teacher="teacher" :uid="user" :target="teacher?studentSel:user" :people="people"/>
          <p v-if="teacher" class="switch"><button class="quiet" @click="studentSel=null">切换学生</button></p>
        </div>
      </div>

      <!-- 学情分析 -->
      <div v-else-if="view==='analytics'">
        <section v-if="teacher&&!studentSel" class="panel">
          <h2>选择学生</h2>
          <p v-if="!people.some(p=>p.role==='student')">尚未绑定学生账号。</p>
          <button v-for="p in people.filter(x=>x.role==='student')" :key="p.uid" class="entry" @click="goStudent(p,'analytics')"><span><b>{{p.display_name}}</b></span><span>查看学情 →</span></button>
        </section>
        <div v-else>
          <Analytics :db="db" :app="app" :auth="auth" :teacher="teacher" :target="teacher?studentSel:user" :people="people"/>
          <p v-if="teacher" class="switch"><button class="quiet" @click="studentSel=null">切换学生</button></p>
        </div>
      </div>

      <!-- 知识点管理 -->
      <div v-else-if="view==='knowledge'&&teacher">
        <KnowledgePoints :db="db" :uid="user"/>
      </div>

      <!-- 学习周报 -->
      <div v-else-if="view==='weekly'">
        <section v-if="teacher&&!studentSel" class="panel">
          <h2>选择学生</h2>
          <p v-if="!people.some(p=>p.role==='student')">尚未绑定学生账号。</p>
          <button v-for="p in people.filter(x=>x.role==='student')" :key="p.uid" class="entry" @click="goStudent(p,'weekly')"><span><b>{{p.display_name}}</b></span><span>查看周报 →</span></button>
        </section>
        <div v-else>
          <WeeklyReport :db="db" :app="app" :auth="auth" :teacher="teacher" :target="teacher?studentSel:user" :people="people"/>
          <p v-if="teacher" class="switch"><button class="quiet" @click="studentSel=null">切换学生</button></p>
        </div>
      </div>

      <!-- AI 辅助备课 -->
      <div v-else-if="view==='lesson'&&teacher">
        <section v-if="!studentSel" class="panel">
          <h2>选择学生</h2>
          <p v-if="!people.some(p=>p.role==='student')">尚未绑定学生账号。</p>
          <button v-for="p in people.filter(x=>x.role==='student')" :key="p.uid" class="entry" @click="goStudent(p,'lesson')"><span><b>{{p.display_name}}</b></span><span>AI备课 →</span></button>
        </section>
        <div v-else>
          <LessonPlan :db="db" :app="app" :auth="auth" :teacher="teacher" :target="studentSel" :people="people"/>
          <p class="switch"><button class="quiet" @click="studentSel=null">切换学生</button></p>
        </div>
      </div>

      <!-- 举一反三 -->
      <div v-else-if="view==='practice'">
        <section v-if="teacher&&!studentSel" class="panel">
          <h2>选择学生</h2>
          <p v-if="!people.some(p=>p.role==='student')">尚未绑定学生账号。</p>
          <button v-for="p in people.filter(x=>x.role==='student')" :key="p.uid" class="entry" @click="goStudent(p,'practice')"><span><b>{{p.display_name}}</b></span><span>举一反三 →</span></button>
        </section>
        <div v-else>
          <PracticeQuestions :db="db" :app="app" :auth="auth" :teacher="teacher" :target="teacher?studentSel:user" :uid="user" :people="people"/>
          <p v-if="teacher" class="switch"><button class="quiet" @click="studentSel=null">切换学生</button></p>
        </div>
      </div>

      <!-- 系统设置（教师）：AI 任务、费用、预算、套餐到期 -->
      <div v-else-if="view==='settings'&&teacher">
        <SystemSettings :db="db" :app="app" :auth="auth"/>
      </div>
    </main>
  </div>

  <footer>作业批改</footer>
</div>
</template>

