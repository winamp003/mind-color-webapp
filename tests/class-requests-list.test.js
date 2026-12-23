// The administrator's paged request list (가입·승인 개편 v2, 3A): every row of a tab is read before
// filtering and sorting, so a student after the 250th or a history row after the 50th is never
// lost; pages follow a cursor with the request id as the last tie-breaker; approved accounts
// without a role request are listed too. Synthetic people, names and rosters only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FieldPath } from 'firebase-admin/firestore';
import {
  ACCOUNT_MAX,
  LIST_MAX,
  LIST_TABS,
  createClassRequestsHandler,
  handleRequest,
  listAccount,
  ownerKey,
  requestInput,
} from '../server/class-requests-core.mjs';
import { classFail } from '../server/class-management-core.mjs';
import {
  STATUS_PAGE,
  firebaseStaffAdminDependencies,
  readByStatus,
} from '../server/staff-firebase.mjs';
import { readAccounts, readTab } from '../server/class-requests-firebase.mjs';
import { PENDING_GROUP } from '../server/staff-core.mjs';

const NOW = Date.parse('2026-12-23T03:00:00Z');
const year = 2026;
const BASE = Date.parse('2026-12-01T00:00:00Z');
const rid = n => 'abcabcab-1234-4444-abcd-' + String(n).padStart(12, '0');
const pad = (n, size) => String(n).padStart(size, '0');
const invalid = { status: 400, code: 'INVALID_REQUEST' };
const listLimit = { status: 409, code: 'LIST_LIMIT' };

function person(uid, { role, disabled = false, displayName = '', created } = {}) {
  return {
    uid,
    email: uid + '@example.test',
    displayName,
    disabled,
    metadata: { creationTime: created || '2026-12-20T00:00:00Z' },
    customClaims: role ? { role } : {},
  };
}
const admin = {
  role: 'admin',
  identity: { uid: 'virtual-admin', role: 'admin' },
  user: person('virtual-admin', { role: 'admin' }),
};
const studentProfile = ({ grade, section, number, name }) => ({
  schoolYear: year,
  entryYear: year - grade + 1,
  studentNumber: String(grade) + pad(section, 2) + pad(number, 2),
  grade,
  section,
  number,
  name,
});
function request(n, user, { kind = 'student-role', status = 'pending', profile, ...rest } = {}) {
  return {
    id: rid(n),
    uid: user.uid,
    ownerKey: ownerKey(user),
    accountReview: 'review',
    kind,
    status,
    fromClass: null,
    toClass: null,
    currentRole: kind.endsWith('-role') ? 'pending' : kind.split('-')[0],
    currentClasses: [],
    ...(profile ? { profile } : {}),
    createdAt: BASE + n * 1000,
    ...rest,
  };
}
const rosterEntry = (uid, profile) => ({
  uid,
  role: 'student',
  ...profile,
  source: 'approval',
  updatedAt: NOW,
  updatedBy: 'virtual-admin',
});

// The list server with in-memory dependencies. `rows` and `accounts` stay live, so a test can
// change them between pages.
function listServer({
  rows = [],
  people = [],
  rosters = new Map(),
  rosterSets = new Map(),
  holders = new Map(),
} = {}) {
  const calls = { tabRows: [], accounts: 0, paper: [], rosterEntries: [], legacy: 0 };
  const store = { rows, accounts: people.map(listAccount) };
  const deps = {
    now: () => NOW,
    rows: async () => {
      calls.legacy++;
      return [];
    },
    tabRows: async tab => {
      calls.tabRows.push(tab);
      return store.rows.filter(row => LIST_TABS[tab].includes(row.status)).map(row => ({ ...row }));
    },
    allAccounts: async () => {
      calls.accounts++;
      return store.accounts.map(account => ({ ...account }));
    },
    classList: async () => [
      { id: 'c108', name: '신재생에너지과 1반', year, grade: 10, section: '08', status: 'active' },
      { id: 'old', name: '지난 학급', year: 2025, grade: 10, section: '01', status: 'inactive' },
    ],
    paperStatus: async uids => {
      calls.paper.push(uids);
      return new Map();
    },
    rosterEntries: async uids => {
      calls.rosterEntries.push(uids);
      return new Map(uids.filter(uid => rosters.has(uid)).map(uid => [uid, rosters.get(uid)]));
    },
    rosterLookup: async (schoolYear, grade) =>
      rosterSets.get(schoolYear + '_' + grade) || { set: null, entries: [] },
    rosterHolders: async (schoolYear, numbers) =>
      new Map(numbers.map(number => [number, holders.get(number) || []])),
  };
  const send = async (data, who = admin) =>
    handleRequest(deps, who, requestInput(data, NOW), 'token');
  const list = (body = {}) => send({ action: 'list', tab: 'pending', size: 50, ...body });
  async function walk(body) {
    const seen = [];
    let after,
      pages = 0;
    do {
      const result = await list({ ...body, ...(after ? { after } : {}) });
      assert.equal(result.list.start, seen.length);
      assert.equal(result.list.after, after ?? null);
      assert.ok(result.requests.length <= result.list.size);
      seen.push(...result.requests);
      after = result.list.next;
      assert.ok(++pages <= 200, 'the walk ends');
    } while (after);
    return seen;
  }
  return { store, deps, calls, send, list, walk };
}

