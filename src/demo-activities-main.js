import { createLearningWorksheetController } from './learning-worksheets.js';
import { renderLearningWorksheets, renderLearningConsent } from './views/learning-worksheets.js';
import './style.css';
import './ui-preview.css';
import './theme.css';
import { renderAppHeader, renderAppFooter } from './views/shell.js';
import { newDraft } from './domain.js';
import { createDemoRepository, DEMO_STUDENT_UID } from './demo-repository.js';
import { readPhoto } from './photo.js';
import { renderStudent } from './views/student.js';
import { renderChat } from './views/chat.js';
import { renderResearch } from './views/research.js';
import { createChatController } from './chat.js';
import { createDemoActivityResearchController } from './demo-research.js';
import {
  getActivityResearchContext,
  toggleActivityResearch,
  searchActivityResearch,
} from './activity-research.js';
import {
  isStudentActivity,
  activityDraft,
  activityFingerprint,
  validateActivity,
  renderActivityLeaveDialog,
} from './student-activities.js';
import { createRoleDemo } from './demo-role-views.js';
import { createStudentHistoryController } from './student-history-controller.js';
import { adminNav } from './views/admin-overview.js';
import { createStaffDemo } from './demo-staff.js';
import { createHelpRequestsDemo } from './demo-help-requests.js';
import { setHelpRequestsMode, setStaffDutiesMode } from './privacy-text.js';

if (!import.meta.env.DEV) throw Error('Development-only entry.');
// The demo shows the teacher duty pages, so the student wording says who else may read records.
setStaffDutiesMode(true);
// The demo opens the help request screens (src/demo-help-requests.js) too.
setHelpRequestsMode(true);
const requested = new URL(location.href).searchParams.get('demo');
const role = ['student', 'teacher', 'admin'].includes(requested) ? requested : 'student';
const roleLabels = { student: '학생', teacher: '교사', admin: '관리자' };
const startLabels = { student: '학생으로 시작', teacher: '교사로 시작', admin: '관리자로 시작' };
const app = document.querySelector('#app'),
  repository = createDemoRepository(),
  photos = new Map(),
  descriptions = new Map();
const assignment = {
  id: '',
  title: '체험에서는 실제 과제를 제출하지 않아요',
  description: '개인 기록의 작성과 수정을 시험해요.',
  dueDate: '',
};
let active = false,
  draft = newDraft(),
  error = '',
  photoBusy = false,
  photoRequest = 0,
  saving = false,
  recordQuery = '',
  recordFilter = 'all';
let photoLoadAbort = null,
  toastTimer = null,
  activityKey = '',
  baseline = '',
  lastHash = location.hash,
  pendingTarget = '',
  chatHadTurn = false,
  chatCompleted = false;
let chatRequestEpoch = 0;
let photoAnalysis = { phase: 'idle', description: '', error: '' },
  photoConsent = false;
