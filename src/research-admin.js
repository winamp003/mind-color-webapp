import { apiEndpoint } from './api.js';
import { RESEARCH_TOPICS } from './research-topics.js';

const maxPdfBytes = 2 * 1024 * 1024;
const unavailable = '자료 관리 서버에 연결하지 못했습니다. 잠시 뒤 다시 확인해 주세요.';
const writeUncertain =
  '요청 결과를 확인하지 못했습니다. 다시 요청하기 전에 목록을 새로고침해 주세요.';
const fieldNames = ['title', 'authors', 'year', 'journal', 'doi', 'url', 'topic', 'claim', 'quote'];
const paperStates = new Set(['active', 'indexing', 'withdrawn']);
const errorMessages = {
  AUTH_REQUIRED: '다시 로그인해 주세요.',
  ADMIN_REQUIRED: '운영자 권한을 확인해 주세요.',
  INVALID_REQUEST: '자료 정보와 PDF 파일을 확인해 주세요.',
  INVALID_PAPER: '논문의 서지 정보, 주장과 원문 인용을 확인해 주세요.',
  INVALID_PDF: '2 MB 이하의 정상 PDF 파일을 다시 선택해 주세요.',
  RIGHTS_REQUIRED: '파일의 업로드와 검색 활용 권한을 확인해 주세요.',
  REQUEST_TOO_LARGE: '논문 PDF와 등록 정보의 용량을 확인해 주세요.',
  NOT_CONFIGURED: '자료 관리 서버 설정을 확인해 주세요.',
  WRITES_DISABLED: '자료 변경 기능은 현재 읽기 전용입니다.',
  VERSION_CONFLICT: '자료가 변경됐습니다. 목록을 새로고침한 뒤 다시 확인해 주세요.',
  INVALID_PAPER_STATE: '현재 자료 상태에서는 이 작업을 할 수 없습니다. 목록을 새로고침해 주세요.',
  PAPER_BUSY: '자료의 변경이 처리 중입니다. 목록을 새로고침해 주세요.',
  PAPER_NOT_FOUND: '해당 자료를 찾을 수 없습니다. 목록을 새로고침해 주세요.',
  CATALOG_LIMIT: '등록할 수 있는 자료 수에 도달했습니다.',
  INDEX_FAILED: '자료를 검색에 사용할 수 있도록 준비하지 못했습니다. 목록을 새로고침해 주세요.',
  PROVIDER_UNAVAILABLE: writeUncertain,
};

function initialState() {
  return {
    papers: [],
    loaded: false,
    writesEnabled: false,
    loading: false,
    busy: false,
    editing: false,
    selectedId: '',
    draft: null,
    error: '',
    notice: '',
  };
}

function readFields(form) {
  const get = name => (typeof form?.get === 'function' ? form.get(name) : form?.[name]);
  const values = Object.fromEntries(
    fieldNames.map(name => {
      const value = get(name);
      const text =
        name === 'authors' && Array.isArray(value) ? value.join('\n') : String(value ?? '');
      return [
        name,
        (name === 'claim' || name === 'quote' ? text.replace(/\s+/gu, ' ') : text).trim(),
      ];
    }),
  );
  return {
    values,
    rightsApproved: [true, 'on', 'true'].includes(get('rightsApproved')),
    file: get('pdf'),
  };
}

