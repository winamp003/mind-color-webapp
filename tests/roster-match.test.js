// Roster matching of student signups (가입·승인 개편 v2, 2단계 "신청 및 승인 시 대조"): name
// comparison, every match status, the student's own check with its hourly limit, the
// administrator's check, roster changes and one student number per account. Synthetic people and a
// synthetic roster only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blocked,
  matchRoster,
  nameVariants,
  needsCheck,
  rosterStamp,
  sameName,
  selfAccepted,
  similarName,
} from '../server/roster-match.mjs';
import {
  ROSTER_CHECK_LIMIT,
  handleRequest,
  proposedRequest,
  requestInput,
} from '../server/class-requests-core.mjs';
import { ClassManagementError, classFail, classHash } from '../server/class-management-core.mjs';

const NOW = Date.parse('2026-12-23T03:00:00Z');
const year = 2026;
const ids = n => 'abcabcab-1234-4444-abcd-0000000000' + String(n).padStart(2, '0');
const reason = '명렬을 확인했어요';

test('names ignore case, spaces, commas, dots, hyphens, apostrophes and English word order', () => {
  for (const [a, b] of [
    ['김가상', '김 가상'],
    ['KIM ALEKSEI', 'kim aleksei'],
    ['KIM ALEKSEI', 'ALEKSEI KIM'],
    ['KIM ALEKSEI', 'Kim, Aleksei'],
    ['Nguyen Van An', 'An Van Nguyen'],
    ['Jean-Luc Picard', 'Picard Jean Luc'],
    ['Jean-Luc Picard', 'JeanLuc Picard'],
    ["O'Neil Sam", 'ONeil Sam'],
    ['M. K. Ivanova', 'MK Ivanova'],
    ['마리아·안나', '마리아 안나'],
    // A name typed with its other form in brackets matches either roster variant.
    ['KIM ALEKSEI (김가상)', '김가상'],
    ['KIM ALEKSEI (김가상)', 'Aleksei Kim'],
  ])
    assert.equal(sameName(a, b), true, a + ' = ' + b);
  for (const [a, b] of [
    ['김가상', '김가산'],
    ['김가상', '가상김'],
    ['KIM ALEKSEI', 'KIM ALEX'],
    ['김가상', ''],
  ])
    assert.equal(sameName(a, b), false, a + ' ≠ ' + b);
  assert.deepEqual(nameVariants('KIM ALEKSEI (김가상)'), [
    'KIM ALEKSEI (김가상)',
    'KIM ALEKSEI  ',
    '김가상',
  ]);
});

test('a partial overlap is only a similar name, by one clear rule', () => {
  // One name inside the other (the shorter at least 2 letters).
  assert.equal(similarName('김가상', '김가상희'), true);
  // A shared word of at least 2 letters in a name of several words.
  assert.equal(similarName('KIM ALEKSEI', 'KIM ALEX'), true);
  // The same length (3 letters or more) with exactly one letter different.
  assert.equal(similarName('김가상', '김가산'), true);
  // Not similar: a single shared letter, two letters different, or a short name.
  assert.equal(similarName('김가상', '이나래'), false);
  assert.equal(similarName('김가상', '김나래'), false);
  assert.equal(similarName('가상', '나상'), false);
  // The same name is never "similar".
  assert.equal(similarName('KIM ALEKSEI', 'ALEKSEI KIM'), false);
});

// 1학년 roster: class code 08 (신재생에너지과 1반) and 07, synthetic names.
const entry = (code, number, names, status = 'enrolled') => ({
  schoolYear: year,
  grade: 1,
  code,
  number,
  studentNumber: '1' + String(code).padStart(2, '0') + String(number).padStart(2, '0'),
  name: names[0],
  names,
  status,
});
const set = { schoolYear: year, grade: 1, version: 3, contentHash: 'abcdef0123456789ff', count: 6 };
const roster = [
  entry(8, 5, ['김가상']),
  entry(8, 6, ['KIM ALEKSEI', '김알렉']),
  entry(8, 7, ['이떠남'], 'left'),
  entry(8, 8, ['박휴학'], 'check'),
  entry(7, 3, ['최다른']),
  entry(8, 9, ['정같은']),
  entry(7, 9, ['정같은']),
];
const profileOf = (section, number, name) => ({
  schoolYear: year,
  grade: 1,
  section,
  number,
  name,
  studentNumber: '1' + String(section).padStart(2, '0') + String(number).padStart(2, '0'),
});
const match = (profile, extra = {}) => matchRoster({ profile, set, entries: roster, ...extra });