const worksheetDemoSession = crypto.randomUUID();
const worksheets = createLearningWorksheetController({
  endpoint: '/__dev/learning-worksheets',
  fetchImpl: (url, options) =>
    fetch(url, {
      ...options,
      headers: { ...options.headers, 'X-Learning-Demo-Session': worksheetDemoSession },
    }),
  getToken: async () => (role === 'teacher' ? 'worksheetDemoTeacher' : 'worksheetDemoStudent'),
  onChange: () => {
    if (active && ['worksheets', 'settings'].includes(page().name)) renderPreservingFocus();
  },
});
const questions = [
  '이야기한 경험에서 더 나누고 싶은 부분은 무엇인가요?',
  '그 순간을 내 말로 표현하면 어떤 말에 가까울까요?',
  '지금 이어서 이야기하고 싶은 것이 있나요?',
  '그 경험에 어떤 의미를 붙이고 싶나요?',
  '다음에는 어떤 선택을 해 보고 싶나요?',
  '지금 이야기에서 남겨 두고 싶은 한 가지는 무엇인가요?',
  '더 말하고 싶은 부분이 있나요?',
  '이 대화를 어떻게 마무리하고 싶나요?',
];
const chat = createChatController({
  getToken: async () => 'local-demo-only',
  onChange: () => {
    if (chat.state.turns > 0) chatHadTurn = true;
    if (active && page().name === 'chat') renderPreservingFocus();
  },
  fetchImpl: async (_url, options) => {
    const input = JSON.parse(options.body),
      turns = chat.state.turns + 1;
    return Response.json({
      question: questions[Math.min(turns - 1, questions.length - 1)],
      acceptedMessage: input.message,
      continuation: 'local-demo-turn-' + turns,
      turns,
      remaining: 8 - turns,
      redacted: false,
    });
  },
});
const research = createDemoActivityResearchController({
  onChange: () => {
    if (active && role === 'student') renderPreservingFocus();
  },
});
const roles = createRoleDemo({
  role,
  onChange: () => {
    if (active) renderPreservingFocus();
  },
  onNotice: toast,
});
// Self-reported signups, teacher duties, paper consents and 관리 이력 (ROLES_AND_FIRST_LOGIN).
const staffDemo = createStaffDemo({
  role,
  onChange: () => {
    if (active) renderPreservingFocus();
  },
  notify: toast,
});
// Stage 8 help requests: the real controller and views against an in-memory fake server.
const helpDemo = createHelpRequestsDemo({
  role,
  onChange: () => {
    if (active) renderPreservingFocus();
  },
});
// Stage 7: 마음 달력 with the same controller as the real app; notes stay in this tab's memory.
const studentHistory = createStudentHistoryController({
  getStore: () => (role === 'student' ? repository.reflections : null),
  isActive: () => active && role === 'student',
  onChange: () => {
    if (active && page().name === 'history') renderPreservingFocus();
  },
  notify: toast,
  navigate: target => commitNavigation(target),
});

function page(hash = location.hash) {
  const [, requestedRole, value, encodedId] = hash.split('/');
  let id = '';
  try {
    id = decodeURIComponent(encodedId || '');
  } catch {}
  const allowed =
    role === 'student'
      ? [
          'home',
          'color',
          'emotion',
          'photo',
          'write',
          'chat',
          'records',
          'history',
          'record',
          'sharing',
          'settings',
          'help',
          'worksheets',
        ]
      : role === 'teacher'
        ? [
            'overview',
            'shared',
            'submissions',
            'feedback',
            'student',
            'alerts',
            'worksheets',
            ...staffDemo.pages,
          ]
        : adminNav({ research: false, staff: true }).map(([path]) => path);
  return requestedRole === role && allowed.includes(value)
    ? { name: value, id }
    : { name: role === 'teacher' ? 'overview' : role === 'admin' ? 'admin' : 'home', id: '' };
}
// The earlier mock alerts (shared-record scenarios) stay below the stage 8 help list in the
// teacher demo, under a second-level heading so the page keeps one main title.
const legacyAlerts = html =>
  '<section class="help-legacy-demo" aria-label="예전 모의 확인 요청 체험">' +
  html.replace('<h1>확인 필요</h1>', '<h2>확인 필요 · 공유 기록 모의 체험</h2>') +
  '</section>';
