// Administrator page helpers of the real app (MAIN_JS_SPLIT_PLAN stage 1: the overview numbers).
// Totals for the overview come only from complete server answers; partial pages show no number.
// directoryCounts: the user directory's counts (or null), approvals: the approval list state,
// classList: the class management list state, or null when class management is not available.
export function adminOverviewState({ directoryCounts, approvals, classList }) {
  const counts = directoryCounts || null,
    pendingList = approvals.users || [];
  const pending = counts
    ? { count: counts.pending }
    : {
        count: approvals.loading || approvals.error ? null : pendingList.length,
        more: Boolean(approvals.cursor),
        error: Boolean(approvals.error),
      };
  if (!classList) return { pending, counts, classes: null };
  if (classList.summary && !classList.listError && !classList.listLoading)
    return { pending, counts, classes: { ...classList.summary, error: false } };
  const list = classList,
    unfiltered =
      !list.listQuery &&
      Object.values(list.filters || {}).every(value => !value || value === 'all');
  const complete =
    unfiltered && !list.listLoading && !list.listError && list.page === 1 && list.pageCount === 1;
  return {
    pending,
    counts,
    classes: {
      total: unfiltered && !list.listLoading && !list.listError ? list.total : null,
      active: complete ? list.classes.filter(item => item.status === 'active').length : null,
      noTeacher: complete
        ? list.classes.filter(item => item.status === 'active' && !item.teacherCount).length
        : null,
      error: Boolean(list.listError),
    },
  };
}