// 800 synthetic students over the 40 classes of the 2026 table (1학년 14, 2·3학년 13 each),
// 20 per class, created in an order unrelated to their class.
function school800() {
  const people = [],
    rows = [];
  for (let i = 0; i < 800; i++) {
    const c = (i * 7) % 40;
    const [grade, section] = c < 14 ? [1, c + 1] : c < 27 ? [2, c - 13] : [3, c - 26];
    const number = Math.floor(i / 40) + 1;
    const user = person('student-' + pad(i + 1, 3));
    people.push(user);
    rows.push(
      request(i + 1, user, {
        profile: studentProfile({ grade, section, number, name: '가상학생' + pad(i + 1, 3) }),
      }),
    );
  }
  return listServer({ rows, people: [...people, admin.user] });
}

test('all 800 waiting students are listed: the 251st and the last by search and by sort order', async () => {
  const s = school800();
  const first = await s.list();
  assert.equal(first.list.total, 800);
  assert.deepEqual(
    { ...first.list, next: typeof first.list.next },
    {
      tab: 'pending',
      size: 50,
      sort: 'class',
      total: 800,
      start: 0,
      after: null,
      next: 'string',
    },
  );
  assert.equal(first.role, 'admin');
  assert.deepEqual(first.assigned, []);
  // Active classes only, without versions (as the old list).
  assert.deepEqual(first.classes, [
    { id: 'c108', name: '신재생에너지과 1반', year, grade: 10, section: '08' },
  ]);
  assert.equal(s.calls.legacy, 0);
  assert.deepEqual(s.calls.tabRows, ['pending']);
  // Search finds the 251st and the last created student.
  for (const name of ['가상학생251', '가상학생800']) {
    const found = await s.list({ query: name });
    assert.equal(found.list.total, 1, name);
    assert.equal(found.requests[0].display.name, name);
    assert.equal(found.requests[0].requester.email, 'student-' + name.slice(-3) + '@example.test');
  }
  // By class: 학년 → 반 → 번호, every student once.
  const expected = [...s.store.rows]
    .sort((a, b) => a.profile.studentNumber.localeCompare(b.profile.studentNumber))
    .map(row => row.id);
  const byClass = await s.walk({ size: 100 });
  assert.deepEqual(
    byClass.map(view => view.id),
    expected,
  );
  // The 251st and the last in class order sit at their place in the pages.
  const pages = [];
  let after;
  for (let page = 0; page < 16; page++) {
    const result = await s.list({ size: 50, ...(after ? { after } : {}) });
    pages.push(result);
    after = result.list.next;
  }
  assert.equal(pages[5].list.start, 250);
  assert.equal(pages[5].requests[0].id, expected[250]);
  assert.equal(pages[15].requests.at(-1).id, expected[799]);
  assert.equal(pages[15].list.next, null);
  // By creation: the 251st created is the first of page 6 (oldest), the last created leads newest.
  const oldest = await s.walk({ size: 50, sort: 'oldest' });
  assert.equal(oldest[250].display.name, '가상학생251');
  assert.equal(oldest.at(-1).display.name, '가상학생800');
  const newest = await s.list({ size: 10, sort: 'newest' });
  assert.equal(newest.requests[0].display.name, '가상학생800');
  assert.equal(newest.list.sort, 'newest');
});

test('page rows carry display, suggestion and paper consent; paper consent is read for the page only', async () => {
  const s = school800();
  s.calls.paper.length = 0;
  const result = await s.list({ size: 10, grade: 1, section: 8 });
  assert.equal(result.list.total, 20);
  assert.equal(result.requests.length, 10);
  assert.equal(s.calls.paper.length, 1);
  assert.deepEqual(
    [...s.calls.paper[0]].sort(),
    result.requests.map(view => view.requester.uid).sort(),
  );
  const [view] = result.requests;
  assert.deepEqual(view.display, {
    role: 'student',
    grade: 1,
    section: 8,
    number: 1,
    name: view.profile.name,
    studentNumber: '10801',
    source: 'request',
  });
  assert.deepEqual(view.suggestion, { classId: 'c108', status: 'matched', warning: '' });
  assert.equal(view.paperConsent, null);
  // Every profiled pending row has a profile: no schoolRoster read in this tab.
  assert.deepEqual(s.calls.rosterEntries, []);
});

