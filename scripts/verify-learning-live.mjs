import { createServer as createHttpServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createMemoryWorksheetDependencies } from '../server/learning-worksheet-memory.mjs';
import {
  createLearningWorksheetHandler,
  createLearningWorksheetService,
} from '../server/learning-worksheet-core.mjs';
import {
  createLiveLearningResearchProvider,
  getLearningResearchConfiguration,
  LEARNING_SEARCH_QUERY,
} from '../server/learning-research-live.mjs';
import { createLearningGenerationProvider } from '../server/learning-generation-live.mjs';
import { createLearningAiPolicy } from '../server/learning-ai-policy.mjs';
import { sanitizeApiObservation } from '../server/api-observation.mjs';
import { aggregateApiCosts } from '../server/api-pricing.mjs';

export const LEARNING_LIVE_LIMITS = Object.freeze({
  searchCalls: 3,
  generationCalls: 10,
  totalCalls: 13,
  budgetUsd: 0.2,
  searchMicros: 8000,
  generationMicros: 16000,
});
const API = '/__learning/worksheets',
  STATUS = '/__learning/status',
  CLASS = 'synthetic-verification-class',
  TEACHER = 'synthetic-verification-teacher',
  STUDENT = 'synthetic-verification-student';
// Synthetic verification convention only: high-school years 1/2/3 map to grades 10/11/12.
// Production classes have no school-level field; their grade meaning must be reviewed separately.
const SUBJECT = '신재생에너지',
  GRADE = '10',
  MODEL = 'gpt-6-luna';
