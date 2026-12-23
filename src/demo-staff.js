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
  kstDateKey,
  monthRange,
  clampRange,
  paperConsentActive,
  readWindow,
  recentRange,
  requestProfile,
  schoolYearOf,
  studentNumberLabel,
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
        { entryYear: year, studentNumber: '10203', name: '가상 신입생 가' },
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
        { entryYear: year - 1, studentNumber: '20311', name: '가상 전학생 나' },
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
        { entryYear: year - 2, studentNumber: '30907', name: '가상 학생 다' },
        now,
      ),
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
      kind: 'teacher-role',
      uid: 'demo-new-4',
      email: 'new-teacher@example.test',
      profile: requestProfile('teacher-role', {
        name: '가상 새 선생님',
        homeroom: { grade: 3, section: 1 },
        subject: {
          name: '전기전자',
          classes: [
            { grade: 1, section: 2 },
            { grade: 2, section: 3 },
          ],
        },
      }),
    },
  ].map(row => ({
    ...row,
    status: 'pending',
    currentRole: 'pending',
    currentClasses: [],
    fromClass: null,
    toClass: null,
    createdAt: now - day,
    decidedAt: null,
    reason: '',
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
  return { classes, students, consents, records, teachers, requests, history: [] };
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
      if (body.action === 'duty-preview') return { review: review(), before, after };
      if (after.membership) target.homeroom = change.classId ? [change.classId] : [];
      else Object.assign(target, after);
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

  // The class-requests server for the administrator, in memory.
  async function requests(body) {
    const view = row => ({
      ...row,
      requester: { uid: row.uid, displayName: '', email: row.email },
      actorUid: row.actorUid || '',
    });
    const plan = (row, extras) => ({
      role: row.kind.split('-')[0],
      classroom: extras?.classId ? publicRoom(room(extras.classId)) : null,
      subjects: extras?.subjectClassIds?.length
        ? {
            subject: extras.profile?.subject?.name,
            classes: extras.subjectClassIds.map(id => publicRoom(room(id))),
          }
        : null,
      profile: extras?.profile ? requestProfile(row.kind, extras.profile, now()) : null,
    });
    if (body.action === 'list')
      return {
        role: 'admin',
        classes: data.classes.map(publicRoom),
        assigned: [],
        requests: data.requests.map(row => ({
          ...view(row),
          ...(row.status === 'pending'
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
    const row = data.requests.find(item => item.id === body.id);
    if (body.action === 'bulk-preview')
      return {
        items: body.items.map(item => {
          const target = data.requests.find(entry => entry.id === item.id);
          if (target?.status !== 'pending') return { id: item.id, code: 'REQUEST_CLOSED' };
          return { id: item.id, review: review(), plan: plan(target, item) };
        }),
      };
    if (!row || row.status !== 'pending') return reply({ code: 'REQUEST_CLOSED' }, 409);
    if (body.action === 'preview')
      return { request: view(row), review: review(), plan: plan(row, body) };
    if (body.action === 'reject' || body.action === 'approve') {
      const extras = plan(row, body);
      Object.assign(row, {
        status: body.action === 'approve' ? 'approved' : 'rejected',
        reason: body.reason,
        decidedAt: now(),
        actorUid: 'demo-admin',
        ...(extras.profile ? { profile: extras.profile } : {}),
      });
      if (body.action === 'reject') return { ok: true };
      const followUps = { roster: 'done' };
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
      return { ok: true, followUps };
    }
    return reply({ code: 'INVALID_REQUEST' }, 400);
  }

  const fake = handler => async (url, options) => {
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
  const classRequests = createClassRequestsController({
    getToken: async () => 'demo',
    send: fake(requests),
    onChange: (action, id) => {
      onChange();
      focusRequestResult(action, id);
    },
    onApplied: () => {},
    onDenied: changed,
  });
  if (role === 'admin') classRequests.reset('admin');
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
        return DUTY_PAGES.includes(page) ? renderDutyPage(page, staffAccess.state) : fallback();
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
      if (request && role === 'admin') {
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
      if (role === 'teacher') return staffAccess.input(event) || excellence.input(event);
      if (role !== 'admin') return false;
      return classRequests.input(event) || staffAdmin.input(event);
    },
    // The 담임 소통 form; synchronous like the real app's submit listener.
    submit(event) {
      return role === 'teacher' && staffAccess.submit(event);
    },
    holdRender: focused => role === 'teacher' && staffAccess.holdRender(focused),
    change(event) {
      if (role === 'admin') return classRequests.change(event) || staffAdmin.change(event.target);
      if (role === 'teacher') return staffAccess.change(event.target) || excellence.change(event);
      return false;
    },
    reset() {
      data = seed(now());
      homeroom.reset();
      excellence.reset();
      staffAccess.reset();
      staffAdmin.reset();
      classRequests.reset(role === 'admin' ? 'admin' : null);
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
