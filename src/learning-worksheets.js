import { apiEndpoint } from './api.js';
import { ASSIST_ERROR_TEXT, ASSIST_LEVEL_OPS, issueText } from './learning-assist-text.js';
import {
  cohortDefaults,
  cohortErrorText,
  createCohortFlow,
  decisionFromDraft,
} from './learning-cohorts.js';
const errorText = {
  NOT_CONFIGURED: '실제 AI 설정이나 승인 문서를 확인해 주세요. 모의 결과로 대체하지 않았어요.',
  LEARNING_REQUEST_PENDING: '같은 판본의 AI 요청이 처리 중이에요. 중복 전송하지 않았어요.',
  LEARNING_REQUEST_UNCERTAIN:
    '이 판본의 AI 요청 결과가 불확실해요. 목록을 확인하고 원본·지원 요구를 수정 저장해 새 판본으로 검토해 주세요.',
  LEARNING_QUOTA_EXCEEDED:
    '학습지 AI의 호출 또는 비용 한도에 도달했어요. 원본은 계속 사용할 수 있어요.',
  LEARNING_PRIVATE_INPUT: '이름·연락처·정답 등 개인/비공개 내용을 제거하고 계획을 확인해 주세요.',
  LEARNING_RESEARCH_UNAVAILABLE: '논문 검색을 확인하지 못했어요. 원본과 현재 승인 판본은 유지돼요.',
  LEARNING_GENERATION_UNAVAILABLE:
    '실제 생성 요청을 완료하지 못했어요. 모의 결과로 대체하지 않았어요.',
  INVALID_AI_OUTPUT: 'AI 응답의 변경 항목 검증에 실패했어요. 기존 학습지는 유지돼요.',
  AI_TIMEOUT: 'AI 요청 시간이 초과됐어요. 자동으로 재시도하지 않았어요.',
  LEARNING_CANCELLED: 'AI 요청을 취소했어요.',
  AUTH_REQUIRED: '다시 로그인해 주세요.',
  ACCESS_DENIED: '현재 계정 권한을 확인해 주세요.',
  CLASS_ACCESS_REQUIRED: '현재 담당 학급에서만 사용할 수 있어요.',
  LEARNING_CONSENT_REQUIRED:
    '학습지 활용 동의가 없거나 철회됐어요. 감정을 사용하지 않는 지원 요구로 다시 등록할 수 있어요.',
  SHARING_CONSENT_REQUIRED: '현재 공유에 동의한 표현만 선택할 수 있어요.',
  ORIGINAL_REVIEW_REQUIRED: '원본과 추출 내용을 먼저 확인해 주세요.',
  ORIGINAL_VERSION_REQUIRED: '고정 내용 변경에는 새로운 원본 판본이 필요해요.',
  APPROVAL_REQUIRED: '교사의 최종 승인을 먼저 완료해 주세요.',
  TEACHER_REVIEW_REQUIRED: '변경 검토와 교사 확인 항목을 모두 확인해 주세요.',
  EVIDENCE_NOT_VERIFIED: '이 근거는 아직 검증·승인되지 않았어요.',
  LEARNING_PROVIDER_NOT_CONFIGURED:
    '실제 생성 연결은 비활성이에요. 근거 없는 변경은 보류하고 원본을 유지할 수 있어요.',
  WORKSHEET_CHANGED: '다른 작업에서 판본이 바뀌었어요. 목록에서 다시 확인해 주세요.',
  UNSUPPORTED_SOURCE: '현재 완전하게 확인할 수 없는 파일이에요. 원본을 대조해 직접 작성해 주세요.',
  SOURCE_TOO_LARGE: '원본은 256KB 이하로 선택해 주세요.',
  PDF_FAILED: 'PDF 생성 검증에 실패했어요. 불완전한 파일은 내려받지 않았어요.',
  PDF_UNAVAILABLE: 'PDF 생성 설정을 확인해 주세요.',
  LEARNING_UNAVAILABLE: '학습지 서버를 확인할 수 없어요.',
  LOCAL_WORKSHEET_UNAVAILABLE: '로컬 학습지 체험 서버를 준비할 수 없어요.',
  REQUEST_CONFLICT: '중복 요청의 내용이 달라 처리를 중단했어요.',
};
// AI 도움 단계 messages never replace the existing wording of shared codes.
for (const [code, text] of Object.entries({ ...ASSIST_ERROR_TEXT, ...cohortErrorText }))
  if (!Object.hasOwn(errorText, code)) errorText[code] = text;