test('every match status, with candidates for the administrator', () => {
  assert.deepEqual(match(profileOf(8, 5, '김 가상')), {
    status: 'match',
    rosterStatus: 'match',
    ambiguous: false,
    candidates: [
      { studentNumber: '10805', code: 8, number: 5, names: ['김가상'], status: 'enrolled' },
    ],
  });
  // A foreign name in the other word order, or its Korean variant.
  assert.equal(match(profileOf(8, 6, 'Aleksei Kim')).status, 'match');
  assert.equal(match(profileOf(8, 6, '김알렉')).status, 'match');
  assert.equal(match(profileOf(8, 11, '김가상')).status, 'number');
  assert.equal(match(profileOf(7, 5, '김가상')).status, 'other-class');
  assert.equal(match(profileOf(8, 5, '김가산')).status, 'similar');
  assert.equal(match(profileOf(8, 12, '김가산')).status, 'similar');
  assert.equal(match(profileOf(8, 12, '한없음')).status, 'not-found');
  assert.equal(match(profileOf(8, 12, '한없음')).candidates.length, 0);
  assert.equal(match(profileOf(8, 7, '이떠남')).status, 'left');
  // The roster marks 휴학·전과 or an unknown note: shown as 확인 필요.
  assert.equal(match(profileOf(8, 8, '박휴학')).status, 'check');
  assert.equal(
    matchRoster({ profile: profileOf(8, 5, '김가상'), set: null, entries: [] }).status,
    'no-roster',
  );
  // A deleted school year keeps an empty set with a new version: 명렬 없음 as well.
  const emptied = { ...set, version: 9, codes: [], count: 0 };
  assert.equal(
    matchRoster({ profile: profileOf(8, 5, '김가상'), set: emptied, entries: roster }).status,
    'no-roster',
  );
  assert.notEqual(rosterStamp(emptied), rosterStamp(set));
  // Another account holds the number: never approvable by a simple check.
  const taken = match(profileOf(8, 5, '김가상'), { holders: ['someone-else'], uid: 'me' });
  assert.equal(taken.status, 'taken');
  assert.equal(taken.rosterStatus, 'match');
  assert.equal(blocked(taken), true);
  // The account's own claim is never a conflict.
  assert.equal(match(profileOf(8, 5, '김가상'), { holders: ['me'], uid: 'me' }).status, 'match');
  assert.equal(
    matchRoster({
      profile: profileOf(8, 5, '김가상'),
      set: null,
      holders: ['other'],
      uid: 'me',
    }).status,
    'taken',
  );
});

test('namesakes, several candidates, duplicate numbers and rival signups are ambiguous', () => {
  // 동명이인 in the grade: even the exact line is checked by the administrator first.
  const namesake = match(profileOf(8, 9, '정같은'));
  assert.equal(namesake.status, 'match');
  assert.equal(namesake.ambiguous, true);
  assert.equal(needsCheck(namesake), true);
  assert.equal(namesake.candidates.length, 2);
  const several = match(profileOf(9, 1, '정같은'));
  assert.equal(several.status, 'other-class');
  assert.equal(several.ambiguous, true);
  // Two roster lines with one student number.
  const twice = matchRoster({
    profile: profileOf(8, 5, '김가상'),
    set,
    entries: [...roster, entry(8, 5, ['김둘째'])],
  });
  assert.equal(twice.ambiguous, true);
  // Another open signup asks for the same number.
  const rival = match(profileOf(8, 5, '김가상'), { rivals: 1 });
  assert.equal(rival.status, 'match');
  assert.equal(rival.ambiguous, true);
  // Plain cases.
  assert.equal(needsCheck(match(profileOf(8, 5, '김가상'))), false);
  assert.equal(needsCheck(matchRoster({ profile: profileOf(8, 5, 'x'), set: null })), false);
  for (const status of ['number', 'other-class', 'similar', 'not-found', 'left', 'check', 'taken'])
    assert.equal(needsCheck({ status, ambiguous: false }), true, status);
  // A student is told nothing more when the roster agrees with what they typed.
  for (const [profile, accepted] of [
    [profileOf(8, 5, '김가상'), true],
    [profileOf(8, 7, '이떠남'), true],
    [profileOf(8, 8, '박휴학'), true],
    [profileOf(8, 11, '김가상'), false],
    [profileOf(7, 5, '김가상'), false],
    [profileOf(8, 5, '김가산'), false],
    [profileOf(8, 12, '한없음'), false],
  ])
    assert.equal(selfAccepted(match(profile)), accepted);
  assert.equal(rosterStamp(null), 'none');
  assert.equal(rosterStamp(set), '3.abcdef0123456789');
  assert.equal(rosterStamp({ version: 4 }), '4');
});

