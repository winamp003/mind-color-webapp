import { worksheetFail } from './learning-worksheet-core.mjs';
import { paperConsentActive } from '../src/school-roster.js';
import { decodeRecordContent } from '../src/domain.js';

const subjectTeaches = (assignment, classId) =>
  Boolean(assignment?.subjects?.some(item => item.classIds?.includes(classId)));

// This module has no Firebase/AI dependencies. Only the DEV server or synthetic
// tests may construct it; neither a request role nor a query string grants access.
export function createMemoryWorksheetDependencies({
  identities = {},
  classes = {},
  members = {},
  documents = {},
  provider = null,
  renderPdf = null,
  extractSource = null,
  now = Date.now,
  mockProviderAllowed = false,
  liveProviderAllowed = false,
  aiPolicy = null,
  // 추가 기능 2: subject-teacher duties (uid → { subjects: [{ subject, classIds }] }) and the
  // proposal provider. Students' chosen emotions, paper consents and roster names are read from
  // documents (privateRecords/…, paperConsents/…, schoolRoster/…), like the Firebase server.
  assignments = {},
  cohortProvider = null,
} = {}) {
  const data = new Map(
    Object.entries(documents).map(([path, value]) => [path, structuredClone(value)]),
  );
  let queue = Promise.resolve();
  const accessLogs = [];
  const activeStudent = (classId, uid) => {
    const learner = Object.values(identities).find(v => v.uid === uid),
      member = members[classId]?.[uid];
    return Boolean(
      learner &&
      !learner.disabled &&
      learner.role === 'student' &&
      member?.role === 'student' &&
      member.status === 'active',
    );
  };
  const classStudents = classId =>
    Object.keys(members[classId] ?? {})
      .filter(uid => activeStudent(classId, uid))
      .map(uid => {
        const roster = data.get('schoolRoster/' + uid);
        return {
          uid,
          name: roster?.name || members[classId][uid].displayName || '',
          label: roster?.label || '',
        };
      });
  const roomOf = id => ({
    id,
    name: classes[id]?.name || id,
    grade: classes[id]?.grade ?? null,
    section: classes[id]?.section ?? '',
  });
  const cohortSource = {
    async rooms(uid) {
      const rooms = new Map();
      for (const [id, room] of Object.entries(classes)) {
        if (room.status === 'inactive') continue;
        const member = members[id]?.[uid];
        const homeroom = member?.role === 'teacher' && member.status === 'active';
        const subjects = (assignments[uid]?.subjects ?? [])
          .filter(item => item.classIds?.includes(id))
          .map(item => item.subject);
        if (homeroom || subjects.length)
          rooms.set(id, {
            ...roomOf(id),
            duties: [...(homeroom ? ['homeroom'] : []), ...(subjects.length ? ['subject'] : [])],
            subjects,
          });
      }
      return [...rooms.values()];
    },
    async students(classId) {
      return classStudents(classId);
    },
    async gather({ classId, range, now: at }) {
      const students = classStudents(classId);
      const consented = new Set(
        students
          .filter(row =>
            paperConsentActive(data.get('paperConsents/' + row.uid), 'emotionWorksheet', at),
          )
          .map(row => row.uid),
      );
      const records = new Map();
      for (const uid of consented) {
        const prefix = 'privateRecords/' + uid + '/records/';
        records.set(
          uid,
          [...data]
            .filter(([key, value]) => key.startsWith(prefix) && value?.date)
            .map(([, value]) => value)
            .filter(value => value.date >= range.from && value.date <= range.to)
            // Only the date and the chosen emotion words, like select('date', 'emotions').
            .map(value => ({
              date: value.date,
              emotions: decodeRecordContent({ date: value.date, emotions: value.emotions })
                .emotions,
            })),
        );
      }
      return { students, consented, records };
    },
    async log(entry) {
      accessLogs.push(structuredClone(entry));
    },
  };
  function identityFor(token) {
    const identity = identities[token];
    if (!identity || identity.disabled || !['teacher', 'student'].includes(identity.role))
      worksheetFail(403, 'ACCESS_DENIED');
    return structuredClone(identity);
  }
  return {
    data,
    identities,
    classes,
    members,
    provider,
    renderPdf,
    extractSource,
    now,
    mockProviderAllowed,
    liveProviderAllowed,
    aiPolicy,
    accessLogs,
    assignments,
    cohortProvider,
    cohortSource,
    authorize: async token => identityFor(token),
    read: async path => structuredClone(data.get(path) ?? null),
    async run({ identity, classId, studentId, cohort = false }, callback) {
      let release;
      const preceding = queue;
      queue = new Promise(resolve => {
        release = resolve;
      });
      await preceding;
      try {
        if (
          !Object.values(identities).some(
            v => v.uid === identity.uid && v.role === identity.role && !v.disabled,
          )
        )
          worksheetFail(403, 'ACCESS_DENIED');
        const classroom = classes[classId],
          membership = members[classId]?.[identity.uid];
        const member = membership?.role === identity.role && membership.status === 'active';
        // A subject teacher reaches group and class worksheets only, for assigned classes.
        const access =
          !classroom || classroom.status === 'inactive'
            ? null
            : member
              ? identity.role === 'teacher'
                ? 'homeroom'
                : 'student'
              : cohort &&
                  identity.role === 'teacher' &&
                  subjectTeaches(assignments[identity.uid], classId)
                ? 'subject'
                : null;
        if (!access) worksheetFail(403, 'CLASS_ACCESS_REQUIRED');
        if (studentId) {
          const learner = Object.values(identities).find(v => v.uid === studentId),
            member = members[classId]?.[studentId];
          if (
            !learner ||
            learner.disabled ||
            learner.role !== 'student' ||
            member?.role !== 'student' ||
            member.status !== 'active'
          )
            worksheetFail(403, 'STUDENT_ACCESS_REQUIRED');
        }
        const pending = new Map();
        const store = {
          access,
          // Who receives a published group or class worksheet, checked at publish time.
          async cohortRecipients(sheet) {
            const roster = members[classId] ?? {};
            const emotionGroup = sheet.cohort.kind === 'group' && sheet.cohort.groupId !== 'basic';
            const candidates =
              sheet.cohort.kind === 'class'
                ? Object.keys(roster).filter(uid => roster[uid]?.role === 'student')
                : [...(sheet.cohort.members ?? [])];
            const at = now();
            const consenting = uid =>
              paperConsentActive(
                (pending.has('paperConsents/' + uid)
                  ? pending.get('paperConsents/' + uid)
                  : data.get('paperConsents/' + uid)) ?? null,
                'emotionWorksheet',
                at,
              );
            const active = candidates.filter(uid => activeStudent(classId, uid));
            const uids = active.filter(uid => !emotionGroup || consenting(uid));
            // C34: still in the class, but 감정 학습지 활용 has ended.
            const lapsed = emotionGroup ? active.filter(uid => !consenting(uid)) : [];
            return { uids, skipped: candidates.length - uids.length, lapsed };
          },
          async activeStudents(uids) {
            return uids.filter(uid => activeStudent(classId, uid));
          },
          classEpoch: classroom.consentEpoch ?? 0,
          classGrade: classroom.grade,
          forbiddenPersonalValues: classroom.forbiddenPersonalValues ?? [],
          get: async path =>
            structuredClone(pending.has(path) ? pending.get(path) : (data.get(path) ?? null)),
          list: async path =>
            [...new Map([...data, ...pending])]
              .filter(
                ([key]) => key.startsWith(path + '/') && !key.slice(path.length + 1).includes('/'),
              )
              .map(([, value]) => structuredClone(value)),
          set: (path, value) => pending.set(path, structuredClone(value)),
        };
        const result = await callback(store);
        for (const [path, value] of pending) data.set(path, value);
        return result;
      } finally {
        release();
      }
    },
  };
}
