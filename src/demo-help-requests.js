// DEV-only experience of stage 8 help requests (docs/HELP_REQUESTS_20261220.md). The real
// controller and views run against an in-memory fake server that applies the same rules
// (src/help-request-policy.js). Synthetic people only; nothing is sent over the network, stored,
// or connected to Firebase, AI or any notification.
import { createHelpRequestsController, focusHelpResult } from './help-requests.js';
import { renderStudentHelp, renderHelpInbox } from './views/help-requests.js';
import {
  applyHelpCancel,
  applyHelpNote,
  applyHelpStatus,
  helpCreateInput,
  helpDoneKeys,
  helpOpen,
  helpVia,
  HelpRequestError,
  planHelpCreate,
  releaseHelpIndex,
  sortStaffRequests,
  staffHelpView,
  studentHelpView,
} from './help-request-policy.js';

const minute = 60000;
const STUDENT = 'demo-student-a';
const TEACHER = 'demo-teacher';
const reply = (data, status = 200) => Response.json(data, { status });
const people = {
  [STUDENT]: { name: '가상 학생', label: '1학년 2반 1번' },
  'demo-help-s2': { name: '가상 학생 나', label: '1학년 2반 4번' },
  'demo-help-s3': { name: '가상 학생 다', label: '1학년 2반 7번' },
  'demo-help-s4': { name: '가상 학생 라', label: '2학년 3반 2번' },
  [TEACHER]: { name: '가상 선생님 (나)', label: '' },
  'demo-teacher-2': { name: '가상 담임 선생님', label: '' },
};
const rooms = {
  'demo-class-1': { id: 'demo-class-1', name: '가상 1학년 2반', grade: 10 },
  'demo-class-2': { id: 'demo-class-2', name: '가상 2학년 3반', grade: 11 },
};
// The demo teacher is the homeroom teacher of 가상 1학년 2반 and also holds the counselor duty,
// so both kinds of request can be tried.
const access = { homeroomClassIds: ['demo-class-1'], counselor: true };

function seed(now) {
  const requests = new Map();
  const add = (index, input, uid, classId, at) => {
    const planned = planHelpCreate(index, helpCreateInput(input), {
      uid,
      id: globalThis.crypto.randomUUID(),
      classId,
      now: at,
    });
    requests.set(planned.request.id, planned.request);
    return planned;
  };
  const indexes = new Map();
  const urgent = add(
    null,
    {
      type: 'urgent',
      message: '체험용 가상 요청이에요. 지금 이야기할 사람이 필요해요.',
      presets: ['meet'],
    },
    'demo-help-s2',
    'demo-class-1',
    now - 25 * minute,
  );
  indexes.set('demo-help-s2', urgent.index);
  const counselor = add(
    null,
    {
      type: 'counselor',
      message: '체험용 가상 요청이에요. 친구 관계 때문에 상담 선생님과 이야기하고 싶어요.',
      presets: ['quiet'],
    },
    'demo-help-s4',
    'demo-class-2',
    now - 3 * 60 * minute,
  );
  indexes.set('demo-help-s4', counselor.index);
  const homeroom = add(
    null,
    { type: 'homeroom', presets: ['when'] },
    'demo-help-s3',
    'demo-class-1',
    now - 26 * 60 * minute,
  );
  const acknowledged = applyHelpStatus(homeroom.request, {
    to: 'acknowledged',
    expected: 'open',
    actorUid: TEACHER,
    via: ['homeroom'],
    now: now - 20 * 60 * minute,
  });
  requests.set(
    acknowledged.id,
    applyHelpNote(acknowledged, {
      uid: 'demo-help-s3',
      text: '체험용 가상 메모: 점심시간이면 좋겠어요.',
      now: now - 2 * 60 * minute,
    }),
  );
  indexes.set('demo-help-s3', homeroom.index);
  const done = add(
    null,
    { type: 'homeroom', message: '체험용 가상 요청이에요. 진로 이야기를 하고 싶어요.' },
    'demo-help-s3',
    'demo-class-1',
    now - 4 * 24 * 60 * minute,
  );
  const closed = applyHelpStatus(done.request, {
    to: 'closed',
    expected: 'open',
    note: '체험용 가상 메모: 직접 만나서 이야기했어요.',
    actorUid: TEACHER,
    via: ['homeroom'],
    now: now - 3 * 24 * 60 * minute,
  });
  requests.set(closed.id, closed);
  return { requests, indexes };
}