// ── The request server with an in-memory roster, claims and counter ─────────────────────────
function person(uid, claims = {}) {
  return {
    uid,
    email: uid + '@example.test',
    metadata: { creationTime: '2026-12-20T00:00:00Z' },
    customClaims: claims,
  };
}
const adminOf = uid => ({
  role: 'admin',
  identity: { uid, role: 'admin' },
  user: person(uid, { role: 'admin' }),
});
const admin = adminOf('virtual-admin');
// 1학년 08 is 신재생에너지과 1반 in the 2026 class table.
const room = {
  id: 'c108',
  name: '신재생에너지과 1반',
  year,
  grade: 10,
  section: '08',
  status: 'active',
  version: 1,
};
const self = (number, name) => ({ grade: 1, section: 8, number, name });

function school() {
  const store = {
    set: { ...set },
    entries: roster.map(item => ({ ...item })),
    claims: new Map(),
    older: new Map(),
    checks: new Map(),
    rows: [],
    people: new Map([[admin.identity.uid, admin.user]]),
    grants: [],
    rosterSaved: [],
    reads: 0,
  };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const deps = {
    now: () => NOW,
    rows: async () => store.rows.map(row => ({ ...row })),
    find: async (actor, id) => {
      const row = store.rows.find(item => item.id === id);
      if (!row) classFail(404, 'REQUEST_NOT_FOUND');
      return { ...row };
    },
    context: async () => ({ assigned: [], classes: [] }),
    classList: async () => [{ ...room }],
    paperStatus: async () => new Map(),
    submit: async (actor, proposal) => {
      if (store.rows.some(row => row.uid === proposal.uid && row.status === 'pending'))
        classFail(409, 'REQUEST_PENDING');
      store.rows.push({
        ...proposal,
        id: ids(store.rows.length + 1),
        status: 'pending',
        createdAt: 1,
      });
    },
    transition: async (actor, item, status) => {
      const row = store.rows.find(entry => entry.id === item.id);
      if (row.status !== (status === 'processing' ? 'pending' : row.status))
        classFail(409, 'REQUEST_CLOSED');
      row.status = status;
      return 'op-' + item.id;
    },
    approval: {
      getUser: async uid => store.people.get(uid),
      readApproval: async uid => store.grants.find(grant => grant.uid === uid) || null,
      reserveApproval: async () => {},
      updateApproval: async () => {},
      setClaims: async (uid, claims) => {
        store.grants.push({ uid, claims });
        store.people.get(uid).customClaims = claims;
      },
    },
    classes: {
      preview: async data => ({ review: classHash(data) }),
      apply: async data => ({ operation: { status: 'completed', id: data.requestId } }),
    },
    saveRoster: async (uid, role, profile) => {
      const key = profile.schoolYear + '_' + profile.studentNumber;
      if (store.claims.get(key)?.uid !== uid) classFail(409, 'ROSTER_TAKEN');
      store.rosterSaved.push({ uid, studentNumber: profile.studentNumber });
    },
    afterApproval: async () => {},
    rosterLookup: async (schoolYear, grade) => {
      store.reads++;
      return schoolYear === year && grade === 1 && store.set
        ? { set: store.set, entries: store.entries }
        : { set: null, entries: [] };
    },
    rosterHolders: async (schoolYear, numbers) =>
      new Map(
        numbers.map(number => {
          const key = schoolYear + '_' + number;
          return [number, [store.claims.get(key)?.uid, store.older.get(key)].filter(Boolean)];
        }),
      ),
    rosterRivals: async (schoolYear, studentNumber, exceptId) =>
      store.rows.filter(
        row =>
          row.id !== exceptId &&
          row.kind === 'student-role' &&
          ['pending', 'processing', 'needs-verification'].includes(row.status) &&
          row.profile?.studentNumber === studentNumber,
      ).length,
    // One account's counter, read and written with nothing in between (a transaction).
    countRosterCheck: async (uid, ms) => {
      await tick();
      const recent = (store.checks.get(uid) || []).filter(at => at > ms - 3600000);
      if (recent.length >= ROSTER_CHECK_LIMIT) return false;
      store.checks.set(uid, [...recent, ms]);
      return true;
    },
    claimNumber: async ({ uid, requestId, profile }) => {
      await tick();
      const key = profile.schoolYear + '_' + profile.studentNumber;
      const holder = store.claims.get(key)?.uid || store.older.get(key);
      if (holder && holder !== uid) classFail(409, 'ROSTER_TAKEN');
      if (store.claims.has(key)) return { created: false };
      store.claims.set(key, { uid, requestId, at: NOW });
      return { created: true };
    },
    releaseClaim: async ({ uid, requestId, profile }) => {
      const key = profile.schoolYear + '_' + profile.studentNumber;
      const claim = store.claims.get(key);
      if (claim?.uid === uid && claim.requestId === requestId) store.claims.delete(key);
    },
  };
  const applicant = name => {
    const user = person(name);
    store.people.set(user.uid, user);
    return { role: 'pending', identity: { uid: user.uid }, user };
  };
  const as = (actor, data) => handleRequest(deps, actor, requestInput(data, NOW), 'token');
  const signup = (actor, profile, extra = {}) =>
    as(actor, { action: 'submit', kind: 'student-role', profile, ...extra });
  return { store, deps, applicant, as, signup };
}