test('rows with equal sort values are paged by id: every row exactly once, even after a removal', async () => {
  const user = n => person('same-' + pad(n, 2));
  const people = Array.from({ length: 25 }, (_, n) => user(n));
  const same = studentProfile({ grade: 3, section: 13, number: 21, name: '가상동명' });
  // Inserted in reverse id order, all with one creation time.
  const rows = people
    .map((who, n) => request(n + 1, who, { profile: same, createdAt: BASE }))
    .reverse();
  const s = listServer({ rows, people });
  const walked = await s.walk({ size: 10 });
  assert.deepEqual(
    walked.map(view => view.id),
    Array.from({ length: 25 }, (_, n) => rid(n + 1)),
  );
  for (const sort of ['newest', 'oldest'])
    assert.deepEqual(
      (await s.walk({ size: 10, sort })).map(view => view.id),
      Array.from({ length: 25 }, (_, n) => rid(n + 1)),
    );
  // A row that disappears between pages never stops the walk or repeats a row.
  const page1 = await s.list({ size: 10 });
  const lastShown = page1.requests.at(-1).id;
  s.store.rows = s.store.rows.filter(row => row.id !== lastShown && row.id !== rid(11));
  const page2 = await s.list({ size: 10, after: page1.list.next });
  assert.equal(page2.requests[0].id, rid(12));
  assert.equal(page2.list.start, 9);
  assert.equal(page2.list.total, 23);
});

test('history row 51 and later are visible in the approved and closed tabs', async () => {
  const people = [],
    rows = [];
  for (let n = 1; n <= 120; n++) {
    const who = person('done-' + pad(n, 3), { role: n <= 70 ? 'student' : undefined });
    people.push(who);
    const status = n <= 70 ? 'approved' : n <= 100 ? 'cancelled' : 'rejected';
    rows.push(
      request(n, who, {
        status,
        profile: studentProfile({ grade: 2, section: 1, number: (n % 30) + 1, name: '가상' + n }),
        decidedAt: BASE + 1e6 + n * 1000,
      }),
    );
  }
  const s = listServer({ rows, people });
  const approved = await s.walk({ tab: 'approved', size: 10, sort: 'newest' });
  assert.equal(approved.length, 70);
  assert.equal(approved[50].id, rid(70 - 50));
  const page1 = await s.list({ tab: 'approved', size: 50, sort: 'newest' });
  const page2 = await s.list({ tab: 'approved', size: 50, sort: 'newest', after: page1.list.next });
  assert.equal(page2.list.start, 50);
  assert.equal(page2.requests[0].id, rid(20));
  const closed = await s.walk({ tab: 'closed', size: 30, sort: 'newest' });
  assert.equal(closed.length, 50);
  assert.deepEqual(new Set(closed.map(view => view.status)), new Set(['cancelled', 'rejected']));
  const oldest = await s.walk({ tab: 'closed', size: 50, sort: 'oldest' });
  assert.equal(oldest.at(-1).id, rid(120));
  // History rows are never offered for a decision.
  for (const view of [...approved, ...closed]) {
    assert.equal(Object.hasOwn(view, 'suggestion'), false);
    assert.equal(Object.hasOwn(view, 'paperConsent'), false);
  }
  assert.deepEqual(s.calls.paper, []);
});

// A small school with a grade 1 roster: match, mismatch, no roster (grade 2), a taken number,
// a teacher, a class move, a profile update, a processing signup and a recreated account.
function smallSchool() {
  const set = { schoolYear: year, grade: 1, version: 3, contentHash: 'abcdef0123456789', count: 2 };
  const entry = (number, name) => ({
    schoolYear: year,
    grade: 1,
    code: 8,
    number,
    studentNumber: '108' + pad(number, 2),
    name,
    names: [name],
    status: 'enrolled',
  });
  const a = person('applicant-a'),
    b = person('applicant-b'),
    c = person('applicant-c'),
    d = person('applicant-d'),
    e = person('applicant-e', { displayName: '가상 표시이름' }),
    g = person('applicant-g', { role: 'student' }),
    h = person('applicant-h', { role: 'teacher' }),
    p = person('applicant-p'),
    recreated = person('applicant-r', { created: '2026-12-22T00:00:00Z' });
  const old = person('applicant-r');
  const rows = [
    request(1, a, { profile: studentProfile({ grade: 1, section: 8, number: 5, name: '김가상' }) }),
    request(2, b, { profile: studentProfile({ grade: 1, section: 8, number: 7, name: '박없음' }) }),
    request(3, c, { profile: studentProfile({ grade: 2, section: 3, number: 4, name: '최이학' }) }),
    request(4, d, { profile: studentProfile({ grade: 1, section: 8, number: 6, name: '이가상' }) }),
    request(5, e, {
      kind: 'teacher-role',
      profile: { schoolYear: year, name: '가상 교사', homeroom: null, subjects: [] },
    }),
    request(6, g, {
      kind: 'student-move',
      fromClass: { id: 'c107' },
      toClass: { id: 'c108' },
    }),
    request(7, h, {
      kind: 'profile-update',
      currentRole: 'teacher',
      profile: { schoolYear: year, name: '가상 새이름', homeroom: null, subjects: [] },
    }),
    request(8, p, {
      status: 'processing',
      profile: studentProfile({ grade: 1, section: 9, number: 1, name: '정처리' }),
    }),
    request(9, old, {
      profile: studentProfile({ grade: 3, section: 2, number: 2, name: '한옛날' }),
    }),
  ];
  return listServer({
    rows,
    people: [a, b, c, d, e, g, h, p, recreated, admin.user],
    rosters: new Map([
      [
        g.uid,
        rosterEntry(g.uid, studentProfile({ grade: 1, section: 7, number: 3, name: '가상 이동' })),
      ],
      [
        recreated.uid,
        rosterEntry(
          recreated.uid,
          studentProfile({ grade: 1, section: 1, number: 1, name: '새계정' }),
        ),
      ],
    ]),
    rosterSets: new Map([
      [year + '_1', { set, entries: [entry(5, '김가상'), entry(6, '이가상')] }],
    ]),
    holders: new Map([['10806', ['someone-else']]]),
  });
}
const ids = result => result.requests.map(view => view.id);