export function createHelpRequestsDemo({ role, onChange = () => {}, now = Date.now }) {
  let data = seed(now());
  const names = uid => people[uid] || null;
  const room = id => rooms[id] || null;
  async function server(body) {
    try {
      const at = now();
      if (role === 'student') {
        const index = () => data.indexes.get(STUDENT) || null;
        if (body.action === 'mine')
          return {
            requests: (index()?.recent || [])
              .map(id => data.requests.get(id))
              .filter(Boolean)
              .map(studentHelpView),
          };
        if (body.action === 'create') {
          const planned = planHelpCreate(index(), helpCreateInput(body), {
            uid: STUDENT,
            id: globalThis.crypto.randomUUID(),
            classId: 'demo-class-1',
            now: at,
          });
          data.requests.set(planned.request.id, planned.request);
          data.indexes.set(STUDENT, planned.index);
          return { request: studentHelpView(planned.request) };
        }
        const current = data.requests.get(body.id);
        if (!current || current.studentUid !== STUDENT)
          return reply({ code: 'REQUEST_NOT_FOUND' }, 404);
        if (body.action === 'note') {
          const next = applyHelpNote(current, { uid: STUDENT, text: body.text, now: at });
          data.requests.set(next.id, next);
          return { request: studentHelpView(next) };
        }
        if (body.action === 'cancel') {
          const next = applyHelpCancel(current, { uid: STUDENT, now: at });
          data.requests.set(next.id, next);
          const released = releaseHelpIndex(index(), next);
          if (released) data.indexes.set(STUDENT, released);
          return { request: studentHelpView(next) };
        }
      }
      if (role === 'teacher') {
        if (body.action === 'inbox') {
          const keys = body.view === 'open' ? ['open'] : helpDoneKeys(at);
          const rows = [...data.requests.values()]
            .filter(request => keys.includes(request.stateKey))
            .map(request => ({ request, via: helpVia(request, access) }))
            .filter(row => row.via.length);
          return {
            duties: { homeroom: [rooms['demo-class-1']], counselor: true },
            view: body.view,
            requests: sortStaffRequests(
              rows.map(({ request, via }) => staffHelpView(request, via, { names, room })),
            ),
            loadedAt: at,
          };
        }
        if (body.action === 'update') {
          const current = data.requests.get(body.id);
          const via = current ? helpVia(current, access) : [];
          if (!via.length) return reply({ code: 'REQUEST_NOT_FOUND' }, 404);
          const next = applyHelpStatus(current, {
            to: body.status,
            expected: body.expected,
            note: body.note || '',
            actorUid: TEACHER,
            via,
            now: at,
          });
          data.requests.set(next.id, next);
          if (!helpOpen(next.status)) {
            const released = releaseHelpIndex(data.indexes.get(next.studentUid), next);
            if (released) data.indexes.set(next.studentUid, released);
          }
          return { request: staffHelpView(next, via, { names, room }) };
        }
      }
      return reply({ code: 'NOT_ALLOWED' }, 403);
    } catch (error) {
      if (error instanceof HelpRequestError) return reply({ code: error.code }, error.status);
      return reply({ code: 'HELP_REQUESTS_UNAVAILABLE' }, 503);
    }
  }
  const controller = createHelpRequestsController({
    getToken: async () => 'demo',
    getRole: () => role,
    send: async (url, options) => {
      const result = await server(JSON.parse(options.body));
      return result instanceof Response ? result : reply(result);
    },
    onChange: hint => {
      onChange();
      focusHelpResult(hint);
    },
    now,
  });
  return {
    get state() {
      return controller.state;
    },
    // The student page (role student) or the help list placed above the earlier mock alerts.
    render(page) {
      controller.ensure(page);
      if (role === 'student' && page === 'help')
        return (
          '<p class="access-note">체험용 가상 요청이에요. 실제 선생님에게 전달되지 않고, 새로고침하면 사라져요.</p>' +
          renderStudentHelp(controller.state.student, { available: true })
        );
      if (role === 'teacher' && page === 'alerts') return renderHelpInbox(controller.state.staff);
      return '';
    },
    // Returns true when the event belonged to these screens.
    async click(target) {
      const button = target.closest('[data-help-action]');
      if (!button || !['student', 'teacher'].includes(role)) return false;
      await controller.click(button);
      return true;
    },
    input: event => controller.input(event),
    change: event => controller.change(event),
    reset() {
      controller.reset();
      data = seed(now());
    },
  };
}
