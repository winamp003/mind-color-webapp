// DEV-only experience of the role model (docs/ROLES_AND_FIRST_LOGIN_20261220.md): self-reported
// signups and their approval, teacher duties, the paper consent registry, 관리 이력 and the teacher
// duty pages. The real controllers and views run against an in-memory fake server with synthetic
// people only. Nothing is sent over the network, stored, or connected to Firebase or AI.
import { createClassRequestsController, focusRequestResult } from './class-requests.js';
import { renderClassRequests } from './views/class-requests.js';
import { createStaffAdminController, focusStaffResult, PENDING_GROUP } from './staff-admin.js';
import {
  createStaffAccessController,
  DUTY_PAGES,
  dutyNav,
  focusDutyResult,
} from './staff-access.js';
import { renderStaffDuties, renderPaperConsents, renderStaffHistory } from './views/staff-admin.js';
import { renderDutyPage } from './views/staff-duties.js';
import { renderAdminPageHeading } from './views/admin-overview.js';
import { createExcellenceDemo } from './demo-excellence.js';
import { createHomeroomDemo } from './demo-homeroom.js';
import { EMOTIONS } from './data.js';
import {
  applySubjectChanges,
  classFits,
  dutySubjectList,
  findClass,
  kstDateKey,
  monthRange,
  clampRange,
  paperConsentActive,
  readWindow,
  recentRange,
  requestProfile,
  schoolYearOf,
  studentNumberLabel,
  subjectChanges,
  suggestPlacement,
  tempAdminActive,
  TEMP_ADMIN_SEES_ALL_STUDENTS,
  windowMonths,
} from './school-roster.js';

const day = 86400000;
const reply = (data, status = 200) => Response.json(data, { status });
const review = () => 'd'.repeat(64);
const uuid = () => globalThis.crypto.randomUUID();

function seed(now = Date.now()) {
  const year = schoolYearOf(now);
  const classes = [
    { id: 'demo-class-1', name: '가상 1학년 2반', grade: 10, section: '2', year, status: 'active' },
    { id: 'demo-class-2', name: '가상 2학년 3반', grade: 11, section: '3', year, status: 'active' },
    { id: 'demo-class-3', name: '가상 3학년 1반', grade: 12, section: '1', year, status: 'active' },
  ];
  const students = {};
  const consents = {};
  const records = {};
  const words = EMOTIONS.map(item => item.label);
  classes.forEach((room, roomIndex) => {
    students[room.id] = Array.from({ length: 6 }, (_, index) => {
      const uid = room.id + '-s' + (index + 1);
      const grade = room.grade - 9;
      const number = index + 1;
      // Four of six students returned the paper form with the items on (synthetic).
      if (index < 4)
        consents[uid] = {
          schoolYear: year,
          receivedOn: year + '-03-0' + (index + 2),
          items: {
            homeroomRead: true,
            subjectEmotion: index !== 3,
            aiEvaluation: index === 0,
            emotionWorksheet: index < 2,
          },
        };
      records[uid] = Array.from({ length: 8 }, (_, step) => ({
        id: uid + '-r' + step,
        date: kstDateKey(now - (step * 3 + index) * day),
        title: '체험용 가상 기록 ' + (step + 1),
        body: '가상 학생의 체험 기록이에요. 실제 학생의 글이 아니에요.',
        color: ['#a8bfcf', '#eacf88', '#d9b2ae', '#a9b996'][(step + index) % 4],
        colorName: '고른 색 ' + (step + 1),
        emotions: [words[(step + index + roomIndex) % words.length]].concat(
          step % 3 === 0 ? [words[(index + 2) % words.length]] : [],
        ),
        updatedAt: now - (step * 3 + index) * day,
      }));
      return {
        uid,
        name: '가상 학생 ' + String.fromCharCode(65 + index) + (roomIndex + 1),
        number,
        label: studentNumberLabel({ grade, section: Number(room.section), number }),
      };
    });
  });
  const teachers = [
    {
      uid: 'demo-teacher',
      name: '가상 선생님 (나)',
      email: 'teacher@example.test',
      homeroom: ['demo-class-1'],
      subjects: [{ subject: '전기전자', classIds: ['demo-class-2', 'demo-class-3'] }],
      counselor: false,
      tempAdmin: { startsOn: kstDateKey(now - 3 * day), endsOn: kstDateKey(now + 10 * day) },
      version: 1,
    },
    {
      uid: 'demo-teacher-2',
      name: '가상 담임 선생님',
      email: 'homeroom@example.test',
      homeroom: ['demo-class-2'],
      subjects: [],
      counselor: true,
      tempAdmin: null,
      version: 0,
    },
    {
      uid: 'demo-teacher-3',
      name: '가상 교과 선생님',
      email: 'subject@example.test',
      homeroom: [],
      subjects: [{ subject: '신재생에너지', classIds: ['demo-class-1'] }],
      counselor: false,
      tempAdmin: null,
      version: 0,
    },
  ];
  const requests = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'student-role',
      uid: 'demo-new-1',
      email: 'new-student-1@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 1, section: 2, number: 3, name: '가상 신입생 가' },
        now,
      ),
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'student-role',
      uid: 'demo-new-2',
      email: 'new-student-2@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 2, section: 3, number: 11, name: '가상 전학생 나' },
        now,
      ),
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      kind: 'student-role',
      uid: 'demo-new-3',
      email: 'new-student-3@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 3, section: 9, number: 7, name: '가상 학생 다' },
        now,
      ),
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
      kind: 'teacher-role',
      uid: 'demo-new-4',
      email: 'new-teacher@example.test',
      profile: requestProfile(
        'teacher-role',
        {
          name: '가상 새 선생님',
          homeroom: { grade: 3, section: 1 },
          subjects: [
            {
              name: '전기전자',
              classes: [
                { grade: 1, section: 2 },
                { grade: 2, section: 3 },
              ],
            },
            { name: '신재생에너지', classes: [{ grade: 3, section: 7 }] },
          ],
        },
        now,
      ),
    },
    // 학교 정보 변경 요청 from an approved student of 가상 2학년 3반 (the name only).
    {
      id: '66666666-6666-4666-8666-666666666666',
      kind: 'profile-update',
      uid: 'demo-class-2-s2',
      email: 'student-b2@example.test',
      currentRole: 'student',
      currentClasses: [
        { id: classes[1].id, name: classes[1].name, year, grade: classes[1].grade, section: '3' },
      ],
      before: requestProfile(
        'student-role',
        { grade: 2, section: 3, number: 2, name: '가상 학생 나리' },
        now,
      ),
      profile: requestProfile(
        'student-role',
        { grade: 2, section: 3, number: 2, name: '가상 학생 나래' },
        now,
      ),
    },
    // 가입·승인 개편 v2 4단계: 가상 교과 선생님 asks to teach 신재생에너지 in 가상 2학년 3반 too.
    {
      id: '88888888-8888-4888-8888-000000000004',
      kind: 'subject-update',
      uid: 'demo-teacher-3',
      email: 'subject@example.test',
      currentRole: 'teacher',
      changes: [{ subject: '신재생에너지', add: [classes[1].id], remove: [] }],
      baseVersion: 0,
      labels: { [classes[0].id]: classes[0].name, [classes[1].id]: classes[1].name },
      before: [{ subject: '신재생에너지', classIds: [classes[0].id] }],
      createdAt: now - day / 3,
    },
    // 가입·승인 개편 v2 3A: enough waiting students for two pages and a bulk approval of many,
    // in the three demo class slots, with roster findings (most exact, some to check).
    ...Array.from({ length: 54 }, (_, index) => {
      const [grade, section] = [
        [1, 2],
        [2, 3],
        [3, 1],
      ][index % 3];
      const n = String(index + 1).padStart(2, '0');
      // Names take letters only, so a two-syllable synthetic given name tells them apart.
      const given = '가나다라마바사아자'[Math.floor(index / 6)] + '리미비소연진'[index % 6];
      return {
        id: 'aaaaaaaa-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
        kind: 'student-role',
        uid: 'demo-wait-' + n,
        email: 'wait-' + n + '@example.test',
        profile: requestProfile(
          'student-role',
          { grade, section, number: 12 + Math.floor(index / 3), name: '가상 신청 학생 ' + given },
          now,
        ),
        rosterMatch: {
          status: index % 9 === 4 ? 'number' : 'match',
          ambiguous: false,
          version: year + '.0123456789abcdef',
          candidates: [],
        },
        createdAt: now - day - index * 3600000,
      };
    }),
    // Two closed requests for the 취소·반려 tab.
    {
      id: '77777777-7777-4777-8777-777777777777',
      kind: 'student-role',
      uid: 'demo-closed-1',
      email: 'closed-1@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 2, section: 3, number: 30, name: '가상 취소 학생' },
        now,
      ),
      status: 'cancelled',
      decidedAt: now - 2 * day,
    },
    {
      id: '88888888-8888-4888-8888-888888888888',
      kind: 'teacher-role',
      uid: 'demo-closed-2',
      email: 'closed-2@example.test',
      profile: requestProfile(
        'teacher-role',
        { name: '가상 반려 선생님', homeroom: null, subjects: [] },
        now,
      ),
      status: 'rejected',
      reason: '가상 반려 사유',
      decidedAt: now - 3 * day,
      actorUid: 'demo-admin',
    },
    // 가입·승인 개편 v2 3B: an approval whose class assignment failed after the role grant (계정
    // 승인 완료 · 학급 배정 실패), one from before 3B whose follow-up did not finish, and one whose
    // result is unknown. The last two of them and a waiting student belong to an unfinished bulk
    // approval, so the notice above the list shows too.
    {
      id: '99999999-9999-4999-8999-000000000001',
      kind: 'student-role',
      uid: 'demo-partial-1',
      email: 'partial-1@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 2, section: 3, number: 31, name: '가상 일부 완료 학생' },
        now,
      ),
      status: 'approved',
      reason: '입력한 학교 정보 확인',
      decidedAt: now - day,
      actorUid: 'demo-admin',
      jobState: 'partial',
      followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' },
      approvalJob: {
        id: 'bbbbbbbb-0000-4000-8000-000000000001',
        runId: 'cccccccc-0000-4000-8000-000000000001',
        main: 'role',
        state: 'partial',
        steps: { role: 'done', roster: 'done', classroom: 'failed:CLASS_CHANGED' },
        classId: classes[1].id,
        createdAt: now - day,
      },
    },
    {
      id: '99999999-9999-4999-8999-000000000002',
      kind: 'student-role',
      uid: 'demo-legacy-1',
      email: 'legacy-1@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 2, section: 3, number: 32, name: '가상 예전 승인 학생' },
        now,
      ),
      status: 'approved',
      reason: '입력한 학교 정보 확인',
      decidedAt: now - 5 * day,
      actorUid: 'demo-admin',
      followUps: { roster: 'done', classroom: 'failed:CLASS_CHANGED' },
    },
    {
      id: '99999999-9999-4999-8999-000000000003',
      kind: 'student-role',
      uid: 'demo-verify-1',
      email: 'verify-1@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 1, section: 2, number: 33, name: '가상 확인 필요 학생' },
        now,
      ),
      status: 'needs-verification',
      actorUid: 'demo-admin',
      jobState: 'verify',
      approvalJob: {
        id: 'bbbbbbbb-0000-4000-8000-000000000003',
        runId: 'cccccccc-0000-4000-8000-000000000001',
        main: 'role',
        state: 'verify',
        steps: { role: 'unknown:VERIFY_REQUIRED', roster: 'pending', classroom: 'pending' },
        classId: classes[0].id,
        createdAt: now - day,
      },
    },
    // 가입·승인 개편 v2 3C: an approval an administrator cancelled (승인 취소, in the 취소·반려
    // tab) and the same account's new signup (다시 신청) waiting in the list.
    {
      id: '99999999-9999-4999-8999-000000000004',
      kind: 'student-role',
      uid: 'demo-reapply-1',
      email: 'reapply-1@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 1, section: 2, number: 34, name: '가상 다시 신청 학생' },
        now,
      ),
      status: 'revoked',
      reason: '입력한 학교 정보 확인',
      createdAt: now - 6 * day,
      decidedAt: now - 5 * day,
      revokedAt: now - 2 * day,
      actorUid: 'demo-admin',
    },
    {
      id: '99999999-9999-4999-8999-000000000005',
      kind: 'student-role',
      uid: 'demo-reapply-1',
      email: 'reapply-1@example.test',
      profile: requestProfile(
        'student-role',
        { grade: 1, section: 2, number: 34, name: '가상 다시 신청 학생' },
        now,
      ),
      reapply: true,
      rosterMatch: {
        status: 'match',
        ambiguous: false,
        version: year + '.0123456789abcdef',
        candidates: [],
      },
      createdAt: now - day / 2,
    },
  ].map(row => ({
    currentRole: 'pending',
    currentClasses: [],
    status: 'pending',
    createdAt: now - day,
    decidedAt: null,
    reason: '',
    ...row,
    fromClass: null,
    toClass: null,
  }));
  consents['demo-new-1'] = {
    schoolYear: year,
    receivedOn: kstDateKey(now - 2 * day),
    items: {
      homeroomRead: true,
      subjectEmotion: true,
      aiEvaluation: false,
      emotionWorksheet: true,
    },
  };
  // The unfinished bulk approval (3B): one partial, one to check and one waiting student left.
  const run = {
    id: 'cccccccc-0000-4000-8000-000000000001',
    ids: [
      '99999999-9999-4999-8999-000000000001',
      '99999999-9999-4999-8999-000000000003',
      'aaaaaaaa-0000-4000-8000-000000000054',
    ],
    createdAt: now - day,
    closed: false,
  };
  // 3C: a name fix of 가상 학생 F2 whose roster step failed (관리 작업 미완료 in the 승인됨 tab);
  // 이어서 하기 finishes it with the same request ID.
  const pendingFix = {
    kind: 'profile',
    profile: { grade: 2, section: 3, number: 6, name: '가상 학생 에프' },
  };
  const changes = {
    'dddddddd-0000-4000-8000-000000000001': {
      id: 'dddddddd-0000-4000-8000-000000000001',
      uid: 'demo-class-2-s6',
      kind: 'profile',
      role: 'student',
      state: 'partial',
      steps: { roster: 'failed:ACCOUNT_CHANGE_BUSY' },
      closed: { shares: 0, submissions: 0, auto: 0 },
      change: pendingFix,
      review: 'e'.repeat(64),
      fingerprint: JSON.stringify(['demo-class-2-s6', pendingFix, 'e'.repeat(64)]),
      code: 'ACCOUNT_CHANGE_BUSY',
      plan: null,
      createdAt: now - day,
    },
  };
  const heads = { 'demo-class-2-s6': 'dddddddd-0000-4000-8000-000000000001' };
  return {
    classes,
    students,
    consents,
    records,
    teachers,
    requests,
    history: [],
    run,
    changes,
    heads,
    revoked: new Set(),
  };
}

