import { readDirectoryApprovals } from './user-approval-firebase.mjs';
import { getFirebaseAdminServices, verifyFirebaseToken } from './firebase-admin.mjs';

export const DIRECTORY_CLASS_LIMIT = 50;
const segment = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[\/\u0000-\u001f\u007f]/.test(value) &&
  value !== '.' &&
  value !== '..';
const name = value =>
  typeof value === 'string'
    ? value
        .normalize('NFC')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 80)
    : '';
const failure = () => {
  throw Error('Directory metadata unavailable.');
};

export function firebaseDirectoryDependencies({ servicesFactory = getFirebaseAdminServices } = {}) {
  return {
    verifyToken: token => verifyFirebaseToken(token, { servicesFactory }),
    getUser: uid => servicesFactory().auth.getUser(uid),
    readApprovals: accounts => readDirectoryApprovals(servicesFactory().db, accounts),
    listUsers: (size, cursor) => servicesFactory().auth.listUsers(size, cursor),
    readClasses: async (uid, role) => {
      if (!segment(uid)) return { classes: [], membershipStatus: 'needs-review' };
      const db = servicesFactory().db;
      const enrollments = await db
        .collection('users')
        .doc(uid)
        .collection('enrollments')
        .select('classId', 'role', 'status')
        .limit(DIRECTORY_CLASS_LIMIT + 1)
        .get();
      if (enrollments.size > DIRECTORY_CLASS_LIMIT) failure();
      if (!enrollments.size) return { classes: [], membershipStatus: 'unassigned' };
      let needsReview = false;
      const valid = [];
      for (const document of enrollments.docs) {
        const value = document.data();
        if (
          !segment(document.id) ||
          !value ||
          (value.classId !== undefined && value.classId !== document.id) ||
          !['student', 'teacher'].includes(value.role) ||
          !['active', 'inactive'].includes(value.status)
        ) {
          needsReview = true;
          continue;
        }
        valid.push({ id: document.id, role: value.role, status: value.status });
      }
      const refs = valid.flatMap(value => [
        db.collection('classes').doc(value.id).collection('members').doc(uid),
        db.collection('classes').doc(value.id),
      ]);
      const documents = refs.length
        ? await db.getAll(...refs, { fieldMask: ['name', 'role', 'status'] })
        : [];
      if (documents.length !== refs.length) failure();
      const classes = [];
      for (let index = 0; index < valid.length; index++) {
        const enrollment = valid[index],
          member = documents[index * 2],
          classDocument = documents[index * 2 + 1];
        if (!member.exists || !classDocument.exists) {
          needsReview = true;
          continue;
        }
        const membership = member.data(),
          className = name(classDocument.data()?.name);
        if (
          !membership ||
          membership.role !== enrollment.role ||
          membership.status !== enrollment.status ||
          !className
        ) {
          needsReview = true;
          continue;
        }
        if (enrollment.status === 'active') {
          if (enrollment.role !== role) {
            needsReview = true;
            continue;
          }
          classes.push({ id: enrollment.id, name: className });
        }
      }
      classes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return {
        classes,
        membershipStatus: needsReview ? 'needs-review' : classes.length ? 'verified' : 'unassigned',
      };
    },
    now: Date.now,
  };
}