test('a mismatch creates no request and says nothing but the code; 그대로 승인 요청 creates it', async () => {
  const s = school();
  const student = s.applicant('student-a');
  // Wrong number: no request, no roster data, only the code.
  await assert.rejects(s.signup(student, self(11, '김가상')), error => {
    assert.ok(error instanceof ClassManagementError);
    assert.equal(error.status, 409);
    assert.equal(error.code, 'ROSTER_UNCONFIRMED');
    assert.equal(Object.hasOwn(error, 'roster'), false);
    return true;
  });
  assert.equal(s.store.rows.length, 0);
  // 다시 확인하기 → corrected → accepted with no warning.
  assert.deepEqual(await s.signup(student, self(5, '김 가상')), { ok: true });
  assert.equal(s.store.rows[0].submitCheck, 'match');
  // Another student keeps what they typed: 그대로 승인 요청.
  const other = s.applicant('student-b');
  await assert.rejects(s.signup(other, self(12, '한없음')), { code: 'ROSTER_UNCONFIRMED' });
  assert.deepEqual(await s.signup(other, self(12, '한없음'), { asIs: true }), { ok: true });
  assert.equal(s.store.rows[1].submitCheck, 'as-is');
  // The flag goes only with a student's own profile.
  for (const body of [
    { action: 'submit', kind: 'student-role', profile: self(5, '김가상'), asIs: false },
    { action: 'submit', kind: 'teacher-role', profile: { name: '가상 교사' }, asIs: true },
    { action: 'submit', kind: 'student-role', asIs: true },
  ])
    assert.throws(() => requestInput(body, NOW), { code: 'INVALID_REQUEST' });
  // The student's own request view carries no match or check result.
  const mine = await s.as(other, { action: 'mine' });
  assert.equal(Object.hasOwn(mine.requests[0], 'rosterMatch'), false);
  assert.equal(Object.hasOwn(mine.requests[0], 'submitCheck'), false);
  // The administrator sees the match and how it was sent.
  const list = await s.as(admin, { action: 'list' });
  const [first, second] = list.requests.sort((a, b) => a.id.localeCompare(b.id));
  assert.equal(first.rosterMatch.status, 'match');
  assert.equal(first.rosterMatch.version, '3.abcdef0123456789');
  assert.equal(second.rosterMatch.status, 'not-found');
  assert.equal(second.submitCheck, 'as-is');
});

