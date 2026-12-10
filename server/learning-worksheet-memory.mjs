import { worksheetFail } from './learning-worksheet-core.mjs';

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
} = {}) {
  const data = new Map(
    Object.entries(documents).map(([path, value]) => [path, structuredClone(value)]),
  );
  let queue = Promise.resolve();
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
    authorize: async token => identityFor(token),
    read: async path => structuredClone(data.get(path) ?? null),
    async run({ identity, classId, studentId }, callback) {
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
        if (
          !classroom ||
          classroom.status === 'inactive' ||
          membership?.role !== identity.role ||
          membership.status !== 'active'
        )
          worksheetFail(403, 'CLASS_ACCESS_REQUIRED');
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
