import { dateKey } from './data.js';
import { getTeacherPeriod, isDateInTeacherPeriod } from './teacher-dashboard.js';

// This module is imported only by the DEV demo. It never inspects private records,
// chat, colours or photos and never creates a real notification.
export const DEMO_SUPPORT_STATUSES = Object.freeze({
  unreviewed: '확인 전',
  acknowledged: '교사 확인',
  counseling: '후속 조치 중',
  completed: '확인 완료',
});
const scenarios = Object.freeze({
  'safety-request': {
    kind: 'safety',
    label: '신속한 안전 확인 요청',
    explanation:
      '가상 학생이 현재 안전에 관해 교사의 도움을 직접 요청한 예시입니다. 담당 교사가 직접 상황을 확인해야 하며 자동 진단이 아닙니다.',
  },
  'repeated-bullying': {
    kind: 'relationship',
    label: '반복되는 관계 어려움 확인',
    explanation:
      '가상 학생이 반복되는 따돌림 경험을 공유하고 도움을 요청한 예시입니다. 교사가 학생의 표현과 상황을 직접 확인합니다.',
  },
  'explicit-help': {
    kind: 'help',
    label: '학생의 도움 요청',
    explanation: '가상 학생이 교사와 이야기하고 싶다고 직접 요청한 예시입니다.',
  },
});
export function assessSyntheticSupport(source) {
  if (
    !source ||
    source.demo !== true ||
    source.active === false ||
    !(source.shared === true || source.submitted === true)
  )
    return null;
  // Declared synthetic scenarios only. Keywords in a body, quotation or negation
  // are deliberately not a classifier or a reason to create an alert.
  return source.studentRequestedHelp === true
    ? structuredClone(scenarios[source.demoSupportScenario] || null)
    : null;
}
export function createTeacherSupportDemo({ clock = () => new Date().toISOString() } = {}) {
  const entries = new Map();
  let helpSequence = 0;
  function sync(records) {
    for (const source of records) {
      const result = assessSyntheticSupport(source);
      if (!result) continue;
      const id = 'support-' + source.id;
      if (!entries.has(id))
        entries.set(id, {
          id,
          classId: source.classId,
          studentId: source.studentId,
          sourceId: source.id,
          sourceKind: source.submitted ? 'submission' : 'share',
          date: source.date,
          createdAt: clock(),
          requestedHelp: source.studentRequestedHelp === true,
          status: 'unreviewed',
          ...result,
          history: [],
          mock: true,
        });
    }
  }
  function getAlerts({
    records = [],
    students = [],
    classId,
    period = 'week',
    anchor = dateKey(),
  } = {}) {
    sync(records);
    const roster = new Set(students.map(student => student.id));
    const accessible = new Set(
      records
        .filter(
          record =>
            record.classId === classId &&
            record.active !== false &&
            (record.shared === true || record.submitted === true),
        )
        .map(record => record.id),
    );
    const range = getTeacherPeriod({ period, anchor });
    return [...entries.values()]
      .filter(
        entry =>
          entry.classId === classId &&
          roster.has(entry.studentId) &&
          isDateInTeacherPeriod(entry.date, range) &&
          (entry.sourceKind === 'help' || accessible.has(entry.sourceId)),
      )
      .map(entry => structuredClone(entry));
  }
  function update({ id, status, reason, visibleAlerts = [] } = {}) {
    if (!visibleAlerts.some(alert => alert.id === id) || !entries.has(id))
      return { ok: false, error: '현재 학급과 동의 범위에서 확인할 수 없는 요청입니다.' };
    if (!Object.hasOwn(DEMO_SUPPORT_STATUSES, status))
      return { ok: false, error: '처리 상태를 확인해 주세요.' };
    const note = String(reason || '').trim();
    if (!note || note.length > 400)
      return { ok: false, error: '확인 또는 후속 조치 사유를 1~400자로 입력해 주세요.' };
    const entry = entries.get(id);
    if (entry.status === status) return { ok: false, error: '변경할 상태를 선택해 주세요.' };
    entry.history.push({
      from: entry.status,
      to: status,
      reason: note,
      at: clock(),
      actor: '가상 담당 교사',
    });
    entry.status = status;
    return { ok: true };
  }
  function submitHelp({ classId, studentId, message, consent, classes = [], students = [] } = {}) {
    // The caller supplies only this virtual student's eligible memberships, not
    // the global class list. It also supplies the selected class's active roster.
    const text = String(message || '').trim();
    if (
      !classes.some(classroom => classroom.id === classId && classroom.status === 'active') ||
      !students.some(student => student.id === studentId)
    )
      return { ok: false, error: '도움 요청을 보낼 가상 소속 학급을 선택해 주세요.' };
    if (consent !== true)
      return { ok: false, error: '전송 범위를 확인하고 자발적으로 동의해 주세요.' };
    if (!text || text.length > 400)
      return { ok: false, error: '교사에게 직접 전할 내용을 1~400자로 입력해 주세요.' };
    const at = clock(),
      id = 'support-local-help-' + ++helpSequence;
    entries.set(id, {
      id,
      classId,
      studentId,
      sourceId: id,
      sourceKind: 'help',
      date: dateKey(),
      createdAt: at,
      requestedHelp: true,
      status: 'unreviewed',
      kind: 'help',
      label: '학생의 도움 요청',
      explanation: text,
      history: [],
      mock: true,
    });
    return { ok: true, id };
  }
  function withdrawHelp(id) {
    if (entries.get(id)?.sourceKind === 'help') {
      entries.delete(id);
      return true;
    }
    return false;
  }
  function reset() {
    entries.clear();
    helpSequence = 0;
  }
  return { getAlerts, update, submitHelp, withdrawHelp, reset };
}