function records() {
  return repository.records.map(record => ({ ...record, photo: photos.get(record.id) || '' }));
}
function context() {
  return getActivityResearchContext({ page: page().name, draft, photoAnalysis, demo: true });
}
function cancelPhotoLoad() {
  photoLoadAbort?.abort();
  photoLoadAbort = null;
  photoRequest++;
  photoBusy = false;
}
function toast(message) {
  const node = document.querySelector('#toast');
  node.textContent = message;
  node.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('visible'), 5000);
}
function fingerprint() {
  return activityFingerprint(draft, page().name, photoAnalysis.description);
}
function dirty(current = page()) {
  if (role !== 'student' || !isStudentActivity(current.name)) return false;
  if (current.name === 'chat')
    return Boolean(chat.state.draft.trim() || chat.state.busy || chat.state.turns);
  return (
    photoBusy || activityFingerprint(draft, current.name, photoAnalysis.description) !== baseline
  );
}
function enterRoute() {
  const current = page(),
    key = current.name + '/' + current.id;
  if (role === 'student' && isStudentActivity(current.name) && key !== activityKey) {
    draft = activityDraft({
      activity: current.name,
      records: records(),
      studentId: DEMO_STUDENT_UID,
      recordId: current.id,
    });
    const description = descriptions.get(current.id) || '';
    photoAnalysis = { phase: description ? 'confirmed' : 'idle', description, error: '' };
    activityKey = key;
    baseline = fingerprint();
    error = '';
    if (current.name === 'chat' && chat.state.ended) {
      chatRequestEpoch++;
      chatHadTurn = false;
      chat.reset(false, { keepConsent: true });
    }
  } else if (!isStudentActivity(current.name)) activityKey = '';
}
function commitNavigation(target) {
  if (target === 'exit') {
    worksheets.reset();
    chatRequestEpoch++;
    cancelPhotoLoad();
    chat.reset();
    research.reset();
    roles.reset();
    photos.clear();
    descriptions.clear();
    repository.stop();
    location.assign('/');
    return;
  }
  const destination = target.startsWith('#') ? target : '#/' + role + '/' + target;
  if (page().name === 'photo') cancelPhotoLoad();
  if (page().name === 'chat') {
    chatRequestEpoch++;
    chat.cancel();
  }
  research.reset({ keepConsent: true });
  pendingTarget = '';
  if (location.hash !== destination) history.pushState(null, '', destination);
  lastHash = location.hash;
  enterRoute();
  render();
  document.querySelector('#main-content')?.focus({ preventScroll: true });
}
function requestNavigation(target, historyRecord = '') {
  const destination =
    target === 'exit' ? target : target.startsWith('#') ? target : '#/' + role + '/' + target;
  if (saving) return;
  // Stage 7: an unsaved 마음 돌아보기 asks before 마음 달력 is left; a record opened from the
  // calendar goes back to it.
  if (studentHistory.followLink(destination, historyRecord)) return;
  if (destination !== location.hash && dirty()) {
    pendingTarget = destination;
    render();
    return;
  }
  commitNavigation(destination);
}
function finishDraft() {
  cancelPhotoLoad();
  draft = newDraft();
  activityKey = '';
  baseline = '';
  photoAnalysis = { phase: 'idle', description: '', error: '' };
  error = '';
  pendingTarget = '';
}
async function saveActivity() {
  const kind = page().name;
  if (saving || role !== 'student') return;
  if (kind === 'chat') {
    chatRequestEpoch++;
    if (chat.state.turns > 0 || chatHadTurn) chatCompleted = true;
    chat.reset(true, { keepConsent: true });
    chatHadTurn = false;
    finishDraft();
    commitNavigation('home');
    toast('대화 원문을 지우고 홈으로 돌아왔어요. 서버에는 저장하지 않아요.');
    return;
  }
  if (photoBusy) {
    error = '사진을 준비하고 있어요. 잠시만 기다려 주세요.';
    render();
    return;
  }
  if (kind === 'photo' && draft.id && !draft.photo) {
    const old = repository.records.find(record => record.id === draft.id);
    if (old?.temporary) await repository.remove(draft.id);
    photos.delete(draft.id);
    descriptions.delete(draft.id);
    finishDraft();
    commitNavigation('home');
    toast('이 탭의 사진 보관을 해제했어요. 다른 기록은 그대로예요.');
    return;
  }
  error = validateActivity(draft, kind);
  if (error) {
    render();
    return;
  }
  saving = true;
  const main = document.querySelector('#main-content');
  if (main) {
    main.inert = true;
    main.setAttribute('aria-busy', 'true');
  }
  const snapshot = structuredClone(draft),
    description = photoAnalysis.phase === 'confirmed' ? photoAnalysis.description : '';
  try {
    const result = await repository.save(snapshot);
    if (snapshot.photo) photos.set(result.record.id, snapshot.photo);
    else photos.delete(result.record.id);
    if (description) descriptions.set(result.record.id, description);
    else descriptions.delete(result.record.id);
    finishDraft();
    commitNavigation('home');
    toast(
      kind === 'photo'
        ? '사진을 이 탭에 보관했어요. 새로고침하면 사라져요.'
        : '체험용 메모리에 저장하고 홈으로 돌아왔어요. 새로고침하면 사라져요.',
    );
  } catch (failure) {
    error = failure.message;
    render();
  } finally {
    saving = false;
    const next = document.querySelector('#main-content');
    if (next) {
      next.inert = false;
      next.removeAttribute('aria-busy');
    }
  }
}
function renderPreservingFocus() {
  // A 담임 소통 comment mid-syllable waits for compositionend.
  if (active && staffDemo.holdRender(document.activeElement)) return;
  const old = document.activeElement,
    id = old?.id,
    start = old?.selectionStart,
    end = old?.selectionEnd;
  // Same as the real app (src/app/render.js): the header links have no id, so a late answer that
  // redraws the page keeps a keyboard user on the same link, found by its place and address
  // (docs/FLAKY_NAV_FOCUS_20261222.md).
  const headerScope = id
    ? ''
    : old?.matches?.('.main-nav a[href^="#/"]')
      ? '.main-nav a[href^="#/"]'
      : old?.matches?.('a.brand[href^="#/"]')
        ? 'a.brand[href^="#/"]'
        : '';
  const headerHref = headerScope ? old.getAttribute('href') : '';
  render();
  const next =
    (id ? document.getElementById(id) : null) ||
    (headerScope
      ? Array.from(app.querySelectorAll(headerScope)).find(
          link => link.getAttribute('href') === headerHref,
        )
      : null);
  if (next) {
    next.focus({ preventScroll: true });
    if (typeof start === 'number' && typeof next.setSelectionRange === 'function')
      try {
        next.setSelectionRange(start, end);
      } catch {}
  }
}
function render() {
  if (!active) {
    app.innerHTML =
      `<div class="ui-preview demo-entry-screen">` +
      `<main id="main-content" class="auth-main"><section class="panel auth-panel">` +
      `<h1>${roleLabels[role]} 화면 체험</h1><p>가상 데이터로 기존 기능과 화면을 확인해요.</p>` +
      `<p class="principle-note">실제 Firebase·OpenAI에 연결하지 않아요. 변경 내용은 이 탭에만 남고 새로고침하면 사라져요.</p>` +
      `<button type="button" class="button primary full" data-action="demo-start">` +
      `${startLabels[role]}</button>` +
      `<nav class="demo-role-links" aria-label="역할별 개발 체험">` +
      `<a class="text-link" href="/?demo=student">학생 체험</a>` +
      `<a class="text-link" href="/?demo=teacher">교사 체험</a>` +
      `<a class="text-link" href="/?demo=admin">관리자 체험</a></nav>` +
      `<a class="button secondary full" href="/">실제 로그인으로 돌아가기</a></section></main>` +
      `</div>`;
    return;
  }
  const current = page();
  worksheets.context(
    role === 'teacher'
      ? { role, ...roles.worksheetContext }
      : {
          role,
          classId: 'demo-class-1',
          students: [],
          sources: [
            {
              id: 'demo-shared-a',
              date: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),
              emotions: [],
            },
          ],
        },
  );
  worksheets.setActive(['worksheets', 'settings'].includes(current.name), current.name);
  if (role === 'student' && current.name === 'history') studentHistory.ensureLoaded();
  if (role === 'student') studentHistory.visit(current.name, current.id);
  if (current.name === 'worksheets') worksheets.ensureLoaded();
  const nav =
    role === 'student'
      ? [
          ['home', 'home', '홈'],
          ['records', 'book', '마음 기록'],
          ['chat', 'chat', 'AI 대화'],
          ['help', 'heart', '도움 요청'],
          ['worksheets', 'document', '내 학습지'],
        ]
      : role === 'teacher'
        ? [
            ['overview', 'users', '학급 현황'],
            ['shared', 'book', '학생 기록'],
            ...staffDemo.teacherNav(),
            ['alerts', 'bell', '도움 요청'],
            ['worksheets', 'document', '맞춤 학습지'],
          ]
        : adminNav({ research: false, staff: true });
  const reference = role === 'student' ? renderResearch(research.state, context()) : '';
  const settings =
    '<section class="panel"><h1>개인정보 및 공유 설정</h1>' +
    '<p>일반 체험 내용은 탭 메모리에, 학습지는 이 탭에 연결된 로컬 서버 메모리에 보관해요. 새로고침하면 이전 체험에 다시 접근하지 않습니다. 학습지 서버 메모리는 30분 후 만료되며 다음 요청에서 정리합니다.</p>' +
    '<h2>사진과 AI 대화</h2>' +
    '<p>사진 원본·사진 설명·대화는 실제 서버에 저장하지 않아요. 사진 설명과 AI 대화는 명시한 모의 응답만 사용해요.</p>' +
    '<h2>공유와 제출</h2>' +
    '<p>체험 기록은 실제 교사에게 공유하거나 제출되지 않아요. 실제 서비스에서는 각 기록에서 별도로 동의한 사본만 담당 교사에게 공개돼요.</p>' +
    '</section>';
  const content =
    current.name === 'worksheets' && ['teacher', 'student'].includes(role)
      ? (role === 'teacher' ? roles.renderWorksheetPicker() : '') +
        renderLearningWorksheets(worksheets.state, { demo: true })
      : role !== 'student'
        ? staffDemo.render(current.name, () =>
            current.name === 'alerts' && role === 'teacher'
              ? helpDemo.render('alerts') + legacyAlerts(roles.render('alerts'))
              : roles.render(current.name),
          )
        : current.name === 'help'
          ? helpDemo.render('help')
          : current.name === 'settings'
            ? settings + renderLearningConsent(worksheets.state)
            : current.name === 'chat'
              ? renderChat(chat.state, {
                  demo: true,
                  activity: true,
                  referencePanel: reference,
                  helpRequests: 'open',
                })
              : renderStudent({
                  page: current.name,
                  records: records(),
                  draft,
                  recordId: current.id,
                  studentId: DEMO_STUDENT_UID,
                  studentName: '가상 학생',
                  assignment,
                  canShare: false,
                  error,
                  demo: true,
                  recordQuery,
                  recordFilter,
                  photoAnalysis,
                  photoConsent,
                  researchContent: reference,
                  chatCompleted,
                  history: current.name === 'history' ? studentHistory.state : null,
                  demoSamples: !repository.hasSamples,
                  fromHistory: studentHistory.cameFromCalendar(current.id),
                  helpRequests: 'open',
                });
  app.innerHTML =
    `<div class="ui-preview">` +
    `${renderAppHeader({
      role,
      // The administrator's 관리 이력 is also 'history': only the student's pages map to 마음 기록.
      activePage:
        role === 'student' && ['record', 'sharing', 'history'].includes(current.name)
          ? 'records'
          : isStudentActivity(current.name) && current.name !== 'chat'
            ? 'home'
            : current.name,
      nav,
      demo: true,
      accountControls:
        '<button type="button" class="button secondary small" data-action="demo-exit">체험 끝내기</button>',
    })}` +
    `<div class="app-layout ui-layout"><div class="workspace">` +
    `<main id="main-content" tabindex="-1">` +
    `<p class="access-note demo-mode-notice" role="status">가상 ${roleLabels[role]} 체험 · 실제 계정·서버·AI 연결 없음</p>` +
    `${content}</main>` +
    `${renderAppFooter({
      role,
      accountLabel: '체험 ' + roleLabels[role],
      className: role === 'student' ? '학급 미배정' : roles.className,
      demo: true,
    })}` +
    `</div></div><dialog id="guide-dialog" aria-labelledby="guide-title">` +
    `<form method="dialog">` +
    `<button class="button secondary small" aria-label="안내 닫기">닫기</button></form>` +
    `<h2 id="guide-title">개인정보 및 공유 안내</h2>` +
    `<p>학생은 본인 기록만 사용하고 교사는 공유·제출에 동의한 사본만 확인해요. 관리자 사용자 목록에는 개인 마음 기록이 포함되지 않아요.</p>` +
    `<p>체험의 기록·피드백·관리 변경은 실제 서비스와 연결되지 않으며 새로고침하면 사라져요.</p></dialog>` +
    `${pendingTarget ? renderActivityLeaveDialog({ activity: current.name, error }) : ''}` +
    `</div>`;
  if (pendingTarget) {
    const dialog = document.querySelector('#activity-leave-dialog');
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      pendingTarget = '';
      render();
    });
    dialog.showModal();
  }
  const historyLeave = document.querySelector('#history-leave-dialog');
  if (historyLeave) {
    historyLeave.addEventListener('cancel', event => studentHistory.dismiss(event));
    historyLeave.showModal();
  }
  if (role !== 'student') roles.syncDialogs();
  if (saving) {
    const main = document.querySelector('#main-content');
    main.inert = true;
    main.setAttribute('aria-busy', 'true');
  }
}

