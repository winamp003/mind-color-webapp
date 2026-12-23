import {
  activeAutoShare,
  automaticField,
  projectExpression,
  teacherAutoViews,
} from '../auto-sharing.js';
import { signalAutomaticChange, createTeacherAutoFeed } from './auto-sharing.js';
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
  setDoc,
  disableNetwork,
  enableNetwork,
} from 'firebase/firestore';
import { encodeRecordContent, decodeRecordContent, compareRecordsNewestFirst } from '../domain.js';
import {
  feedbackRecordKey,
  feedbackThread,
  homeroomCommentsByRecord,
  mergeFeedbackThreads,
  normalizeFeedbackInput,
} from '../feedback-notes.js';
import { createFirestoreReflections } from './reflections.js';
const blankAssignment = () => ({
  id: '',
  title: '등록된 수행평가가 없어요',
  description: '승인된 학급에 활동이 등록되면 제출할 수 있어요.',
  dueDate: '',
});
const fields = ['title', 'body', 'color', 'colorName', 'emotions', 'date'];
// A copy carries the student's confirmed summary only when the private record has one, so the
// copy stays identical to its source (firestore.rules source()).
const contentOf = value => ({
  ...Object.fromEntries(fields.map(key => [key, value[key]])),
  ...(value.mindSummary !== undefined ? { mindSummary: value.mindSummary } : {}),
});
// 3C: an account without a role (approval cancelled) only learns whether a notice waits. The
// field is a server-written hint, never authority; the server answers what it holds.
export async function readNoticePending(db, uid) {
  if (!db || !uid) return false;
  const snapshot = await getDocFromServer(doc(db, 'users', uid));
  return snapshot.exists() && snapshot.data().noticePending === true;
}
export function createFirebaseRepository({
  db,
  uid,
  role,
  getToken,
  getConsent = () => null,
  onChange = () => {},
  onError = () => {},
  onClassReady = () => {},
  // Called once the account's own users document is read (가입·승인 개편 v2: 내 학교 정보).
  onProfile = () => {},
  // Staff duties on: the student also reads homeroom comments on their own records.
  homeroomComments = false,
}) {
  if (!db || !uid || !['student', 'teacher', 'admin'].includes(role))
    throw Error('인증된 사용자 정보가 필요합니다.');
  let stopped = false,
    classVersion = 0,
    selectedClass = '',
    selectedClassName = '',
    selectedClassActive = false,
    profile = { displayName: '' },
    classList = [],
    roster = [],
    currentAssignment = blankAssignment();
  let originals = new Map(),
    shared = new Map(),
    submissions = new Map(),
    activities = new Map(),
    feedbacks = new Map(),
    // Stage 7 add-on 1: later comments under each feedback document (target id → notes).
    feedbackNotes = new Map(),
    // Homeroom comments on the student's own records, by record id (not class-scoped).
    homeroomNotes = new Map();
  let selectedEpoch = 0,
    classOperational = true,
    enrollmentStarted = false;
  let automatic = new Map(),
    memberSince = null;
  // Stage 7: the student's own "마음 돌아보기" notes; owner-only and never copied (firestore.rules).
  const reflections = role === 'student' ? createFirestoreReflections({ db, uid }) : null;
  const feed = createTeacherAutoFeed({
    getToken,
    onChange: () => {
      if (!stopped) notify();
    },
  });
  function autoScope() {
    return {
      classId: selectedClass,
      className: selectedClassName,
      teacherEpoch: selectedEpoch,
      memberSince,
      active:
        !stopped &&
        selectedClassActive &&
        classOperational &&
        classList.some(c => c.id === selectedClass && c.status === 'active'),
    };
  }
  function activeGrant() {
    return activeAutoShare(getConsent(), autoScope());
  }
  function currentProjection(id) {
    const copy = automatic.get(id),
      grant = activeGrant();
    return grant &&
      copy?.authorUid === uid &&
      copy.grant === grant.grant &&
      copy.teacherEpoch === selectedEpoch
      ? copy
      : null;
  }
  function sharingPlan(kind, draft) {
    const grant = getConsent()?.busy ? null : activeGrant(),
      previous = currentProjection(draft.id);
    const field = automaticField(kind, draft, previous, grant);
    return {
      field,
      className: selectedClassName,
      statistics: !!grant?.statistics,
      existingAuto: !!previous,
      manual: shared.has(draft.id) || !!draft.submitted,
      grant: field ? grant.grant : null,
    };
  }
  const teacherQuery = reference =>
    selectedEpoch > 0 ? query(reference, where('teacherEpoch', '==', selectedEpoch)) : reference;
  const rootUnsubs = new Set(),
    classUnsubs = new Set(),
    feedbackUnsubs = new Map(),
    noteUnsubs = new Map();
  const sharedTarget = record => ({
    id: `shared_${record.recordId}`,
    targetType: 'shared',
    recordId: record.recordId,
    activityId: '',
    studentUid: record.authorUid,
  });
  const escapeId = value => String(value).replace(/%/g, '%25').replace(/\|/g, '%7C');
  const submissionTarget = record => ({
    id: `submission-v2_${escapeId(record.activityId)}|${escapeId(record.recordId)}`,
    legacyId: `submission_${record.activityId}_${record.recordId}`,
    targetType: 'submission',
    recordId: record.recordId,
    activityId: record.activityId,
    studentUid: record.authorUid,
  });
  const matchesTarget = (data, target) =>
    data &&
    data.targetType === target.targetType &&
    data.recordId === target.recordId &&
    data.activityId === target.activityId &&
    data.studentUid === target.studentUid;
  async function readFeedback(target, classId) {
    for (const id of [target.id, target.legacyId].filter(Boolean)) {
      try {
        const ref = doc(db, 'classes', classId, 'feedback', id),
          snapshot = await getDocFromServer(ref);
        if (snapshot.exists() && matchesTarget(snapshot.data(), target))
          return { ref, data: snapshot.data() };
      } catch (error) {
        if (error.code !== 'permission-denied') throw error;
      }
    }
    return { ref: doc(db, 'classes', classId, 'feedback', target.id), data: null };
  }
  const notify = () => {
    if (!stopped) onChange();
  };
  const report = error => {
    if (!stopped) onError(error);
  };
  function stopGroup(group) {
    for (const unsubscribe of group) unsubscribe();
    group.clear();
  }
  function stopNotes(targetId) {
    noteUnsubs.get(targetId)?.unsubscribe();
    noteUnsubs.delete(targetId);
    feedbackNotes.delete(targetId);
  }
  function stopFeedback() {
    for (const unsubscribe of feedbackUnsubs.values()) unsubscribe();
    feedbackUnsubs.clear();
    feedbacks.clear();
    for (const targetId of [...noteUnsubs.keys()]) stopNotes(targetId);
    feedbackNotes.clear();
  }
  // Later comments live under the feedback document that exists for the target. They are
  // watched only while that document is visible, so a withdrawn copy hides them at once.
  function watchNotes(target, headerId, version) {
    if (noteUnsubs.get(target.id)?.headerId === headerId) return;
    stopNotes(target.id);
    if (!headerId || stopped || version !== classVersion) return;
    const unsubscribe = onSnapshot(
      collection(db, 'classes', selectedClass, 'feedback', headerId, 'notes'),
      { includeMetadataChanges: true },
      snapshot => {
        if (stopped || version !== classVersion || snapshot.metadata.fromCache) return;
        feedbackNotes.set(
          target.id,
          snapshot.docs.map(item => ({ ...item.data({ serverTimestamps: 'none' }), id: item.id })),
        );
        notify();
      },
      error => {
        if (stopped || version !== classVersion) return;
        feedbackNotes.delete(target.id);
        notify();
        if (error.code !== 'permission-denied') report(error);
      },
    );
    noteUnsubs.set(target.id, { headerId, unsubscribe });
  }
  // Releases the class load that is waiting for its first snapshots. Its listeners are about to be
  // stopped and ignore anything for an older version, so without this the wait never ended: a
  // class picked while the first class was still loading left the app on "기록을 준비하고 있어요"
  // forever (2026-12-22, teacher-dashboard.spec.js).
  let releaseClassWait = () => {};
  function clearClass() {
    classVersion++;
    releaseClassWait();
    stopGroup(classUnsubs);
    stopFeedback();
    automatic.clear();
    feed.clear();
    memberSince = null;
    selectedClass = '';
    selectedClassName = '';
    selectedClassActive = false;
    selectedEpoch = 0;
    classOperational = true;
    roster = [];
    shared.clear();
    submissions.clear();
    activities.clear();
    currentAssignment = blankAssignment();
  }
  function watch(target, apply, group, version = null, sensitive = false) {
    const ready = new Promise((resolve, reject) => {
      let initialized = false;
      const unsubscribe = onSnapshot(
        target,
        { includeMetadataChanges: true },
        snapshot => {
          if (stopped || (version !== null && version !== classVersion)) return;
          if (snapshot.metadata.fromCache) {
            if (role === 'teacher' && sensitive) apply(null);
            return;
          }
          apply(snapshot);
          if (!initialized) {
            initialized = true;
            resolve();
          }
        },
        error => {
          if (stopped || (version !== null && version !== classVersion)) return;
          apply(null);
          report(error);
          if (!initialized) {
            initialized = true;
            reject(error);
          }
        },
      );
      group.add(unsubscribe);
    });
    ready.catch(() => {});
    return ready;
  }
  function syncFeedback() {
    if (!selectedClass || stopped) return;
    const targets = [...shared.values()]
      .map(sharedTarget)
      .concat([...submissions.values()].filter(record => record.active).map(submissionTarget));
    const wanted = new Map(targets.map(target => [target.id, target]));
    for (const [id, unsubscribe] of feedbackUnsubs) {
      if (!wanted.has(id)) {
        unsubscribe();
        feedbackUnsubs.delete(id);
        feedbacks.delete(id);
        stopNotes(id);
      }
    }
    const version = classVersion;
    for (const target of wanted.values()) {
      if (feedbackUnsubs.has(target.id)) continue;
      const variants = new Map();
      const apply = () => {
        if (stopped || version !== classVersion) return;
        const headerId = variants.has(target.id)
          ? target.id
          : variants.has(target.legacyId)
            ? target.legacyId
            : '';
        const value = variants.get(headerId);
        // The document id goes along so the author's own comments can be hidden (decision C1).
        if (value) feedbacks.set(target.id, { ...value, id: headerId });
        else feedbacks.delete(target.id);
        watchNotes(target, headerId, version);
        notify();
      };
      const unsubscribers = [target.id, target.legacyId].filter(Boolean).map(id =>
        onSnapshot(
          doc(db, 'classes', selectedClass, 'feedback', id),
          { includeMetadataChanges: true },
          snapshot => {
            if (stopped || version !== classVersion || snapshot.metadata.fromCache) return;
            const data = snapshot.exists() ? snapshot.data() : null;
            if (matchesTarget(data, target)) variants.set(id, data);
            else variants.delete(id);
            apply();
          },
          error => {
            variants.delete(id);
            apply();
            if (error.code !== 'permission-denied') report(error);
          },
        ),
      );
      feedbackUnsubs.set(target.id, () => unsubscribers.forEach(unsubscribe => unsubscribe()));
    }
  }
  function changed() {
    syncFeedback();
    notify();
  }
  // Stage 7 add-on 1: comments belong to the student's record (feedbackRecordKey), not to one
  // copy. Each consented copy (shared, active submission) is the place a comment is stored and
  // its consent check; one record's copies show one conversation.
  function threadParts() {
    const parts = new Map();
    const add = (record, source, target) => {
      const key = feedbackRecordKey(selectedClass, record.authorUid, record.recordId);
      if (!parts.has(key)) parts.set(key, []);
      parts.get(key).push({ source, target });
    };
    for (const record of shared.values()) add(record, 'shared', sharedTarget(record));
    for (const record of submissions.values())
      if (record.active) add(record, 'submission', submissionTarget(record));
    return parts;
  }
  function mergedThread(parts = [], viewerUid = '', recordComments = []) {
    return mergeFeedbackThreads(
      parts
        .map(({ source, target }) => ({
          source,
          entries: feedbackThread({
            header: feedbacks.get(target.id),
            notes: feedbackNotes.get(target.id),
            uid: viewerUid,
            headerId: viewerUid ? feedbacks.get(target.id)?.id || '' : '',
          }),
        }))
        // Homeroom comments on the private record itself (staff-access server), once each.
        .concat(recordComments.length ? [{ source: 'record', entries: recordComments }] : []),
    );
  }
  function studentView(record, parts = threadParts()) {
    const copies = [...submissions.values()].filter(
      item => item.recordId === record.id && item.active,
    );
    const share = shared.get(record.id),
      messages = [];
    if (share) {
      const feedback = feedbacks.get(sharedTarget(share).id);
      if (feedback?.text) messages.push(feedback.text);
    }
    for (const copy of copies) {
      const feedback = feedbacks.get(submissionTarget(copy).id);
      if (feedback?.text) messages.push(`[수행평가] ${feedback.text}`);
    }
    // Every comment of the shared copy and of each active submission copy, oldest first.
    const thread = mergedThread(
      parts.get(feedbackRecordKey(selectedClass, uid, record.id)),
      '',
      homeroomNotes.get(record.id) || [],
    );
    const currentShare = Boolean(share) && (share.teacherEpoch || 0) === selectedEpoch;
    const currentSubmission = copies.some(copy => (copy.teacherEpoch || 0) === selectedEpoch);
    return {
      ...decodeRecordContent(record),
      studentId: uid,
      photo: '',
      photoName: '',
      autoShared: !!currentProjection(record.id),
      shared: Boolean(share),
      submitted: copies.length > 0,
      sharedForCurrentTeacher: currentShare,
      submittedForCurrentTeacher: currentSubmission,
      needsTeacherConsent:
        (Boolean(share) || copies.length > 0) && !currentShare && !currentSubmission,
      feedback: messages.join('\n\n'),
      feedbackThread: thread,
      submissionSnapshots: copies.map(decodeRecordContent),
    };
  }
  function studentViews() {
    // Same-day records come newest first, so the home cards open the record the student just saved.
    const parts = threadParts();
    return [...originals.values()]
      .map(record => studentView(record, parts))
      .sort(compareRecordsNewestFirst);
  }
  function teacherViews() {
    if (globalThis.navigator?.onLine === false) return [];
    const parts = threadParts();
    const make = (record, type) => {
      const recordKey = feedbackRecordKey(selectedClass, record.authorUid, record.recordId);
      const target = type === 'shared' ? sharedTarget(record) : submissionTarget(record);
      const feedback = feedbacks.get(target.id);
      return {
        ...decodeRecordContent(record),
        id:
          type === 'shared'
            ? `shared:${record.recordId}`
            : `submission:${encodeURIComponent(record.activityId)}:${encodeURIComponent(record.recordId)}`,
        sourceId: record.recordId,
        sourceType: type,
        activityId: record.activityId || '',
        studentId: record.authorUid,
        photo: '',
        photoName: '',
        shared: type === 'shared',
        submitted: type === 'submission',
        feedback: feedback?.text || '',
        feedbackAuthorUid: feedback?.authorUid || '',
        feedbackRecordKey: recordKey,
        feedbackThread: mergedThread(parts.get(recordKey), uid),
        // Comments are never edited; any current teacher of the class may add one.
        feedbackEditable: true,
      };
    };
    return [...shared.values()]
      .map(record => make(record, 'shared'))
      .concat(teacherAutoViews(feed.records, shared, roster))
      .concat(
        [...submissions.values()]
          .filter(record => record.active)
          .map(record => make(record, 'submission')),
      )
      .map(record => ({
        ...record,
        id: selectedEpoch > 0 ? record.id + ':epoch:' + selectedEpoch : record.id,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  function views() {
    return role === 'student' ? studentViews() : role === 'teacher' ? teacherViews() : [];
  }
  const ownQuery = reference =>
    role === 'student' ? query(reference, where('authorUid', '==', uid)) : teacherQuery(reference);
  function fillMap(snapshot) {
    return new Map((snapshot?.docs || []).map(item => [item.id, { ...item.data(), id: item.id }]));
  }
  async function loadClass(id) {
    clearClass();
    notify();
    if (!id) return;
    const enrollment = classList.find(
      item =>
        item.id === id &&
        (item.status === 'active' || (role === 'student' && item.status === 'inactive')),
    );
    if (!enrollment) throw Error('승인된 학급만 선택할 수 있습니다.');
    const version = classVersion;
    const member = await getDocFromServer(doc(db, 'classes', id, 'members', uid));
    if (stopped || version !== classVersion) return;
    selectedClassActive =
      member.exists() &&
      member.data().status === 'active' &&
      member.data().role === role &&
      enrollment.status === 'active';
    if (role === 'teacher' && !selectedClassActive)
      throw Error('학급 배정이 승인되지 않았습니다. 관리자에게 문의해 주세요.');
    const classDocument = await getDocFromServer(doc(db, 'classes', id));
    if (stopped || version !== classVersion) return;
    selectedClass = id;
    selectedClassName = classDocument.data()?.name || enrollment.className || id;
    selectedEpoch = classDocument.data()?.consentEpoch || 0;
    classOperational = (classDocument.data()?.status || 'active') === 'active';
    selectedClassActive = selectedClassActive && classOperational;
    if (role === 'teacher' && !classOperational) {
      clearClass();
      notify();
      return;
    }
    const classReady = watch(
      doc(db, 'classes', id),
      snapshot => {
        if (!snapshot?.exists()) {
          clearClass();
          notify();
          return;
        }
        const value = snapshot.data();
        if (
          (value.consentEpoch || 0) !== selectedEpoch ||
          (value.status || 'active') !== (classOperational ? 'active' : 'inactive')
        ) {
          clearClass();
          notify();
          void loadClass(id).catch(report);
        } else {
          selectedClassName = value.name || enrollment.className || id;
          notify();
        }
      },
      classUnsubs,
      version,
    );
    const membershipReady = watch(
      doc(db, 'classes', id, 'members', uid),
      snapshot => {
        const active = Boolean(
          snapshot?.exists() &&
          snapshot.data().status === 'active' &&
          snapshot.data().role === role,
        );
        if (role === 'teacher' && !active) {
          classList = classList.filter(row => row.id !== id);
          clearClass();
          notify();
          report(Error('학급 접근 권한이 변경되었습니다. 관리자에게 배정을 확인해 주세요.'));
        } else {
          memberSince = snapshot?.data()?.updatedAt ?? null;
          selectedClassActive = active && enrollment.status === 'active' && classOperational;
          notify();
        }
      },
      classUnsubs,
      version,
    );
    // Fetch only with a server-confirmed signal and roster. Any roster change
    // invalidates in-flight responses, even on a return to the same class.
    let feedEnabled = false,
      rosterConfirmed = false;
    const updateFeed = () => void feed.refresh(feedEnabled && rosterConfirmed ? id : null);
    const automaticReady =
      role === 'student'
        ? watch(
            ownQuery(collection(db, 'classes', id, 'autoRecords')),
            snapshot => {
              automatic = fillMap(snapshot);
              notify();
            },
            classUnsubs,
            version,
            true,
          )
        : watch(
            doc(db, 'classes', id, 'autoFeed', 'status'),
            snapshot => {
              feedEnabled = !!snapshot?.exists();
              updateFeed();
            },
            classUnsubs,
            version,
            true,
          );
    const sharedReady = watch(
      ownQuery(collection(db, 'classes', id, 'sharedRecords')),
      snapshot => {
        shared = fillMap(snapshot);
        changed();
      },
      classUnsubs,
      version,
      true,
    );
    const rosterReady =
      role === 'teacher'
        ? watch(
            query(
              collection(db, 'classes', id, 'members'),
              where('role', '==', 'student'),
              where('status', '==', 'active'),
            ),
            snapshot => {
              rosterConfirmed = !!snapshot;
              updateFeed();
              roster = (snapshot?.docs || []).map((item, index) => ({
                id: item.id,
                name: item.data().displayName || '학생',
                number: item.data().number || index + 1,
              }));
              notify();
            },
            classUnsubs,
            version,
            true,
          )
        : Promise.resolve();
    const activitiesSnapshot = await getDocsFromServer(collection(db, 'classes', id, 'activities'));
    if (stopped || version !== classVersion) return;
    activities = fillMap(activitiesSnapshot);
    const ordered = [...activities.values()].sort((a, b) => a.id.localeCompare(b.id));
    currentAssignment = ordered.length
      ? { ...ordered[0], dueDate: typeof ordered[0].dueDate === 'string' ? ordered[0].dueDate : '' }
      : blankAssignment();
    const submissionReady = ordered.map(activity =>
      watch(
        role === 'student'
          ? query(
              collection(db, 'classes', id, 'activities', activity.id, 'submissions'),
              where('authorUid', '==', uid),
            )
          : query(
              teacherQuery(collection(db, 'classes', id, 'activities', activity.id, 'submissions')),
              where('active', '==', true),
            ),
        snapshot => {
          for (const [key, value] of submissions) {
            if (value.activityId === activity.id) submissions.delete(key);
          }
          for (const item of snapshot?.docs || [])
            submissions.set(JSON.stringify([activity.id, item.id]), {
              ...item.data(),
              id: item.id,
              activityId: activity.id,
            });
          changed();
        },
        classUnsubs,
        version,
        true,
      ),
    );
    // A newer class load (or a cleared class) ends this wait; the version check below
    // keeps onClassReady for the newer load.
    const superseded = new Promise(resolve => {
      releaseClassWait = resolve;
    });
    await Promise.race([
      Promise.all([
        classReady,
        membershipReady,
        sharedReady,
        automaticReady,
        rosterReady,
        ...submissionReady,
      ]),
      superseded,
    ]);
    if (!stopped && version === classVersion && selectedClass === id && selectedClassActive)
      onClassReady();
    notify();
  }
  async function refresh({ resumeNetwork = false } = {}) {
    if (stopped) return false;
    if (resumeNetwork && role === 'teacher') {
      const resumedVersion = classVersion;
      // Complete the pair even after a session change; the SDK instance is shared.
      await disableNetwork(db);
      await enableNetwork(db);
      if (stopped || resumedVersion !== classVersion) return false;
    }
    if (role === 'student') {
      const privateSnapshot = await getDocsFromServer(
        collection(db, 'privateRecords', uid, 'records'),
      );
      if (stopped) return;
      originals = fillMap(privateSnapshot);
    }
    // Returns true once the server check finished, including when it left no class to show;
    // the online handler then removes the "connection lost" notice.
    const id = selectedClass,
      version = classVersion;
    if (!id) {
      notify();
      return true;
    }
    const membership = await getDocFromServer(doc(db, 'classes', id, 'members', uid));
    if (stopped || version !== classVersion) return;
    const active =
      membership.exists() &&
      membership.data().status === 'active' &&
      membership.data().role === role;
    const metadata = await getDocFromServer(doc(db, 'classes', id));
    if (stopped || version !== classVersion) return;
    if ((metadata.data()?.consentEpoch || 0) !== selectedEpoch) {
      // loadClass checks the class on the server again and throws if that fails.
      await loadClass(id);
      return !stopped;
    }
    classOperational = (metadata.data()?.status || 'active') === 'active';
    if (role === 'teacher' && (!active || !classOperational)) {
      clearClass();
      notify();
      return true;
    }
    selectedClassActive = active && classOperational;
    if (role === 'student') {
      memberSince = membership.data()?.updatedAt ?? null;
      const copies = await getDocsFromServer(
        ownQuery(collection(db, 'classes', id, 'autoRecords')),
      );
      if (stopped || version !== classVersion) return;
      automatic = fillMap(copies);
    }
    const sharedSnapshot = await getDocsFromServer(
      ownQuery(collection(db, 'classes', id, 'sharedRecords')),
    );
    if (stopped || version !== classVersion) return;
    shared = fillMap(sharedSnapshot);
    const loaded = await Promise.all(
      [...activities.values()].map(async activity => {
        const reference = collection(db, 'classes', id, 'activities', activity.id, 'submissions');
        const snapshot = await getDocsFromServer(
          role === 'student'
            ? query(reference, where('authorUid', '==', uid))
            : query(teacherQuery(reference), where('active', '==', true)),
        );
        return snapshot.docs.map(item => ({
          ...item.data(),
          id: item.id,
          activityId: activity.id,
        }));
      }),
    );
    if (stopped || version !== classVersion) return;
    submissions = new Map(
      loaded.flat().map(record => [JSON.stringify([record.activityId, record.id]), record]),
    );
    if (role === 'teacher') {
      const students = await getDocsFromServer(
        query(
          collection(db, 'classes', id, 'members'),
          where('role', '==', 'student'),
          where('status', '==', 'active'),
        ),
      );
      if (stopped || version !== classVersion) return;
      roster = students.docs.map((item, index) => ({
        id: item.id,
        name: item.data().displayName || '학생',
        number: item.data().number || index + 1,
      }));
    }
    const targets = [...shared.values()]
      .map(sharedTarget)
      .concat([...submissions.values()].filter(record => record.active).map(submissionTarget));
    await Promise.all(
      targets.map(async target => {
        try {
          const result = await readFeedback(target, id);
          if (stopped || version !== classVersion) return;
          if (result.data) feedbacks.set(target.id, result.data);
          else feedbacks.delete(target.id);
          if (!result.data) {
            feedbackNotes.delete(target.id);
            return;
          }
          const notes = await getDocsFromServer(collection(result.ref, 'notes'));
          if (stopped || version !== classVersion) return;
          feedbackNotes.set(
            target.id,
            notes.docs.map(item => ({ ...item.data(), id: item.id })),
          );
        } catch (error) {
          if (stopped || version !== classVersion) return;
          feedbacks.delete(target.id);
          feedbackNotes.delete(target.id);
          if (error.code !== 'permission-denied') report(error);
        }
      }),
    );
    if (!stopped && version === classVersion) {
      changed();
      return true;
    }
    return false;
  }
  async function save(draft, { activity, shownGrant = null, privateOnly = false } = {}) {
    if (stopped || role !== 'student') throw Error('학생 본인의 기록만 저장할 수 있습니다.');
    const version = classVersion;
    const plan = sharingPlan(activity, draft);
    const content = encodeRecordContent(draft);
    if (draft.id && !originals.has(draft.id)) throw Error('수정할 수 없는 기록입니다.');
    const id = draft.id || globalThis.crypto.randomUUID();
    const reference = doc(db, 'privateRecords', uid, 'records', id);
    const previous = draft.id ? await getDocFromServer(reference) : null;
    if (stopped) throw Error('로그인 상태가 변경되었습니다.');
    if (previous && (!previous.exists() || previous.data().authorUid !== uid))
      throw Error('수정할 기록을 찾을 수 없습니다.');
    const now = serverTimestamp();
    const canonical = {
      authorUid: uid,
      ...content,
      createdAt: previous?.data()?.createdAt || now,
      updatedAt: now,
    };
    if (stopped || version !== classVersion) throw Error('학급 선택이 바뀌었어요.');
    const projection =
      plan.field && !privateOnly && shownGrant && shownGrant === plan.grant
        ? projectExpression(draft, plan.field)
        : null;
    const old = currentProjection(id);
    const remove = !!(old && plan.field && (privateOnly || !projection));
    if (projection || remove) {
      if (activeGrant()?.grant !== plan.grant) throw Error('공유 동의가 바뀌었어요.');
      const batch = writeBatch(db);
      batch.set(reference, canonical);
      const copy = doc(db, 'classes', selectedClass, 'autoRecords', id);
      if (remove) batch.delete(copy);
      else
        batch.set(copy, {
          authorUid: uid,
          recordId: id,
          teacherEpoch: selectedEpoch,
          grant: plan.grant,
          date: content.date,
          createdAt: canonical.createdAt,
          updatedAt: now,
          statistics: plan.statistics,
          ...projection,
        });
      signalAutomaticChange(batch, db, selectedClass);
      await batch.commit();
    } else await setDoc(reference, canonical);
    if (stopped) throw Error('로그인 상태가 변경되었습니다.');
    const record = { ...canonical, id };
    originals.set(id, record);
    notify();
    return { record: studentView(record), persisted: true, autoShared: !!projection };
  }
  async function setVisibility(
    recordId,
    { shared: share, submitted: submit, keepExistingShare = false, revokeAutomatic = false } = {},
  ) {
    if (stopped || role !== 'student') throw Error('학생 본인의 기록만 공유할 수 있습니다.');
    if (
      typeof recordId !== 'string' ||
      !originals.has(recordId) ||
      typeof share !== 'boolean' ||
      typeof submit !== 'boolean'
    ) {
      throw Error('공유할 기록과 공개 여부를 확인해 주세요.');
    }
    const classId = selectedClass,
      version = classVersion;
    if ((share || submit) && !classId)
      throw Error('공유 또는 제출하려면 승인된 학급 배정이 필요합니다.');
    if (submit && !currentAssignment.id) throw Error('제출할 수행평가가 등록되지 않았습니다.');

    const privateReference = doc(db, 'privateRecords', uid, 'records', recordId);
    const privateSnapshot = await getDocFromServer(privateReference);
    if (stopped || version !== classVersion)
      throw Error('로그인 또는 학급 선택 상태가 변경되었습니다.');
    if (!privateSnapshot.exists() || privateSnapshot.data().authorUid !== uid)
      throw Error('공유할 기록을 찾을 수 없습니다.');
    const original = { ...privateSnapshot.data(), id: recordId };
    if (!classId) return { record: studentView(original), persisted: true };

    const content = contentOf(original),
      now = serverTimestamp(),
      batch = writeBatch(db);
    const reference = doc(db, 'classes', classId, 'sharedRecords', recordId);
    if (revokeAutomatic && automatic.has(recordId)) {
      batch.delete(doc(db, 'classes', classId, 'autoRecords', recordId));
      signalAutomaticChange(batch, db, classId);
    }
    const existingShare = shared.get(recordId);
    if (share) {
      if (!selectedClassActive && !existingShare)
        throw Error('이전 학급에는 새로 공유할 수 없어요. 기존 공유 철회만 가능합니다.');
      if (selectedClassActive && !((keepExistingShare || revokeAutomatic) && existingShare))
        batch.set(reference, {
          authorUid: uid,
          recordId,
          ...content,
          ...(selectedEpoch > 0 ? { teacherEpoch: selectedEpoch } : {}),
          createdAt: existingShare?.createdAt || now,
          updatedAt: now,
        });
    } else if (existingShare) {
      batch.delete(reference);
    }

    const existingCopies = [...submissions.values()].filter(item => item.recordId === recordId);
    if (submit) {
      const activityId = currentAssignment.id,
        copy = existingCopies.find(item => item.activityId === activityId);
      if (copy && (copy.teacherEpoch || 0) !== selectedEpoch)
        throw Error(
          '담당 교사가 변경되어 이전 제출 사본을 다시 공개할 수 없습니다. 새 활동에서 동의해 주세요.',
        );
      const submission = doc(
        db,
        'classes',
        classId,
        'activities',
        activityId,
        'submissions',
        recordId,
      );
      if (copy && !copy.active) {
        if (!selectedClassActive) throw Error('이전 학급의 제출은 다시 활성화할 수 없어요.');
        batch.update(submission, { active: true, updatedAt: now });
      } else if (!copy && !existingCopies.some(item => item.active)) {
        if (!selectedClassActive) throw Error('이전 학급에 새로 제출할 수 없어요.');
        batch.set(submission, {
          authorUid: uid,
          recordId,
          ...content,
          active: true,
          ...(selectedEpoch > 0 ? { teacherEpoch: selectedEpoch } : {}),
          createdAt: now,
          updatedAt: now,
        });
      }
    } else {
      for (const copy of existingCopies.filter(item => item.active)) {
        batch.update(
          doc(db, 'classes', classId, 'activities', copy.activityId, 'submissions', recordId),
          { active: false, updatedAt: now },
        );
      }
    }

    await batch.commit();
    if (stopped) throw Error('로그인 상태가 변경되었습니다.');
    if (version === classVersion) await refresh();
    return { record: studentView(originals.get(recordId) || original), persisted: true };
  }
  // Stage 7 add-on 1: a comment is text, one sticker from the fixed set, or both. The first one
  // creates the feedback document; later ones are new notes under it. Nothing is ever edited.
  async function feedback(viewId, text, sticker = '') {
    if (stopped || role !== 'teacher' || !selectedClass)
      throw Error('승인된 학급의 교사만 피드백을 작성할 수 있습니다.');
    const input = normalizeFeedbackInput({ text, sticker });
    if (input.error) throw Error(input.error);
    const record = teacherViews().find(item => item.id === viewId);
    if (!record || record.autoShared)
      throw Error('공유 또는 제출이 유지된 기록에만 피드백을 남길 수 있습니다.');
    const target =
      record.sourceType === 'shared'
        ? sharedTarget({ ...record, recordId: record.sourceId })
        : submissionTarget({ ...record, recordId: record.sourceId });
    const classId = selectedClass,
      version = classVersion;
    const content = { text: input.text, ...(input.sticker ? { sticker: input.sticker } : {}) };
    const addNote = reference =>
      setDoc(
        doc(
          db,
          'classes',
          classId,
          'feedback',
          reference.id,
          'notes',
          globalThis.crypto.randomUUID(),
        ),
        {
          authorUid: uid,
          ...content,
          createdAt: serverTimestamp(),
        },
      );
    const { ref: reference, data: existing } = await readFeedback(target, classId);
    if (stopped || version !== classVersion) throw Error('학급 선택이 바뀌었어요.');
    if (existing) await addNote(reference);
    else {
      const now = serverTimestamp();
      try {
        await setDoc(reference, {
          authorUid: uid,
          studentUid: record.studentId,
          targetType: target.targetType,
          recordId: target.recordId,
          activityId: target.activityId,
          ...content,
          createdAt: now,
          updatedAt: now,
        });
      } catch (error) {
        // Another teacher may have sent the first comment a moment earlier.
        if (error.code !== 'permission-denied') throw error;
        const again = await readFeedback(target, classId);
        if (!again.data || stopped || version !== classVersion) throw error;
        await addNote(again.ref);
      }
    }
    await refresh();
    return true;
  }
  function enrollmentList(snapshot) {
    return (snapshot?.docs || [])
      .map(item => ({ ...item.data(), id: item.id, classId: item.id }))
      .filter(
        item =>
          item.role === role &&
          (item.status === 'active' || (role === 'student' && item.status === 'inactive')),
      );
  }
  // The previous teacher's subscriptions can be denied before Firestore emits the
  // new enrollment. On a manual status check, reconcile against a fresh server read.
  async function reconcileAssignments(assigned) {
    if (stopped || !enrollmentStarted) return;
    const active = classList.filter(row => row.status === 'active');
    const expected = assigned.map(row => row.id);
    if (
      active.length === expected.length &&
      active.every(row => expected.includes(row.id)) &&
      (!expected.length ||
        (selectedClass && (role === 'student' || expected.includes(selectedClass))))
    )
      return;
    const previous = selectedClass;
    if (previous && !expected.includes(previous)) {
      clearClass();
      notify();
    }
    if (role === 'teacher') {
      // Only the authenticated "mine" response, after the server cross-checks both
      // membership and enrollment. loadClass still requires fresh member and class
      // reads under Firestore Rules before it subscribes to any classroom data.
      classList = assigned.map(({ id, name }) => ({
        id,
        classId: id,
        className: name,
        role,
        status: 'active',
      }));
    } else {
      // Keep the student's inactive enrollment links for withdrawal.
      const version = classVersion;
      const snapshot = await getDocsFromServer(collection(db, 'users', uid, 'enrollments'));
      if (stopped || version !== classVersion) return;
      classList = enrollmentList(snapshot);
    }
    const approved = classList.filter(row => row.status === 'active' && expected.includes(row.id));
    const next = approved.find(row => row.id === previous) || approved[0];
    if (next && selectedClass !== next.id) await loadClass(next.id);
    else notify();
  }
  async function start() {
    if (stopped) throw Error('종료된 데이터 연결입니다.');
    const profileSnapshot = await getDocFromServer(doc(db, 'users', uid));
    if (stopped) return;
    const data = profileSnapshot.exists() ? profileSnapshot.data() : {};
    // schoolInfoYear: the school year whose school details the account confirmed (server-written,
    // a hint for whether to ask again, never authority).
    profile = {
      displayName: data.displayName || '',
      schoolInfoYear: Number.isInteger(data.schoolInfoYear) ? data.schoolInfoYear : null,
      // 3C: a notice waits for this account (server-written hint, never authority).
      noticePending: data.noticePending === true,
    };
    onProfile({ ...profile });
    if (role === 'admin') {
      notify();
      return;
    }
    const enrollmentsReady = watch(
      collection(db, 'users', uid, 'enrollments'),
      snapshot => {
        const previousActive = classList
          .filter(item => item.status === 'active')
          .map(item => item.id);
        classList = enrollmentList(snapshot);
        if (selectedClass && !classList.some(item => item.id === selectedClass)) clearClass();
        // Follow a new assignment, but never silently switch an existing teacher's
        // active class just because an additional assignment arrived.
        const added = classList.find(
          item => item.status === 'active' && !previousActive.includes(item.id),
        );
        if (enrollmentStarted && added && (role === 'student' || !selectedClass))
          void loadClass(added.id).catch(report);
        notify();
      },
      rootUnsubs,
    );
    const privateReady =
      role === 'student'
        ? watch(
            collection(db, 'privateRecords', uid, 'records'),
            snapshot => {
              originals = fillMap(snapshot);
              notify();
            },
            rootUnsubs,
          )
        : Promise.resolve();
    // Homeroom comments: owner read only (firestore.rules), written by the staff-access server.
    // Not class-scoped, so comments from an earlier class stay visible to the student. A failure
    // only hides them; it never blocks the student's own records.
    if (role === 'student' && homeroomComments) {
      const unsubscribe = onSnapshot(
        collection(db, 'homeroomComments', uid, 'items'),
        { includeMetadataChanges: true },
        snapshot => {
          if (stopped || snapshot.metadata.fromCache) return;
          homeroomNotes = homeroomCommentsByRecord(
            snapshot.docs.map(item => ({
              ...item.data({ serverTimestamps: 'none' }),
              id: item.id,
            })),
          );
          notify();
        },
        error => {
          if (stopped) return;
          homeroomNotes = new Map();
          notify();
          if (error.code !== 'permission-denied') report(error);
        },
      );
      rootUnsubs.add(unsubscribe);
    }
    await Promise.all([enrollmentsReady, privateReady]);
    if (!stopped && classList.length)
      await loadClass((classList.find(item => item.status === 'active') || classList[0]).id);
    enrollmentStarted = true;
    notify();
  }
  return {
    get records() {
      return stopped ? [] : views();
    },
    get students() {
      return stopped || (role === 'teacher' && globalThis.navigator?.onLine === false)
        ? []
        : roster.map(item => ({ ...item }));
    },
    get profile() {
      return { ...profile };
    },
    get autoScope() {
      return autoScope();
    },
    get autoUnavailable() {
      return feed.failed;
    },
    get reflections() {
      return stopped ? null : reflections;
    },
    sharingPlan,
    get consentEpoch() {
      return stopped ? 0 : selectedEpoch;
    },
    get classes() {
      return stopped ? [] : classList.map(item => ({ ...item }));
    },
    get classId() {
      return stopped ? '' : selectedClass;
    },
    get className() {
      return stopped ? '' : selectedClassName;
    },
    get canShare() {
      return !stopped && selectedClassActive;
    },
    get assignment() {
      return { ...currentAssignment };
    },
    start,
    refresh,
    save,
    setVisibility,
    feedback,
    selectClass: loadClass,
    reconcileAssignments,
    suspend() {
      if (role === 'teacher') {
        feed.clear();
        shared.clear();
        submissions.clear();
        feedbacks.clear();
        feedbackNotes.clear();
        roster = [];
        notify();
      }
    },
    stop() {
      stopped = true;
      reflections?.stop();
      stopGroup(rootUnsubs);
      clearClass();
      originals.clear();
      homeroomNotes = new Map();
      classList = [];
      profile = { displayName: '' };
    },
  };
}