test('filters: grade, class code, roster status, kind and search by name, email or number', async () => {
  const s = smallSchool();
  const all = await s.list();
  assert.equal(all.list.total, 9);
  const byId = new Map(all.requests.map(view => [view.id, view]));
  // Roster matches of waiting student signups (as the old list).
  assert.equal(byId.get(rid(1)).rosterMatch.status, 'match');
  assert.equal(byId.get(rid(1)).rosterMatch.version, '3.abcdef0123456789');
  assert.equal(byId.get(rid(2)).rosterMatch.status, 'not-found');
  assert.equal(byId.get(rid(3)).rosterMatch.status, 'no-roster');
  assert.equal(byId.get(rid(4)).rosterMatch.status, 'taken');
  assert.equal(byId.get(rid(9)).rosterMatch.status, 'no-roster');
  // Teachers, class moves, profile updates and a signup being processed have no match.
  for (const n of [5, 6, 7, 8]) assert.equal(Object.hasOwn(byId.get(rid(n)), 'rosterMatch'), false);
  // Only pending profiled rows get a suggestion; processing waits for its result.
  assert.equal(Object.hasOwn(byId.get(rid(8)), 'suggestion'), false);
  assert.equal(Object.hasOwn(byId.get(rid(1)), 'suggestion'), true);
  // Teacher and class move displays.
  assert.deepEqual(byId.get(rid(5)).display, {
    role: 'teacher',
    grade: null,
    section: null,
    number: null,
    name: '가상 교사',
    studentNumber: '',
    source: 'request',
  });
  assert.deepEqual(byId.get(rid(6)).display, {
    role: 'student',
    grade: 1,
    section: 7,
    number: 3,
    name: '가상 이동',
    studentNumber: '10703',
    source: 'roster',
  });
  assert.equal(byId.get(rid(7)).display.role, 'teacher');
  // schoolRoster is read only for rows without a profile, in this tab.
  assert.deepEqual(s.calls.rosterEntries, [['applicant-g']]);
  // Class order: students by grade, class, number; teachers (no class) last by name.
  assert.deepEqual(ids(all), [6, 1, 4, 2, 8, 3, 9, 5, 7].map(rid));

  assert.deepEqual(ids(await s.list({ grade: 1 })), [6, 1, 4, 2, 8].map(rid));
  assert.deepEqual(ids(await s.list({ grade: 1, section: 8 })), [1, 4, 2].map(rid));
  assert.deepEqual(ids(await s.list({ grade: 1, section: 20 })), []);
  assert.deepEqual(ids(await s.list({ grade: 2 })), [rid(3)]);
  assert.deepEqual(ids(await s.list({ roster: 'match' })), [rid(1)]);
  assert.deepEqual(ids(await s.list({ roster: 'needs-check' })), [rid(2)]);
  assert.deepEqual(ids(await s.list({ roster: 'no-roster' })), [rid(3), rid(9)]);
  assert.deepEqual(ids(await s.list({ roster: 'taken' })), [rid(4)]);
  assert.deepEqual(ids(await s.list({ kind: 'student' })), [1, 4, 2, 8, 3, 9].map(rid));
  assert.deepEqual(ids(await s.list({ kind: 'teacher' })), [rid(5)]);
  assert.deepEqual(ids(await s.list({ kind: 'class' })), [rid(6)]);
  assert.deepEqual(ids(await s.list({ kind: 'profile' })), [rid(7)]);
  assert.deepEqual(ids(await s.list({ kind: 'account' })), []);
  assert.deepEqual(ids(await s.list({ grade: 1, roster: 'match', kind: 'student' })), [rid(1)]);
  // Search: email (any case), name without spaces, student number, Auth display name.
  assert.deepEqual(ids(await s.list({ query: 'APPLICANT-B@Example' })), [rid(2)]);
  assert.deepEqual(ids(await s.list({ query: ' 김 가상 ' })), [rid(1)]);
  assert.deepEqual(ids(await s.list({ query: '10805' })), [rid(1)]);
  assert.deepEqual(ids(await s.list({ query: '표시이름' })), [rid(5)]);
  assert.deepEqual(ids(await s.list({ query: '없는사람' })), []);
  assert.equal((await s.list({ query: '없는사람' })).list.next, null);
});