test('a grade without a roster is taken without a word; the administrator sees 명렬 없음', async () => {
  const s = school();
  // A deleted year's empty set: the student is not matched against anything.
  s.store.set = { ...set, version: 5, codes: [], count: 0 };
  const early = s.applicant('student-c0');
  assert.deepEqual(await s.signup(early, self(31, '아무나')), { ok: true });
  assert.equal(s.store.rows[0].submitCheck, 'no-roster');
  s.store.rows.length = 0;
  s.store.set = null;
  const student = s.applicant('student-c');
  assert.deepEqual(await s.signup(student, self(30, '아무나')), { ok: true });
  assert.equal(s.store.rows[0].submitCheck, 'no-roster');
  const list = await s.as(admin, { action: 'list' });
  assert.deepEqual(list.requests[0].rosterMatch, {
    status: 'no-roster',
    ambiguous: false,
    version: 'none',
    candidates: [],
  });
});

test('the 6th match within an hour gives no result and takes the signup for the administrator', async () => {
  const s = school();
  const student = s.applicant('student-d');
  for (let i = 0; i < ROSTER_CHECK_LIMIT; i++)
    await assert.rejects(s.signup(student, self(20 + i, '한없음')), {
      code: 'ROSTER_UNCONFIRMED',
    });
  assert.equal(s.store.rows.length, 0);
  assert.deepEqual(await s.signup(student, self(40, '한없음')), { ok: true });
  assert.equal(s.store.rows[0].submitCheck, 'limit');
  // An hour later the account may be matched again (another account was never limited).
  const later = { ...s.deps, now: () => NOW + 3600001 };
  const fresh = s.applicant('student-e');
  await assert.rejects(
    handleRequest(
      later,
      fresh,
      requestInput({ action: 'submit', kind: 'student-role', profile: self(41, '한없음') }, NOW),
    ),
    { code: 'ROSTER_UNCONFIRMED' },
  );
});

test('parallel signups count too: of eight at once, five are matched and the rest are not', async () => {
  const s = school();
  const student = s.applicant('student-f');
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) => s.signup(student, self(50 + i, '한없음'))),
  );
  const codes = results.map(item => (item.status === 'fulfilled' ? 'ok' : item.reason.code));
  assert.equal(codes.filter(code => code === 'ROSTER_UNCONFIRMED').length, ROSTER_CHECK_LIMIT);
  // Over the limit: one admin-check signup is taken, the others find it already waiting.
  assert.equal(codes.filter(code => code === 'ok').length, 1);
  assert.equal(codes.filter(code => code === 'REQUEST_PENDING').length, 2);
  assert.equal(s.store.checks.get(student.identity.uid).length, ROSTER_CHECK_LIMIT);
  assert.equal(s.store.rows[0].submitCheck, 'limit');
});

async function signedUp(s, name, profile, asIs = true) {
  const actor = s.applicant(name);
  await s.signup(actor, profile, asIs ? { asIs: true } : {});
  return { actor, row: s.store.rows.at(-1) };
}
const choiceOf = (profile, extra = {}) => ({ profile, classId: room.id, ...extra });

