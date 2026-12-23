import { isConsentActive } from '../src/consent-policy.js';
import { activeAutoShare } from '../src/auto-sharing.js';
import { FieldPath } from 'firebase-admin/firestore';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';
import { accountGateAllows, accountGateRef, verifyAccountAccess } from './account-access.mjs';
import { accountManagementLock } from './user-approval-firebase.mjs';
import { classHash, classFail, ClassManagementError } from './class-management-core.mjs';

const classFields = ['name', 'year', 'grade', 'section', 'status', 'version', 'consentEpoch'];
const memberFields = ['displayName', 'role', 'status'];
const limit = 250;
const normalized = value =>
  String(value || '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .trim();
const version = value => (Number.isSafeInteger(value?.version) ? value.version : 0);
const epoch = value => (Number.isSafeInteger(value?.consentEpoch) ? value.consentEpoch : 0);
const classKey = change => classHash([change.year, change.grade, normalized(change.section)]);
function classroom(id, data) {
  return {
    id,
    name: String(data.name || id),
    year: data.year || null,
    grade: data.grade || null,
    section: String(data.section || ''),
    status: data.status || 'active',
    version: version(data),
    consentEpoch: epoch(data),
  };
}
function bounded(snapshot) {
  if (snapshot.size > limit) classFail(409, 'CLASS_LIMIT');
  return snapshot.docs;
}
function operationView(data) {
  return Object.fromEntries(
    [
      'id',
      'actorUid',
      'classId',
      'type',
      'before',
      'after',
      'reason',
      'createdAt',
      'status',
      'code',
    ]
      .filter(key => data[key] !== undefined)
      .map(key => [key, data[key]]),
  );
}

export function firebaseClassManagementDependencies({
  servicesFactory = getFirebaseAdminServices,
  env = process.env,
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
    if (!local && env.CLASS_MANAGEMENT_ENABLED !== 'true')
      classFail(503, 'CLASS_MANAGEMENT_UNAVAILABLE');
    return servicesFactory();
  }
  async function authorize(token) {
    const identity = await verifyFirebaseToken(token, { servicesFactory: services });
    const user = await services().auth.getUser(identity.uid);
    if (
      identity.role !== 'admin' ||
      user.uid !== identity.uid ||
      user.disabled ||
      user.customClaims?.role !== 'admin' ||
      user.customClaims.accessVersion !== identity.accessVersion
    )
      classFail(403, 'ADMIN_REQUIRED');
    return identity;
  }
  const classRef = (db, id) => db.collection('classes').doc(id);
  async function allClasses(tx) {
    const { db } = services();
    const query = db
      .collection('classes')
      .select(...classFields)
      .limit(limit + 1);
    return bounded(await (tx ? tx.get(query) : query.get())).map(doc =>
      classroom(doc.id, doc.data()),
    );
  }
  async function memberList(id, tx) {
    const query = classRef(services().db, id)
      .collection('members')
      .select(...memberFields)
      .limit(limit + 1);
    return bounded(await (tx ? tx.get(query) : query.get())).map(doc => ({
      uid: doc.id,
      ...doc.data(),
    }));
  }
  async function enrollments(uid, tx) {
    const query = services()
      .db.collection('users')
      .doc(uid)
      .collection('enrollments')
      .select('className', 'role', 'status')
      .limit(limit + 1);
    return bounded(await (tx ? tx.get(query) : query.get())).map(doc => ({
      classId: doc.id,
      ...doc.data(),
    }));
  }
  async function readClass(id, tx) {
    const ref = classRef(services().db, id),
      snap = await (tx ? tx.get(ref) : ref.get());
    if (!snap.exists) classFail(404, 'CLASS_NOT_FOUND');
    return classroom(id, snap.data());
  }
  // Deletion is allowed only when nothing was ever attached to the class. Inactive members are
  // history too, so any member document blocks it. Everything else must use status inactive.
  async function requireEmptyClass(id, tx) {
    const { db } = services(),
      room = classRef(db, id);
    const queries = [
      room.collection('members'),
      room.collection('sharedRecords'),
      room.collection('autoRecords'),
      room.collection('autoFeed'),
      room.collection('activities'),
      room.collection('feedback'),
      db.collection('learningWorksheets').where('classId', '==', id),
      // A subject teacher's duty (docs/ROLES_AND_FIRST_LOGIN_20261220.md) is history too.
      db.collection('staffAssignments').where('subjectClassIds', 'array-contains', id),
    ];
    for (const query of queries) {
      const first = query.select().limit(1),
        snap = await (tx ? tx.get(first) : first.get());
      if (!snap.empty) classFail(409, 'CLASS_NOT_EMPTY');
    }
  }
  async function targetAccounts(change) {
    if (change.kind !== 'membership') return [];
    const { auth } = services(),
      users = [];
    for (const uid of change.uids) {
      let user;
      try {
        user = await auth.getUser(uid);
      } catch {
        classFail(409, 'INVALID_MEMBER');
      }
      if (change.mode !== 'remove' && (user.disabled || user.customClaims?.role !== change.role))
        classFail(409, 'INVALID_MEMBER');
      users.push({
        uid,
        displayName: String(user.displayName || '').slice(0, 80),
        identity: { uid, ...user.customClaims, auth_time: Math.floor(Date.now() / 1000) + 1 },
      });
    }
    return users;
  }
  async function build(change, users, tx) {
    const { db } = services(),
      classes = await allClasses(tx);
    const id = change.kind === 'create' ? 'class-' + classKey(change).slice(0, 32) : change.classId;
    const current = classes.find(row => row.id === id) || null;
    if (change.kind === 'create') {
      if (classes.length >= limit) classFail(409, 'CLASS_LIMIT');
      if (
        current ||
        classes.some(
          row =>
            row.year === change.year &&
            row.grade === change.grade &&
            normalized(row.section) === normalized(change.section),
        )
      )
        classFail(409, 'DUPLICATE_CLASS');
      return {
        classId: id,
        before: null,
        after: classroom(id, { ...change, status: 'active', version: 1, consentEpoch: 0 }),
        members: [],
      };
    }
    if (!current) classFail(404, 'CLASS_NOT_FOUND');
    if (current.version !== change.version) classFail(409, 'CLASS_CHANGED');
    if (change.kind === 'delete') {
      if (current.name.normalize('NFC').trim() !== change.name)
        classFail(409, 'CLASS_NAME_MISMATCH');
      await requireEmptyClass(id, tx);
      return { classId: id, before: current, after: null, members: [] };
    }
    if (change.kind === 'update') {
      if (
        classes.some(
          row =>
            row.id !== id &&
            row.year === change.year &&
            row.grade === change.grade &&
            normalized(row.section) === normalized(change.section),
        )
      )
        classFail(409, 'DUPLICATE_CLASS');
      return {
        classId: id,
        before: current,
        after: {
          ...current,
          name: change.name,
          year: change.year,
          grade: change.grade,
          section: change.section,
          status: change.status,
          version: current.version + 1,
          consentEpoch:
            current.consentEpoch +
            (current.status === 'inactive' && change.status === 'active' ? 1 : 0),
        },
        members: [],
      };
    }
    if (current.status !== 'active' && change.mode !== 'remove') classFail(409, 'CLASS_INACTIVE');
    const members = await memberList(id, tx),
      source = change.mode === 'move' ? await readClass(change.fromClassId, tx) : null;
    const rows = [];
    for (const user of users) {
      const gate = await (tx
        ? tx.get(accountGateRef(db, user.uid))
        : accountGateRef(db, user.uid).get());
      if (
        change.mode !== 'remove' &&
        !accountGateAllows(user.identity, gate.exists ? gate.data() : undefined)
      )
        classFail(409, 'INVALID_MEMBER');
      const assigned = await enrollments(user.uid, tx),
        member = members.find(row => row.uid === user.uid);
      // Validate legacy mirrors too. An orphan active member must never grant a
      // second class access merely because its enrollment document is missing.
      const refs = classes.map(row => classRef(db, row.id).collection('members').doc(user.uid));
      const actual = refs.length
        ? await (tx
            ? tx.getAll(...refs, { fieldMask: ['role', 'status', 'updatedAt'] })
            : db.getAll(...refs, { fieldMask: ['role', 'status', 'updatedAt'] }))
        : [];
      const activeMembers = actual
        .filter(doc => doc.exists && doc.data().status === 'active')
        .map(doc => ({ classId: doc.ref.parent.parent.id, role: doc.data().role }));
      const activeMirrors = assigned.filter(row => row.status === 'active');
      if (
        activeMembers.length !== activeMirrors.length ||
        activeMembers.some(
          row =>
            !activeMirrors.some(
              mirror => mirror.classId === row.classId && mirror.role === row.role,
            ),
        )
      )
        classFail(409, 'MEMBERSHIP_MISMATCH');
      const mirror = assigned.find(row => row.classId === id);
      if (
        (member?.status === 'active') !== (mirror?.status === 'active') ||
        (member?.status === 'active' && member.role !== change.role) ||
        (mirror?.status === 'active' && mirror.role !== change.role)
      )
        classFail(409, 'MEMBERSHIP_MISMATCH');
      if (change.mode === 'remove' && member?.status !== 'active')
        classFail(409, 'MEMBERSHIP_NOT_FOUND');
      if (change.mode !== 'remove' && member?.status === 'active')
        classFail(409, 'ALREADY_ASSIGNED');
      if (
        change.role === 'student' &&
        change.mode !== 'remove' &&
        assigned.some(row => row.status === 'active' && row.classId !== source?.id)
      )
        classFail(409, 'STUDENT_ALREADY_ASSIGNED');
      let oldMember = null;
      if (source) {
        const snap = await (tx
          ? tx.get(classRef(db, source.id).collection('members').doc(user.uid))
          : classRef(db, source.id).collection('members').doc(user.uid).get());
        oldMember = snap.data();
        if (
          oldMember?.role !== change.role ||
          oldMember.status !== 'active' ||
          !assigned.some(
            row => row.classId === source.id && row.role === change.role && row.status === 'active',
          )
        )
          classFail(409, 'MEMBERSHIP_MISMATCH');
      }
      if (change.role === 'student' && change.mode !== 'assign') {
        const oldId = source?.id || id;
        // Check again in the apply transaction. The scope itself must be revoked
        // even if this student hasn't shared a first automatic copy yet.
        const policyRef = db.doc('studentConsents/' + user.uid);
        const policy = (await (tx ? tx.get(policyRef) : policyRef.get())).data();
        const origin = source || current;
        const membership = actual.find(doc => doc.ref.parent.parent.id === oldId)?.data();
        if (
          isConsentActive(policy, 'teacher') &&
          activeAutoShare(
            { ...policy.choices, autoShare: policy.autoShare },
            {
              classId: oldId,
              teacherEpoch: origin.consentEpoch,
              memberSince: membership?.updatedAt ?? null,
              active:
                origin.status === 'active' &&
                membership?.role === 'student' &&
                membership.status === 'active',
            },
          )
        )
          classFail(409, 'CONSENT_WITHDRAWAL_REQUIRED');
        const shares = classRef(db, oldId)
          .collection('sharedRecords')
          .where('authorUid', '==', user.uid)
          .select()
          .limit(1);
        const submissions = db
          .collectionGroup('submissions')
          .where('authorUid', '==', user.uid)
          .select('active')
          .limit(limit + 1);
        const shared = await (tx ? tx.get(shares) : shares.get()),
          submitted = await (tx ? tx.get(submissions) : submissions.get());
        if (
          !shared.empty ||
          submitted.size > limit ||
          submitted.docs.some(
            doc => doc.ref.path.startsWith('classes/' + oldId + '/') && doc.data().active !== false,
          )
        )
          classFail(409, 'CONSENT_WITHDRAWAL_REQUIRED');
      }
      rows.push({
        uid: user.uid,
        displayName: user.displayName,
        before: member || null,
        oldMember: oldMember ? { role: oldMember.role, status: oldMember.status } : null,
      });
    }
    return {
      classId: id,
      before: {
        classroom: current,
        source,
        members: rows.map(row => ({
          uid: row.uid,
          status: row.before?.status || null,
          sourceStatus: row.oldMember?.status || null,
        })),
      },
      after: {
        classId: id,
        role: change.role,
        uids: change.uids,
        mode: change.mode,
        ...(source ? { fromClassId: source.id } : {}),
        version: current.version + 1,
        consentEpoch: current.consentEpoch + (change.role === 'teacher' ? 1 : 0),
      },
      members: rows,
      current,
      source,
    };
  }
  function review(identity, change, reason, plan) {
    return classHash({
      actor: identity.uid,
      change,
      reason,
      before: plan.before,
      after: plan.after,
    });
  }
  async function preview(body, identity) {
    const users = await targetAccounts(body.change),
      plan = await build(body.change, users);
    return {
      review: review(identity, body.change, body.reason, plan),
      before: plan.before,
      after: plan.after,
    };
  }
  async function apply(body, identity, token) {
    const { db } = services(),
      ref = db.collection('classOperations').doc(body.requestId),
      lock = accountManagementLock(db);
    const fingerprint = classHash({
      actorUid: identity.uid,
      change: body.change,
      reason: body.reason,
      review: body.review,
    });
    const reserved = await db.runTransaction(async tx => {
      await verifyAccountAccess(db, identity, tx);
      const [stored, busy] = await tx.getAll(ref, lock);
      if (stored.exists) {
        if (stored.data().fingerprint !== fingerprint) classFail(409, 'REQUEST_CONFLICT');
        return stored.data();
      }
      if (busy.exists) classFail(409, 'ACCOUNT_CHANGE_BUSY');
      const record = {
        id: body.requestId,
        actorUid: identity.uid,
        fingerprint,
        classId: body.change.classId || 'class-' + classKey(body.change).slice(0, 32),
        type: body.change.kind,
        reason: body.reason,
        change: body.change,
        review: body.review,
        status: 'processing',
        createdAt: new Date().toISOString(),
      };
      tx.create(ref, record);
      tx.create(lock, { id: body.requestId, type: 'class' });
      return record;
    });
    if (reserved.status !== 'processing') return { operation: operationView(reserved) };
    try {
      await authorize(token);
      const users = await targetAccounts(body.change);
      return await db.runTransaction(async tx => {
        await verifyAccountAccess(db, identity, tx);
        const [stored, busy] = await tx.getAll(ref, lock);
        if (stored.data()?.status !== 'processing')
          return { operation: operationView(stored.data()) };
        if (busy.data()?.id !== body.requestId) classFail(409, 'REQUEST_CONFLICT');
        const plan = await build(body.change, users, tx);
        if (review(identity, body.change, body.reason, plan) !== body.review)
          classFail(409, 'CLASS_CHANGED');
        const change = body.change,
          now = new Date(),
          target = classRef(db, plan.classId);
        if (change.kind === 'create' || change.kind === 'update') {
          const { id, ...data } = plan.after;
          tx.set(
            target,
            { ...data, updatedAt: now, ...(change.kind === 'create' ? { createdAt: now } : {}) },
            { merge: true },
          );
        } else if (change.kind === 'delete') {
          tx.delete(target);
        } else {
          tx.update(target, {
            version: plan.after.version,
            consentEpoch: plan.after.consentEpoch,
            updatedAt: now,
          });
          if (plan.source)
            tx.update(classRef(db, plan.source.id), {
              version: plan.source.version + 1,
              ...(change.role === 'teacher' ? { consentEpoch: plan.source.consentEpoch + 1 } : {}),
              updatedAt: now,
            });
          for (const row of plan.members) {
            const status = change.mode === 'remove' ? 'inactive' : 'active';
            tx.set(
              target.collection('members').doc(row.uid),
              { role: change.role, status, displayName: row.displayName, updatedAt: now },
              { merge: true },
            );
            tx.set(
              db.collection('users').doc(row.uid).collection('enrollments').doc(plan.classId),
              {
                classId: plan.classId,
                className: plan.current.name,
                role: change.role,
                status,
                updatedAt: now,
              },
              { merge: true },
            );
            if (plan.source) {
              tx.update(classRef(db, plan.source.id).collection('members').doc(row.uid), {
                status: 'inactive',
                updatedAt: now,
              });
              tx.update(
                db.collection('users').doc(row.uid).collection('enrollments').doc(plan.source.id),
                { status: 'inactive', updatedAt: now },
              );
            }
          }
        }
        const completed = {
          ...reserved,
          status: 'completed',
          before: plan.before,
          after: plan.after,
          finishedAt: now.toISOString(),
        };
        tx.set(ref, completed);
        tx.delete(lock);
        return { operation: operationView(completed) };
      });
    } catch (error) {
      // Only a known rejection can release the reservation. Ambiguous commits stay
      // recoverable through the same request ID, without any Auth write to replay.
      if (error instanceof ClassManagementError || [401, 403].includes(error?.status))
        await db.runTransaction(async tx => {
          const [stored, busy] = await tx.getAll(ref, lock);
          if (stored.data()?.status === 'processing' && busy.data()?.id === body.requestId) {
            tx.update(ref, { status: 'rejected', code: error.code });
            tx.delete(lock);
          }
        });
      throw error;
    }
  }
  return {
    services,
    authorize,
    preview,
    apply,
    async recover(body, identity, token) {
      const snap = await services().db.collection('classOperations').doc(body.operationId).get();
      if (!snap.exists) classFail(404, 'OPERATION_NOT_FOUND');
      const stored = snap.data();
      if (stored.actorUid !== identity.uid) classFail(409, 'ORIGINAL_ACTOR_REQUIRED');
      return apply(
        {
          action: 'apply',
          change: stored.change,
          reason: stored.reason,
          review: stored.review,
          requestId: stored.id,
        },
        identity,
        token,
      );
    },
    async list(body) {
      const rows = [];
      for (const row of await allClasses()) {
        const members = await memberList(row.id);
        rows.push({
          ...row,
          studentCount: members.filter(m => m.role === 'student' && m.status === 'active').length,
          teacherCount: members.filter(m => m.role === 'teacher' && m.status === 'active').length,
        });
      }
      const filtered = rows
        .filter(
          row =>
            (!body.query || normalized(row.name).includes(normalized(body.query))) &&
            (!body.year || row.year === Number(body.year)) &&
            (!body.grade || row.grade === Number(body.grade)) &&
            (!body.section || normalized(row.section) === normalized(body.section)) &&
            (!body.status ||
              body.status === 'all' ||
              (body.status === 'no-teacher'
                ? row.status === 'active' && row.teacherCount === 0
                : row.status === body.status)),
        )
        .sort(
          (a, b) =>
            (b.year || 0) - (a.year || 0) ||
            (a.grade || 0) - (b.grade || 0) ||
            a.section.localeCompare(b.section, 'ko', { numeric: true }) ||
            a.id.localeCompare(b.id),
        );
      const page = body.page || 1;
      return {
        classes: filtered.slice((page - 1) * 20, page * 20),
        total: filtered.length,
        summary: {
          total: rows.length,
          active: rows.filter(r => r.status === 'active').length,
          noTeacher: rows.filter(r => r.status === 'active' && r.teacherCount === 0).length,
        },
        page,
        pageCount: Math.max(1, Math.ceil(filtered.length / 20)),
      };
    },
    async detail(body) {
      return { classroom: await readClass(body.classId), members: await memberList(body.classId) };
    },
    async candidates(body) {
      const { auth } = services(),
        users = [];
      let cursor,
        pages = 0;
      do {
        const result = await auth.listUsers(1000, cursor);
        if (++pages > 10) classFail(409, 'CLASS_LIMIT');
        for (const user of result.users)
          if (
            !user.disabled &&
            user.customClaims?.role === body.role &&
            (!body.query ||
              normalized(user.displayName).includes(normalized(body.query)) ||
              normalized(user.email).includes(normalized(body.query)))
          ) {
            if (users.length >= 100) classFail(409, 'SEARCH_TOO_BROAD');
            users.push({
              uid: user.uid,
              displayName: String(user.displayName || '').slice(0, 80),
              email: String(user.email || ''),
              role: body.role,
              disabled: false,
              enrollments: await enrollments(user.uid),
            });
          }
        cursor = result.pageToken;
      } while (cursor);
      return { users, classes: await allClasses() };
    },
    async history(body) {
      let query = services().db.collection('classOperations');
      if (body.classId) query = query.where('classId', '==', body.classId);
      const data = await query
        .orderBy('createdAt', 'desc')
        .orderBy(FieldPath.documentId(), 'desc')
        .limit(50)
        .get();
      return { operations: data.docs.map(doc => operationView(doc.data())) };
    },
  };
}
