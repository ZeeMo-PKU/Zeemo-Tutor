<script setup>
import { computed, onMounted, ref } from 'vue';
import { filterHomework } from './homework.js';

const props = defineProps({ db: { type: Object, required: true } });
const dashboard = ref(null);
const busy = ref(false);
const error = ref('');
const reviewStatus = ref('all');
const homeworkPageSize = 5;
const homeworkLimit = ref(homeworkPageSize);
const matchingHomework = computed(() => filterHomework(dashboard.value?.homework ?? [],
  { status: reviewStatus.value }, item => item.reviewed));
const shownHomework = computed(() => matchingHomework.value.slice(0, homeworkLimit.value));
const localDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });

async function load() {
  busy.value = true;
  error.value = '';
  try {
    const { data, error: problem } = await props.db.rpc('tutor_parent_dashboard', {});
    if (problem) throw Error(problem.message || '读取学习概览失败');
    if (!data) throw Error('暂无可查看的学习概览，请联系教师确认绑定');
    dashboard.value = data;
  } catch (e) {
    dashboard.value = null;
    error.value = e.message || '读取学习概览失败';
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<template>
  <main class="content parent-content" :aria-busy="busy">
    <div class="intro parent-header">
      <h1>{{ dashboard ? dashboard.student_name + '的学习概览' : '家长学习概览' }}</h1>
      <button class="quiet" :disabled="busy" @click="load">刷新</button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="busy && !dashboard" role="status">正在读取学习概览…</p>

    <template v-if="dashboard">
      <div class="metrics parent-metrics">
        <div class="panel"><small>已提交作业</small><strong>{{ dashboard.submitted }}</strong></div>
        <div class="panel"><small>教师已评价</small><strong>{{ dashboard.reviewed }}</strong></div>
        <div class="panel"><small>待教师评价</small><strong>{{ dashboard.submitted - dashboard.reviewed }}</strong></div>
      </div>

      <section class="panel">
        <div class="heading">
          <h2>最近作业与教师反馈</h2>
          <label class="parent-filter">评价状态
            <select v-model="reviewStatus" @change="homeworkLimit = homeworkPageSize">
              <option value="all">全部作业</option>
              <option value="reviewed">已评价</option>
              <option value="pending">待评价</option>
            </select>
          </label>
        </div>
        <p v-if="!shownHomework.length" class="empty" role="status">
          {{ !dashboard.homework.length ? '孩子尚未提交作业。' : '近期没有符合该状态的作业。' }}
        </p>
        <article v-for="item in shownHomework" :key="item.id" class="parent-homework">
          <div class="parent-item-heading">
            <h3>{{ item.title }}</h3>
            <span>{{ item.reviewed ? '已评价' : '待教师评价' }}</span>
          </div>
          <small>{{ item.subject }} · {{ localDate.format(new Date(item.created_at)) }}</small>
          <p v-if="item.score != null"><b>得分</b> {{ item.score }} / {{ item.max_score }}</p>
          <p v-if="item.comment" class="parent-comment">{{ item.comment }}</p>
        </article>
        <button v-if="shownHomework.length < matchingHomework.length" type="button" class="quiet parent-more"
          @click="homeworkLimit += homeworkPageSize">显示更多作业</button>
      </section>

      <section class="panel">
        <h2>学习周报</h2>
        <p v-if="!dashboard.reports.length" class="empty">老师尚未发布学习周报。</p>
        <details v-for="(report, index) in dashboard.reports" :key="report.id" class="parent-report" :open="index === 0">
          <summary>{{ report.week_start }} 起的一周</summary>
          <p v-if="report.content.summary">{{ report.content.summary }}</p>
          <p v-if="report.content.improved?.length"><b>已改善</b> {{ report.content.improved.join('；') }}</p>
          <p v-if="report.content.unresolved?.length"><b>还需巩固</b> {{ report.content.unresolved.join('；') }}</p>
          <p v-if="report.content.recommend_review?.length"><b>建议复习</b> {{ report.content.recommend_review.join('；') }}</p>
          <p v-if="report.content.next_focus"><b>下次学习重点</b> {{ report.content.next_focus }}</p>
        </details>
      </section>

    </template>
  </main>
</template>

<style scoped>
.parent-content { width: 100%; max-width: 880px; margin-inline: auto; }
.parent-header, .parent-item-heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 16px; }
.parent-metrics { margin-block: 18px; }
.parent-report, .parent-homework { padding-block: 14px; border-top: 1px solid var(--border-soft); }
.parent-report summary { font-weight: 650; cursor: pointer; }
.parent-item-heading h3 { margin: 0; }
.parent-homework small, .parent-item-heading span { color: var(--text-3); }
.parent-comment { white-space: pre-wrap; overflow-wrap: anywhere; }
.parent-filter { min-width: 120px; margin: 0 0 10px; }
.parent-more { margin-left: 0; }
</style>