function errorMessage(error) {
  const base = errorText[error.message];
  const issues = Array.isArray(error.detail?.issues) ? error.detail.issues.slice(0, 4) : [];
  if (!issues.length) return base;
  return [
    ...(error.message === 'ASSIST_EDIT_INVALID' ? [] : [base]),
    ...issues.map(issue => issueText({ ...issue, itemId: issue.itemId || error.detail.itemId })),
  ]
    .filter(Boolean)
    .join(' ');
}
export const worksheetFields = {
  instruction: '활동 안내',
  explanation: '보조 설명',
  example: '실생활 예시',
  introduction: '도입 활동',
  hint: '단계별 도움말',
  activityMode: '동등 성취의 활동 방식',
  preparation: '준비·휴식 활동',
};
export const fixedWorksheetFields = {
  topic: '수업 주제',
  learningObjectives: '학습목표',
  achievementStandards: '성취기준',
  coreContent: '핵심 내용',
  requiredTasks: '필수 과제',
  assessmentCriteria: '교사용 평가기준·정답 검토(학생 비공개)',
  points: '전체 배점',
  achievementLevel: '요구 성취 수준',
};
export function worksheetFormDefaults() {
  return {
    title: '',
    subject: '',
    unit: '',
    originalText: '',
    fixed: Object.fromEntries(Object.keys(fixedWorksheetFields).map(k => [k, ''])),
    studentAssessment: '',
    items: [{ id: 'Q1', prompt: '', points: 0, answerLines: 6, blocks: [] }],
    editable: ['instruction', 'preparation'],
    studentId: '',
    teacherNeeds: '',
    learningLevel: '',
    preferences: '',
    useEmotion: false,
    emotionSourceId: '',
    originalConfirmed: false,
  };
}
/** Teacher's "AI 도움 단계" form, filled from the saved request (never another student's). */
export function assistFormFrom(sheet) {
  const a = sheet?.assist;
  const ids = sheet?.base?.items?.map(item => item.id) ?? [];
  return {
    sheetId: sheet?.id ?? '',
    purpose: a?.purpose ?? 'unset',
    purposeConfirmed: a?.purposeConfirmed === true,
    level: a?.mode === 'adapt' ? a.assistLevel : 'original',
    targets: a?.mode === 'adapt' ? [...a.targetItemIds] : [...ids],
    locks: [...(a?.lockedTextItemIds ?? [])],
    extras: [...(a?.extraOperations ?? [])],
    tone: a?.options?.tone ?? 'polite',
    splitSentences: a?.options?.splitSentences === true,
    empathyLine: a?.options?.empathyLine === true,
    visualKind: a?.options?.visualKind ?? 'auto',
    template: a?.options?.template ?? '',
    lessonMinutes: String(a?.options?.lessonMinutes ?? 45),
    direction: a?.options?.direction ?? '',
    includePractice: a?.options?.includePractice === true,
    accepted: [...(a?.designCriteriaAccepted ?? [])],
    reviews: Object.fromEntries(
      ids.map(id => [
        id,
        {
          noHelp: [...(a?.itemReviews?.[id]?.noHelp ?? [])],
          criteria: a?.itemReviews?.[id]?.criteria ?? '',
        },
      ]),
    ),
    totalPointsConfirmed: a?.totalPointsConfirmed === true,
  };
}
/** Builds the request. The server recomputes every permission from the saved worksheet. */
// audience: 'individual', or 'group' / 'class' for a worksheet made from a group or class run.
export function assistConfigFrom(form, itemIds, audience = 'individual') {
  const common = {
    schemaVersion: 2,
    audience,
    purpose: form.purpose,
    purposeConfirmed: form.purpose !== 'unset' && form.purposeConfirmed,
    itemReviews: Object.fromEntries(
      Object.entries(form.reviews).map(([id, r]) => [
        id,
        { noHelp: [...r.noHelp], criteria: r.criteria.trim() },
      ]),
    ),
    totalPointsConfirmed: form.totalPointsConfirmed,
  };
  const order = list => itemIds.filter(id => list.includes(id));
  if (form.level === 'original')
    return { ...common, mode: 'original', lockedTextItemIds: order(form.locks) };
  const level = Number(form.level);
  const def = ASSIST_LEVEL_OPS[level];
  const extras = def.extras.filter(op => form.extras.includes(op));
  const ops = [def.primary, ...extras];
  const options = {};
  if (ops.includes('ending') || ops.includes('tone')) options.tone = form.tone;
  if (ops.includes('tone')) {
    options.splitSentences = form.splitSentences;
    options.empathyLine = form.empathyLine;
  }
  if (ops.includes('visual')) options.visualKind = form.visualKind;
  if (level === 5) options.template = form.template;
  if (level === 6) {
    options.lessonMinutes = Number(form.lessonMinutes);
    options.direction = form.direction.trim();
    options.includePractice = form.includePractice;
  }
  return {
    ...common,
    mode: 'adapt',
    assistLevel: level,
    targetItemIds: order(form.targets),
    lockedTextItemIds: order(form.locks),
    extraOperations: extras,
    options,
    designCriteriaAccepted: form.accepted.filter(op => ops.includes(op)),
  };
}
export function createLearningWorksheetController({
  canGrantLearning = () => true,
  getToken,
  endpoint = apiEndpoint('learning-worksheets'),
  fetchImpl = (...args) => globalThis.fetch(...args),
  onChange = () => {},
  // 추가 기능 2: opening the worksheet page from 수업 분위기 (a location hash).
  navigate = hash => {
    if (globalThis.location && globalThis.location.hash !== hash) globalThis.location.hash = hash;
  },
} = {}) {
  let epoch = 0,
    sourceRead = 0,
    abort = null,
    loaded = '',
    active = false,
    activePage = '',
    // The count notice of a group or class run, kept through the list read that follows it.
    carriedNotice = '';
  const urls = new Set();
  const state = {
    role: '',
    classId: '',
    students: [],
    sources: [],
    worksheets: [],
    deliveries: [],
    worksheet: null,
    publicVersion: null,
    asset: null,
    form: worksheetFormDefaults(),
    editing: false,
    busy: false,
    error: '',
    notice: '',
    observation: null,
    researchMode: '',
    receipt: null,
    selectedDelivery: '',
    basic: false,
    assistView: null,
    assistForm: null,
    assistEditing: false,
    assistTab: 'student',
    assistExcluded: [],
    assistEdits: {},
    slideView: false,
    // 추가 기능 2: who the worksheet is for, and the group or class steps (tab memory only).
    audience: 'individual',
    cohort: cohortDefaults(),
  };
  const notify = () => onChange();
  // Moves focus to a result shown next to the button that was pressed.
  const focusResult = id => {
    const target = globalThis.document?.getElementById(id);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest' });
  };
  // Group and class steps talk to the class chosen there; everything else to the current class.
  const currentClass = () =>
    state.role === 'teacher' && state.audience !== 'individual'
      ? state.cohort.classId
      : state.classId;
  const assistReset = () =>
    Object.assign(state, {
      assistView: null,
      assistForm: null,
      assistEditing: false,
      assistTab: 'student',
      assistExcluded: [],
      assistEdits: {},
      slideView: false,
    });
  function reset() {
    epoch++;
    abort?.abort();
    abort = null;
    loaded = '';
    carriedNotice = '';
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    Object.assign(state, {
      role: '',
      classId: '',
      students: [],
      sources: [],
      editing: false,
      basic: false,
      worksheets: [],
      deliveries: [],
      worksheet: null,
      publicVersion: null,
      asset: null,
      form: worksheetFormDefaults(),
      busy: false,
      error: '',
      notice: '',
      receipt: null,
      selectedDelivery: '',
      observation: null,
      researchMode: '',
      audience: 'individual',
      cohort: cohortDefaults(),
    });
    assistReset();
  }
  function context({ role, classId, students = [], sources = [] }) {
    if (state.role !== role || state.classId !== classId) {
      reset();
      state.role = role;
      state.classId = classId;
    }
    state.students = students;
    state.sources = sources;
    if (
      role === 'teacher' &&
      state.worksheet &&
      !state.worksheet.cohort &&
      !students.some(v => v.id === state.worksheet.studentId)
    ) {
      epoch++;
      abort?.abort();
      abort = null;
      state.busy = false;
      clearDetail();
      state.error = '대상 학생의 현재 학급 배정을 확인해 주세요.';
    }
    if (
      state.worksheet?.support?.useEmotion &&
      !sources.some(
        r =>
          (r.sourceId || r.id) === state.worksheet.support.emotionSourceId &&
          r.studentId === state.worksheet.studentId,
      )
    ) {
      epoch++;
      abort?.abort();
      abort = null;
      state.busy = false;
      clearDetail();
      state.error = errorText.SHARING_CONSENT_REQUIRED;
    }
  }
  function clearDetail() {
    sourceRead++;
    state.worksheet = null;
    state.publicVersion = null;
    state.asset = null;
    state.receipt = null;
    state.selectedDelivery = '';
    state.basic = false;
    state.editing = false;
    state.form = worksheetFormDefaults();
    assistReset();
  }
  function setActive(value, page = '') {
    if (active !== value || activePage !== page) {
      epoch++;
      abort?.abort();
      abort = null;
      state.busy = false;
      loaded = '';
      carriedNotice = '';
    }
    active = value;
    activePage = page;
  }
  async function request(action, values = {}, download = false) {
    const classId = action === 'cohort-rooms' ? '' : currentClass();
    if (!active || state.busy || (!classId && action !== 'cohort-rooms')) return null;
    values = structuredClone(values);
    const version = epoch;
    state.busy = true;
    state.error = '';
    state.notice = '';
    notify();
    abort = new AbortController();
    try {
      const token = await getToken();
      if (version !== epoch) return null;
      const mutation = ![
        'list',
        'detail',
        'pdf',
        'pptx',
        'student-list',
        'student-detail',
        'student-pdf',
        'cohort-rooms',
        'cohort-detail',
      ].includes(action);
      const body = {
        action,
        ...(classId ? { classId } : {}),
        ...(mutation ? { requestId: crypto.randomUUID() } : {}),
        ...values,
      };
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
      if (version !== epoch) return null;
      if (download && response.ok) {
        // PDF and PPTX bytes differ; each must carry the approved public copy's hash.
        const pptx = download === 'pptx';
        const failCode = pptx ? 'PPTX_FAILED' : 'PDF_FAILED';
        const mediaType = pptx
          ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
          : 'application/pdf';
        if (!response.headers.get('content-type')?.startsWith(mediaType)) throw Error(failCode);
        const data = await response.arrayBuffer();
        if (version !== epoch) return null;
        const head = new Uint8Array(data.slice(0, 5));
        if (
          data.byteLength < 8 ||
          data.byteLength > 25000000 ||
          (pptx
            ? !(head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4)
            : new TextDecoder().decode(head) !== '%PDF-')
        )
          throw Error(failCode);
        const hash = response.headers.get('x-worksheet-hash'),
          pdfVersion = response.headers.get('x-worksheet-version');
        if (!/^[a-f0-9]{64}$/.test(hash || '') || !/^\d+$/.test(pdfVersion || ''))
          throw Error(failCode);
        const encoded = response.headers
          .get('content-disposition')
          ?.match(/filename\*=UTF-8''([^;]+)/)?.[1];
        let filename = pptx ? '학습지.pptx' : '학습지.pdf';
        try {
          if (encoded) filename = decodeURIComponent(encoded);
        } catch {}
        const url = URL.createObjectURL(new Blob([data], { type: mediaType }));
        urls.add(url);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename.replace(/[\\/\u0000-\u001f]/g, '');
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => {
          URL.revokeObjectURL(url);
          urls.delete(url);
        }, 60000);
        state.receipt = { version: Number(pdfVersion), hash, filename };
        state.notice = pptx
          ? '승인된 판본의 PPTX를 내려받았어요. 온라인 배포 상태는 바뀌지 않았어요.'
          : '승인된 PDF를 내려받았어요. 온라인 배포 상태는 바뀌지 않았어요.';
        return state.receipt;
      }
      const result = await response.json();
      if (version !== epoch) return null;
      if (!response.ok) {
        const failure = Error(result?.code || 'LEARNING_UNAVAILABLE');
        failure.detail = result?.detail;
        throw failure;
      }
      if (result.worksheets) state.worksheets = result.worksheets;
      if (result.rooms) {
        state.cohort.rooms = result.rooms;
        if (!state.cohort.classId && result.rooms.length === 1)
          state.cohort.classId = result.rooms[0].id;
      }
      if (result.cohorts) state.cohort.runs = result.cohorts;
      if (result.cohort) cohortFlow.setRun(result.cohort, result.roster);
      if (result.deliveries) state.deliveries = result.deliveries;
      if (result.worksheet) {
        state.worksheet = result.worksheet;
        state.publicVersion = result.publicVersion || null;
        if (['create', 'revise', 'detail'].includes(action)) state.editing = false;
        state.assistView = result.assistView ?? null;
        if (
          !state.assistForm ||
          state.assistForm.sheetId !== result.worksheet.id ||
          ['detail', 'create', 'revise', 'assist-config'].includes(action)
        )
          state.assistForm = assistFormFrom(result.worksheet);
        if (['detail', 'create', 'revise', 'assist-config'].includes(action))
          state.assistEditing = false;
        if (action === 'assist-generate' || action === 'assist-config') state.assistExcluded = [];
        if (action.startsWith('assist-') || action === 'detail') state.assistEdits = {};
      }
      if (result.asset) {
        state.asset = result.asset;
        state.form.originalConfirmed = false;
      }
      if (result.publicVersion) state.publicVersion = result.publicVersion;
      if (result.consentRecoveryRequired) {
        state.editing = false;
        state.notice =
          '공유·활용 동의가 철회되어 이전 지원 내용은 숨겼어요. 원본을 확인하고 감정 없는 새 판본을 직접 저장해 주세요.';
      }
      if (action === 'consent') {
        state.publicVersion = null;
        state.selectedDelivery = '';
      }
      if (result.observation) state.observation = result.observation;
      if (result.researchMode) state.researchMode = result.researchMode;
      if (!result.consentRecoveryRequired)
        state.notice =
          action === 'consent'
            ? values.enabled
              ? '선택한 공유 사본의 학습지 활용에 별도로 동의했어요.'
              : '학습지 활용 동의를 철회했어요.'
            : result.duplicate
              ? '이미 배포된 같은 판본을 확인했어요. 중복 배포하지 않았어요.'
              : action === 'publish' && result.delivered
                ? '승인된 이 판본을 학생 ' +
                  result.delivered.count +
                  '명에게 배포했어요.' +
                  (result.delivered.skipped
                    ? ' 지금 받을 수 없는 학생 ' + result.delivered.skipped + '명은 빠졌어요.'
                    : '') +
                  // C34: students whose 감정 학습지 활용 consent ended get the original instead.
                  (result.delivered.original
                    ? ' ' + result.delivered.original + '명은 기본 학습지(원본)로 받았어요.'
                    : '')
                : action === 'cohort-create'
                  ? '학습지 ' +
                    (result.cohort?.worksheets?.length ?? 0) +
                    '개를 만들었어요. 하나씩 열어 확인하고 승인해 주세요.'
                  : action === 'publish'
                    ? '승인된 이 판본을 대상 학생에게 배포했어요.'
                    : action === 'approve'
                      ? '교사 최종 승인을 기록했어요. PDF와 온라인 배포를 각각 선택할 수 있어요.'
                      : action === 'assist-config'
                        ? '단계 설정을 저장하고 변경 계획을 만들었어요. 아직 AI를 부르지 않았어요.'
                        : action === 'assist-generate'
                          ? values.stage === 'outline'
                            ? '구성안을 받았어요. 문항 대응표를 확인해 주세요.'
                            : '초안을 만들었어요. 항목마다 적용하거나 원문을 유지해 주세요.'
                          : '';
      return result;
    } catch (error) {
      if (version === epoch && error.name !== 'AbortError') {
        if (
          [
            'AUTH_REQUIRED',
            'ACCESS_DENIED',
            'FORBIDDEN',
            'TEACHER_REQUIRED',
            'STUDENT_REQUIRED',
            'CLASS_ACCESS_REQUIRED',
            'STUDENT_ACCESS_REQUIRED',
            'LEARNING_CONSENT_REQUIRED',
            'SHARING_CONSENT_REQUIRED',
            'DELIVERY_NOT_FOUND',
          ].includes(error.message)
        ) {
          clearDetail();
          state.worksheets = [];
          state.deliveries = [];
        }
        state.error =
          errorMessage(error) ||
          '요청을 완료하지 못했어요. 원본과 현재 판본을 확인한 뒤 다시 시도해 주세요.';
      }
      return null;
    } finally {
      if (version === epoch) {
        state.busy = false;
        abort = null;
        if (active) notify();
      }
    }
  }
  const sheetRequest = (action, value = {}, download = false) =>
    state.worksheet
      ? request(
          action,
          { worksheetId: state.worksheet.id, revision: state.worksheet.revision, ...value },
          download,
        )
      : null;
  const loadKey = () => state.role + ':' + state.audience + ':' + currentClass();
  async function load() {
    if (!active || !currentClass() || state.busy) return;
    const key = loadKey();
    const carried = carriedNotice;
    carriedNotice = '';
    clearDetail();
    const result = await request(state.role === 'teacher' ? 'list' : 'student-list');
    loaded = result ? key : '';
    // Every request clears the notice when it starts. The worksheets a group or class run just
    // made are in this list now, so the teacher is told again how many were made.
    if (result && carried && !state.notice && !state.error) {
      state.notice = carried;
      if (active) notify();
    }
  }
  function ensureLoaded() {
    if (!active || state.busy) return;
    // Group and class: first the classes this teacher may use (homeroom and subject classes).
    if (state.role === 'teacher' && state.audience !== 'individual' && !state.cohort.rooms) {
      if (loaded === 'rooms') return;
      loaded = 'rooms';
      void request('cohort-rooms');
      return;
    }
    if (currentClass() && loaded !== loadKey()) {
      const key = loadKey();
      loaded = key;
      void load().then(() => {
        if (state.error) loaded = key;
      });
    }
  }
  const cohortFlow = createCohortFlow({
    state,
    request: (...args) => request(...args),
    notify,
    clearDetail: () => clearDetail(),
    focusResult,
    navigate: hash => navigate(hash),
    // The list of the newly chosen class is read at the next render. After a group or class run
    // made its worksheets, keepNotice carries the count notice through that read (see load()).
    reload: ({ keepNotice = false } = {}) => {
      carriedNotice = keepNotice ? state.notice : '';
      loaded = '';
    },
  });
  const cohortCreating = () =>
    state.role === 'teacher' &&
    state.audience !== 'individual' &&
    Boolean(state.cohort.run) &&
    !state.cohort.run.worksheets?.length;
  function sample() {
    state.form = {
      ...worksheetFormDefaults(),
      title: '태양광 발전의 원리',
      subject: '과학',
      unit: '에너지 전환',
      studentId: state.students[0]?.id || '',
      originalText:
        '태양광 발전에서 에너지가 바뀌는 과정을 설명하시오. 학교 옥상에 설치할 때의 장점과 한계를 비교하시오.',
      fixed: {
        topic: '태양광 발전',
        learningObjectives: '에너지 전환 과정을 설명하고 설치의 장점과 한계를 비교한다.',
        achievementStandards: '과학적 근거를 들어 에너지 전환 원리를 설명한다.',
        coreContent: '빛과 전기에너지, 태양광 패널, 발전 조건',
        requiredTasks: '과정 설명과 장점 및 한계 비교를 모두 수행한다.',
        assessmentCriteria: '교사가 과학 개념과 근거의 정확성을 검토한다.',
        points: '10',
        achievementLevel: '과정을 설명하고 비교 근거를 제시한다.',
      },
      studentAssessment: '두 문항 모두 작성해 주세요. 각 문항 5점입니다.',
      teacherNeeds: '짧게 준비한 뒤 기존 과제에 접근하는 안내',
      items: [
        {
          id: 'Q1',
          prompt: '태양광 발전에서 에너지가 바뀌는 과정을 설명하시오.',
          points: 5,
          answerLines: 6,
          blocks: [],
        },
        {
          id: 'Q2',
          prompt: '학교 옥상에 태양광 패널을 설치할 때의 장점과 한계를 비교하시오.',
          points: 5,
          answerLines: 8,
          blocks: [],
        },
      ],
    };
    state.asset = null;
    state.worksheet = null;
    state.editing = true;
    state.error = '';
    notify();
  }
  // Text fields of the AI 도움 단계 form keep their value without a redraw so a
  // Korean syllable being composed is never cut. Radios and checkboxes use change.
  function assistInput(t) {
    const form = state.assistForm;
    if (!form) return false;
    if (t.dataset.assistField && ['direction', 'lessonMinutes'].includes(t.dataset.assistField)) {
      form[t.dataset.assistField] = t.value;
      return true;
    }
    if (t.dataset.assistItem !== undefined && t.dataset.assistKey === 'criteria') {
      const review = form.reviews[t.dataset.assistItem];
      if (review) review.criteria = t.value;
      return true;
    }
    return false;
  }
  function assistChange(t) {
    const form = state.assistForm;
    if (!form) return false;
    if (t.dataset.assistExclude) {
      const id = t.dataset.assistExclude;
      state.assistExcluded = t.checked
        ? [...new Set([...state.assistExcluded, id])]
        : state.assistExcluded.filter(v => v !== id);
      return true;
    }
    if (assistInput(t)) return true;
    if (t.dataset.assistField) {
      const field = t.dataset.assistField;
      if (t.type === 'checkbox') form[field] = t.checked;
      else if (field === 'level')
        form.level = t.value === 'original' ? 'original' : Number(t.value);
      else form[field] = t.value;
      if (field === 'level') {
        // Extras and criteria belong to one level; another level starts clean.
        form.extras = [];
        if (form.level !== 'original' && !form.targets.length)
          form.targets = (state.worksheet?.base.items ?? []).map(item => item.id);
      }
      if (['level', 'purpose', 'template'].includes(field) || t.type === 'radio') notify();
      return true;
    }
    if (t.dataset.assistExtra) {
      const op = t.dataset.assistExtra;
      form.extras = form.extras.filter(v => v !== op);
      if (t.checked) {
        // Ending rules and tone rewriting cannot be combined.
        if (op === 'ending') form.extras = form.extras.filter(v => v !== 'tone');
        if (op === 'tone') form.extras = form.extras.filter(v => v !== 'ending');
        form.extras.push(op);
      }
      notify();
      return true;
    }
    if (t.dataset.assistCriteria) {
      const op = t.dataset.assistCriteria;
      form.accepted = t.checked
        ? [...new Set([...form.accepted, op])]
        : form.accepted.filter(v => v !== op);
      return true;
    }
    if (t.dataset.assistItem !== undefined) {
      const id = t.dataset.assistItem,
        key = t.dataset.assistKey;
      if (key === 'target' || key === 'lock') {
        const list = key === 'target' ? 'targets' : 'locks';
        form[list] = t.checked
          ? [...new Set([...form[list], id])]
          : form[list].filter(v => v !== id);
      } else if (key === 'noHelp' && form.reviews[id]) {
        const review = form.reviews[id];
        review.noHelp = t.checked
          ? [...new Set([...review.noHelp, t.value])]
          : review.noHelp.filter(v => v !== t.value);
      }
      return true;
    }
    return false;
  }
  function input(event) {
    const t = event.target;
    if (cohortFlow.input(t)) return true;
    if (t.dataset.assistEdit || t.dataset.assistPartEdit) {
      state.assistEdits[t.dataset.assistEdit || 'part:' + t.dataset.assistPartEdit] = t.value;
      return true;
    }
    if (
      t.dataset.assistField ||
      t.dataset.assistItem !== undefined ||
      t.dataset.assistExtra ||
      t.dataset.assistCriteria ||
      t.dataset.assistExclude
    )
      return t.type === 'checkbox' || t.type === 'radio' ? true : assistInput(t);
    if (t.dataset.wsField) {
      state.form[t.dataset.wsField] = t.type === 'checkbox' ? t.checked : t.value;
      return true;
    }
    if (t.dataset.wsFixed) {
      state.form.fixed[t.dataset.wsFixed] = t.value;
      return true;
    }
    if (t.dataset.wsItem !== undefined) {
      const item = state.form.items[Number(t.dataset.wsItem)];
      if (item)
        item[t.dataset.key] = ['points', 'answerLines'].includes(t.dataset.key)
          ? Number(t.value)
          : t.value;
      return true;
    }
    return false;
  }
  async function change(event) {
    const t = event.target;
    if (t.id === 'worksheet-upload' && t.files?.[0]) {
      const file = t.files[0];
      t.value = '';
      if (file.size > 262144) {
        state.error = errorText.SOURCE_TOO_LARGE;
        notify();
        return true;
      }
      const kind = /\.pdf$/i.test(file.name) ? 'pdf' : /\.docx$/i.test(file.name) ? 'docx' : '';
      if (!kind) {
        state.error = errorText.UNSUPPORTED_SOURCE;
        notify();
        return true;
      }
      const version = epoch,
        readId = ++sourceRead;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (version !== epoch || readId !== sourceRead || !active) return true;
        let text = '';
        for (const v of bytes) text += String.fromCharCode(v);
        await request('import', { kind, name: file.name, bytesBase64: btoa(text) });
      } catch {
        if (version === epoch && readId === sourceRead && active) {
          state.error = errorText.UNSUPPORTED_SOURCE;
          notify();
        }
      }
      return true;
    }
    if (t.dataset.wsField === 'studentId') {
      state.form.studentId = t.value;
      state.form.emotionSourceId = '';
      notify();
      return true;
    }
    if (t.id === 'ws-editable') {
      state.form.editable = [...t.selectedOptions].map(v => v.value);
      return true;
    }
    if (t.id === 'ws-use-emotion') {
      state.form.useEmotion = t.checked;
      notify();
      return true;
    }
    if (cohortFlow.change(t)) return true;
    if (assistChange(t)) return true;
    return input(event);
  }
  async function submit(form) {
    if (form.id === 'worksheet-original-form') {
      sourceRead++;
      await request('import', {
        kind: 'text',
        name: '직접작성_원본.txt',
        text: state.form.originalText,
      });
      return true;
    }
    if (form.id === 'worksheet-create-form') {
      if (!state.asset || !state.form.originalConfirmed) {
        state.error = errorText.ORIGINAL_REVIEW_REQUIRED;
        notify();
        return true;
      }
      const f = state.form,
        base = {
          title: f.title,
          subject: f.subject,
          unit: f.unit,
          fixed: f.fixed,
          studentAssessment: f.studentAssessment,
          items: f.items,
          editable: f.editable,
          source: {
            assetId: state.asset.id,
            sha256: state.asset.sha256,
            extractionConfirmed: true,
          },
        };
      const values = {
        base,
        support: {
          teacherNeeds: f.teacherNeeds,
          learningLevel: f.learningLevel,
          preferences: f.preferences
            .split(',')
            .map(v => v.trim())
            .filter(Boolean),
          useEmotion: f.useEmotion,
          ...(f.useEmotion ? { emotionSourceId: f.emotionSourceId } : {}),
        },
      };
      if (cohortCreating() && !state.worksheet) {
        // A group or class run: one worksheet per decided group (or the class) from this original.
        const run = state.cohort.run;
        const result = await request('cohort-create', {
          runId: run.id,
          revision: run.revision,
          decision: decisionFromDraft(run, state.cohort.draft),
          base,
        });
        if (result) {
          state.editing = false;
          state.asset = null;
          state.form = worksheetFormDefaults();
          // The class list is read again; the count notice stays through that read (load()).
          carriedNotice = state.notice;
          loaded = '';
          notify();
          focusResult('cohort-sheets');
        }
        return true;
      }
      if (state.worksheet) await sheetRequest('revise', values);
      else await request('create', { studentId: f.studentId, ...values });
      return true;
    }
    if (form.id === 'worksheet-plan-form') {
      const changes = [...form.querySelectorAll('[data-plan-item]')]
        .filter(row => row.querySelector('[name="include"]').checked)
        .map((row, index) => ({
          id: 'change-' + (index + 1),
          itemId: row.dataset.planItem,
          field: row.querySelector('[name="field"]').value,
          proposed: row.querySelector('[name="proposed"]').value,
          reason: row.querySelector('[name="reason"]').value,
          method: row.querySelector('[name="method"]').value,
          evidenceIds: [...row.querySelector('[name="evidence"]').selectedOptions]
            .map(v => v.value)
            .filter(Boolean),
        }));
      await sheetRequest('plan', { changes });
      return true;
    }
    if (form.id === 'worksheet-assist-form') {
      const f = state.assistForm;
      if (!f || !state.worksheet) return true;
      const ids = state.worksheet.base.items.map(item => item.id);
      const local =
        f.level !== 'original' && !f.targets.length
          ? '바꿀 문항을 하나 이상 골라 주세요.'
          : f.level === 5 && !f.template
            ? '학습지 유형을 먼저 골라 주세요.'
            : f.level === 6 &&
                (!/^\d+$/.test(String(f.lessonMinutes)) ||
                  Number(f.lessonMinutes) < 10 ||
                  Number(f.lessonMinutes) > 200)
              ? '수업 시간은 10분에서 200분 사이로 적어 주세요.'
              : '';
      if (local) {
        state.error = local;
        notify();
        return true;
      }
      await sheetRequest('assist-config', {
        assist: assistConfigFrom(f, ids, state.worksheet.cohort?.kind ?? 'individual'),
      });
      return true;
    }
    if (form.id === 'worksheet-assist-approve-form') {
      const checks = Object.fromEntries(
        ['curriculum', 'correctness', 'units', 'figures', 'noAnswerLeak', 'equivalence'].map(k => [
          k,
          Boolean(form.elements[k]?.checked),
        ]),
      );
      await sheetRequest('approve', { checks });
      return true;
    }
    if (form.id === 'worksheet-approve-form') {
      const checks = Object.fromEntries(
        ['curriculum', 'correctness', 'units', 'figures', 'noAnswerLeak'].map(k => [
          k,
          Boolean(form.elements[k]?.checked),
        ]),
      );
      await sheetRequest('approve', { checks });
      return true;
    }
    return false;
  }
  async function click(action, button) {
    if (!action.startsWith('worksheet-')) return false;
    if (state.busy) return true;
    if (state.role === 'teacher' && (await cohortFlow.click(action, button))) return true;
    if (action === 'worksheet-refresh') {
      await load();
      return true;
    }
    if (action === 'worksheet-new') {
      clearDetail();
      state.editing = true;
      notify();
      return true;
    }
    if (action === 'worksheet-sample') {
      sample();
      return true;
    }
    if (action === 'worksheet-add-item') {
      if (state.form.items.length < 30)
        state.form.items.push({
          id: 'Q' + (state.form.items.length + 1),
          prompt: '',
          points: 0,
          answerLines: 6,
          blocks: [],
        });
      notify();
      return true;
    }
    if (action === 'worksheet-open') {
      clearDetail();
      await request('detail', { worksheetId: button.dataset.id });
      return true;
    }
    if (action === 'worksheet-search') {
      await sheetRequest('search');
      return true;
    }
    if (action === 'worksheet-criterion') {
      await sheetRequest('criterion-review', {
        criterionId: button.dataset.id,
        decision: button.dataset.decision,
      });
      return true;
    }
    if (action === 'worksheet-generate') {
      await sheetRequest('generate');
      return true;
    }
    if (action === 'worksheet-review') {
      await sheetRequest('review', {
        changeId: button.dataset.id,
        decision: button.dataset.decision,
        ...(button.dataset.decision === 'edit'
          ? {
              text: document.querySelector(
                '[data-change-text="' + CSS.escape(button.dataset.id) + '"]',
              ).value,
            }
          : {}),
      });
      return true;
    }
    if (action === 'worksheet-edit') {
      state.editing = true;
      const w = state.worksheet;
      state.form = {
        ...worksheetFormDefaults(),
        ...w.base,
        fixed: { ...w.base.fixed },
        items: structuredClone(w.base.items),
        studentId: w.studentId,
        ...w.support,
        preferences: (w.support.preferences || []).join(', '),
        originalConfirmed: false,
      };
      state.asset = {
        id: w.base.source.assetId,
        sha256: w.base.source.sha256,
        text: '서버에 보존한 원본입니다. 고정 내용을 변경하려면 새 원본을 등록해 주세요.',
        status: 'review-required',
      };
      notify();
      return true;
    }
    if (action === 'worksheet-assist-setup') {
      state.assistEditing = true;
      state.assistForm = assistFormFrom(state.worksheet);
      notify();
      return true;
    }
    if (action === 'worksheet-assist-cancel') {
      state.assistEditing = false;
      state.assistForm = assistFormFrom(state.worksheet);
      notify();
      return true;
    }
    if (action === 'worksheet-assist-tab') {
      state.assistTab = ['original', 'student', 'slides'].includes(button.dataset.tab)
        ? button.dataset.tab
        : 'student';
      notify();
      return true;
    }
    if (action === 'worksheet-assist-generate') {
      const stage = button.dataset.stage;
      await sheetRequest('assist-generate', {
        ...(stage ? { stage } : {}),
        ...(stage === 'body' ? {} : { excludedOperationIds: [...state.assistExcluded] }),
      });
      return true;
    }
    if (action === 'worksheet-assist-outline') {
      await sheetRequest('assist-outline', { decision: button.dataset.decision });
      return true;
    }
    if (action === 'worksheet-assist-review') {
      const part = button.dataset.part;
      const decision = button.dataset.decision;
      const key = part ? 'part:' + part : button.dataset.op;
      // The typed text is kept in state on input; the field is only read as a fallback.
      const source =
        decision === 'edit' && state.assistEdits[key] === undefined
          ? document.querySelector(
              part
                ? '[data-assist-part-edit="' + CSS.escape(part) + '"]'
                : '[data-assist-edit="' + CSS.escape(button.dataset.op) + '"]',
            )
          : null;
      const text = state.assistEdits[key] ?? source?.value;
      await sheetRequest('assist-review', {
        operationId: button.dataset.op,
        decision,
        ...(part ? { partId: part } : {}),
        ...(decision === 'edit' ? { text: text ?? '' } : {}),
      });
      return true;
    }
    if (action === 'worksheet-pptx') {
      await sheetRequest('pptx', {}, 'pptx');
      return true;
    }
    if (action === 'worksheet-slide-view') {
      state.slideView = button.dataset.on === 'true';
      notify();
      return true;
    }
    if (action === 'worksheet-publish') {
      await sheetRequest('publish');
      return true;
    }
    if (action === 'worksheet-pdf') {
      await sheetRequest('pdf', { basic: button.dataset.basic === 'true' }, true);
      return true;
    }
    if (action === 'worksheet-student-open') {
      clearDetail();
      state.selectedDelivery = button.dataset.id;
      state.basic = button.dataset.basic === 'true';
      await request('student-detail', { deliveryId: state.selectedDelivery, basic: state.basic });
      return true;
    }
    if (action === 'worksheet-student-pdf') {
      await request(
        'student-pdf',
        { deliveryId: state.selectedDelivery, basic: state.basic },
        true,
      );
      return true;
    }
    if (action === 'worksheet-consent') {
      if (button.dataset.enabled === 'true' && !canGrantLearning()) return true;
      await request('consent', {
        enabled: button.dataset.enabled === 'true',
        sourceId: document.querySelector('#worksheet-consent-source')?.value || '',
        preferences: (document.querySelector('#worksheet-preferences')?.value || '')
          .split(',')
          .map(v => v.trim())
          .filter(Boolean),
      });
      return true;
    }
    return true;
  }
  return {
    get state() {
      return state;
    },
    context,
    setActive,
    ensureLoaded,
    load,
    reset,
    input,
    change,
    submit,
    click,
  };
}