test('a request of an earlier account with the same uid shows no current email, name or roster', async () => {
  const s = smallSchool();
  const view = (await s.list({ query: '한옛날' })).requests[0];
  assert.equal(view.id, rid(9));
  assert.deepEqual(view.requester, { uid: 'applicant-r', displayName: '', email: '' });
  assert.equal(view.display.source, 'request');
  assert.deepEqual(ids(await s.list({ query: 'applicant-r@example' })), []);
  assert.deepEqual(ids(await s.list({ query: '새계정' })), []);
});

test('the approved tab adds approved accounts without a role request, never disabled or admin ones', async () => {
  const set = { schoolYear: year, grade: 1, version: 3, contentHash: 'abcdef0123456789', count: 1 };
  const plainProfile = studentProfile({ grade: 1, section: 8, number: 5, name: '김가상' });
  const plain = person('acct-plain', { role: 'student', displayName: '가상 계정' }),
    approved = person('acct-approved', { role: 'student' }),
    teacher = person('acct-teacher', { role: 'teacher', displayName: '가상 선생님' }),
    disabled = person('acct-disabled', { role: 'student', disabled: true }),
    other = person('acct-admin', { role: 'admin' }),
    waiting = person('acct-pending'),
    moved = person('acct-moved', { role: 'teacher', displayName: '가상 전환' }),
    recreated = person('acct-recreated', { role: 'student', created: '2026-12-22T00:00:00Z' });
  const rows = [
    request(1, approved, {
      status: 'approved',
      decidedAt: BASE + 5000,
      profile: studentProfile({ grade: 1, section: 8, number: 9, name: '가상승인' }),
    }),
    // A class request does not stand for the role: acct-plain is still listed as an account.
    request(2, plain, {
      kind: 'student-assign',
      status: 'approved',
      decidedAt: BASE + 6000,
      toClass: { id: 'c108' },
    }),
    // A student-role approval of an account whose role is now teacher.
    request(3, moved, {
      status: 'approved',
      decidedAt: BASE + 7000,
      profile: studentProfile({ grade: 2, section: 2, number: 2, name: '가상전환' }),
    }),
    // The approval of an earlier account with the same uid.
    request(4, person('acct-recreated'), {
      status: 'approved',
      decidedAt: BASE + 8000,
      profile: studentProfile({ grade: 3, section: 1, number: 1, name: '가상옛계정' }),
    }),
    request(5, disabled, { status: 'approved', decidedAt: BASE + 9000 }),
  ];
  const s = listServer({
    rows,
    people: [plain, approved, teacher, disabled, other, waiting, moved, recreated, admin.user],
    rosters: new Map([[plain.uid, rosterEntry(plain.uid, plainProfile)]]),
    rosterSets: new Map([
      [
        year + '_1',
        {
          set,
          entries: [
            {
              schoolYear: year,
              grade: 1,
              code: 8,
              number: 5,
              studentNumber: '10805',
              name: '김가상',
              names: ['김가상'],
              status: 'enrolled',
            },
          ],
        },
      ],
    ]),
  });
  const result = await s.list({ tab: 'approved', size: 100, sort: 'newest' });
  const accounts = result.requests.filter(view => view.kind === 'account');
  assert.deepEqual(accounts.map(view => view.id).sort(), [
    'account-acct-moved',
    'account-acct-plain',
    'account-acct-recreated',
    'account-acct-teacher',
  ]);
  assert.equal(result.list.total, 5 + 4);
  // Account rows have no creation time: newest puts them last, by id.
  assert.deepEqual(
    result.requests.slice(-4).map(view => view.id),
    ['account-acct-moved', 'account-acct-plain', 'account-acct-recreated', 'account-acct-teacher'],
  );
  const plainView = accounts.find(view => view.id === 'account-acct-plain');
  assert.deepEqual(plainView, {
    id: 'account-acct-plain',
    kind: 'account',
    status: 'approved',
    currentRole: 'student',
    currentClasses: [],
    fromClass: null,
    toClass: null,
    createdAt: null,
    decidedAt: null,
    reason: '',
    requester: { uid: 'acct-plain', displayName: '가상 계정', email: 'acct-plain@example.test' },
    actorUid: '',
    display: {
      role: 'student',
      grade: 1,
      section: 8,
      number: 5,
      name: '김가상',
      studentNumber: '10805',
      source: 'roster',
    },
    rosterMatch: {
      status: 'match',
      ambiguous: false,
      version: '3.abcdef0123456789',
      candidates: [
        { studentNumber: '10805', code: 8, number: 5, names: ['김가상'], status: 'enrolled' },
      ],
    },
  });
  assert.deepEqual(accounts.find(view => view.id === 'account-acct-teacher').display, {
    role: 'teacher',
    grade: null,
    section: null,
    number: null,
    name: '가상 선생님',
    studentNumber: '',
    source: 'account',
  });
  // The roster is read for every row of the approved tab, accounts included.
  assert.deepEqual([...s.calls.rosterEntries[0]].sort(), [
    'acct-approved',
    'acct-disabled',
    'acct-moved',
    'acct-plain',
    'acct-recreated',
    'acct-teacher',
  ]);
  // Without a current roster entry the approved row shows what was approved.
  const approvedView = result.requests.find(view => view.id === rid(1));
  assert.equal(approvedView.display.source, 'request');
  assert.equal(approvedView.requester.email, 'acct-approved@example.test');
  assert.equal(result.requests.find(view => view.id === rid(4)).requester.email, '');
  assert.equal(
    result.requests.find(view => view.id === rid(5)).requester.email,
    'acct-disabled@example.test',
  );
  // Filters on the approved tab.
  assert.equal((await s.list({ tab: 'approved', kind: 'account' })).list.total, 4);
  // acct-plain's own class request shows the same roster entry and match.
  assert.deepEqual(ids(await s.list({ tab: 'approved', roster: 'match' })), [
    'account-acct-plain',
    rid(2),
  ]);
  assert.deepEqual(ids(await s.list({ tab: 'approved', query: '가상 선생' })), [
    'account-acct-teacher',
  ]);
  assert.deepEqual(ids(await s.list({ tab: 'approved', grade: 1 })), [
    'account-acct-plain',
    rid(2),
    rid(1),
  ]);
  // Accounts appear in the approved tab only.
  assert.equal((await s.list({ tab: 'pending', kind: 'account' })).list.total, 0);
  assert.equal((await s.list({ tab: 'closed' })).list.total, 0);
});

