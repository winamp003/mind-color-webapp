import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { verifyAccountAccess, accountGateRef, accountGateAllows } from './account-access.mjs';
import { accountManagementLock } from './user-approval-firebase.mjs';
import { worksheetFail } from './learning-worksheet-core.mjs';
import { createLiveLearningResearchProvider } from './learning-research-live.mjs';
import {
  createLearningGenerationProvider,
  createAssistGenerationProvider,
} from './learning-generation-live.mjs';
import { createLearningAiPolicy } from './learning-ai-policy.mjs';
import { isConsentActive } from '../src/consent-policy.js';
import { paperConsentActive } from '../src/school-roster.js';
import { assignmentView } from './staff-firebase.mjs';
import { subjectTeaches } from './staff-access-core.mjs';
import { firebaseCohortSource } from './learning-cohort-firebase.mjs';
import { createCohortLiveProvider } from './learning-cohort-live.mjs';
import { COHORT_MAX_RECIPIENTS } from './learning-cohort.mjs';

// An active student member of the class whose enrollment mirror agrees (publish recipients).
const activeIn = (member, mirror, classId) =>
  member?.role === 'student' &&
  member.status === 'active' &&
  mirror?.role === 'student' &&
  mirror.status === 'active' &&
  (mirror.classId === undefined || mirror.classId === classId);

export function firebaseLearningWorksheetDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
  provider = null,
  renderPdf = null,
  extractSource = null,
  fetchImpl = globalThis.fetch,
  cohortProvider = null,
} = {}) {
  function services() {
    const local =
      env.NODE_ENV === 'test' &&
      env.CHAT_ALLOW_EMULATORS === 'true' &&
      env.FIREBASE_PROJECT_ID?.startsWith('demo-') &&
      [env.FIREBASE_AUTH_EMULATOR_HOST, env.FIRESTORE_EMULATOR_HOST].every(host =>
        /^(127\.0\.0\.1|localhost):\d+$/.test(host || ''),
      ) &&
      env.NETLIFY !== 'true' &&
      env.VERCEL !== '1';
    if (!local && env.LEARNING_WORKSHEETS_ENABLED !== 'true')
      worksheetFail(503, 'LEARNING_NOT_CONFIGURED');
    return servicesFactory();
  }
  const mockProviderAllowed =
    env.NODE_ENV === 'test' &&
    env.CHAT_ALLOW_EMULATORS === 'true' &&
    env.FIREBASE_PROJECT_ID?.startsWith('demo-') &&
    env.NETLIFY !== 'true' &&
    env.VERCEL !== '1';
  const research = createLiveLearningResearchProvider({ env, fetchImpl }),
    generation = createLearningGenerationProvider({ env, fetchImpl }),
    assistGeneration = createAssistGenerationProvider({ env, fetchImpl });
  const liveProvider = {
    mode: 'live',
    trustedLive: true,
    get canSearch() {
      return research.canSearch;
    },
    search: options => research.search(options),
    generate: (input, options) => generation.generate(input, options),
    // Levels 2 and 6 call OpenAI only with LEARNING_ASSIST_AI_ENABLED (C36); see the provider.
    get assistReady() {
      return assistGeneration.ready;
    },
    generateAssist: (input, options) => assistGeneration.generateAssist(input, options),
    validateEvidence: (e, c) => research.validateEvidence(e, c),
  };
  // 추가 기능 2: group and class worksheets. The proposal adapter stays off unless
  // LEARNING_COHORT_AI_ENABLED is true; tests and the local emulator may pass a mock.
  const cohortLive = createCohortLiveProvider({ env, fetchImpl });
  async function authorize(token) {
    const identity = await verifyFirebaseToken(token, { servicesFactory: services });
    const user = await services().auth.getUser(identity.uid);
    if (
      user.disabled ||
      !['teacher', 'student'].includes(identity.role) ||
      user.customClaims?.role !== identity.role
    )
      worksheetFail(403, 'ACCESS_DENIED');
    return identity;
  }
  return {
    authorize,
    provider: mockProviderAllowed && provider ? provider : liveProvider,
    mockProviderAllowed,
    liveProviderAllowed: !mockProviderAllowed && env.LEARNING_WORKSHEETS_ENABLED === 'true',
    aiPolicy: createLearningAiPolicy(env),
    cohortProvider: mockProviderAllowed && cohortProvider ? cohortProvider : cohortLive,
    cohortSource: firebaseCohortSource({ servicesFactory, env }),
    renderPdf:
      renderPdf ?? (async value => (await import('./worksheet-pdf.mjs')).renderWorksheetPdf(value)),
    extractSource:
      extractSource ??
      (async value => (await import('./worksheet-import.mjs')).extractWorksheetSource(value)),
    read: async path => {
      const snap = await services().db.doc(path).get();
      return snap.exists ? snap.data() : null;
    },
    async run({ identity, classId, studentId, cohort = false }, callback) {
      const { db, auth } = services();
      const actor = await auth.getUser(identity.uid);
      if (actor.disabled || actor.customClaims?.role !== identity.role)
        worksheetFail(403, 'ACCESS_DENIED');
      let learner = null;
      if (studentId) {
        try {
          learner = await auth.getUser(studentId);
        } catch {
          worksheetFail(403, 'STUDENT_ACCESS_REQUIRED');
        }
        if (learner.disabled || learner.customClaims?.role !== 'student')
          worksheetFail(403, 'STUDENT_ACCESS_REQUIRED');
      }
      return db.runTransaction(async transaction => {
        await verifyAccountAccess(db, identity, transaction);
        const classRef = db.doc('classes/' + classId),
          memberRef = classRef.collection('members').doc(identity.uid),
          mirrorRef = db.doc('users/' + identity.uid + '/enrollments/' + classId);
        const [classSnap, member, mirror, lock] = await transaction.getAll(
          classRef,
          memberRef,
          mirrorRef,
          accountManagementLock(db),
        );
        if (lock.exists) worksheetFail(409, 'ACCOUNT_CHANGE_BUSY');
        const classActive = classSnap.exists && (classSnap.data().status ?? 'active') === 'active';
        const memberActive =
          member.data()?.status === 'active' &&
          member.data()?.role === identity.role &&
          mirror.data()?.status === 'active' &&
          mirror.data()?.role === identity.role;
        let access =
          classActive && memberActive
            ? identity.role === 'teacher'
              ? 'homeroom'
              : 'student'
            : null;
        // A subject teacher (no class membership) reaches group and class worksheets only, for
        // classes in their current subject assignment, read in the same transaction.
        if (classActive && !access && cohort && identity.role === 'teacher') {
          const assignment = await transaction.get(db.doc('staffAssignments/' + identity.uid));
          if (
            (env.STAFF_DUTIES_ENABLED === 'true' || mockProviderAllowed) &&
            subjectTeaches(assignmentView(assignment.data()), classId)
          )
            access = 'subject';
        }
        if (!access) worksheetFail(403, 'CLASS_ACCESS_REQUIRED');
        let learnerNames = [];
        if (studentId) {
          const [targetMember, targetMirror, gate] = await transaction.getAll(
            classRef.collection('members').doc(studentId),
            db.doc('users/' + studentId + '/enrollments/' + classId),
            accountGateRef(db, studentId),
          );
          learnerNames = [targetMember.data()?.displayName];
          if (
            targetMember.data()?.role !== 'student' ||
            targetMember.data()?.status !== 'active' ||
            targetMirror.data()?.role !== 'student' ||
            targetMirror.data()?.status !== 'active'
          )
            worksheetFail(403, 'STUDENT_ACCESS_REQUIRED');
          if (
            !accountGateAllows(
              {
                ...learner.customClaims,
                uid: studentId,
                auth_time: Math.floor(Date.now() / 1000) + 1,
              },
              gate.exists ? gate.data() : undefined,
            )
          )
            worksheetFail(403, 'STUDENT_ACCESS_REQUIRED');
        }
        // Buffer every write until all core reads finish. Firestore transactions
        // can then retry on consent, membership, version or account-gate changes.
        const writes = [];
        const store = {
          access,
          // Who receives a published group or class worksheet, read at publish time: active
          // student members with an active enrollment mirror, and for an emotion group also
          // this school year's paper consent item 감정 학습지 활용.
          async cohortRecipients(sheet) {
            const emotionGroup = sheet.cohort.kind === 'group' && sheet.cohort.groupId !== 'basic';
            let candidates;
            if (sheet.cohort.kind === 'class') {
              const snap = await transaction.get(
                classRef
                  .collection('members')
                  .where('role', '==', 'student')
                  .where('status', '==', 'active')
                  .limit(COHORT_MAX_RECIPIENTS + 1),
              );
              if (snap.size > COHORT_MAX_RECIPIENTS) worksheetFail(409, 'COHORT_CLASS_TOO_LARGE');
              candidates = snap.docs.map(doc => doc.id);
            } else candidates = [...(sheet.cohort.members ?? [])];
            if (!candidates.length) return { uids: [], skipped: 0 };
            const refs = candidates.flatMap(uid => [
              classRef.collection('members').doc(uid),
              db.doc('users/' + uid + '/enrollments/' + classId),
              ...(emotionGroup ? [db.doc('paperConsents/' + uid)] : []),
            ]);
            const snaps = await transaction.getAll(...refs);
            const step = emotionGroup ? 3 : 2,
              at = Date.now();
            const uids = [],
              lapsed = [];
            candidates.forEach((uid, index) => {
              if (!activeIn(snaps[index * step].data(), snaps[index * step + 1].data(), classId))
                return;
              if (
                !emotionGroup ||
                paperConsentActive(snaps[index * step + 2].data(), 'emotionWorksheet', at)
              )
                uids.push(uid);
              // C34: still in the class, but 감정 학습지 활용 has ended.
              else lapsed.push(uid);
            });
            return { uids, skipped: candidates.length - uids.length, lapsed };
          },
          // C34: who on a run's late list is still an active student of this class.
          async activeStudents(list) {
            if (!list.length) return [];
            const snaps = await transaction.getAll(
              ...list.flatMap(uid => [
                classRef.collection('members').doc(uid),
                db.doc('users/' + uid + '/enrollments/' + classId),
              ]),
            );
            return list.filter((uid, index) =>
              activeIn(snaps[index * 2].data(), snaps[index * 2 + 1].data(), classId),
            );
          },
          classEpoch: classSnap.data().consentEpoch ?? 0,
          classGrade: classSnap.data().grade,
          // Read only when granting or using an emotion-specific permission. The
          // same transaction also checks the individual copy and class membership.
          async currentLearningGrant() {
            if (!studentId) worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
            const snapshot = await transaction.get(db.doc('studentConsents/' + studentId));
            const policy = snapshot.data();
            if (
              !isConsentActive(policy, 'learning') ||
              typeof policy.learningGrant !== 'string' ||
              !policy.learningGrant.trim()
            )
              worksheetFail(409, 'LEARNING_CONSENT_REQUIRED');
            return policy.learningGrant;
          },
          forbiddenPersonalValues: [
            identity.uid,
            actor.email,
            actor.displayName,
            member.data()?.displayName,
            studentId,
            learner?.email,
            learner?.displayName,
            ...learnerNames,
          ].filter(Boolean),
          async get(path) {
            const snap = await transaction.get(db.doc(path));
            return snap.exists ? snap.data() : null;
          },
          async list(path) {
            let query = db.collection(path);
            if (path === 'learningWorksheets' || path === 'learningCohorts')
              query = query.where('classId', '==', classId);
            const snap = await transaction.get(query.limit(251));
            if (snap.size > 250) worksheetFail(409, 'WORKSHEET_LIST_LIMIT');
            return snap.docs.map(doc => doc.data());
          },
          set(path, value) {
            writes.push([path, structuredClone(value)]);
          },
        };
        const result = await callback(store);
        for (const [path, value] of writes) transaction.set(db.doc(path), value);
        return result;
      });
    },
  };
}
