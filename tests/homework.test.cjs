const { test } = require('node:test');
const assert = require('node:assert/strict');

test('作业筛选可以组合学生、评价状态与名称或科目', async () => {
  const { filterHomework } = await import('../frontend/src/homework.js');
  const rows = [
    { id: 1, student_id: 'a', title: '惯性 quiz', subject: '物理' },
    { id: 2, student_id: 'a', title: '分数练习', subject: '数学' },
    { id: 3, student_id: 'b', title: '电路 Quiz', subject: '物理' },
  ];
  const reviewed = row => row.id !== 1;
  const ids = criteria => filterHomework(rows, criteria, reviewed).map(row => row.id);
  assert.deepEqual(ids({ studentId: 'a', status: 'pending', query: ' Quiz ' }), [1]);
  assert.deepEqual(ids({ status: 'reviewed', query: '物理' }), [3]);
  assert.deepEqual(ids({ status: 'all' }), [1, 2, 3]);
  assert.deepEqual(ids({ studentId: 'b', status: 'pending' }), []);
});
