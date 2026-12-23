// Automatic sharing has a separate, explicit grant. A teacher toggle alone is never enough.
// The summary a student confirms (mindSummary, stage 6) is saved in the private record and travels
// only inside an individually shared or submitted copy. An automatic copy never carries it
// (firestore.rules autoFields); FUTURE_SUMMARY is the fixed marker of that rule.
export const AUTO_SHARE_FIELDS = Object.freeze({
  color: '마음색',
  emotions: '감정',
  statistics: '변화 통계',
});
export const FUTURE_SUMMARY = Object.freeze({
  confirmedSummary: null,
  confirmedAt: null,
  shareable: false,
});

export function activeAutoShare(consent, scope) {
  const grant = consent?.autoShare;
  if (
    consent?.service !== true ||
    consent.teacher !== true ||
    scope?.active !== true ||
    !grant ||
    grant.classId !== scope.classId ||
    grant.teacherEpoch !== scope.teacherEpoch ||
    typeof grant.grant !== 'string' ||
    !grant.grant ||
    !Object.keys(AUTO_SHARE_FIELDS).every(field => typeof grant[field] === 'boolean') ||
    (!grant.color && !grant.emotions)
  )
    return null;
  const a = grant.memberSince,
    b = scope.memberSince;
  if ((a == null) !== (b == null) || a?.seconds !== b?.seconds || a?.nanoseconds !== b?.nanoseconds)
    return null;
  return grant;
}
// Private records can never become automatic shares through editing. An update may
// only retain the same fields of a still-active projection created with its original.
export function automaticField(kind, draft, existing, grant) {
  if (!grant || draft.temporary) return '';
  const field = kind === 'emotion' ? 'emotions' : kind === 'color' ? 'color' : '';
  if (!field || !grant[field]) return '';
  if (draft.id && (!existing || existing.grant !== grant.grant || !Object.hasOwn(existing, field)))
    return '';
  return field;
}
export function projectExpression(draft, field) {
  if (field === 'color' && /^#[a-f0-9]{6}$/i.test(draft.color)) return { color: draft.color };
  if (
    field === 'emotions' &&
    Array.isArray(draft.emotions) &&
    draft.emotions.length &&
    draft.emotions.every(
      x =>
        typeof x === 'string' && x.trim() && x.length <= 30 && !x.startsWith('\uE000mind-color:'),
    )
  )
    return { emotions: draft.emotions.map(x => x.trim()) };
  return null;
}
export function teacherAutoViews(records, manual, students) {
  const roster = new Set(students.map(s => s.id));
  return records
    .filter(row => roster.has(row.authorUid) && !manual.has(row.recordId))
    .map(row => ({
      id: 'auto:' + row.authorUid + ':' + row.recordId,
      sourceId: row.recordId,
      studentId: row.authorUid,
      date: row.date,
      shared: true,
      submitted: false,
      sourceType: 'auto',
      autoShared: true,
      statistics: row.statistics === true,
      color: row.color || '',
      colorName: '',
      emotions: [...(row.emotions || [])],
      title: '',
      body: '',
      photo: '',
      photoName: '',
      feedback: '',
      feedbackEditable: false,
    }));
}