app.addEventListener('click', async event => {
  const anchor = event.target.closest('a[href^="#/"]');
  if (anchor) {
    event.preventDefault();
    requestNavigation(anchor.getAttribute('href'), anchor.dataset.historyRecord);
    return;
  }
  if (active && !saving && (await helpDemo.click(event.target))) return;
  if (active && !saving && role !== 'student' && (await staffDemo.click(event.target))) return;
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'demo-start') {
    active = true;
    commitNavigation(role === 'teacher' ? 'overview' : role === 'admin' ? 'admin' : 'home');
    return;
  }
  if (action === 'demo-exit') {
    requestNavigation('exit');
    return;
  }
  if (!active || saving) return;
  if (action.startsWith('worksheet-')) {
    await worksheets.click(action, button);
    return;
  }
  if (action === 'guide') {
    document.querySelector('#guide-dialog')?.showModal();
    return;
  }
  if (role !== 'student') {
    roles.handleClick(action, button);
    return;
  }
  if (action === 'demo-student-help-withdraw') {
    roles.withdrawStudentHelp();
    return;
  }
  if (action === 'demo-history-samples') {
    repository.loadSamples();
    render();
    document.querySelector('#history-range-title')?.focus?.();
    toast('체험용 가상 기록을 채웠어요. 새로고침하면 사라져요.');
    return;
  }
  if (await studentHistory.click(action, button)) return;
  if (action === 'activity-home') {
    requestNavigation('home');
    return;
  }
  if (action === 'activity-leave-cancel') {
    pendingTarget = '';
    render();
    return;
  }
  if (action === 'activity-leave-discard') {
    const target = pendingTarget;
    if (page().name === 'chat') {
      chatRequestEpoch++;
      chat.reset(true, { keepConsent: true });
      chatHadTurn = false;
    }
    finishDraft();
    commitNavigation(target);
    return;
  }
  if (action === 'activity-leave-save' || action === 'activity-chat-finish') {
    await saveActivity();
    return;
  }
  if (action === 'research-toggle') {
    toggleActivityResearch(research, context());
    return;
  }
  if (action === 'research-cancel') {
    research.cancel();
    return;
  }
  if (action === 'start') {
    // Like the real app, a new record starts from the activity home.
    requestNavigation('home');
    return;
  }
  if (action === 'view-record') {
    requestNavigation('record/' + button.dataset.id);
    return;
  }
  if (action === 'edit-record') {
    const record = repository.records.find(item => item.id === button.dataset.id);
    // Same choice as the real app: the button's activity, else photo for a tab-only record.
    const target = ['color', 'emotion', 'photo', 'write'].includes(button.dataset.page)
      ? button.dataset.page
      : record?.temporary
        ? 'photo'
        : 'write';
    requestNavigation(target + '/' + button.dataset.id);
    return;
  }
  if (action === 'select-color') {
    research.reset({ keepConsent: true });
    draft.color = button.dataset.color;
    draft.colorName = button.dataset.name;
    error = '';
    render();
    document.querySelector(`[data-color="${draft.color}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (action === 'toggle-emotion') {
    const label = button.dataset.emotion;
    draft.emotions = draft.emotions.includes(label)
      ? draft.emotions.filter(v => v !== label)
      : draft.emotions.length < 7
        ? [...draft.emotions, label]
        : draft.emotions;
    error = '';
    render();
    return;
  }
  if (action === 'add-emotion') {
    const value = document.querySelector('#custom-emotion').value.trim();
    if (value && !draft.emotions.includes(value) && draft.emotions.length < 7)
      draft.emotions.push(value);
    render();
    return;
  }
  if (action === 'clear-color') {
    draft.color = '';
    draft.colorName = '';
    research.reset({ keepConsent: true });
    render();
    return;
  }
  if (action === 'remove-photo') {
    cancelPhotoLoad();
    draft.photo = '';
    draft.photoName = '';
    photoAnalysis = { phase: 'idle', description: '', error: '' };
    research.reset({ keepConsent: true });
    render();
    return;
  }
  if (action === 'write-photo-description') {
    photoAnalysis = { phase: 'review', description: '', error: '' };
    research.reset({ keepConsent: true });
    render();
    return;
  }
  if (action === 'analyze-photo') {
    if (!photoConsent) return;
    photoAnalysis = {
      phase: 'review',
      description:
        '모의 설명: 창가에 놓인 물건과 바깥 풍경이 보이는 장면입니다. 직접 고쳐 확인해 주세요.',
      error: '',
    };
    research.reset({ keepConsent: true });
    render();
    return;
  }
  if (action === 'confirm-photo-description') {
    if (photoAnalysis.description.trim())
      photoAnalysis = {
        phase: 'confirmed',
        description: photoAnalysis.description.trim(),
        error: '',
      };
    else photoAnalysis.error = '장면 설명을 입력해 주세요.';
    render();
    return;
  }
  if (action === 'edit-photo-description') {
    photoAnalysis = { ...photoAnalysis, phase: 'review' };
    research.reset({ keepConsent: true });
    render();
    return;
  }
  if (action === 'clear-photo-description' || action === 'skip-photo-analysis') {
    photoAnalysis = { phase: 'idle', description: '', error: '' };
    research.reset({ keepConsent: true });
    render();
    return;
  }
  if (action === 'chat-cancel') {
    chat.cancel();
    return;
  }
  if (action === 'chat-reset') {
    chatRequestEpoch++;
    chatCompleted = false;
    chat.reset(false, { keepConsent: true });
    chatHadTurn = false;
    research.reset({ keepConsent: true });
    return;
  }
  if (action === 'chat-end') {
    await saveActivity();
    return;
  }
});
app.addEventListener('input', event => {
  if (worksheets.input(event)) return;
  if (active && helpDemo.input(event)) return;
  const t = event.target;
  if (role !== 'student') {
    if (staffDemo.input(event)) return;
    if (roles.handleInput(event) && t.id === 'teacher-search') renderPreservingFocus();
    return;
  }
  if (roles.handleHelpInput(event)) return;
  if (studentHistory.input(event)) return;
  if (t.id === 'record-search') {
    recordQuery = t.value;
    renderPreservingFocus();
  }
  if (t.id === 'journal-title') draft.title = t.value;
  if (t.id === 'journal-body') {
    draft.body = t.value;
    const count = document.querySelector('#body-count');
    if (count) count.textContent = draft.body.length;
  }
  if (t.id === 'color-meaning') draft.colorName = t.value;
  if (t.id === 'photo-description') photoAnalysis.description = t.value;
  if (t.id === 'chat-input') {
    chat.setDraft(t.value);
    const count = document.querySelector('#chat-count');
    if (count) count.textContent = t.value.length;
  }
});
app.addEventListener('compositionend', event => {
  if (active && role === 'teacher') staffDemo.input(event);
});
app.addEventListener('change', async event => {
  if (await worksheets.change(event)) return;
  if (active && helpDemo.change(event)) return;
  const t = event.target;
  if (role !== 'student') {
    if (staffDemo.change(event)) return;
    roles.handleChange(event);
    return;
  }
  if (roles.handleHelpChange(event)) return;
  if (t.id === 'record-filter') {
    recordFilter = t.value;
    render();
  }
  if (t.id === 'custom-color') {
    draft.color = t.value.toUpperCase();
    draft.colorName = '나만의 색';
    research.reset({ keepConsent: true });
    render();
  }
  if (t.id === 'research-consent') {
    research.setConsent(t.checked);
    return;
  }
  if (t.id === 'research-topic') {
    research.setTopic(t.value);
    return;
  }
  if (t.id === 'chat-consent') {
    chat.setConsent(t.checked);
    return;
  }
  if (t.id === 'photo-analysis-consent') {
    photoConsent = t.checked;
    render();
    return;
  }
  if (['photo-file', 'camera-file'].includes(t.id) && t.files?.[0]) {
    const file = t.files[0];
    t.value = '';
    cancelPhotoLoad();
    const cancellation = new AbortController();
    photoLoadAbort = cancellation;
    const current = draft,
      request = ++photoRequest;
    photoBusy = true;
    photoAnalysis = { phase: 'idle', description: '', error: '' };
    research.reset({ keepConsent: true });
    try {
      const value = await readPhoto(file, { signal: cancellation.signal });
      if (current === draft && request === photoRequest) {
        Object.assign(draft, value);
        render();
      }
    } catch (failure) {
      if (current === draft && request === photoRequest) {
        error = failure.message;
        render();
      }
    } finally {
      if (request === photoRequest) {
        photoBusy = false;
        photoLoadAbort = null;
      }
    }
  }
});
app.addEventListener('submit', async event => {
  const form = event.target;
  if (form.method === 'dialog') return;
  event.preventDefault();
  if (!active || saving) return;
  if (await worksheets.submit(form)) return;
  if (role !== 'student') {
    if (staffDemo.submit(event)) return;
    roles.handleSubmit(form);
    return;
  }
  if (roles.handleHelpSubmit(form)) return;
  if (await studentHistory.submit(event)) return;
  if (form.id === 'journal-save-form') {
    await saveActivity();
    return;
  }
  if (form.id === 'research-search-form') {
    await searchActivityResearch(research, context());
    return;
  }
  if (form.id === 'chat-form') {
    if (chat.state.busy) return;
    const request = ++chatRequestEpoch;
    await chat.send();
    if (request !== chatRequestEpoch || !active || page().name !== 'chat') return;
    if (chat.state.ended) {
      if (chatHadTurn) chatCompleted = true;
      finishDraft();
      commitNavigation('home');
    }
    return;
  }
  if (form.id === 'sharing-form') toast('체험에서는 실제 교사에게 공유하거나 제출하지 않아요.');
});
window.addEventListener('hashchange', () => {
  if (saving) {
    history.replaceState(null, '', lastHash);
    return;
  }
  const target = location.hash;
  if (active && role === 'student' && dirty(page(lastHash))) {
    history.replaceState(null, '', lastHash);
    pendingTarget = target;
    render();
    return;
  }
  if (studentHistory.holdHash(target)) {
    history.replaceState(null, '', lastHash);
    render();
    return;
  }
  if (photoBusy) cancelPhotoLoad();
  if (page(lastHash).name === 'chat' && target !== lastHash) {
    chatRequestEpoch++;
    chat.cancel();
  }
  research.reset({ keepConsent: true });
  lastHash = target;
  enterRoute();
  render();
  document.querySelector('#main-content')?.focus({ preventScroll: true });
});
window.addEventListener('pagehide', () => {
  worksheets.reset();
  chatRequestEpoch++;
  cancelPhotoLoad();
  repository.stop();
  studentHistory.reset();
  roles.reset();
  staffDemo.reset();
  helpDemo.reset();
  photos.clear();
  descriptions.clear();
  draft = newDraft();
  chat.reset();
  research.reset();
});
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('#main-content')?.focus();
});
render();