function paperMetadata(values) {
  const authors = values.authors
    .split('\n')
    .map(author => author.trim())
    .filter(Boolean);
  const year = Number(values.year);
  const { title, journal, doi, url, topic, claim, quote } = values;
  const publicUrl = !url || /^https:\/\/[^\s/]+(?:[/?#][^\s]*)?$/i.test(url);
  const textValues = [title, ...authors, journal, doi, url, claim, quote];
  if (
    !title ||
    title.length > 240 ||
    !authors.length ||
    authors.length > 20 ||
    authors.some(author => author.length > 100) ||
    !Number.isInteger(year) ||
    year < 1000 ||
    year > new Date().getFullYear() + 1 ||
    !journal ||
    journal.length > 160 ||
    (!doi && !url) ||
    doi.length > 180 ||
    url.length > 500 ||
    !publicUrl ||
    !Object.hasOwn(RESEARCH_TOPICS, topic) ||
    !claim ||
    claim.length > 300 ||
    quote.normalize('NFKC').length < 12 ||
    quote.length > 400 ||
    textValues.some(text => /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text))
  )
    return null;
  return {
    title,
    authors,
    year,
    journal,
    ...(doi ? { doi } : {}),
    ...(url ? { url } : {}),
    topic,
    claim,
    quote,
  };
}

async function encodePdf(file) {
  if (
    !file ||
    typeof file.arrayBuffer !== 'function' ||
    !Number.isInteger(file.size) ||
    file.size < 16 ||
    file.size > maxPdfBytes
  )
    return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (
    bytes.length !== file.size ||
    !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(String.fromCharCode(...bytes.subarray(0, 12))) ||
    !/%%EOF[\x00\t\r\n\f ]*$/.test(String.fromCharCode(...bytes.subarray(-1024)))
  )
    return null;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
}

function validList(data) {
  return (
    typeof data?.writesEnabled === 'boolean' &&
    Array.isArray(data.papers) &&
    data.papers.every(
      paper =>
        typeof paper?.id === 'string' &&
        Number.isSafeInteger(paper.version) &&
        paper.version > 0 &&
        paperStates.has(paper.state) &&
        typeof paper.title === 'string' &&
        Array.isArray(paper.authors) &&
        paper.authors.every(author => typeof author === 'string') &&
        Number.isInteger(paper.year) &&
        typeof paper.journal === 'string' &&
        Object.hasOwn(RESEARCH_TOPICS, paper.topic) &&
        typeof paper.claim === 'string' &&
        typeof paper.quote === 'string' &&
        (paper.cleanupPending === undefined || typeof paper.cleanupPending === 'boolean'),
    )
  );
}

export function createResearchAdminController({
  getToken,
  onChange = () => {},
  onAccessDenied = () => {},
  fetchImpl = fetch,
}) {
  let state = initialState();
  let pending = null;
  const changed = () => onChange(state);

  function reportError(error) {
    state.error = error;
    changed();
  }

  async function run(bodyOrPrepare, { write = false, notice = '' } = {}) {
    if (state.loading || state.busy) return;
    const request = new AbortController();
    pending = request;
    state[write ? 'busy' : 'loading'] = true;
    state.error = '';
    state.notice = '';
    changed();
    let sent = false;
    try {
      const body = typeof bodyOrPrepare === 'function' ? await bodyOrPrepare() : bodyOrPrepare;
      if (pending !== request) return;
      if (!body) {
        state.error = '2 MB 이하의 PDF 파일을 선택해 주세요.';
        return;
      }
      let token;
      try {
        token = await getToken();
      } catch {
        if (pending === request) onAccessDenied();
        throw Error(unavailable);
      }
      if (pending !== request) return;
      if (!token) {
        state.error = errorMessages.AUTH_REQUIRED;
        onAccessDenied();
        return;
      }
      sent = true;
      const response = await fetchImpl(apiEndpoint('research-admin'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(40000)]),
      });
      const result = await response.json().catch(() => null);
      if (pending !== request) return;
      if (!response.ok || !validList(result)) {
        const code = result?.error?.code;
        if (response.status === 401 || response.status === 403) {
          state = { ...initialState(), [write ? 'busy' : 'loading']: true };
        }
        state.error = Object.hasOwn(errorMessages, code)
          ? errorMessages[code]
          : write
            ? writeUncertain
            : unavailable;
        if (response.status === 401 || response.status === 403) onAccessDenied();
        return;
      }
      state.papers = result.papers;
      state.writesEnabled = result.writesEnabled;
      state.loaded = true;
      state.editing = false;
      state.selectedId = '';
      state.draft = null;
      state.notice = notice;
    } catch {
      if (pending === request) state.error = write && sent ? writeUncertain : unavailable;
    } finally {
      if (pending === request) {
        pending = null;
        state.loading = false;
        state.busy = false;
        changed();
      }
    }
  }

  function updateStatus(action, id, version) {
    if (!state.writesEnabled || state.loading || state.busy) return;
    const paper = state.papers.find(item => item.id === id && item.version === version);
    const available =
      paper &&
      (action === 'withdraw'
        ? paper.state !== 'withdrawn'
        : paper.state === 'indexing' || paper.cleanupPending === true);
    if (!available) {
      reportError(errorMessages.VERSION_CONFLICT);
      return;
    }
    return run(
      { action, id, version },
      {
        write: true,
        notice:
          action === 'withdraw'
            ? '자료 철회 상태를 확인했습니다.'
            : '자료 처리 상태를 확인했습니다.',
      },
    );
  }

  return {
    get state() {
      return state;
    },
    load() {
      return run({ action: 'list' });
    },
    choose(id = '') {
      if (!state.writesEnabled || state.loading || state.busy) return;
      if (id && !state.papers.some(paper => paper.id === id && paper.state === 'active')) return;
      Object.assign(state, { editing: true, selectedId: id, draft: null, error: '', notice: '' });
      changed();
    },
    submit(form) {
      if (!state.writesEnabled || state.loading || state.busy || !state.editing) return;
      const selected = state.papers.find(paper => paper.id === state.selectedId);
      if (state.selectedId && !selected) {
        reportError(errorMessages.VERSION_CONFLICT);
        return;
      }
      const { values, rightsApproved, file } = readFields(form);
      state.draft = values;
      if (!rightsApproved) {
        reportError('파일의 업로드와 검색 활용 권한을 확인해 주세요.');
        return;
      }
      const paper = paperMetadata(values);
      if (!paper) {
        reportError('서지 정보, 근거가 되는 주장과 12자 이상 원문 인용을 확인해 주세요.');
        return;
      }
      const subject = selected
        ? { action: 'replace', id: selected.id, version: selected.version }
        : { action: 'register' };
      return run(
        async () => {
          const pdf = await encodePdf(file);
          return pdf ? { ...subject, rightsApproved: true, paper, pdf } : null;
        },
        {
          write: true,
          notice: selected
            ? '자료 교체 요청의 처리 상태를 확인했습니다.'
            : '자료 등록 요청의 처리 상태를 확인했습니다.',
        },
      );
    },
    withdraw(id, version) {
      return updateStatus('withdraw', id, version);
    },
    refresh(id, version) {
      return updateStatus('refresh', id, version);
    },
    reset() {
      pending?.abort();
      pending = null;
      state = initialState();
    },
  };
}