const fail = code => {
  throw Object.assign(Error(code), { code });
};
const scopeMatches = c => c.allowedSubjects.includes(SUBJECT) && c.allowedGrades.includes(GRADE);
export function learningVerificationPlan({ env = process.env } = {}) {
  const c = getLearningResearchConfiguration(env);
  const flags = {
    verificationApproved: env.LEARNING_LIVE_VERIFICATION_APPROVED === 'true',
    worksheetsEnabled: env.LEARNING_WORKSHEETS_ENABLED === 'true',
    researchEnabled: c.enabled,
    generationEnabled: env.LEARNING_GENERATION_ENABLED === 'true',
    // Set only after the free storage allowance was checked across the whole billing scope
    // (docs/LEARNING_REGISTRATION_20261207.md, docs/LEARNING_LIVE_VALIDATION_20261208.md).
    storageZeroCostConfirmed: env.LEARNING_STORAGE_ZERO_COST_CONFIRMED === 'true',
    approvedManifestConfigured: c.configured,
    approvedSourceAvailable: c.documents.length > 0,
    syntheticScopeApproved: c.criteria.some(scopeMatches),
    debugLoggingDisabled: !['DEBUG', 'NODE_DEBUG', 'PWDEBUG', 'OPENAI_LOG', 'NODE_OPTIONS'].some(
      k => env[k]?.trim(),
    ),
    publicSecretsAbsent: !Object.keys(env).some(k =>
      /^VITE_.*(?:OPENAI|PRIVATE_KEY|SECRET|SERVICE_ACCOUNT|APPROVED_DOCUMENTS|VECTOR_STORE_ID)/iu.test(
        k,
      ),
    ),
    localExecution: env.NETLIFY !== 'true' && env.VERCEL !== '1',
  };
  return {
    status: Object.values(flags).every(Boolean) ? 'ready-for-manual-live-verification' : 'held',
    mode: 'offline-plan',
    networkRequests: 0,
    actualApiAttempts: 0,
    requestedModel: MODEL,
    flags,
    approvedSources: c.documents.length,
    heldSources: c.heldSources.length,
    limits: LEARNING_LIVE_LIMITS,
    syntheticScope: { subject: SUBJECT, grade: GRADE },
    firebase: 'not used',
    automaticActions: ['synthetic source import', 'synthetic draft creation'],
    manualActions: [
      'search',
      'criterion review',
      'plan',
      'generate',
      'change review',
      'final approval',
      'PDF',
      'publish',
      'synthetic student view',
    ],
    productionChanges: 0,
  };
}
export function learningVerificationArguments(args = []) {
  if (!args.length || (args.length === 1 && args[0] === '--plan')) return { mode: 'plan' };
  if (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes('--serve') &&
    args.includes('--confirm-live')
  )
    return { mode: 'serve' };
  fail('LEARNING_LIVE_ARGUMENTS_INVALID');
}
export function createLearningVerificationFetch({
  env = process.env,
  fetchImpl = globalThis.fetch,
  budgetUsd = LEARNING_LIVE_LIMITS.budgetUsd,
} = {}) {
  const micros = Math.round(budgetUsd * 1000000);
  if (
    !Number.isSafeInteger(micros) ||
    micros < 8000 ||
    micros > 200000 ||
    typeof fetchImpl !== 'function'
  )
    fail('LEARNING_LIVE_BUDGET_INVALID');
  let searches = 0,
    generations = 0,
    reserved = 0;
  const state = () => ({
    searchAttempts: searches,
    generationAttempts: generations,
    totalAttempts: searches + generations,
    reservedUsd: reserved / 1000000,
    budgetUsd: micros / 1000000,
    automaticRetries: 0,
  });
  return {
    get state() {
      return state();
    },
    async fetch(url, options = {}) {
      if (learningVerificationPlan({ env }).status !== 'ready-for-manual-live-verification')
        fail('LEARNING_LIVE_NOT_APPROVED');
      if (
        String(url) !== 'https://api.openai.com/v1/responses' ||
        options.method !== 'POST' ||
        options.redirect !== 'error' ||
        typeof options.body !== 'string' ||
        !(options.signal instanceof AbortSignal) ||
        options.signal.aborted ||
        Buffer.byteLength(options.body, 'utf8') > 60000
      )
        fail('LEARNING_LIVE_REQUEST_REJECTED');
      let p;
      try {
        p = JSON.parse(options.body);
      } catch {
        fail('LEARNING_LIVE_REQUEST_REJECTED');
      }
      if (!p || p.model !== MODEL || p.store !== false || p.reasoning?.effort !== 'none')
        fail('LEARNING_LIVE_REQUEST_REJECTED');
      const auth = new Headers(options.headers);
      if (
        auth.get('authorization') !== 'Bearer ' + env.OPENAI_API_KEY.trim() ||
        auth.get('content-type') !== 'application/json'
      )
        fail('LEARNING_LIVE_REQUEST_REJECTED');
      const c = getLearningResearchConfiguration(env),
        search =
          Array.isArray(p.tools) && p.tools.length === 1 && p.tools[0]?.type === 'file_search';
      if (search) {
        const t = p.tools[0];
        if (
          p.input !== (c.searchQuery ?? LEARNING_SEARCH_QUERY) ||
          p.max_tool_calls !== 1 ||
          p.max_output_tokens !== 512 ||
          p.tool_choice?.type !== 'file_search' ||
          JSON.stringify(p.include) !== JSON.stringify(['file_search_call.results']) ||
          t.max_num_results !== 3 ||
          JSON.stringify(t.vector_store_ids) !== JSON.stringify([c.storeId]) ||
          t.filters?.type !== 'in' ||
          t.filters.key !== 'source_key' ||
          JSON.stringify(t.filters.value) !== JSON.stringify(c.documents.map(d => d.sourceKey)) ||
          Buffer.byteLength(options.body, 'utf8') > 4096
        )
          fail('LEARNING_LIVE_REQUEST_REJECTED');
      } else if (
        Object.hasOwn(p, 'tools') ||
        Object.hasOwn(p, 'max_tool_calls') ||
        p.max_output_tokens !== 2000 ||
        p.text?.format?.type !== 'json_schema' ||
        p.text.format.name !== 'mind_color_learning_support' ||
        p.text.format.strict !== true ||
        !Array.isArray(p.input) ||
        p.input.length !== 1 ||
        p.input[0]?.role !== 'user'
      )
        fail('LEARNING_LIVE_REQUEST_REJECTED');
      const cost = search ? 8000 : 16000;
      if (
        (search && searches >= LEARNING_LIVE_LIMITS.searchCalls) ||
        (!search && generations >= LEARNING_LIVE_LIMITS.generationCalls) ||
        searches + generations >= LEARNING_LIVE_LIMITS.totalCalls ||
        reserved + cost > micros
      )
        fail('LEARNING_LIVE_CALL_LIMIT');
      // An uncertain transport still consumes the attempt and budget. Never retry.
      if (search) searches++;
      else generations++;
      reserved += cost;
      return fetchImpl('https://api.openai.com/v1/responses', options);
    },
  };
}
export function learningVerificationChildEnvironment(env = process.env) {
  const allowed = new Set([
    'PATH',
    'PATHEXT',
    'SYSTEMROOT',
    'WINDIR',
    'COMSPEC',
    'TEMP',
    'TMP',
    'SYSTEMDRIVE',
  ]);
  const child = Object.fromEntries(
    Object.entries(env).filter(([k, v]) => allowed.has(k.toUpperCase()) && typeof v === 'string'),
  );
  for (const key of [
    'API_KEY',
    'AUTH_DOMAIN',
    'PROJECT_ID',
    'STORAGE_BUCKET',
    'MESSAGING_SENDER_ID',
    'APP_ID',
  ])
    child['VITE_FIREBASE_' + key] = '';
  return {
    ...child,
    NO_UPDATE_NOTIFIER: '1',
    DEBUG: '',
    NODE_DEBUG: '',
    PWDEBUG: '',
    OPENAI_LOG: '',
  };
}
function syntheticBase(asset) {
  return {
    title: '가상 신재생에너지 학습지 — 태양광 발전',
    subject: SUBJECT,
    unit: '태양광 발전의 전력과 전기에너지',
    fixed: {
      topic: '태양광 발전의 전력·전기에너지 계산 및 조건 설명',
      learningObjectives:
        '전압과 전류로 전력을 구하고, 일정 출력 조건에서 발전 시간에 따른 전기에너지를 계산하여 조건과 단위를 설명한다.',
      achievementStandards:
        '검증용 교사 작성 기준: P=VI와 E=Pt를 적용하고 실제 발전량이 일사량 등 조건에 따라 달라짐을 설명한다.',
      coreContent: 'P=VI, E=Pt, W·Wh·kWh와 출력 일정 가정',
      requiredTasks:
        '문항1의 전력과 전기에너지를 계산하고 단위·출력 일정 가정·실제 발전량 영향 요인을 설명한다.',
      assessmentCriteria:
        '교사용 정답 및 채점: 전력 120W(3점), 전기에너지 360Wh=0.36kWh(4점), 일정 출력 가정과 일사량·온도 등 영향 요인 설명(3점). 학생 배포에서 제외한다.',
      points: '10',
      achievementLevel: '동일한 계산·설명 과제를 수행하고 계산 과정·단위·가정을 함께 설명한다.',
    },
    studentAssessment:
      '전력 계산 3점, 전기에너지와 단위 변환 4점, 가정과 영향 요인 설명 3점. 풀이 과정과 단위를 함께 적으세요.',
    items: [
      {
        id: 'Q1',
        prompt:
          '가상의 태양광 모듈이 전압 20V, 전류 6A로 3시간 동안 일정하게 출력한다고 가정합니다. 전력을 W로, 전기에너지를 Wh와 kWh로 구하고 계산 과정·단위를 쓰세요. 출력 일정 가정과 실제 발전량이 달라질 수 있는 영향 요인 한 가지를 설명하세요.',
        points: 10,
        answerLines: 8,
        blocks: [],
      },
    ],
    editable: ['instruction', 'explanation', 'example', 'introduction', 'hint', 'preparation'],
    source: { assetId: asset.id, sha256: asset.sha256, extractionConfirmed: true },
  };
}
export async function createLearningVerificationRuntime({
  env = process.env,
  fetchImpl = globalThis.fetch,
  renderPdf,
} = {}) {
  if (learningVerificationPlan({ env }).status !== 'ready-for-manual-live-verification')
    fail('LEARNING_LIVE_NOT_APPROVED');
  const guard = createLearningVerificationFetch({ env, fetchImpl }),
    research = createLiveLearningResearchProvider({ env, fetchImpl: guard.fetch }),
    generation = createLearningGenerationProvider({ env, fetchImpl: guard.fetch });
  const provider = {
    mode: 'live',
    trustedLive: true,
    get canSearch() {
      return research.canSearch;
    },
    search: options => research.search(options),
    generate: (input, options) => generation.generate(input, options),
    validateEvidence: (e, c) => research.validateEvidence(e, c),
  };
  const deps = createMemoryWorksheetDependencies({
    identities: {
      teacher: { uid: TEACHER, role: 'teacher' },
      student: { uid: STUDENT, role: 'student' },
    },
    classes: {
      [CLASS]: {
        status: 'active',
        grade: GRADE,
        consentEpoch: 0,
        forbiddenPersonalValues: [TEACHER, STUDENT],
      },
    },
    members: {
      [CLASS]: {
        [TEACHER]: { role: 'teacher', status: 'active' },
        [STUDENT]: { role: 'student', status: 'active' },
      },
    },
    provider,
    mockProviderAllowed: false,
    liveProviderAllowed: true,
    aiPolicy: createLearningAiPolicy({
      ...env,
      CHAT_SESSION_SECRET: randomBytes(32).toString('base64url'),
      LEARNING_DAILY_BUDGET_USD: '0.20',
    }),
    renderPdf:
      renderPdf ??
      (async value => (await import('../server/worksheet-pdf.mjs')).renderWorksheetPdf(value)),
  });
  const service = createLearningWorksheetService(deps),
    who = { uid: TEACHER, role: 'teacher' },
    run = (action, value = {}) =>
      service.execute({ action, classId: CLASS, requestId: randomUUID(), ...value }, who);
  const { asset } = await run('import', {
    kind: 'text',
    name: 'synthetic-original.txt',
    text: '가상 신재생에너지 문제: 태양광 모듈이 전압 20V, 전류 6A로 3시간 동안 일정하게 출력한다고 가정합니다. 전력을 W로, 전기에너지를 Wh와 kWh로 구하고 계산 과정·단위·출력 일정 가정·실제 발전량 영향 요인 한 가지를 설명하세요.',
  });
  const { worksheet } = await run('create', {
    studentId: STUDENT,
    base: syntheticBase(asset),
    support: {
      teacherNeeds:
        '필수 과제와 학습 수준을 유지하고, 계산값이나 정답을 주지 않은 채 주어진 값·구할 양·단위를 구분하여 단계별로 시작하도록 안내한다.',
      learningLevel: '',
      preferences: ['단계별 설명'],
      useEmotion: false,
    },
  });
  const handler = createLearningWorksheetHandler(deps),
    observations = [],
    seen = new Set(),
    progress = {
      approved: false,
      published: false,
      pdfResponseServed: false,
      studentViewServed: false,
      studentPrivateFieldsAbsent: null,
      approvedHash: null,
      pdfHash: null,
    };
  const summary = () => ({
    schemaVersion: 1,
    mode: 'synthetic-memory-live-verification',
    firebase: 'not used',
    productionChanges: 0,
    registrationRequests: 0,
    automaticRetries: 0,
    budget: guard.state,
    observations: structuredClone(observations),
    cost: aggregateApiCosts(observations.map(v => v.cost)),
    progress: { ...progress },
    humanReview: 'required; serving a PDF does not prove the file was downloaded or opened',
    rawInputsSaved: false,
  });
  return {
    deps,
    guard,
    initialWorksheetId: worksheet.id,
    summary,
    async handler(request) {
      let input;
      try {
        input = await request.clone().json();
      } catch {}
      const response = await handler(request);
      if (response.headers.get('content-type')?.startsWith('application/json')) {
        const data = await response.clone().json();
        if (data.observation && !seen.has(input?.requestId)) {
          const safe = sanitizeApiObservation(data.observation, { httpStatus: response.status });
          if (safe) {
            observations.push(safe);
            seen.add(input?.requestId);
          }
        }
        if (response.ok && input?.action === 'approve') {
          progress.approved = true;
          progress.approvedHash = data.publicVersion?.hash ?? null;
        }
        if (response.ok && input?.action === 'publish') progress.published = true;
        if (response.ok && input?.action === 'student-detail') {
          progress.studentViewServed = true;
          progress.studentPrivateFieldsAbsent =
            Boolean(data.publicVersion) &&
            !JSON.stringify(data.publicVersion).includes('assessmentCriteria');
        }
      } else if (
        response.ok &&
        response.headers.get('content-type')?.startsWith('application/pdf')
      ) {
        progress.pdfResponseServed = true;
        progress.pdfHash = response.headers.get('x-worksheet-hash');
      }
      return response;
    },
  };
}
export function learningVerificationWrapper() {
  return {
    html: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>가상 계정 실제 학습 RAG 검증</title><body><div id="app"></div><script type="module" src="/__learning-wrapper.js"></script></body></html>',
    module:
      "import {createLearningWorksheetController} from '/src/learning-worksheets.js';\nimport {renderLearningWorksheets} from '/src/views/learning-worksheets.js';\nimport {escapeHtml as esc} from '/src/ui.js';\nimport '/src/style.css';\nimport '/src/ui-preview.css';\nlet role='teacher';\nconst app=document.querySelector('#app');\nconst controller=createLearningWorksheetController({endpoint:'/__learning/worksheets',getToken:async()=>role,onChange:render});\nfunction render(){\n app.className='ui-preview';app.style.cssText='max-width:1200px;margin:auto;padding:24px';\n app.innerHTML='<section class=\"panel\"><h1>가상 계정으로 실제 AI 연결 검증</h1><p class=\"access-note\">실제 OpenAI 호출은 추가 생성 최대 10회, 이전 사용량 포함 $0.20 이내입니다. 기존 검색 근거를 재사용합니다. 최초 성공 후 추가 호출하지 않습니다. 운영 Firebase와 연결하지 않습니다. 가상 입력만 사용하세요. 검색·생성·기준/최종 승인·PDF·학생 배포는 아래 기존 버튼을 직접 누를 때만 실행합니다.</p><div class=\"worksheet-actions\"><button type=\"button\" data-verifier-role=\"teacher\" class=\"button secondary\">가상 교사</button><button type=\"button\" data-verifier-role=\"student\" class=\"button secondary\">가상 학생</button><button type=\"button\" id=\"verifier-summary\" class=\"button secondary\">안전한 검증 요약 다운로드</button></div><p>현재 가상 역할: '+esc(role==='teacher'?'교사':'학생')+'</p><p>가상 교사는 등록된 가상 학습지를 열어 논문을 검색하고 기준을 개별 검토한 뒤 변경 계획을 저장하세요. 자동 재시도는 하지 않습니다. PDF만 내려받아도 되며 학생 화면은 교사가 배포한 뒤 확인할 수 있습니다.</p></section><main id=\"main-content\">'+renderLearningWorksheets(controller.state)+'</main>';\n}\nfunction context(){controller.context({role,classId:'synthetic-verification-class',students:role==='teacher'?[{id:'synthetic-verification-student',name:'가상 학생'}]:[],sources:[]});controller.setActive(true,'worksheets');render();controller.ensureLoaded();}\ndocument.addEventListener('input',event=>controller.input(event));\ndocument.addEventListener('change',event=>void controller.change(event));\ndocument.addEventListener('submit',event=>{event.preventDefault();void controller.submit(event.target);});\ndocument.addEventListener('click',async event=>{\n const button=event.target.closest('button');if(!button)return;\n if(button.dataset.verifierRole){role=button.dataset.verifierRole;context();return;}\n if(button.id==='verifier-summary'){\n  const response=await fetch('/__learning/status',{headers:{Accept:'application/json'}});if(!response.ok)return;\n  const value=await response.json(),url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='learning-live-safe-summary.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;\n }\n if(button.dataset.action)await controller.click(button.dataset.action,button);\n});\nwindow.addEventListener('pagehide',()=>controller.reset());context();\n",
  };
}
const STATIC = new Set([
  '/src/learning-worksheets.js',
  '/src/views/learning-worksheets.js',
  '/src/ui.js',
  '/src/api.js',
  '/src/style.css',
  '/src/ui-preview.css',
  '/@vite/client',
  '/@vite/env',
  '/node_modules/vite/dist/client/env.mjs',
  '/node_modules/vite/dist/client/client.mjs',
]);
export function learningVerificationPathAllowed(pathname) {
  return (
    STATIC.has(pathname) ||
    pathname === '/' ||
    pathname === '/__learning-wrapper.js' ||
    pathname === API ||
    pathname === STATUS
  );
}
const loopback = address =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
export function learningVerificationHttpListener({ runtime, getOrigin }) {
  return async (req, res) => {
    const send = (status, data) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store, private');
      res.end(JSON.stringify(data));
    };
    const controller = new AbortController(),
      close = () => {
        if (!res.writableEnded) controller.abort();
      };
    res.on('close', close);
    try {
      const origin = getOrigin(),
        url = new URL(req.url, 'http://127.0.0.1');
      if (
        !origin ||
        !loopback(req.socket.remoteAddress) ||
        req.headers.host !== new URL(origin).host ||
        ![API, STATUS].includes(url.pathname) ||
        url.search
      )
        return send(403, { code: 'ACCESS_DENIED' });
      if (url.pathname === STATUS) {
        if (req.method !== 'GET') return send(405, { code: 'INVALID_REQUEST' });
        return send(200, runtime.summary());
      }
      if (
        req.method !== 'POST' ||
        req.headers.origin !== origin ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        return send(403, { code: 'ACCESS_DENIED' });
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 600000) return send(413, { code: 'REQUEST_TOO_LARGE' });
        chunks.push(chunk);
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers))
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      const response = await runtime.handler(
        new Request(origin + API, {
          method: 'POST',
          headers,
          body: Buffer.concat(chunks),
          signal: controller.signal,
        }),
      );
      if (controller.signal.aborted) return;
      res.statusCode = response.status;
      for (const [key, value] of response.headers) res.setHeader(key, value);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.writableEnded) send(503, { code: 'LEARNING_VERIFIER_UNAVAILABLE' });
    } finally {
      res.removeListener('close', close);
    }
  };
}
async function viteChild(apiPort) {
  if (!process.send || !/^\d{1,5}$/.test(apiPort) || Number(apiPort) < 1 || Number(apiPort) > 65535)
    fail('LEARNING_LIVE_CHILD_INVALID');
  const { createServer } = await import('vite'),
    wrapper = learningVerificationWrapper();
  const vite = await createServer({
    configFile: false,
    envFile: false,
    envDir: false,
    envPrefix: [],
    root: process.cwd(),
    logLevel: 'silent',
    clearScreen: false,
    define: { 'import.meta.env.VITE_API_PROVIDER': JSON.stringify('netlify') },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: true,
      hmr: false,
      allowedHosts: ['127.0.0.1'],
      fs: {
        strict: true,
        allow: [process.cwd()],
        deny: [
          '**/.env',
          '**/.env.*',
          '**/.git/**',
          '**/.tools/**',
          '**/server/**',
          '**/scripts/**',
          '**/tests/**',
          '**/*.{json,pem,key,crt}',
        ],
      },
      proxy: { '/__learning/': { target: 'http://127.0.0.1:' + apiPort, changeOrigin: false } },
    },
    plugins: [
      {
        name: 'synthetic-live-wrapper-only',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            let pathname;
            try {
              pathname = new URL(req.url, 'http://127.0.0.1').pathname;
            } catch {
              res.statusCode = 404;
              return res.end();
            }
            if (!loopback(req.socket.remoteAddress) || !learningVerificationPathAllowed(pathname)) {
              res.statusCode = 404;
              return res.end();
            }
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Referrer-Policy', 'same-origin');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader(
              'Content-Security-Policy',
              "default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'",
            );
            if (pathname === '/') {
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              return res.end(wrapper.html);
            }
            if (pathname === '/__learning-wrapper.js') {
              res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
              return res.end(wrapper.module);
            }
            next();
          });
        },
      },
    ],
  });
  await vite.listen();
  process.send({ type: 'ready', port: vite.httpServer.address().port });
  const stop = () => void vite.close().finally(() => process.exit(0));
  process.on('message', message => {
    if (message?.type === 'shutdown') stop();
  });
  process.on('disconnect', stop);
}
export async function serveLearningVerification({
  env = process.env,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  httpServerFactory = createHttpServer,
  write = message => process.stdout.write(message),
} = {}) {
  const runtime = await createLearningVerificationRuntime({ env, fetchImpl });
  let origin = '',
    child,
    stopped = false;
  const server = httpServerFactory(
    learningVerificationHttpListener({ runtime, getOrigin: () => origin }),
  );
  await new Promise((ready, reject) => {
    server.once('error', () =>
      reject(
        Object.assign(Error('LEARNING_LIVE_SERVER_FAILED'), {
          code: 'LEARNING_LIVE_SERVER_FAILED',
        }),
      ),
    );
    server.listen(0, '127.0.0.1', ready);
  });
  const close = async () => {
    if (stopped) return;
    stopped = true;
    try {
      child?.send?.({ type: 'shutdown' });
    } catch {}
    await new Promise(done => {
      server.close(() => done());
      server.closeAllConnections?.();
    });
    if (child && child.exitCode === null) {
      const timer = setTimeout(() => child.kill(), 1500);
      timer.unref?.();
      child.once('exit', () => clearTimeout(timer));
    }
  };
  try {
    child = spawnImpl(
      process.execPath,
      [fileURLToPath(import.meta.url), '--vite-child', String(server.address().port)],
      {
        cwd: process.cwd(),
        env: learningVerificationChildEnvironment(env),
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      },
    );
    const ready = await new Promise((done, reject) => {
      const timer = setTimeout(() => bad(), 20000);
      const bad = () => {
        clearTimeout(timer);
        reject(
          Object.assign(Error('LEARNING_LIVE_UI_FAILED'), { code: 'LEARNING_LIVE_UI_FAILED' }),
        );
      };
      child.once('error', bad);
      child.once('exit', bad);
      child.on('message', message => {
        if (
          message?.type === 'ready' &&
          Number.isInteger(message.port) &&
          message.port > 0 &&
          message.port <= 65535
        ) {
          clearTimeout(timer);
          done(message.port);
        } else if (message?.type === 'failed') bad();
      });
    });
    origin = 'http://127.0.0.1:' + ready;
    write(
      'SYNTHETIC LIVE CHECK: ' +
        origin +
        '/ — generation <=10 additional, cumulative budget $0.20; Ctrl+C stops memory session.\n',
    );
    return { close, runtime, origin, child };
  } catch (error) {
    await close();
    throw error;
  }
}
async function main(args) {
  if (args[0] === '--vite-child') {
    try {
      await viteChild(args[1]);
    } catch {
      process.send?.({ type: 'failed' });
      process.exitCode = 1;
    }
    return;
  }
  const options = learningVerificationArguments(args);
  if (options.mode === 'plan') {
    process.stdout.write(JSON.stringify(learningVerificationPlan(), null, 2) + '\n');
    return;
  }
  const session = await serveLearningVerification(),
    stop = () =>
      void session.close().finally(() => {
        process.exitCode = 0;
      });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(
      (typeof error?.code === 'string' && /^LEARNING_[A-Z_]+$/.test(error.code)
        ? error.code
        : 'LEARNING_LIVE_FAILED') + '\n',
    );
    process.exitCode = 1;
  });
