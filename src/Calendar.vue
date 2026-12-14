<script>
import { ref, computed } from 'vue';
export default {
  props: { marks: { type: Object, default: () => ({}) } },
  setup(props) {
    const now = new Date();
    const y = ref(now.getFullYear());
    const m = ref(now.getMonth());
    const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
    const pad = n => String(n).padStart(2, '0');
    const cells = computed(() => {
      const first = new Date(y.value, m.value, 1);
      const offset = (first.getDay() + 6) % 7; // 周一=0
      const days = new Date(y.value, m.value + 1, 0).getDate();
      const prevDays = new Date(y.value, m.value, 0).getDate();
      const arr = [];
      for (let i = offset - 1; i >= 0; i--) arr.push({ key: 'p' + i, day: prevDays - i, other: true });
      for (let d = 1; d <= days; d++) {
        const key = y.value + '-' + pad(m.value + 1) + '-' + pad(d);
        arr.push({ key, day: d, other: false, count: props.marks[key] || 0 });
      }
      const tail = (7 - (arr.length % 7)) % 7;
      for (let d = 1; d <= tail; d++) arr.push({ key: 'n' + d, day: d, other: true });
      return arr;
    });
    function prev() { if (m.value === 0) { m.value = 11; y.value--; } else { m.value--; } }
    function next() { if (m.value === 11) { m.value = 0; y.value++; } else { m.value++; } }
    return { y, m, WEEK, cells, prev, next };
  },
};
</script>
<template>
  <div class="cal">
    <div class="cal-head">
      <button class="quiet" @click="prev">‹</button>
      <b>{{ y }} 年 {{ m + 1 }} 月</b>
      <button class="quiet" @click="next">›</button>
    </div>
    <div class="cal-grid">
      <span v-for="w in WEEK" :key="w" class="cal-dow">{{ w }}</span>
      <span v-for="c in cells" :key="c.key" class="cal-day" :class="{ other: c.other, mark: c.count }">
        {{ c.day }}
        <em v-if="c.count">{{ c.count }}</em>
      </span>
    </div>
  </div>
</template>
