export function filterHomework(rows, { studentId, status, query = '' }, isReviewed) {
  const term = query.trim().toLocaleLowerCase();
  return rows.filter(row => {
    if (studentId && row.student_id !== studentId) return false;
    if (status === 'pending' && isReviewed(row)) return false;
    if (status === 'reviewed' && !isReviewed(row)) return false;
    return !term || [row.title, row.subject].some(value => value?.toLocaleLowerCase().includes(term));
  });
}