test('list input is strict: unknown keys, wrong values and foreign cursors are refused', async () => {
  const base = { action: 'list', tab: 'pending', size: 10 };
  const ok = body => requestInput({ ...base, ...body }, NOW);
  const bad = body =>
    assert.throws(() => requestInput({ ...base, ...body }, NOW), invalid, JSON.stringify(body));
  for (const body of [
    { uid: 'other' },
    { role: 'admin' },
    { status: 'approved' },
    { limit: 500 },
    { tab: 'all' },
    { tab: 'constructor' },
    { tab: null },
    { size: 20 },
    { size: '10' },
    { size: 1000 },
    { sort: 'name' },
    { grade: 4 },
    { grade: '1' },
    { grade: 0 },
    { section: 3 },
    { grade: 1, section: 0 },
    { grade: 1, section: 21 },
    { grade: 1, section: 1.5 },
    { grade: 1, section: '3' },
    { roster: 'other' },
    { roster: 'toString' },
    { kind: 'admin' },
    { kind: 'student-role' },
    { query: '' },
    { query: '   ' },
    { query: 'a\nb' },
    { query: 'x'.repeat(61) },
    { query: 5 },
    { after: '' },
    { after: null },
    { after: 5 },
    { after: 'not base64!' },
    { after: Buffer.from('not json').toString('base64url') },
    { after: Buffer.from('{"a":1}').toString('base64url') },
    { after: Buffer.from('["class"]').toString('base64url') },
    { after: Buffer.from('["newest",1,"x"]').toString('base64url') },
    { sort: 'oldest', after: Buffer.from('["newest",1,"x"]').toString('base64url') },
    { sort: 'newest', after: Buffer.from('["newest","1","x"]').toString('base64url') },
    { sort: 'newest', after: Buffer.from('["newest",1,"x",2]').toString('base64url') },
    { sort: 'newest', after: Buffer.from('["newest",1,null]').toString('base64url') },
    {
      sort: 'newest',
      after: Buffer.from(JSON.stringify(['newest', 1, 'x'.repeat(401)])).toString('base64url'),
    },
    { after: 'A'.repeat(2049) },
  ])
    bad(body);
  // Without a tab the list is the old one and takes no list key.
  for (const body of [{ size: 10 }, { sort: 'class' }, { query: '김' }])
    assert.throws(() => requestInput({ action: 'list', ...body }, NOW), invalid);
  for (const action of ['mine', 'profile-status'])
    assert.throws(() => requestInput({ action, tab: 'pending', size: 10 }, NOW), invalid);
  // Accepted forms.
  for (const size of [10, 30, 50, 70, 100]) ok({ size });
  for (const tab of ['pending', 'approved', 'closed']) ok({ tab });
  ok({ sort: 'newest', grade: 3, section: 13, roster: 'needs-check', kind: 'class' });
  ok({ query: '  ' + 'x'.repeat(60) + '  ' });
  ok({ sort: 'newest', after: Buffer.from('["newest",-5,"x"]').toString('base64url') });
  // A cursor this server wrote goes back in, only with its own sort.
  const s = school800();
  const page = await s.list({ size: 10 });
  assert.ok(page.list.next.length <= 2048);
  assert.equal((await s.list({ size: 10, after: page.list.next })).list.start, 10);
  await assert.rejects(s.list({ size: 10, sort: 'newest', after: page.list.next }), invalid);
  // handleRequest never trusts a cursor it did not check (a direct call without requestInput).
  await assert.rejects(
    handleRequest(s.deps, admin, { ...base, after: 'garbage' }, 'token'),
    invalid,
  );
});