test('an administrator approves a mismatch only after checking it; a match needs no check', async () => {
  const s = school();
  const exact = await signedUp(s, 'student-g', self(5, '김가상'), false);
  const wrong = await signedUp(s, 'student-h', self(11, '김가상'));
  const preview = (row, extras) => s.as(admin, { action: 'preview', id: row.id, ...extras });
  const plain = await preview(exact.row, choiceOf(self(5, '김가상')));
  assert.deepEqual(plain.plan.roster, {
    status: 'match',
    ambiguous: false,
    version: '3.abcdef0123456789',
    candidates: [
      { studentNumber: '10805', code: 8, number: 5, names: ['김가상'], status: 'enrolled' },
    ],
    confirmed: false,
  });
  // A mismatch: refused with the current match for the administrator's screen.
  await assert.rejects(preview(wrong.row, choiceOf(self(11, '김가상'))), error => {
    assert.equal(error.code, 'ROSTER_CHECK_REQUIRED');
    assert.equal(error.roster.status, 'number');
    assert.equal(error.roster.candidates[0].studentNumber, '10805');
    return true;
  });
  // A check needs the roster stamp it was given for.
  assert.throws(
    () =>
      requestInput(
        {
          action: 'preview',
          id: wrong.row.id,
          ...choiceOf(self(11, '김가상')),
          rosterConfirmed: true,
        },
        NOW,
      ),
    { code: 'INVALID_REQUEST' },
  );
  for (const rosterVersion of ['', 'x', '3.ABC', 3])
    assert.throws(
      () =>
        requestInput(
          { action: 'preview', id: wrong.row.id, ...choiceOf(self(11, '김가상')), rosterVersion },
          NOW,
        ),
      { code: 'INVALID_REQUEST' },
    );
  const checked = choiceOf(self(11, '김가상'), {
    rosterVersion: '3.abcdef0123456789',
    rosterConfirmed: true,
  });
  const reviewed = await preview(wrong.row, checked);
  assert.equal(reviewed.plan.roster.status, 'number');
  assert.equal(reviewed.plan.roster.confirmed, true);
  const result = await s.as(admin, {
    action: 'approve',
    id: wrong.row.id,
    review: reviewed.review,
    reason,
    ...checked,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(s.store.claims.get(year + '_10811'), {
    uid: wrong.actor.identity.uid,
    requestId: wrong.row.id,
    at: NOW,
  });
  assert.equal(result.followUps.roster, 'done');
  // Roster choices are refused where there is no student roster to check.
  const teacher = s.applicant('teacher-z');
  await s.as(teacher, {
    action: 'submit',
    kind: 'teacher-role',
    profile: { name: '가상 교사', homeroom: null, subjects: [] },
  });
  await assert.rejects(
    s.as(admin, {
      action: 'preview',
      id: s.store.rows.at(-1).id,
      profile: { name: '가상 교사', homeroom: null, subjects: [] },
      rosterVersion: 'none',
    }),
    { code: 'INVALID_REQUEST' },
  );
});

test('a roster change between preview and approval refuses the approval with ROSTER_CHANGED', async () => {
  const s = school();
  const { row } = await signedUp(s, 'student-i', self(11, '김가상'));
  const checked = choiceOf(self(11, '김가상'), {
    rosterVersion: '3.abcdef0123456789',
    rosterConfirmed: true,
  });
  const reviewed = await s.as(admin, { action: 'preview', id: row.id, ...checked });
  // A new roster upload: the student is now at 11, and the check was for the old roster.
  s.store.set = { ...set, version: 4, contentHash: '0011223344556677' };
  s.store.entries = [
    ...roster.filter(item => item.studentNumber !== '10805'),
    entry(8, 11, ['김가상']),
  ];
  await assert.rejects(
    s.as(admin, { action: 'approve', id: row.id, review: reviewed.review, reason, ...checked }),
    error => {
      assert.equal(error.code, 'ROSTER_CHANGED');
      assert.equal(error.roster.version, '4.0011223344556677');
      return true;
    },
  );
  assert.equal(s.store.grants.length, 0);
  assert.equal(s.store.rows[0].status, 'pending');
  // The same stamp twice in a bulk preview: the changed roster is reported per student.
  const bulk = await s.as(admin, { action: 'bulk-preview', items: [{ id: row.id, ...checked }] });
  assert.equal(bulk.items[0].code, 'ROSTER_CHANGED');
  assert.equal(bulk.items[0].roster.version, '4.0011223344556677');
  // With the new stamp the student matches now (no check needed); the old review is stale.
  const fresh = choiceOf(self(11, '김가상'), { rosterVersion: '4.0011223344556677' });
  await assert.rejects(
    s.as(admin, { action: 'approve', id: row.id, review: reviewed.review, reason, ...fresh }),
    { code: 'STALE_REQUEST' },
  );
  const again = await s.as(admin, { action: 'preview', id: row.id, ...fresh });
  assert.equal(again.plan.roster.status, 'match');
  assert.equal(
    (await s.as(admin, { action: 'approve', id: row.id, review: again.review, reason, ...fresh }))
      .ok,
    true,
  );
});

test('ambiguous and duplicate signups stay out of bulk approval until checked one by one', async () => {
  const s = school();
  const one = await signedUp(s, 'student-j', self(5, '김가상'), false);
  const two = await signedUp(s, 'student-k', self(5, '김가상'));
  const namesake = await signedUp(s, 'student-l', self(9, '정같은'), false);
  const list = await s.as(admin, { action: 'list' });
  const byId = new Map(list.requests.map(item => [item.id, item.rosterMatch]));
  // Two signups for 10805: both ambiguous; the namesake too.
  assert.equal(byId.get(one.row.id).ambiguous, true);
  assert.equal(byId.get(two.row.id).ambiguous, true);
  assert.equal(byId.get(namesake.row.id).status, 'match');
  assert.equal(byId.get(namesake.row.id).ambiguous, true);
  const bulk = await s.as(admin, {
    action: 'bulk-preview',
    items: [one, two, namesake].map(({ row }) => ({
      id: row.id,
      ...choiceOf(row.profile && { ...self(row.profile.number, row.profile.name) }),
    })),
  });
  assert.deepEqual(
    bulk.items.map(item => item.code),
    ['ROSTER_CHECK_REQUIRED', 'ROSTER_CHECK_REQUIRED', 'ROSTER_CHECK_REQUIRED'],
  );
  assert.equal(bulk.items[2].roster.candidates.length, 2);
  const checked = await s.as(admin, {
    action: 'bulk-preview',
    items: [
      {
        id: namesake.row.id,
        ...choiceOf(self(9, '정같은'), {
          rosterVersion: '3.abcdef0123456789',
          rosterConfirmed: true,
        }),
      },
    ],
  });
  assert.match(checked.items[0].review, /^[a-f0-9]{64}$/);
});

test('two administrators approving the same student number at once: exactly one wins', async () => {
  const s = school();
  const first = await signedUp(s, 'student-m', self(5, '김가상'), false);
  const second = await signedUp(s, 'student-n', self(5, '김가상'));
  const other = adminOf('virtual-admin-2');
  s.store.people.set(other.identity.uid, other.user);
  const checked = choiceOf(self(5, '김가상'), {
    rosterVersion: '3.abcdef0123456789',
    rosterConfirmed: true,
  });
  const [a, b] = await Promise.all([
    s.as(admin, { action: 'preview', id: first.row.id, ...checked }),
    s.as(other, { action: 'preview', id: second.row.id, ...checked }),
  ]);
  const results = await Promise.allSettled([
    s.as(admin, { action: 'approve', id: first.row.id, review: a.review, reason, ...checked }),
    s.as(other, { action: 'approve', id: second.row.id, review: b.review, reason, ...checked }),
  ]);
  const won = results.filter(item => item.status === 'fulfilled');
  const lost = results.filter(item => item.status === 'rejected');
  assert.equal(won.length, 1);
  assert.equal(lost.length, 1);
  assert.equal(lost[0].reason.code, 'ROSTER_TAKEN');
  // Only one role was granted, the loser's request is open again, and the claim is the winner's.
  assert.equal(s.store.grants.length, 1);
  const winner = s.store.grants[0].uid;
  assert.equal(s.store.claims.get(year + '_10805').uid, winner);
  const loserRow = s.store.rows.find(row => row.uid !== winner && row.status !== 'approved');
  assert.equal(loserRow.status, 'pending');
  // Now the number is held: the loser shows 이미 다른 계정이 사용 중 and a check does not pass.
  const list = await s.as(admin, { action: 'list' });
  assert.equal(list.requests.find(item => item.id === loserRow.id).rosterMatch.status, 'taken');
  await assert.rejects(s.as(admin, { action: 'preview', id: loserRow.id, ...checked }), {
    code: 'ROSTER_TAKEN',
  });
  // An older roster entry (before claims) holds a number the same way.
  const older = await signedUp(s, 'student-o', self(6, 'KIM ALEKSEI'), false);
  s.store.older.set(year + '_10806', 'approved-before-claims');
  await assert.rejects(
    s.as(admin, { action: 'preview', id: older.row.id, ...choiceOf(self(6, 'KIM ALEKSEI')) }),
    { code: 'ROSTER_TAKEN' },
  );
});

test('a refusal before the role reservation lets the new claim go; an unclear result keeps it', async () => {
  const s = school();
  const { row } = await signedUp(s, 'student-p', self(5, '김가상'), false);
  const choice = choiceOf(self(5, '김가상'));
  const reviewed = await s.as(admin, { action: 'preview', id: row.id, ...choice });
  // The account stopped waiting meanwhile: refused before the reservation, nothing written.
  const getUser = s.deps.approval.getUser;
  let calls = 0;
  s.deps.approval.getUser = async uid =>
    uid === row.uid && ++calls > 1
      ? { ...(await getUser(uid)), customClaims: { role: 'teacher' } }
      : getUser(uid);
  await assert.rejects(
    s.as(admin, { action: 'approve', id: row.id, review: reviewed.review, reason, ...choice }),
    { code: 'NOT_PENDING' },
  );
  assert.equal(s.store.rows[0].status, 'pending');
  s.deps.approval.getUser = getUser;
  assert.equal(s.store.claims.has(year + '_10805'), false);
  // A network failure: the outcome is unknown, so the number stays with this account.
  s.deps.approval.setClaims = async () => {
    throw new Error('NETWORK');
  };
  await assert.rejects(
    s.as(admin, { action: 'approve', id: row.id, review: reviewed.review, reason, ...choice }),
    { code: 'VERIFY_REQUIRED' },
  );
  assert.equal(s.store.rows[0].status, 'needs-verification');
  assert.equal(s.store.claims.get(year + '_10805').uid, row.uid);
});

test('a same-student update never conflicts with its own number; another account’s number does', async () => {
  const s = school();
  const user = person('student-q', { role: 'student' });
  s.store.people.set(user.uid, user);
  const actor = { role: 'student', identity: { uid: user.uid, role: 'student' }, user };
  s.store.claims.set(year + '_10805', { uid: user.uid, requestId: 'earlier', at: 1 });
  const stored = {
    uid: user.uid,
    role: 'student',
    name: '김가상',
    schoolYear: year,
    entryYear: year,
    entryYearSource: 'derived',
    studentNumber: '10805',
    grade: 1,
    section: 8,
    number: 5,
  };
  Object.assign(s.deps, {
    context: async () => ({ assigned: [{ ...room }], classes: [room] }),
    profileState: async () => ({ roster: stored, check: null }),
    applyProfileUpdate: async () => {},
  });
  // A name correction keeps the account's own number: no conflict.
  await s.as(actor, { action: 'submit', kind: 'profile-update', profile: self(5, '김가상희') });
  const row = s.store.rows.at(-1);
  const reviewed = await s.as(admin, {
    action: 'preview',
    id: row.id,
    profile: self(5, '김가상희'),
  });
  assert.equal(reviewed.plan.changes[0].field, 'name');
  // A new number another account holds is refused; a free one is not.
  s.store.claims.set(year + '_10806', { uid: 'someone-else', requestId: 'x', at: 1 });
  await assert.rejects(
    s.as(admin, { action: 'preview', id: row.id, profile: self(6, '김가상희') }),
    { code: 'ROSTER_TAKEN' },
  );
  assert.ok(await s.as(admin, { action: 'preview', id: row.id, profile: self(12, '김가상희') }));
  // Roster choices never go with a details correction.
  await assert.rejects(
    s.as(admin, {
      action: 'preview',
      id: row.id,
      profile: self(5, '김가상희'),
      rosterVersion: 'none',
    }),
    { code: 'INVALID_REQUEST' },
  );
});
