// Firestore and Auth access for the staff access server (server/staff-access-core.mjs).
// Reads use the Admin SDK only after the teacher's fresh token, current Auth role, account gate,
// duty and the paper consent registry were checked. Each answer writes one staffAccessLogs entry.
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { classFail } from './class-management-core.mjs';
import {
  assignmentView,
  classStudents,
  publicRoom,
  readClasses,
  readMap,
  staffServices,
} from './staff-firebase.mjs';
import { FieldPath } from 'firebase-admin/firestore';
import { monthRange, tempAdminActive } from '../src/school-roster.js';
import { homeroomCommentDependencies } from './homeroom-comments-firebase.mjs';

export function firebaseStaffAccessDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
} = {}) {
  const services = () => staffServices({ servicesFactory, env });
  const db = () => services().db;
  async function authorize(token) {
    const identity = await verifyFirebaseToken(token, { servicesFactory: services });
    const user = await services().auth.getUser(identity.uid);
    if (
      identity.role !== 'teacher' ||
      user.uid !== identity.uid ||
      user.disabled ||
      user.customClaims?.role !== 'teacher' ||
      user.customClaims.accessVersion !== identity.accessVersion
    )
      classFail(403, 'NOT_ALLOWED');
    return { identity, user };
  }
  async function assignment(uid) {
    return assignmentView((await db().collection('staffAssignments').doc(uid).get()).data());
  }
  async function teacherClass(uid, classId) {
    const store = db();
    const [room, member, mirror] = await store.getAll(
      store.collection('classes').doc(classId),
      store.doc('classes/' + classId + '/members/' + uid),
      store.doc('users/' + uid + '/enrollments/' + classId),
    );
    return {
      classroom: room.exists ? publicRoom(room.id, room.data()) : null,
      member: member.data() || null,
      mirror: mirror.data() || null,
    };
  }
  async function duties(uid) {
    const store = db();
    const [current, rooms, enrollments] = await Promise.all([
      assignment(uid),
      readClasses(store),
      store
        .collection('users')
        .doc(uid)
        .collection('enrollments')
        .where('status', '==', 'active')
        .select('role', 'classId')
        .limit(251)
        .get(),
    ]);
    const byId = new Map(rooms.map(room => [room.id, room]));
    const homeIds = enrollments.docs
      .filter(doc => doc.data().role === 'teacher' && byId.get(doc.id)?.status === 'active')
      .map(doc => doc.id);
    const members = homeIds.length
      ? await store.getAll(...homeIds.map(id => store.doc('classes/' + id + '/members/' + uid)), {
          fieldMask: ['role', 'status'],
        })
      : [];
    const homeroom = homeIds
      .filter(
        (id, index) =>
          members[index]?.data()?.role === 'teacher' && members[index].data().status === 'active',
      )
      .map(id => byId.get(id));
    const strip = ({ version, status, ...room }) => room;
    return {
      homeroom: homeroom.map(strip),
      subjects: current.subjects
        .map(item => ({
          subject: item.subject,
          classes: item.classIds
            .map(id => byId.get(id))
            .filter(room => room?.status === 'active')
            .map(strip),
        }))
        .filter(item => item.classes.length),
      counselor: current.counselor,
      tempAdmin: current.tempAdmin
        ? { ...current.tempAdmin, active: tempAdminActive(current.tempAdmin) }
        : null,
    };
  }
  function recordsQuery(uid, range) {
    return db()
      .collection('privateRecords')
      .doc(uid)
      .collection('records')
      .where('date', '>=', range.from)
      .where('date', '<=', range.to)
      .orderBy('date', 'desc');
  }
  async function records(uid, range, { full, limit, select }) {
    let query = recordsQuery(uid, range);
    // 교과담임 sees date and emotions only; the homeroom overview adds the chosen colour. The
    // creation time is read only for the window check (readWindow) and never leaves the server.
    if (!full) query = query.select(...(select || ['date', 'emotions']), 'createdAt');
    const snapshot = await query.limit(limit).get();
    return snapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        ...data,
        createdAt: data.createdAt?.toMillis?.() ?? null,
        updatedAt: data.updatedAt?.toMillis?.() ?? null,
      };
    });
  }
  // Owner-only in Firestore Rules; read here only after the same duty and registry checks.
  async function reflections(uid, month) {
    const { from, to } = monthRange(month);
    const periods = db().collection('studentReflections').doc(uid).collection('periods');
    const firstWeek = new Date(Date.parse(from + 'T00:00:00Z') - 6 * 86400000)
      .toISOString()
      .slice(0, 10);
    const [monthNote, weeks] = await Promise.all([
      periods.doc('month_' + month).get(),
      periods
        .orderBy(FieldPath.documentId())
        .startAt('week_' + firstWeek)
        .endAt('week_' + to)
        .limit(8)
        .get(),
    ]);
    return [...(monthNote.exists ? [monthNote] : []), ...weeks.docs]
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(note => note.authorUid === uid && typeof note.text === 'string')
      .map(note => ({
        id: note.id,
        period: note.period,
        periodKey: note.periodKey,
        text: note.text,
        createdAt: note.createdAt?.toMillis?.() ?? null,
        updatedAt: note.updatedAt?.toMillis?.() ?? null,
      }));
  }
  // ranges: each student's part of the range inside their read window (dates only).
  async function recordCounts(uids, range, ranges = new Map()) {
    const counts = new Map();
    for (const uid of uids) {
      const own = ranges.has(uid) ? ranges.get(uid) : range;
      counts.set(uid, own ? (await recordsQuery(uid, own).count().get()).data().count : 0);
    }
    return counts;
  }
  async function log(entry) {
    const ref = db().collection('staffAccessLogs').doc();
    await ref.create({ ...entry, id: ref.id, at: Date.now() });
  }
  return {
    authorize,
    now: Date.now,
    assignment,
    teacherClass,
    duties,
    classes: () => readClasses(db()),
    classStudents: classId => classStudents(db(), classId),
    paperConsents: uids => readMap(db(), 'paperConsents', uids),
    records,
    reflections,
    recordCounts,
    log,
    // Homeroom comments and hiding (server/homeroom-comments-firebase.mjs).
    ...homeroomCommentDependencies({ db }),
  };
}