test('a roster that cannot be read leaves the list usable without matches', async () => {
  const unhandled = [];
  const watch = reason => unhandled.push(reason);
  process.on('unhandledRejection', watch);
  try {
    const s = smallSchool();
    // Two grades fail while the holder read is still running.
    s.deps.rosterLookup = async () => {
      throw new Error('roster unavailable');
    };
    s.deps.rosterHolders = async (schoolYear, numbers) => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return new Map(numbers.map(number => [number, []]));
    };
    const pending = await s.list();
    assert.equal(pending.list.total, 9);
    assert.ok(pending.requests.every(view => !Object.hasOwn(view, 'rosterMatch')));
    assert.equal((await s.list({ roster: 'match' })).list.total, 0);
    s.deps.rows = async () => s.store.rows.map(row => ({ ...row }));
    const old = await s.send({ action: 'list' });
    assert.equal(old.requests.length, 9);
    assert.ok(old.requests.every(view => !Object.hasOwn(view, 'rosterMatch')));
    s.store.rows.push(
      request(50, person('applicant-g', { role: 'student' }), {
        kind: 'student-role',
        status: 'approved',
        decidedAt: BASE,
      }),
    );
    const approved = await s.list({ tab: 'approved' });
    assert.ok(approved.list.total >= 1);
    assert.ok(approved.requests.every(view => !Object.hasOwn(view, 'rosterMatch')));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', watch);
  }
});

test('the old list without a tab is unchanged and never reads a whole tab', async () => {
  const s = smallSchool();
  const result = await s.send({ action: 'list' });
  assert.deepEqual(Object.keys(result).sort(), ['assigned', 'classes', 'requests', 'role']);
  assert.equal(s.calls.legacy, 1);
  assert.deepEqual(s.calls.tabRows, []);
  assert.equal(s.calls.accounts, 0);
});

test('more requests or accounts than the limits are refused, never cut short', async () => {
  const s = listServer();
  const many = Array.from({ length: LIST_MAX + 1 }, (_, n) => ({
    id: rid(n),
    uid: 'u' + n,
    status: 'pending',
    kind: 'student-role',
  }));
  s.deps.tabRows = async () => many;
  await assert.rejects(s.list(), listLimit);
  s.deps.tabRows = async () => [];
  s.deps.allAccounts = async () =>
    Array.from({ length: ACCOUNT_MAX + 1 }, (_, n) => listAccount(person('a' + n)));
  await assert.rejects(s.list({ tab: 'approved' }), listLimit);
  s.deps.tabRows = async () => classFail(409, 'LIST_LIMIT');
  s.deps.allAccounts = async () => [];
  await assert.rejects(s.list(), listLimit);
});