export function createStaffDemo({ role, onChange = () => {}, notify = () => {}, now = Date.now }) {
  let data = seed(now());
  // 담임 소통 and 우리 반 한눈에 (docs/HOMEROOM_COMMENTS_PRIVACY_TEXT_20261220.md), in memory.
  const homeroom = createHomeroomDemo({ now });
  const log = (entry, kind = 'change') =>
    data.history.unshift({ id: uuid(), at: now(), source: kind, ...entry });
  const room = id => data.classes.find(item => item.id === id);
  const publicRoom = ({ id, name, year, grade, section }) => ({ id, name, year, grade, section });
  const findStudent = (classId, uid) => (data.students[classId] || []).find(row => row.uid === uid);
  // No item (temporary administrator, decision D5): every active student, no paper consent.
  const consentOf = (uid, item) =>
    item === null
      ? TEMP_ADMIN_SEES_ALL_STUDENTS
      : paperConsentActive(data.consents[uid], item, now());
  const teacher = uid => data.teachers.find(row => row.uid === uid);

  // The staff-access server, in memory, for the signed-in demo teacher.
  async function access(body) {
    const me = teacher('demo-teacher');
    const nameOf = uid =>
      Object.values(data.students)
        .flat()
        .find(row => row.uid === uid)?.name;
    const overview = (classId, item, duty) => {
      const rows = (data.students[classId] || []).map(row => ({
        ...row,
        consent: consentOf(row.uid, item),
      }));
      log({
        type: 'access',
        duty,
        action: body.action,
        actorUid: me.uid,
        classId,
        count: rows.filter(row => row.consent).length,
      });
      const range = recentRange(30, now());
      return {
        classroom: publicRoom(room(classId)),
        students: rows.map(row => ({
          ...row,
          recentCount: row.consent
            ? data.records[row.uid].filter(r => r.date >= range.from && r.date <= range.to).length
            : null,
        })),
      };
    };
    const detail = (classId, uid, month, item, duty) => {
      const student = findStudent(classId, uid);
      if (!student) return reply({ code: 'STUDENT_NOT_FOUND' }, 404);
      if (!consentOf(uid, item)) return reply({ code: 'CONSENT_REQUIRED' }, 403);
      // The same read window as the server: this school year (demo members joined at its start).
      const scope = readWindow({ ms: now() });
      const range = clampRange(monthRange(month), scope);
      if (!range) return reply({ code: 'MONTH_OUT_OF_RANGE' }, 403);
      const { from, to } = range;
      const records = data.records[uid]
        .filter(r => r.date >= from && r.date <= to)
        .map(r => ({
          ...r,
          comments: homeroom.comments(data.records, uid, classId, r.id, me.uid),
        }));
      const reflections =
        month === kstDateKey(now()).slice(0, 7)
          ? [
              {
                id: 'month_' + month,
                period: 'month',
                periodKey: month,
                text: '가상 학생의 이번 달 돌아보기예요.',
                updatedAt: now(),
              },
            ]
          : [];
      log({
        type: 'access',
        duty,
        action: body.action,
        actorUid: me.uid,
        targetUid: uid,
        classId,
        count: records.length + reflections.length,
      });
      return { student, month, allowed: windowMonths(scope, now()), records, reflections };
    };
    const temp = me.tempAdmin && tempAdminActive(me.tempAdmin, now()) ? me.tempAdmin : null;
    if (body.action === 'mine')
      return {
        duties: {
          homeroom: me.homeroom.map(id => publicRoom(room(id))),
          subjects: me.subjects.map(item => ({
            subject: item.subject,
            classes: item.classIds.map(id => publicRoom(room(id))),
          })),
          counselor: me.counselor,
          tempAdmin: me.tempAdmin ? { ...me.tempAdmin, active: Boolean(temp) } : null,
        },
      };
    if (body.action === 'homeroom-class') {
      if (!me.homeroom.includes(body.classId)) return reply({ code: 'NOT_HOMEROOM' }, 403);
      return overview(body.classId, 'homeroomRead', 'homeroom');
    }
    const talk = homeroom.handle(body, {
      me,
      records: data.records,
      students: data.students,
      consentOf,
      log,
    });
    if (talk) return talk;
    if (body.action === 'homeroom-student') {
      if (!me.homeroom.includes(body.classId)) return reply({ code: 'NOT_HOMEROOM' }, 403);
      return detail(body.classId, body.uid, body.month, 'homeroomRead', 'homeroom');
    }
    if (body.action === 'subject-mood') {
      if (!me.subjects.some(item => item.classIds.includes(body.classId)))
        return reply({ code: 'NOT_SUBJECT_TEACHER' }, 403);
      const range = recentRange(body.days, now());
      const all = data.students[body.classId] || [];
      const rows = all
        .filter(row => consentOf(row.uid, 'subjectEmotion'))
        .map(row => ({
          ...row,
          records: data.records[row.uid]
            .filter(r => r.date >= range.from && r.date <= range.to)
            .map(r => ({ date: r.date, emotions: r.emotions })),
        }));
      const count = list => {
        const map = new Map();
        for (const { uid, records } of list)
          for (const r of records)
            for (const emotion of r.emotions) {
              const entry = map.get(emotion) || { emotion, count: 0, students: new Set() };
              entry.count++;
              entry.students.add(uid);
              map.set(emotion, entry);
            }
        return [...map.values()]
          .map(entry => ({
            emotion: entry.emotion,
            count: entry.count,
            students: entry.students.size,
          }))
          .sort((a, b) => b.count - a.count);
      };
      log({
        type: 'access',
        duty: 'subject',
        action: body.action,
        actorUid: me.uid,
        classId: body.classId,
        count: rows.reduce((sum, row) => sum + row.records.length, 0),
      });
      return {
        classroom: publicRoom(room(body.classId)),
        days: body.days,
        range,
        total: all.length,
        included: rows.length,
        distribution: count(rows),
        students: rows.map(row => ({
          uid: row.uid,
          name: row.name,
          number: row.number,
          label: row.label,
          recordCount: row.records.length,
          top: count([row])
            .slice(0, 3)
            .map(({ emotion, count: value }) => ({ emotion, count: value })),
          latest: row.records[0] || null,
        })),
      };
    }
    if (!me.tempAdmin) return reply({ code: 'NOT_TEMP_ADMIN' }, 403);
    if (!temp) return reply({ code: 'PERIOD_CLOSED' }, 403);
    if (body.action === 'temp-admin-classes')
      return { period: temp, classes: data.classes.map(publicRoom) };
    if (!room(body.classId)) return reply({ code: 'CLASS_NOT_FOUND' }, 404);
    if (body.action === 'temp-admin-class')
      return { period: temp, ...overview(body.classId, null, 'temp-admin') };
    const result = detail(body.classId, body.uid, body.month, null, 'temp-admin');
    return result instanceof Response ? result : { period: temp, ...result };
  }

  // The staff-admin server, in memory.
  async function admin(body) {
    if (body.action === 'teachers')
      return {
        teachers: data.teachers.map(row => ({ ...row })),
        classes: data.classes.map(publicRoom),
        tempAdminMax: 6,
        tempAdminCount: data.teachers.filter(
          row => row.tempAdmin && row.tempAdmin.endsOn >= kstDateKey(now()),
        ).length,
      };
    if (body.action === 'classes') return { classes: data.classes.map(publicRoom) };
    if (body.action === 'duty-preview' || body.action === 'duty-apply') {
      const target = teacher(body.uid);
      if (!target) return reply({ code: 'INVALID_MEMBER' }, 409);
      const change = body.change;
      const before = {
        subjects: target.subjects,
        counselor: target.counselor,
        tempAdmin: target.tempAdmin,
        homeroom: target.homeroom,
      };
      let after;
      if (change.kind === 'subjects') after = { subjects: change.subjects };
      else if (change.kind === 'counselor') after = { counselor: change.value };
      else if (change.kind === 'temp-admin') {
        if (
          change.period &&
          (change.period.startsOn > change.period.endsOn ||
            change.period.endsOn < kstDateKey(now()))
        )
          return reply({ code: 'INVALID_PERIOD' }, 400);
        after = { tempAdmin: change.period };
      } else
        after = {
          membership: change.classId
            ? { mode: target.homeroom.length ? 'move' : 'assign', classId: change.classId }
            : { mode: 'remove', classId: target.homeroom[0] },
        };
      // 4단계: an open 교과 학급 변경 of the teacher (never for 담임) is checked again on approval.
      const openSubject =
        change.kind !== 'homeroom' &&
        data.requests.some(
          row =>
            row.uid === target.uid && row.kind === 'subject-update' && row.status === 'pending',
        );
      if (body.action === 'duty-preview')
        return {
          review: review(),
          before,
          after,
          ...(openSubject ? { openSubjectRequest: true } : {}),
        };
      if (after.membership) target.homeroom = change.classId ? [change.classId] : [];
      else Object.assign(target, after);
      target.version = (target.version || 0) + 1;
      log({
        type: 'duty',
        actorUid: 'demo-admin',
        targetUid: target.uid,
        summary: { kind: change.kind, before, after },
      });
      return { ok: true };
    }
    if (body.action === 'consent-list') {
      const rows =
        body.classId === PENDING_GROUP
          ? data.requests
              .filter(row => row.status === 'pending' && row.kind === 'student-role')
              .map(row => ({
                uid: row.uid,
                name: row.profile.name,
                number: row.profile.number,
                label: studentNumberLabel(row.profile),
                pending: true,
              }))
          : data.students[body.classId] || [];
      const year = schoolYearOf(now());
      return {
        classroom: body.classId === PENDING_GROUP ? null : publicRoom(room(body.classId)),
        schoolYear: year,
        rows: rows.map(row => {
          const entry = data.consents[row.uid];
          return {
            ...row,
            consent: entry ? { ...entry, current: entry.schoolYear === year } : null,
          };
        }),
      };
    }
    if (body.action === 'consent-save') {
      for (const entry of body.entries) {
        data.consents[entry.uid] = {
          schoolYear: schoolYearOf(now()),
          receivedOn: entry.receivedOn,
          items: entry.items,
        };
        log({
          type: 'consent',
          actorUid: 'demo-admin',
          targetUid: entry.uid,
          summary: { receivedOn: entry.receivedOn, items: entry.items },
        });
      }
      return { ok: true, saved: body.entries.length };
    }
    const names = uid =>
      teacher(uid)?.name ||
      Object.values(data.students)
        .flat()
        .find(row => row.uid === uid)?.name ||
      data.requests.find(row => row.uid === uid)?.profile?.name ||
      (uid === 'demo-admin' ? '체험 관리자' : '');
    const type = body.type || 'all';
    return {
      rows: data.history
        .filter(row =>
          type === 'access'
            ? row.type === 'access'
            : row.type !== 'access' && (type === 'all' || row.type === type),
        )
        .slice(0, 50)
        .map(row => ({
          ...row,
          actorName: names(row.actorUid),
          targetName: row.targetUid ? names(row.targetUid) : '',
        })),
    };
  }

  // The administrator's list a page at a time (가입·승인 개편 v2 3A), like the server: every
  // request of the tab is filtered and sorted first, then the page after the cursor is cut. The
  // approved tab also lists approved accounts that have no approved signup.
  function listPage(body, view) {
    const tab = body.tab;
    const tabs = {
      pending: ['pending', 'processing', 'needs-verification'],
      approved: ['approved'],
      closed: ['cancelled', 'rejected', 'revoked'],
    };
    const size = [10, 30, 50, 70, 100].includes(body.size) ? body.size : 0;
    const sort = body.sort ?? 'class';
    if (
      !tabs[tab] ||
      !size ||
      !['class', 'newest', 'oldest'].includes(sort) ||
      (body.state !== undefined && body.state !== 'attention')
    )
      return reply({ code: 'INVALID_REQUEST' }, 400);
    const year = schoolYearOf(now());
    const roleOf = row =>
      ['profile-update', 'subject-update'].includes(row.kind)
        ? row.currentRole
        : row.kind.split('-')[0];
    const shown = row => {
      const profile = row.profile;
      if (!profile)
        return {
          role: roleOf(row),
          grade: null,
          section: null,
          number: null,
          name: row.kind === 'subject-update' ? teacher(row.uid)?.name || '' : '',
        };
      return roleOf(row) === 'student'
        ? {
            role: 'student',
            grade: profile.grade,
            section: profile.section,
            number: profile.number,
            name: profile.name,
            studentNumber: profile.studentNumber || '',
            source: 'request',
          }
        : { role: 'teacher', grade: null, section: null, number: null, name: profile.name };
    };
    let rows = data.requests
      .filter(row => tabs[tab].includes(row.status))
      .map(row => ({ ...view(row), display: shown(row) }));
    if (tab === 'approved') {
      const approved = new Set(
        data.requests
          .filter(row => row.status === 'approved' && row.kind.endsWith('-role'))
          .map(row => row.uid),
      );
      const account = (uid, role, display) => ({
        id: 'account-' + uid,
        kind: 'account',
        status: 'approved',
        currentRole: role,
        currentClasses: [],
        fromClass: null,
        toClass: null,
        createdAt: null,
        decidedAt: null,
        reason: '',
        requester: { uid, displayName: display.name, email: uid + '@example.test' },
        actorUid: '',
        display: { role, source: 'account', studentNumber: '', ...display },
      });
      for (const roomItem of data.classes)
        for (const student of data.students[roomItem.id] || [])
          if (!approved.has(student.uid) && !data.revoked.has(student.uid))
            rows.push(
              account(student.uid, 'student', {
                grade: roomItem.grade - 9,
                section: Number(roomItem.section),
                number: student.number,
                name: student.name,
              }),
            );
      for (const item of data.teachers)
        if (!approved.has(item.uid) && !data.revoked.has(item.uid))
          rows.push(
            account(item.uid, 'teacher', {
              grade: null,
              section: null,
              number: null,
              name: item.name,
            }),
          );
    }
    const kinds = {
      student: ['student-role'],
      teacher: ['teacher-role'],
      class: ['student-assign', 'student-move', 'teacher-assign', 'teacher-move'],
      profile: ['profile-update'],
      subject: ['subject-update'],
      account: ['account'],
    };
    const fold = value =>
      String(value ?? '')
        .normalize('NFC')
        .toLocaleLowerCase('ko-KR')
        .replace(/\s+/g, '');
    const query = fold(body.query);
    rows = rows.filter(row => {
      const d = row.display;
      if (body.grade && d.grade !== body.grade) return false;
      if (body.section && d.section !== body.section) return false;
      if (body.kind && !kinds[body.kind]?.includes(row.kind)) return false;
      // 처리할 것이 남은 것만 (3B): unclear results and old processing waiting, approvals with
      // steps left among the approved.
      if (body.state === 'attention') {
        if (tab === 'pending' && !['needs-verification', 'processing'].includes(row.status))
          return false;
        if (tab === 'approved' && !['partial', 'verify'].includes(row.jobState)) return false;
      }
      if (body.roster) {
        const match = row.rosterMatch;
        if (!match) return false;
        const exact = match.status === 'match' && !match.ambiguous;
        const wanted = {
          match: exact,
          'needs-check':
            (!['match', 'no-roster'].includes(match.status) || match.ambiguous) &&
            match.status !== 'taken',
          'no-roster': match.status === 'no-roster',
          taken: match.status === 'taken',
        }[body.roster];
        if (!wanted) return false;
      }
      if (
        query &&
        ![d.name, row.requester?.displayName, row.requester?.email, d.studentNumber].some(value =>
          fold(value).includes(query),
        )
      )
        return false;
      return true;
    });
    const keyOf = row => {
      const d = row.display;
      const at = row.decidedAt || row.createdAt || 0;
      return sort === 'class'
        ? [d.grade ?? 9, d.section ?? 99, d.number ?? 99, d.name, row.createdAt ?? 0, row.id]
        : [sort === 'newest' ? -at : at, row.id];
    };
    const compare = (a, b) => {
      for (let index = 0; index < a.length; index++) {
        const x = a[index],
          y = b[index];
        const order =
          typeof x === 'number' && typeof y === 'number'
            ? x - y
            : String(x).localeCompare(String(y), 'ko', { numeric: true });
        if (order) return order;
      }
      return 0;
    };
    rows.sort((a, b) => compare(keyOf(a), keyOf(b)));
    // The cursor is base64url of [sort, ...the last row's key].
    const encode = value =>
      btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    let start = 0;
    if (body.after) {
      let cursor;
      try {
        const text = atob(body.after.replace(/-/g, '+').replace(/_/g, '/'));
        cursor = JSON.parse(new TextDecoder().decode(Uint8Array.from(text, c => c.charCodeAt(0))));
      } catch {
        return reply({ code: 'INVALID_REQUEST' }, 400);
      }
      if (!Array.isArray(cursor) || cursor[0] !== sort)
        return reply({ code: 'INVALID_REQUEST' }, 400);
      const key = cursor.slice(1);
      start = rows.findIndex(row => compare(keyOf(row), key) > 0);
      if (start < 0) start = rows.length;
    }
    // 3C: the account's last management work (accountChangeHeads), like the server.
    const page = rows.slice(start, start + size).map(row => {
      const op = data.changes[data.heads[row.requester?.uid]];
      return op ? { ...row, manage: { requestId: op.id, kind: op.kind, state: op.state } } : row;
    });
    const next =
      page.length && start + size < rows.length ? encode([sort, ...keyOf(page.at(-1))]) : null;
    return {
      role: 'admin',
      classes: data.classes.map(publicRoom),
      assigned: [],
      list: { tab, size, sort, total: rows.length, start, after: body.after ?? null, next },
      requests: page.map(row =>
        row.status === 'pending' && row.profile
          ? {
              ...row,
              suggestion: suggestPlacement(row.kind, row.profile, data.classes, now()),
              paperConsent: data.consents[row.uid]
                ? {
                    current: true,
                    receivedOn: data.consents[row.uid].receivedOn,
                    items: data.consents[row.uid].items,
                  }
                : null,
            }
          : row,
      ),
    };
  }
  // The class-requests server for the administrator, in memory.
  async function requests(body) {
    // The job stays on the server: the list carries the request's jobState and followUps only.
    const view = ({ approvalJob: _job, ...row }) => ({
      ...row,
      requester: { uid: row.uid, displayName: '', email: row.email },
      actorUid: row.actorUid || '',
    });
    // The server's checks for a reviewed request (server/class-requests-core.mjs), in short.
    const fail = (code, status = 409) => {
      throw Object.assign(Error(code), { code, status });
    };
    const takenBy = classId => data.teachers.some(item => item.homeroom.includes(classId));
    const plan = (row, extras, { bulk = false } = {}) => {
      if (!row.profile) return { role: row.kind.split('-')[0], classroom: null, profile: null };
      if (!extras?.profile || extras.subjectClassIds !== undefined) fail('REFRESH_REQUIRED');
      if (row.kind === 'profile-update') {
        if (['classId', 'classConfirmed', 'subjects'].some(key => extras[key] !== undefined))
          fail('INVALID_REQUEST', 400);
        const role = row.currentRole;
        const profile = requestProfile(role + '-role', extras.profile, now(), { admin: true });
        if (!profile) fail('INVALID_REQUEST', 400);
        const assigned = (row.currentClasses || []).map(item => room(item.id)).filter(Boolean);
        if (
          role === 'student' &&
          assigned.length &&
          !assigned.some(item => classFits(item, profile))
        )
          fail('CLASS_MOVE_LATER');
        const before = row.before || {};
        const fields =
          role === 'student'
            ? ['name', 'studentNumber', 'grade', 'section', 'number', 'entryYear']
            : ['name'];
        return {
          role,
          profile,
          changes: fields
            .filter(field => (before[field] ?? null) !== (profile[field] ?? null))
            .map(field => ({
              field,
              before: before[field] ?? null,
              after: profile[field] ?? null,
            })),
          notApplied:
            role === 'student'
              ? assigned.length
                ? []
                : ['class']
              : [
                  ...(profile.homeroom ? ['homeroom'] : []),
                  ...(profile.subjects.length ? ['subjects'] : []),
                ],
        };
      }
      const role = row.kind.split('-')[0];
      const profile = requestProfile(row.kind, extras.profile, now(), { admin: true });
      if (!profile) fail('INVALID_REQUEST', 400);
      const slot = role === 'student' ? profile : profile.homeroom;
      let classroom = null;
      let connection;
      if (slot) {
        if (!extras.classId) fail('CLASS_REQUIRED');
        classroom = room(extras.classId);
        if (!classroom || classroom.status !== 'active') fail('CLASS_NOT_FOUND', 404);
        const found = findClass(data.classes, slot, now());
        if (found.status === 'matched') {
          if (found.classId !== classroom.id) fail('CLASS_MISMATCH');
          connection = 'matched';
        } else if (extras.classConfirmed !== true || !classFits(classroom, slot))
          fail(bulk ? 'CLASS_REQUIRED' : 'CLASS_MISMATCH');
        else connection = 'confirmed';
      } else if (extras.classId || extras.classConfirmed) fail('CLASS_MISMATCH');
      let subjects = null;
      if (role === 'teacher') {
        const wanted =
          extras.subjects ?? profile.subjects.map(item => ({ name: item.name, classIds: [] }));
        const names = list =>
          list
            .map(item => item.name)
            .sort()
            .join('|');
        if (names(wanted) !== names(profile.subjects)) fail('INVALID_REQUEST', 400);
        subjects = profile.subjects
          .map(subject => ({
            name: subject.name,
            classes: wanted
              .find(item => item.name === subject.name)
              .classIds.map(id => room(id))
              .filter(Boolean)
              .map(publicRoom),
          }))
          .filter(item => item.classes.length);
      }
      return {
        role,
        classroom: classroom && publicRoom(classroom),
        ...(connection ? { connection } : {}),
        ...(role === 'teacher' && classroom ? { homeroomTaken: takenBy(classroom.id) } : {}),
        subjects: subjects?.length ? subjects : null,
        profile,
      };
    };
    if (body.action === 'list' && body.tab) return listPage(body, view);
    if (body.action === 'list')
      return {
        role: 'admin',
        classes: data.classes.map(publicRoom),
        assigned: [],
        requests: data.requests.map(row => ({
          ...view(row),
          ...(row.status === 'pending' && row.profile
            ? {
                suggestion: suggestPlacement(row.kind, row.profile, data.classes, now()),
                paperConsent: data.consents[row.uid]
                  ? {
                      current: true,
                      receivedOn: data.consents[row.uid].receivedOn,
                      items: data.consents[row.uid].items,
                    }
                  : null,
              }
            : {}),
        })),
      };
    const jobAnswer = jobActions(body);
    if (jobAnswer) return jobAnswer;
    if (['manage-preview', 'manage-apply', 'manage-status'].includes(body.action))
      return manageActions(body);
    const row = data.requests.find(item => item.id === body.id);
    // The server's limit: at most 25 students in one preview.
    if (body.action === 'bulk-preview' && (!Array.isArray(body.items) || body.items.length > 25))
      return reply({ code: 'INVALID_REQUEST' }, 400);
    if (body.action === 'bulk-preview')
      return {
        items: body.items.map(item => {
          const target = data.requests.find(entry => entry.id === item.id);
          if (target?.status !== 'pending') return { id: item.id, code: 'REQUEST_CLOSED' };
          try {
            return { id: item.id, review: review(), plan: plan(target, item, { bulk: true }) };
          } catch (error) {
            if (!error.code) throw error;
            return { id: item.id, code: error.code };
          }
        }),
      };
    if (!row || row.status !== 'pending') return reply({ code: 'REQUEST_CLOSED' }, 409);
    // 4단계: dutyConfirmed goes only with the approval of a 교과 학급 변경.
    if (
      body.dutyConfirmed !== undefined &&
      (body.action !== 'approve' || row.kind !== 'subject-update' || body.dutyConfirmed !== true)
    )
      return reply({ code: 'INVALID_REQUEST' }, 400);
    if (row.kind === 'subject-update' && ['preview', 'approve'].includes(body.action))
      return subjectApproval(row, body, view);
    if (body.action === 'reject') {
      Object.assign(row, {
        status: 'rejected',
        reason: body.reason,
        decidedAt: now(),
        actorUid: 'demo-admin',
      });
      return { ok: true };
    }
    let extras;
    try {
      if (body.action === 'preview' || body.action === 'approve') extras = plan(row, body);
    } catch (error) {
      if (!error.code) throw error;
      return reply({ code: error.code }, error.status);
    }
    if (body.action === 'preview') return { request: view(row), review: review(), plan: extras };
    if (body.action === 'approve') {
      Object.assign(row, {
        status: 'approved',
        reason: body.reason,
        decidedAt: now(),
        actorUid: 'demo-admin',
        ...(extras.profile ? { profile: extras.profile } : {}),
      });
      const followUps = { roster: 'done' };
      if (row.kind === 'profile-update') {
        // Only the roster changes: the name (and 학번 within the same class) in the class list.
        for (const list of Object.values(data.students))
          for (const item of list)
            if (item.uid === row.uid) {
              item.name = extras.profile.name;
              if (extras.profile.number) item.number = extras.profile.number;
            }
        log({
          type: 'approval',
          actorUid: 'demo-admin',
          targetUid: row.uid,
          summary: { kind: row.kind, followUps },
        });
        return { ok: true, followUps, job: jobView(record(row, body, { roster: 'done' }, null)) };
      }
      if (extras.classroom) {
        followUps.classroom = 'done';
        if (row.kind === 'student-role')
          data.students[extras.classroom.id].push({
            uid: row.uid,
            name: row.profile.name,
            number: row.profile.number,
            label: studentNumberLabel(row.profile),
          });
      }
      if (extras.subjects) followUps.subjects = 'done';
      data.records[row.uid] ||= [];
      log({
        type: 'approval',
        actorUid: 'demo-admin',
        targetUid: row.uid,
        summary: { kind: row.kind, followUps },
      });
      const steps = { role: 'done', ...(row.profile ? followUps : {}) };
      return {
        ok: true,
        followUps,
        job: jobView(record(row, body, steps, extras.classroom?.id || null)),
      };
    }
    return reply({ code: 'INVALID_REQUEST' }, 400);
  }
  // 가입·승인 개편 v2 4단계, in short (server/class-requests-core.mjs): the classes a teacher may
  // add, and the differences of a 교과 학급 변경 against the duties now.
  const selectable = item =>
    (!item.status || item.status === 'active') &&
    (item.year === undefined || item.year === null || item.year === schoolYearOf(now()));
  const roomName = id => room(id)?.name || '';
  function subjectPlan(row, target) {
    const changes = subjectChanges(row.changes);
    if (!changes) return { code: 'INVALID_REQUEST', status: 400 };
    const result = applySubjectChanges(target.subjects, changes);
    if (result.code) return { code: result.code, status: 409 };
    if (result.gained.some(id => !room(id) || !selectable(room(id))))
      return { code: 'CLASS_NOT_FOUND', status: 409 };
    const named = list =>
      list.map(item => ({
        subject: item.subject,
        classes: item.classIds.map(id => ({ id, name: roomName(id) })),
      }));
    return {
      result,
      plan: {
        kind: 'subject-update',
        before: named(dutySubjectList(target.subjects)),
        after: named(result.subjects),
        added: result.added.map(({ subject, classId, already }) => ({
          subject,
          id: classId,
          name: roomName(classId),
          already,
        })),
        removed: result.removed.map(({ subject, classId, already, keeps }) => ({
          subject,
          id: classId,
          name: roomName(classId),
          already,
          keeps,
        })),
        lostAccess: result.lost.map(id => ({ id, name: roomName(id) })),
        changedSince: (target.version || 0) !== row.baseVersion,
        version: target.version || 0,
      },
    };
  }
  function subjectApproval(row, body, view) {
    const target = teacher(row.uid);
    if (!target) return reply({ code: 'TARGET_CHANGED' }, 409);
    const answer = subjectPlan(row, target);
    if (answer.code) return reply({ code: answer.code }, answer.status);
    const { plan, result } = answer;
    if (body.action === 'preview') return { request: view(row), review: review(), plan };
    if (plan.changedSince && body.dutyConfirmed !== true)
      return reply({ code: 'DUTY_CHANGED' }, 409);
    target.subjects = result.subjects;
    target.version = (target.version || 0) + 1;
    Object.assign(row, {
      status: 'approved',
      reason: body.reason,
      decidedAt: now(),
      actorUid: 'demo-admin',
    });
    const applied = {
      added: result.added.filter(item => !item.already).length,
      removed: result.removed.filter(item => !item.already).length,
    };
    log({
      type: 'duty',
      actorUid: 'demo-admin',
      targetUid: row.uid,
      summary: { kind: 'subjects', source: 'request', ...applied },
    });
    return { ok: true, applied };
  }
  // The class-requests server for the demo teacher (가상 선생님 (나)), in memory: the teacher's
  // requests, 내 수업 학급 and its 교과 학급 변경. Homeroom requests are not part of the demo.
  async function teacherRequests(body) {
    const me = teacher('demo-teacher');
    const mine = () => data.requests.filter(row => row.uid === me.uid);
    const view = ({ approvalJob: _job, email: _email, ...row }) => ({ ...row, actorUid: '' });
    const open = () =>
      mine().find(row => ['pending', 'processing', 'needs-verification'].includes(row.status));
    const keys = Object.keys(body).sort().join(',');
    if (body.action === 'mine')
      return {
        role: 'teacher',
        classes: [],
        assigned: me.homeroom.map(id => publicRoom(room(id))),
        requests: mine().map(view),
      };
    if (body.action === 'subject-state') {
      if (keys !== 'action') return reply({ code: 'INVALID_REQUEST' }, 400);
      const subjects = dutySubjectList(me.subjects);
      const row = open();
      return {
        version: me.version || 0,
        subjects,
        classes: data.classes.filter(selectable).map(publicRoom),
        labels: Object.fromEntries(
          subjects.flatMap(item => item.classIds).map(id => [id, roomName(id)]),
        ),
        open: row?.kind === 'subject-update' ? view(row) : null,
        limits: { subjects: 5, classes: 30 },
      };
    }
    if (body.action === 'submit' && body.kind === 'subject-update') {
      const changes = subjectChanges(body.changes);
      if (
        keys !== 'action,baseVersion,changes,kind' ||
        !changes ||
        !Number.isSafeInteger(body.baseVersion) ||
        body.baseVersion < 0
      )
        return reply({ code: 'INVALID_REQUEST' }, 400);
      if (open()) return reply({ code: 'REQUEST_PENDING' }, 409);
      if (body.baseVersion !== (me.version || 0)) return reply({ code: 'STALE_REQUEST' }, 409);
      const result = applySubjectChanges(me.subjects, changes);
      if ([...result.added, ...result.removed].some(item => item.already))
        return reply({ code: 'STALE_REQUEST' }, 409);
      if (result.code) return reply({ code: result.code }, 409);
      if (result.gained.some(id => !room(id) || !selectable(room(id))))
        return reply({ code: 'CLASS_NOT_FOUND' }, 409);
      const ids = new Set([
        ...changes.flatMap(item => [...item.add, ...item.remove]),
        ...me.subjects.flatMap(item => item.classIds),
      ]);
      data.requests.push({
        id: uuid(),
        kind: 'subject-update',
        uid: me.uid,
        email: me.email,
        status: 'pending',
        currentRole: 'teacher',
        currentClasses: me.homeroom.map(id => publicRoom(room(id))),
        fromClass: null,
        toClass: null,
        changes,
        baseVersion: body.baseVersion,
        labels: Object.fromEntries([...ids].map(id => [id, roomName(id)])),
        before: dutySubjectList(me.subjects),
        createdAt: now(),
        decidedAt: null,
        reason: '',
      });
      return { ok: true };
    }
    if (body.action === 'cancel') {
      const row = mine().find(item => item.id === body.id);
      if (!row || row.status !== 'pending') return reply({ code: 'REQUEST_CLOSED' }, 409);
      Object.assign(row, { status: 'cancelled', decidedAt: now() });
      return { ok: true };
    }
    return reply({ code: 'NOT_ALLOWED' }, 403);
  }
  // 가입·승인 개편 v2 3B, in short (server/class-requests-core.mjs): every approval keeps a job
  // with its steps; a bulk approval keeps a run; 결과 확인하기 and 남은 처리 다시 하기 read them.
  // In the demo every check finds the role granted and every step it runs succeeds.
  const jobView = job => ({
    id: job.id,
    state: job.state,
    main: job.main,
    steps: { ...job.steps },
    ...(job.code ? { code: job.code } : {}),
  });
  const jobState = steps => {
    const values = Object.values(steps);
    if (values.some(value => value.startsWith('unknown:'))) return 'verify';
    return values.some(value => value !== 'done' && value !== 'skip') ? 'partial' : 'complete';
  };
  const followOf = steps =>
    Object.fromEntries(Object.entries(steps).filter(([key]) => key !== 'role'));
  // The job of an approval, kept on the request (never listed).
  function record(row, body, steps, classId) {
    const job = {
      id: uuid(),
      runId: body.runId || null,
      main: row.kind === 'profile-update' ? 'roster' : 'role',
      state: jobState(steps),
      steps,
      classId,
      createdAt: now(),
    };
    Object.assign(row, { approvalJob: job, jobState: job.state, followUps: followOf(steps) });
    return job;
  }
  const RUN_OUTCOMES = ['complete', 'partial', 'verify', 'skipped', 'failed', 'notRun', 'running'];
  const shownOf = row => ({
    name: row?.profile?.name || '',
    grade: row?.profile?.grade ?? null,
    section: row?.profile?.section ?? null,
    number: row?.profile?.number ?? null,
  });
  // The steps 남은 처리 다시 하기 would run: the class step is done when the student is already in
  // the class.
  function retryPlan(target) {
    const job = target?.approvalJob;
    if (!target || target.status !== 'approved' || job?.state !== 'partial')
      return { code: 'NOTHING_TO_RETRY' };
    const steps = {};
    for (const [step, value] of Object.entries(job.steps)) {
      if (value === 'done' || value === 'skip') continue;
      if (step !== 'classroom') steps[step] = 'ready';
      else if (findStudent(job.classId, target.uid)) steps.classroom = 'done';
      else
        steps.classroom =
          room(job.classId)?.status === 'active' ? 'ready' : 'failed:CLASS_NOT_FOUND';
    }
    return {
      steps,
      job,
      review:
        'retry-' +
        Object.entries(steps)
          .map(entry => entry.join(':'))
          .join(','),
    };
  }
  function jobActions(body) {
    if (body.action === 'run-start') {
      const ids = body.ids;
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length > 100 ||
        new Set(ids).size !== ids.length
      )
        return reply({ code: 'INVALID_REQUEST' }, 400);
      data.run = { id: uuid(), ids: [...ids], createdAt: now(), closed: false };
      return { run: { id: data.run.id, total: ids.length, createdAt: data.run.createdAt } };
    }
    if (body.action === 'run-status') {
      const run = data.run;
      if (!run || run.closed) return { run: null };
      const counts = Object.fromEntries(RUN_OUTCOMES.map(key => [key, 0]));
      const items = run.ids.map(id => {
        const target = data.requests.find(entry => entry.id === id);
        const job = target?.approvalJob?.runId === run.id ? target.approvalJob : null;
        let outcome, code;
        if (job && target.status === 'needs-verification') outcome = 'verify';
        else if (job?.state === 'returned') [outcome, code] = ['failed', job.code];
        else if (job && ['complete', 'partial', 'verify'].includes(job.state)) outcome = job.state;
        else if (target?.status === 'pending') outcome = 'notRun';
        else
          [outcome, code] = [
            'skipped',
            !target
              ? 'REQUEST_NOT_FOUND'
              : target.status === 'approved'
                ? 'ALREADY_DONE'
                : 'REQUEST_CLOSED',
          ];
        counts[outcome]++;
        return { id, outcome, ...(code ? { code } : {}), display: shownOf(target) };
      });
      return {
        run: { id: run.id, total: run.ids.length, createdAt: run.createdAt, counts, items },
      };
    }
    if (body.action === 'run-close') {
      if (data.run) data.run.closed = true;
      return { ok: true };
    }
    if (!['verify', 'retry-preview', 'retry'].includes(body.action)) return null;
    const target = data.requests.find(entry => entry.id === body.id);
    if (!target) return reply({ code: 'REQUEST_NOT_FOUND' }, 404);
    if (body.action === 'verify') {
      if (!['needs-verification', 'processing'].includes(target.status))
        return reply({ code: 'NOTHING_TO_VERIFY' }, 409);
      // The role was granted: approved, and the steps after it wait for 남은 처리 다시 하기.
      Object.assign(target, {
        status: 'approved',
        decidedAt: now(),
        reason: target.reason || '입력한 학교 정보 확인',
      });
      const job = target.approvalJob;
      if (!job) return { status: 'approved' };
      job.steps.role = 'done';
      job.state = jobState(job.steps);
      Object.assign(target, { jobState: job.state, followUps: followOf(job.steps) });
      return { status: 'approved', job: jobView(job) };
    }
    const planned = retryPlan(target);
    if (planned.code) return reply({ code: planned.code }, 409);
    if (body.action === 'retry-preview')
      return { review: planned.review, steps: planned.steps, job: jobView(planned.job) };
    if (body.review !== planned.review) return reply({ code: 'STALE_REQUEST' }, 409);
    const job = planned.job;
    for (const [step, value] of Object.entries(planned.steps)) {
      if (value.startsWith('failed:')) continue;
      if (value === 'ready' && step === 'classroom' && target.kind === 'student-role')
        data.students[job.classId].push({
          uid: target.uid,
          name: target.profile.name,
          number: target.profile.number,
          label: studentNumberLabel(target.profile),
        });
      job.steps[step] = 'done';
    }
    job.state = jobState(job.steps);
    Object.assign(target, { jobState: job.state, followUps: followOf(job.steps) });
    data.records[target.uid] ||= [];
    log({
      type: 'approval',
      actorUid: 'demo-admin',
      targetUid: target.uid,
      summary: { kind: target.kind, followUps: target.followUps },
    });
    return { ok: true, job: jobView(job) };
  }

  // 가입·승인 개편 v2 3C, in short (server/class-requests-core.mjs): 정보 고치기, 학급 이동 and
  // 승인 취소 of an approved account. The work keeps its steps under the request ID; the same
  // request ID and body continue only what is unfinished, another body is REQUEST_CONFLICT. In
  // the demo every step succeeds; the closed share counts are synthetic.
  const CHANGE_ORDER = [
    'close',
    'move',
    'homeroom',
    'subjects',
    'roster',
    'memberships',
    'duties',
    'role',
    'reapply',
    'notice',
  ];
  const digest = value => {
    let hash = 2166136261;
    for (const char of JSON.stringify(value)) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash.toString(16).padStart(8, '0').repeat(8);
  };
  const changeView = op => ({
    id: op.id,
    uid: op.uid,
    kind: op.kind,
    role: op.role,
    state: op.state,
    steps: { ...op.steps },
    closed: { ...op.closed },
    change: op.change,
    review: op.review,
    plan: op.plan,
    createdAt: op.createdAt,
    ...(op.code ? { code: op.code } : {}),
  });
  const studentClassOf = uid => data.classes.find(item => findStudent(item.id, uid)) || null;
  const signupOf = uid =>
    data.requests.find(
      row => row.uid === uid && row.status === 'approved' && row.kind.endsWith('-role'),
    );
  function manageTarget(uid) {
    const fail = (code, status) => {
      throw Object.assign(Error(code), { code, status });
    };
    if (uid === 'demo-admin') fail('NOT_ALLOWED', 403);
    if (data.revoked.has(uid)) fail('NOT_ALLOWED', 403);
    const signup = signupOf(uid);
    const classroom = studentClassOf(uid);
    const staff = teacher(uid);
    const role = signup
      ? signup.kind.split('-')[0]
      : classroom
        ? 'student'
        : staff
          ? 'teacher'
          : '';
    if (!role) fail('NOT_ALLOWED', 403);
    const open = data.requests.some(
      row =>
        row.uid === uid && ['pending', 'processing', 'needs-verification'].includes(row.status),
    );
    const head = data.changes[data.heads[uid]];
    if (open || (head && ['running', 'verify'].includes(head.state))) fail('REQUEST_PENDING', 409);
    return { uid, role, signup, classroom, staff };
  }
  // What the account holds now: the class list's entry, or the approved signup.
  function studentNow(target) {
    const entry = target.classroom ? findStudent(target.classroom.id, target.uid) : null;
    const signup = target.signup?.profile;
    return requestProfile(
      'student-role',
      {
        grade: target.classroom ? target.classroom.grade - 9 : signup?.grade,
        section: target.classroom ? Number(target.classroom.section) : signup?.section,
        number: entry?.number ?? signup?.number,
        name: entry?.name ?? signup?.name ?? '',
      },
      now(),
      { admin: true },
    );
  }
  function managePlan(target, change) {
    const fail = (code, status = 409) => {
      throw Object.assign(Error(code), { code, status });
    };
    const synthetic = { shares: 2, submissions: 1, auto: 1 };
    const none = { shares: 0, submissions: 0, auto: 0 };
    const base = {
      roster: null,
      move: null,
      closes: null,
      homeroom: null,
      subjects: null,
      memberships: null,
      duties: null,
      roleChange: null,
      needsAccountManagement: false,
    };
    if (change.kind === 'cancel') {
      const staff = target.staff;
      const rooms =
        target.role === 'student'
          ? [target.classroom].filter(Boolean)
          : (staff?.homeroom || []).map(room).filter(Boolean);
      const duties =
        target.role === 'teacher' &&
        staff &&
        (staff.subjects.length || staff.counselor || staff.tempAdmin)
          ? {
              subjects: staff.subjects.map(item => ({
                name: item.subject,
                classIds: [...item.classIds],
              })),
              counselor: staff.counselor === true,
              tempAdmin: staff.tempAdmin || null,
            }
          : null;
      return {
        ...base,
        kind: 'cancel',
        role: target.role,
        roster: { changes: [], release: true },
        closes: target.role === 'student' ? (target.classroom ? synthetic : none) : null,
        memberships: rooms.map(publicRoom),
        duties,
        roleChange: { from: target.role, to: null },
        needsAccountManagement: true,
      };
    }
    if (target.role === 'student') {
      if (change.subjects !== undefined) fail('INVALID_REQUEST', 400);
      const profile = requestProfile('student-role', change.profile, now(), { admin: true });
      if (!profile) fail('INVALID_REQUEST', 400);
      const from = target.classroom;
      let to = null;
      if (change.classId !== undefined && change.classId !== from?.id) {
        to = room(change.classId);
        if (!to || to.status !== 'active') fail('CLASS_NOT_FOUND', 404);
        const found = findClass(data.classes, profile, now());
        if (
          !classFits(to, profile) ||
          (!(found.status === 'matched' && found.classId === to.id) &&
            change.classConfirmed !== true)
        )
          fail('CLASS_MISMATCH');
      } else if (change.classId === undefined && from && !classFits(from, profile))
        fail('CLASS_REQUIRED');
      const before = studentNow(target) || {};
      const changes = ['name', 'studentNumber', 'grade', 'section', 'number']
        .filter(field => (before[field] ?? null) !== (profile[field] ?? null))
        .map(field => ({ field, before: before[field] ?? null, after: profile[field] ?? null }));
      if (!to && !changes.length) fail('NO_CHANGE');
      return {
        ...base,
        kind: 'profile',
        role: 'student',
        roster: changes.length ? { changes } : null,
        move: to ? { from: from && publicRoom(from), to: publicRoom(to) } : null,
        closes: to && from ? synthetic : null,
        work: { profile, to: to?.id ?? null },
      };
    }
    const profile = requestProfile('teacher-role', change.profile, now());
    if (!profile) fail('INVALID_REQUEST', 400);
    const staff = target.staff;
    const current = (staff?.homeroom || []).map(room).filter(Boolean);
    let homeroom = null;
    if (profile.homeroom) {
      if (change.classId !== undefined) {
        if (!current.some(item => item.id === change.classId)) {
          const next = room(change.classId);
          if (!next || next.status !== 'active') fail('CLASS_NOT_FOUND', 404);
          if (!classFits(next, profile.homeroom)) fail('CLASS_MISMATCH');
          homeroom = {
            from: current[0] ? publicRoom(current[0]) : null,
            to: publicRoom(next),
            taken: data.teachers.filter(
              item => item.uid !== target.uid && item.homeroom.includes(next.id),
            ).length,
          };
        }
      } else if (!current.some(item => classFits(item, profile.homeroom))) fail('CLASS_REQUIRED');
    } else {
      if (change.classId !== undefined) fail('CLASS_MISMATCH');
      if (current.length) homeroom = { from: publicRoom(current[0]), to: null, taken: 0 };
    }
    let subjects = null;
    if (change.subjects !== undefined) {
      const shape = list =>
        list
          .filter(item => item.classIds.length)
          .map(item => ({ name: item.name.trim(), classIds: [...item.classIds].sort() }))
          .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
      const before = shape(
        (staff?.subjects || []).map(item => ({ name: item.subject, classIds: item.classIds })),
      );
      const after = shape(change.subjects);
      if (JSON.stringify(before) !== JSON.stringify(after)) subjects = { before, after };
    }
    const name = staff?.name ?? target.signup?.profile?.name ?? '';
    const changes =
      name === profile.name ? [] : [{ field: 'name', before: name, after: profile.name }];
    if (!homeroom && !subjects && !changes.length) fail('NO_CHANGE');
    return {
      ...base,
      kind: 'profile',
      role: 'teacher',
      roster: changes.length ? { changes } : null,
      homeroom,
      subjects,
      work: { profile },
    };
  }
  // The steps of new work, named before anything runs.
  function changeSteps(plan, role) {
    const steps = {};
    if (plan.kind === 'cancel') {
      if (role === 'student') steps.close = 'pending';
      if (plan.memberships.length) steps.memberships = 'pending';
      if (plan.duties) steps.duties = 'pending';
      Object.assign(steps, { roster: 'pending', role: 'pending', reapply: 'pending' });
      if (role === 'student') steps.notice = 'pending';
    } else if (role === 'student') {
      if (plan.move?.from) steps.close = 'pending';
      if (plan.move) steps.move = 'pending';
      if (plan.roster) steps.roster = 'pending';
      if (plan.move?.from) steps.notice = 'pending';
    } else {
      if (plan.homeroom) steps.homeroom = 'pending';
      if (plan.subjects) steps.subjects = 'pending';
      if (plan.roster) steps.roster = 'pending';
    }
    return steps;
  }
  // One step of the work, on the demo's data.
  function runStep(op, step) {
    const { uid, plan } = op;
    const staff = teacher(uid);
    const signup = signupOf(uid);
    if (step === 'close') op.closed = { ...(plan.closes || op.closed) };
    else if (step === 'move') {
      const from = studentClassOf(uid);
      const entry = (from && findStudent(from.id, uid)) || { uid, name: '', number: 0 };
      if (from) data.students[from.id] = data.students[from.id].filter(row => row.uid !== uid);
      data.students[plan.move.to.id].push(entry);
    } else if (step === 'roster' && op.kind === 'cancel') {
      // The roster link and the student number are let go.
    } else if (step === 'roster') {
      const profile =
        op.role === 'student'
          ? requestProfile('student-role', op.change.profile, now(), { admin: true })
          : requestProfile('teacher-role', op.change.profile, now());
      if (op.role === 'student') {
        const classroom = studentClassOf(uid);
        const entry = classroom && findStudent(classroom.id, uid);
        if (entry)
          Object.assign(entry, {
            name: profile.name,
            number: profile.number,
            label: studentNumberLabel(profile),
          });
      } else if (staff) staff.name = profile.name;
      if (signup) signup.profile = { ...signup.profile, ...profile };
    } else if (step === 'homeroom' && staff)
      staff.homeroom = plan.homeroom.to ? [plan.homeroom.to.id] : [];
    else if (step === 'subjects' && staff)
      staff.subjects = plan.subjects.after.map(item => ({
        subject: item.name,
        classIds: [...item.classIds],
      }));
    else if (step === 'memberships') {
      for (const id of Object.keys(data.students))
        data.students[id] = data.students[id].filter(row => row.uid !== uid);
      if (staff) staff.homeroom = [];
    } else if (step === 'duties' && staff)
      Object.assign(staff, { subjects: [], counselor: false, tempAdmin: null });
    else if (step === 'role') {
      data.revoked.add(uid);
      if (signup) Object.assign(signup, { status: 'revoked', revokedAt: now() });
    }
    return 'done';
  }
  function runChange(op) {
    op.state = 'running';
    for (const step of CHANGE_ORDER) {
      const value = op.steps[step];
      if (!value || value === 'done' || value === 'skip') continue;
      op.steps[step] = runStep(op, step);
    }
    op.state = jobState(op.steps);
    op.code = '';
    return { operation: changeView(op) };
  }
  function manageActions(body) {
    if (body.action === 'manage-status') {
      const op = data.changes[data.heads[body.uid]];
      return { operation: op ? changeView(op) : null };
    }
    try {
      const fingerprint = JSON.stringify([body.uid, body.change, body.review]);
      const stored = body.action === 'manage-apply' ? data.changes[body.requestId] : null;
      if (stored) {
        if (stored.uid !== body.uid || stored.fingerprint !== fingerprint)
          return reply({ code: 'REQUEST_CONFLICT' }, 409);
        if (stored.state === 'complete') return { operation: changeView(stored) };
        return runChange(stored);
      }
      const target = manageTarget(body.uid);
      const { work: _work, ...plan } = managePlan(target, body.change);
      const reviewed = digest([body.uid, body.change, plan]);
      if (body.action === 'manage-preview') return { review: reviewed, plan };
      if (body.review !== reviewed) return reply({ code: 'STALE_REQUEST' }, 409);
      const op = {
        id: body.requestId,
        uid: body.uid,
        kind: plan.kind,
        role: target.role,
        state: 'running',
        steps: changeSteps(plan, target.role),
        closed: { shares: 0, submissions: 0, auto: 0 },
        change: body.change,
        review: body.review,
        fingerprint,
        code: '',
        plan,
        createdAt: now(),
      };
      data.changes[op.id] = op;
      data.heads[body.uid] = op.id;
      return runChange(op);
    } catch (error) {
      if (!error.code) throw error;
      return reply({ code: error.code }, error.status);
    }
  }

  // limit: the body size the server reads (the class-requests server reads 8,192 bytes).
  const fake =
    (handler, limit = Infinity) =>
    async (url, options) => {
      if (new TextEncoder().encode(options.body).length > limit)
        return reply({ code: 'BODY_TOO_LARGE' }, 413);
      const result = await handler(JSON.parse(options.body));
      return result instanceof Response ? result : reply(result);
    };
  const changed = () => onChange();
  const staffAccess = createStaffAccessController({
    getToken: async () => 'demo',
    onChange: hint => {
      onChange();
      focusDutyResult(hint);
    },
    send: fake(access),
    notify,
    now,
  });
  const staffAdmin = createStaffAdminController({
    getToken: async () => 'demo',
    onChange: hint => {
      onChange();
      focusStaffResult(hint);
    },
    onDenied: changed,
    send: fake(admin),
  });
  // The call limit runs as in the real app, on a fast clock: a minute's wait passes in about a
  // second, so a large bulk approval still shows the countdown without holding the demo up.
  let skipped = 0;
  const classRequests = createClassRequestsController({
    getToken: async () => 'demo',
    send: fake(body => (role === 'teacher' ? teacherRequests(body) : requests(body)), 8192),
    now,
    clock: () => Date.now() + skipped,
    wait: async ms => {
      skipped += ms;
      await new Promise(resolve => setTimeout(resolve, Math.ceil(ms / 50)));
    },
    onChange: (action, id) => {
      onChange();
      focusRequestResult(action, id);
    },
    onApplied: () => {},
    onDenied: changed,
    // 3C: account management is on in the demo, so 승인 취소 can be tried.
    canManageAccounts: () => true,
    // 4단계: the staff menus are on in the demo, so 내 수업 학급 can be tried.
    canUseSubjects: () => true,
  });
  const requestRole = role === 'admin' || role === 'teacher' ? role : null;
  if (requestRole) classRequests.reset(requestRole);
  // 우수작 선정 (추가 기능 3) for the demo teacher's temporary administrator duty.
  const excellence = createExcellenceDemo({
    onChange: changed,
    now,
    period: () => {
      const me = teacher('demo-teacher');
      return me.tempAdmin && tempAdminActive(me.tempAdmin, now()) ? me.tempAdmin : null;
    },
  });

  return {
    // Teacher menus for the duties the demo teacher holds.
    teacherNav: () =>
      role === 'teacher'
        ? [...dutyNav(staffAccess.state.duties), ...excellence.nav(staffAccess.state.duties)]
        : [],
    pages: role === 'teacher' ? [...DUTY_PAGES, excellence.page] : [],
    render(page, fallback) {
      if (role === 'teacher') {
        staffAccess.ensure(page);
        if (page === excellence.page) return excellence.render(staffAccess.state);
        if (DUTY_PAGES.includes(page)) return renderDutyPage(page, staffAccess.state);
        // 4단계: the request panel with 내 수업 학급 under the overview, opened by its button.
        return page === 'overview'
          ? fallback() + renderClassRequests(classRequests.state)
          : fallback();
      }
      if (role !== 'admin') return fallback();
      if (['staff', 'consents', 'history'].includes(page)) {
        staffAdmin.ensure(page);
        if (page === 'staff')
          return (
            renderAdminPageHeading(
              '교사 업무',
              '담임·교과·상담·임시 관리자 업무를 정해요. 교사 역할은 그대로예요.',
            ) + renderStaffDuties(staffAdmin.state)
          );
        if (page === 'consents')
          return (
            renderAdminPageHeading('동의서', '학생에게 받은 종이 동의서를 학급별로 기록해요.') +
            renderPaperConsents(staffAdmin.state)
          );
        return (
          renderAdminPageHeading(
            '관리 이력',
            '업무 배정, 동의서, 가입 승인, 기록 열람 이력을 확인해요.',
          ) + renderStaffHistory(staffAdmin.state)
        );
      }
      if (page !== 'admin') return fallback();
      if (!classRequests.state.loaded && !classRequests.state.busy && !classRequests.state.error)
        void classRequests.act('refresh', undefined, undefined, { silent: true });
      return fallback() + renderClassRequests(classRequests.state);
    },
    // Returns true when the event belonged to these screens.
    async click(target) {
      const request = target.closest('#class-requests [data-request-action]');
      if (request && requestRole) {
        const { requestAction, id, kind } = request.dataset;
        await classRequests.act(requestAction, id, kind);
        return true;
      }
      const staff = target.closest('[data-staff-action]');
      if (staff && role === 'admin') {
        await staffAdmin.click(staff);
        return true;
      }
      const duty = target.closest('[data-duty-action]');
      if (duty && role === 'teacher') {
        staffAccess.click(duty);
        return true;
      }
      if (role === 'teacher' && excellence.click(target)) return true;
      return false;
    },
    input(event) {
      if (role === 'teacher')
        return classRequests.input(event) || staffAccess.input(event) || excellence.input(event);
      if (role !== 'admin') return false;
      return classRequests.input(event) || staffAdmin.input(event);
    },
    // The 담임 소통 form and the request list search; synchronous like the real app's submit
    // listener.
    submit(event) {
      if (role === 'admin' && event.target.id === 'class-request-search') {
        void classRequests.act('list-search');
        return true;
      }
      return role === 'teacher' && staffAccess.submit(event);
    },
    holdRender: focused => {
      if (role !== 'teacher') return false;
      // 4단계: a new subject name keeps its Korean syllable; compositionend redraws.
      if (
        focused?.matches?.(
          '#class-requests [data-request-field="subject-update-name"][data-composing="true"]',
        ) &&
        classRequests.state.subjectUpdate.loaded &&
        !classRequests.state.subjectUpdate.busy
      ) {
        focused.dataset.renderDeferred = 'true';
        return true;
      }
      return staffAccess.holdRender(focused);
    },
    change(event) {
      if (role === 'admin') return classRequests.change(event) || staffAdmin.change(event.target);
      if (role === 'teacher')
        return (
          classRequests.change(event) ||
          staffAccess.change(event.target) ||
          excellence.change(event)
        );
      return false;
    },
    reset() {
      data = seed(now());
      homeroom.reset();
      excellence.reset();
      staffAccess.reset();
      staffAdmin.reset();
      classRequests.reset(requestRole);
    },
  };
}

// The first-login form for the login preview (?demo=login): the real pending-user controller
// against a fake server that only answers "no requests yet" and keeps a submitted form in memory.
export function createFirstLoginPreview({ onChange = () => {} } = {}) {
  let submitted = null;
  const controller = createClassRequestsController({
    getToken: async () => 'demo',
    send: async (url, options) => {
      const body = JSON.parse(options.body);
      if (body.action === 'submit') {
        submitted = {
          id: '55555555-5555-4555-8555-555555555555',
          kind: body.kind,
          status: 'pending',
          currentRole: 'pending',
          currentClasses: [],
          fromClass: null,
          toClass: null,
          createdAt: Date.now(),
          decidedAt: null,
          reason: '',
          profile: requestProfile(body.kind, body.profile),
        };
        return reply({ ok: true });
      }
      if (body.action === 'cancel') {
        submitted = null;
        return reply({ ok: true });
      }
      return reply({
        role: 'pending',
        classes: [],
        assigned: [],
        requests: submitted ? [submitted] : [],
      });
    },
    onChange: (action, id) => {
      onChange();
      focusRequestResult(action, id);
    },
    onApplied: () => {},
    onDenied: () => {},
  });
  controller.reset('pending');
  return controller;
}
