// 관리 이력 rows for the administrator (server/staff-firebase.mjs history, server/staff-core.mjs).
// Every access log is still written one per request; only the list shown is grouped. A run of
// 우수작 선정 requests (one per class for the numbers, one per few students for the AI) by the same
// teacher becomes one row with its entries, so the 50-row page keeps 업무·동의서·승인·가리기 changes
// in sight. Pure functions only: the rows carry who, when, which class and how many, never content.
export const HISTORY_LIMIT = 50;
// Raw entries read before grouping (bounded); a group older than this may show only in part.
export const RAW_ACCESS_LIMIT = 500;
export const RAW_CHANGE_LIMIT = 200;
// Requests of one run follow each other within seconds; a longer pause starts a new row.
export const GROUP_GAP_MS = 2 * 60 * 1000;
export const GROUPED_ACTIONS = Object.freeze(['excellence-overview', 'excellence-recommend']);

const newestFirst = (a, b) => (Number(b.at) || 0) - (Number(a.at) || 0);
// rows: access logs, any order. Returns rows newest first, with runs folded into one
// { type: 'access-group' } row each. A numbers run never holds the same class twice (a second
// pass over a class is a new run, e.g. 다시 불러오기).
export function groupAccessRows(rows) {
  const open = new Map();
  const out = [];
  for (const row of [...rows].sort(newestFirst)) {
    if (!GROUPED_ACTIONS.includes(row.action)) {
      out.push({ row });
      continue;
    }
    const key = row.actorUid + '|' + row.action;
    const group = open.get(key);
    const repeated =
      row.action === 'excellence-overview' && row.classId && group?.classIds.has(row.classId);
    if (group && group.from - (Number(row.at) || 0) <= GROUP_GAP_MS && !repeated) {
      group.entries.push(row);
      group.from = Number(row.at) || 0;
      if (row.classId) group.classIds.add(row.classId);
      continue;
    }
    const next = {
      entries: [row],
      from: Number(row.at) || 0,
      classIds: new Set(row.classId ? [row.classId] : []),
    };
    open.set(key, next);
    out.push(next);
  }
  return out.map(item => {
    if (item.row) return item.row;
    if (item.entries.length === 1) return item.entries[0];
    const [newest] = item.entries;
    return {
      id: 'group-' + newest.id,
      type: 'access-group',
      at: newest.at,
      from: item.from,
      actorUid: newest.actorUid,
      duty: newest.duty,
      action: newest.action,
      classes: item.classIds.size,
      count: item.entries.reduce((sum, entry) => sum + (Number(entry.count) || 0), 0),
      entries: item.entries,
    };
  });
}

// Change types shown under another type's filter: an approval's cancellation (가입·승인 개편 v2,
// 3C) is listed with the approvals.
const FILTERED_WITH = Object.freeze({ 'approval-cancel': 'approval' });
// What a change row says in words when the screen has no wording of its own for its type.
export const CHANGE_LABELS = Object.freeze({ 'approval-cancel': '승인 취소' });
// type: 'all' (changes and access logs), 'changes' (every change), 'access' (access logs only)
// or one change type ('duty', 'consent', 'approval', 'roster'). Grouping comes before the limit.
export function buildHistory(type, { changes = [], access = [] }) {
  const changeRows =
    type === 'access'
      ? []
      : changes.filter(
          row =>
            type === 'all' ||
            type === 'changes' ||
            row.type === type ||
            FILTERED_WITH[row.type] === type,
        );
  const accessRows =
    type === 'all' || type === 'access'
      ? groupAccessRows(access.map(row => ({ ...row, type: 'access' })))
      : [];
  return [...changeRows, ...accessRows].sort(newestFirst).slice(0, HISTORY_LIMIT);
}

// What the browser receives: names instead of UIDs where known, class names for access entries.
export function presentHistory(rows, label, classNames = new Map()) {
  const entry = row => ({
    id: row.id,
    at: row.at,
    classId: row.classId || '',
    className: classNames.get(row.classId) || '',
    count: row.count,
  });
  return rows.map(row => {
    const base = {
      id: row.id,
      type: row.type,
      at: row.at,
      actorUid: row.actorUid,
      actorName: label(row.actorUid),
      targetUid: row.targetUid || '',
      targetName: row.targetUid ? label(row.targetUid) : '',
    };
    if (row.type === 'access-group')
      return {
        ...base,
        from: row.from,
        duty: row.duty,
        action: row.action,
        classes: row.classes,
        count: row.count,
        entries: row.entries.map(entry),
      };
    if (row.type === 'access')
      return {
        ...base,
        duty: row.duty,
        action: row.action,
        classId: row.classId || '',
        className: classNames.get(row.classId) || '',
        count: row.count,
      };
    return {
      ...base,
      summary: row.summary || {},
      ...(Object.hasOwn(CHANGE_LABELS, row.type) ? { label: CHANGE_LABELS[row.type] } : {}),
    };
  });
}
// Every UID a page of rows names (actors and targets, group entries share the actor).
export const historyUids = rows => [
  ...new Set(rows.flatMap(row => [row.actorUid, row.targetUid]).filter(Boolean)),
];