test('only administrators use the paged list; the endpoint checks input before reading', async () => {
  const s = smallSchool();
  for (const role of ['student', 'teacher', 'pending']) {
    const who = {
      role,
      identity: { uid: 'virtual-' + role },
      user: person('virtual-' + role, { role: role === 'pending' ? undefined : role }),
    };
    await assert.rejects(s.send({ action: 'list', tab: 'pending', size: 10 }, who), {
      status: 403,
      code: 'NOT_ALLOWED',
    });
  }
  assert.deepEqual(s.calls.tabRows, []);
  assert.equal(s.calls.accounts, 0);
  let authorized = 0;
  const handler = createClassRequestsHandler({
    ...s.deps,
    authorize: async () => {
      authorized++;
      return admin;
    },
  });
  const post = body =>
    handler(
      new Request('https://mind.example.test/api/class-requests', {
        method: 'POST',
        headers: {
          Origin: 'https://mind.example.test',
          Authorization: 'Bearer fixture',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
  const refused = await post({ action: 'list', tab: 'pending', size: 10, uid: 'x' });
  assert.equal(refused.status, 400);
  assert.equal(authorized, 0);
  const response = await post({ action: 'list', tab: 'pending', size: 10, kind: 'teacher' });
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.list.total, 1);
  assert.equal(json.requests[0].requester.email, 'applicant-e@example.test');
  assert.equal(authorized, 2);
});

// ── Firestore and Auth reads with fakes: whole statuses by document id, accounts by page ──────
function fakeFirestore(docs) {
  const reads = [];
  const query = (name, state) => ({
    where: (field, op, value) =>
      query(name, { ...state, filters: [...state.filters, [field, op, value]] }),
    orderBy: field => query(name, { ...state, order: field }),
    startAfter: doc => query(name, { ...state, after: doc.id }),
    limit: n => query(name, { ...state, limit: n }),
    get: async () => {
      reads.push({ name, ...state });
      assert.ok(state.order?.isEqual(FieldPath.documentId()), 'ordered by document id');
      assert.ok(state.limit <= STATUS_PAGE);
      let list = docs
        .filter(
          doc =>
            doc.collection === name &&
            state.filters.every(([field, op, value]) => op === '==' && doc.data[field] === value),
        )
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      if (state.after !== null) list = list.filter(doc => doc.id > state.after);
      list = list.slice(0, state.limit);
      return {
        size: list.length,
        docs: list.map(doc => ({ id: doc.id, data: () => ({ ...doc.data }) })),
      };
    },
  });
  return {
    reads,
    db: {
      collection: name => query(name, { filters: [], order: null, after: null, limit: Infinity }),
    },
  };
}
const requestDoc = (n, status, extra = {}) => ({
  collection: 'classRequests',
  id: rid(n),
  data: { id: rid(n), status, uid: 'u' + n, kind: 'student-role', ...extra },
});

test('readByStatus and readTab read every row by document id and refuse more than the limit', async () => {
  const docs = [];
  for (let n = 1; n <= 1203; n++) docs.push(requestDoc(n, 'pending'));
  for (let n = 1204; n <= 1250; n++) docs.push(requestDoc(n, 'processing'));
  for (let n = 1251; n <= 1260; n++) docs.push(requestDoc(n, 'approved'));
  const fake = fakeFirestore(docs);
  const pending = await readByStatus(fake.db, 'classRequests', 'pending', 5000);
  assert.equal(pending.length, 1203);
  assert.equal(new Set(pending.map(row => row.id)).size, 1203);
  assert.equal(fake.reads.length, 3);
  const tab = await readTab(fake.db, 'pending');
  assert.equal(tab.length, 1250);
  assert.ok(tab.every(row => ['pending', 'processing'].includes(row.status)));
  assert.equal((await readTab(fake.db, 'approved')).length, 10);
  assert.deepEqual(await readTab(fake.db, 'closed'), []);
  await assert.rejects(readByStatus(fake.db, 'classRequests', 'pending', 1202), listLimit);
  // The limit covers the whole tab, not each status.
  const big = fakeFirestore([
    ...Array.from({ length: 4990 }, (_, n) => requestDoc(n, 'pending')),
    ...Array.from({ length: 11 }, (_, n) => requestDoc(9000 + n, 'needs-verification')),
  ]);
  await assert.rejects(readTab(big.db, 'pending'), listLimit);
});

test('readAccounts follows every page token and refuses more than the account limit', async () => {
  const people = Array.from({ length: 2345 }, (_, n) =>
    person('acct-' + pad(n, 5), { role: n % 3 ? 'student' : undefined }),
  );
  const tokens = [];
  const auth = {
    listUsers: async (max, token) => {
      tokens.push(token);
      assert.equal(max, 1000);
      const start = token ? Number(token) : 0;
      const end = Math.min(start + max, auth.people.length);
      return {
        users: auth.people.slice(start, end),
        ...(end < auth.people.length ? { pageToken: String(end) } : {}),
      };
    },
    people,
  };
  const accounts = await readAccounts(auth);
  assert.equal(accounts.length, 2345);
  assert.deepEqual(tokens, [undefined, '1000', '2000']);
  assert.deepEqual(accounts[1], listAccount(people[1]));
  assert.deepEqual(Object.keys(accounts[1]).sort(), [
    'disabled',
    'displayName',
    'email',
    'ownerKey',
    'role',
    'uid',
  ]);
  assert.equal(accounts[0].role, '');
  auth.people = Array.from({ length: ACCOUNT_MAX + 1 }, (_, n) => person('x' + n));
  await assert.rejects(readAccounts(auth), listLimit);
});

test('the pending-students consent list reads every waiting signup, sorted by student number', async () => {
  const docs = [];
  for (let n = 1; n <= 600; n++) {
    const grade = (n % 3) + 1,
      section = (n % 13) + 1,
      number = (n % 30) + 1;
    docs.push(
      requestDoc(n, 'pending', {
        uid: 'pending-' + pad(n, 3),
        profile: studentProfile({ grade, section, number, name: '가상대기' + pad(n, 3) }),
      }),
    );
  }
  docs.push(requestDoc(601, 'pending', { kind: 'teacher-role', profile: { name: '가상 교사' } }));
  docs.push(requestDoc(602, 'pending'));
  docs.push(
    requestDoc(603, 'approved', {
      profile: studentProfile({ grade: 1, section: 1, number: 1, name: '가상' }),
    }),
  );
  const fake = fakeFirestore(docs);
  const deps = firebaseStaffAdminDependencies({
    servicesFactory: () => ({ db: fake.db }),
    env: { STAFF_DUTIES_ENABLED: 'true' },
  });
  const { classroom, rows } = await deps.consentRoster(PENDING_GROUP);
  assert.equal(classroom, null);
  assert.equal(rows.length, 600);
  const keys = rows.map(row => {
    const doc = docs.find(item => item.data.uid === row.uid);
    return doc.data.profile.studentNumber;
  });
  assert.deepEqual(keys, [...keys].sort());
  assert.deepEqual(Object.keys(rows[0]).sort(), ['label', 'name', 'number', 'pending', 'uid']);
  assert.equal(rows[0].pending, true);
  const big = fakeFirestore(
    Array.from({ length: LIST_MAX + 1 }, (_, n) => requestDoc(n, 'pending')),
  );
  const bigDeps = firebaseStaffAdminDependencies({
    servicesFactory: () => ({ db: big.db }),
    env: { STAFF_DUTIES_ENABLED: 'true' },
  });
  await assert.rejects(bigDeps.consentRoster(PENDING_GROUP), listLimit);
});
