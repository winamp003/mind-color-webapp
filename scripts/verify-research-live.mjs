import {
  RESEARCH_SOURCES,
  matchesApprovedPaper,
  readResearchApprovals,
} from '../server/research-sources.mjs';

const model = 'gpt-6-luna';
const project = 'mind-color-webapp';
const storeSuffix = '8fa05e';
const origin = 'http://localhost:8888';
const providerUrl = 'https://api.openai.com/v1/responses';
const serviceTiers = new Set(['auto', 'default', 'flex', 'scale', 'priority', 'fast', 'ultrafast']);
const localIdentity = 'research-live-check-only';
const targets = [
  {
    topic: 'self-understanding',
    source: RESEARCH_SOURCES.find(item => item.id === 'colour-emotion'),
  },
  { topic: 'expression', source: RESEARCH_SOURCES.find(item => item.id === 'emotion-naming') },
];
const reappraisalQuote = 'emotion naming impeded emotion regulation via reappraisal.';
const acceptanceExcerpt = 'emotion naming also impeded regulation via mindful acceptance';

function readConfiguration(env) {
  const storeId = env.VECTOR_STORE_ID?.trim();
  let approvals = null;
  try {
    approvals = readResearchApprovals(env);
  } catch {}
  return {
    storeId,
    approvals,
    checks: {
      projectMatches:
        env.FIREBASE_PROJECT_ID?.trim() === project &&
        ['VITE_FIREBASE_PROJECT_ID', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT'].every(
          name => !env[name]?.trim() || env[name].trim() === project,
        ),
      storeMatches:
        /^vs_[A-Za-z0-9_-]{1,125}$/.test(storeId || '') && storeId.endsWith(storeSuffix),
      modelMatches: (env.OPENAI_MODEL?.trim() || model) === model,
      approvalsPresent: Boolean(
        approvals && targets.every(({ source }) => Object.hasOwn(approvals, source.id)),
      ),
      keyPresent: Boolean(env.OPENAI_API_KEY?.trim()),
      cloudConfiguration:
        !env.FIREBASE_AUTH_EMULATOR_HOST &&
        !env.FIRESTORE_EMULATOR_HOST &&
        env.VITE_FIREBASE_USE_EMULATORS !== 'true',
    },
  };
}

function matchesRevision(row, source, approval) {
  return (
    row?.id === source.id &&
    matchesApprovedPaper(row) &&
    row.sha256 === approval?.sha256 &&
    row.sourceVersion === approval.version &&
    row.edition === source.edition &&
    row.edition === approval.edition &&
    /^file-[A-Za-z0-9_-]{1,150}$/.test(row.fileId || '') &&
    /^[A-Za-z0-9_:-]{1,128}$/.test(row.sourceKey || '')
  );
}

function matchesCard(card, source, approval) {
  if (
    card?.doi !== source.paper.doi ||
    card.title !== source.paper.title ||
    card.year !== source.paper.year ||
    card.journal !== source.paper.journal ||
    card.url !== source.paper.url ||
    JSON.stringify(card.authors) !== JSON.stringify(source.paper.authors) ||
    card.sourceVersion !== approval.version ||
    card.edition !== source.edition ||
    card.licenceUrl !== source.licenceUrl ||
    card.scopeNote !== source.scopeNote ||
    (card.additionalEvidence !== undefined && !Array.isArray(card.additionalEvidence)) ||
    ['id', 'uid', 'fileId', 'sourceKey', 'sha256'].some(key => Object.hasOwn(card, key))
  )
    return false;

  const approvedPairs = [
    ...[source.paper.quote, ...source.alternateQuotes].map(quote => ({
      quote,
      claim: source.paper.claim,
    })),
    ...source.additionalEvidence,
  ];
  return [card, ...(card.additionalEvidence ?? [])].every(
    evidence =>
      evidence &&
      approvedPairs.some(pair => pair.claim === evidence.claim && pair.quote === evidence.quote),
  );
}

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function responseMetrics(value) {
  const inputTokens = tokenCount(value?.usage?.input_tokens);
  const cachedInputTokens = tokenCount(value?.usage?.input_tokens_details?.cached_tokens);
  const calls = Array.isArray(value?.output)
    ? value.output.filter(item => item?.type === 'file_search_call')
    : null;
  const toolResultCount = calls?.every(call => Array.isArray(call.results))
    ? calls.reduce((count, call) => count + call.results.length, 0)
    : null;
  return {
    providerModel:
      typeof value?.model === 'string' && /^gpt-6-luna(?:-\d{4}-\d{2}-\d{2})?$/.test(value.model)
        ? value.model
        : null,
    serviceTier: serviceTiers.has(value?.service_tier) ? value.service_tier : null,
    toolCallCount: calls?.length ?? null,
    toolResultCount,
    usage: {
      inputTokens,
      cachedInputTokens:
        inputTokens !== null && cachedInputTokens !== null && cachedInputTokens <= inputTokens
          ? cachedInputTokens
          : null,
      outputTokens: tokenCount(value?.usage?.output_tokens),
      totalTokens: tokenCount(value?.usage?.total_tokens),
    },
  };
}

function auditedFetch({ searchTerm, storeId, sourceKey, observation, budget }) {
  return async (url, init) => {
    let body;
    try {
      body = JSON.parse(init?.body);
    } catch {}
    const tool = body?.tools?.[0];
    if (
      !body ||
      !tool ||
      typeof searchTerm !== 'string' ||
      String(url) !== providerUrl ||
      init.method !== 'POST' ||
      init.redirect !== 'error' ||
      observation.providerAttempted ||
      budget.attempts >= 2 ||
      body.model !== model ||
      body.store !== false ||
      body.input !== searchTerm ||
      body.max_tool_calls !== 1 ||
      body.max_output_tokens !== 80 ||
      body.tools.length !== 1 ||
      tool.type !== 'file_search' ||
      tool.max_num_results !== 3 ||
      tool.vector_store_ids?.length !== 1 ||
      tool.vector_store_ids[0] !== storeId ||
      tool.filters?.type !== 'in' ||
      tool.filters.key !== 'source_key' ||
      tool.filters.value?.length !== 1 ||
      tool.filters.value[0] !== sourceKey ||
      body.tool_choice?.type !== 'file_search' ||
      body.include?.length !== 1 ||
      body.include[0] !== 'file_search_call.results'
    ) {
      observation.outboundGuardRejected = true;
      throw new Error('RESEARCH_REQUEST_REJECTED');
    }
    observation.providerAttempted = true;
    budget.attempts++;
    const start = performance.now();
    try {
      const response = await fetch(url, init);
      observation.providerHttpStatus = response.status;
      Object.assign(
        observation,
        responseMetrics(
          await response
            .clone()
            .json()
            .catch(() => null),
        ),
      );
      return response;
    } finally {
      observation.durationMs = Math.round(performance.now() - start);
    }
  };
}

async function offlinePlan(env, pdfDirectory) {
  const { checks } = readConfiguration(env);
  let files = 'not-checked';
  if (pdfDirectory !== undefined) {
    const { runResearchRegistration } = await import('./register-research-papers.mjs');
    const result = await runResearchRegistration(['--plan', '--pdf-dir', pdfDirectory], { env });
    files = ['ready-for-store', 'ready-for-review'].includes(result.status)
      ? 'verified'
      : 'not-verified';
  }
  return {
    status: 'offline-plan',
    plannedTopics: targets.map(({ topic }) => topic),
    requestedModel: model,
    checks,
    files,
    providerCalls: 0,
    firebaseReadsPerformed: false,
  };
}

async function live(env) {
  const { checks, storeId, approvals } = readConfiguration(env);
  const result = {
    status: 'not-completed',
    mode: 'live',
    requestedModel: model,
    checks,
    searches: [],
    authentication: 'synthetic-in-process',
    databaseWritesPerformed: false,
  };
  const budget = { attempts: 0 };
  if (Object.values(checks).some(value => !value))
    return { ...result, code: 'CONFIGURATION_MISMATCH', providerCalls: 0 };

  const { createResearchSearchHandler, RESEARCH_SEARCH_TERMS } =
    await import('../server/research-search.mjs');
  const { firebaseResearchCatalog } = await import('../server/research-catalog.mjs');
  const { getApps, deleteApp } = await import('firebase-admin/app');
  const catalog = firebaseResearchCatalog();
  try {
    const rows = await catalog.listActive(storeId);
    const revisions = targets.map(({ source }) =>
      rows.filter(row => matchesRevision(row, source, approvals[source.id])),
    );
    if (
      revisions.some(matches => matches.length !== 1) ||
      new Set(revisions.flat().map(row => row.fileId)).size !== targets.length ||
      new Set(revisions.flat().map(row => row.sourceKey)).size !== targets.length
    ) {
      return { ...result, code: 'APPROVED_CATALOG_NOT_READY', providerCalls: 0 };
    }

    for (const [index, { topic, source }] of targets.entries()) {
      const observation = { topic, providerAttempted: false, outboundGuardRejected: false };
      result.searches.push(observation);
      const handler = createResearchSearchHandler({
        verifyToken: async fixture => {
          if (fixture !== localIdentity) throw new Error('UNEXPECTED_LOCAL_IDENTITY');
          return { uid: localIdentity, role: 'student' };
        },
        consumeQuota: async uid => {
          if (uid !== localIdentity) throw new Error('UNEXPECTED_LOCAL_IDENTITY');
        },
        catalog,
        env: { ...env, RESEARCH_API_ENABLED: 'true' },
        fetchImpl: auditedFetch({
          searchTerm: RESEARCH_SEARCH_TERMS[topic],
          storeId,
          sourceKey: revisions[index][0].sourceKey,
          observation,
          budget,
        }),
      });

      const response = await handler(
        new Request(origin + '/.netlify/functions/research-search', {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + localIdentity,
          },
          body: JSON.stringify({ topic, consent: true }),
        }),
      );
      const data = await response.json().catch(() => null);
      observation.handlerHttpStatus = response.status;
      observation.handlerResult = ['ok', 'no-evidence'].includes(data?.status)
        ? data.status
        : 'error';
      observation.evidenceReviewNeeded = data?.verification === 'review-needed';

      const cards = Array.isArray(data?.sources) ? data.sources : [];
      const card = cards.find(candidate => matchesCard(candidate, source, approvals[source.id]));
      observation.approvedCardMatched = Boolean(response.ok && data?.status === 'ok' && card);
      if (topic === 'expression') {
        const excerpts = card
          ? [card, ...(Array.isArray(card.additionalEvidence) ? card.additionalEvidence : [])]
          : [];
        observation.adultScopeMatched = Boolean(
          card?.scopeNote.includes('성인') && card.scopeNote.includes('청소년'),
        );
        observation.reappraisalMatched = excerpts.some(
          evidence => evidence?.quote === reappraisalQuote,
        );
        observation.acceptanceMatched = excerpts.some(
          evidence => evidence?.quote === acceptanceExcerpt,
        );
      }
    }

    const [colour, naming] = result.searches;
    const validTools = result.searches.every(
      search =>
        search.providerHttpStatus === 200 &&
        search.toolCallCount === 1 &&
        Number.isSafeInteger(search.toolResultCount) &&
        search.toolResultCount > 0 &&
        search.toolResultCount <= 3,
    );
    if (
      budget.attempts === 2 &&
      validTools &&
      colour.approvedCardMatched &&
      naming.approvedCardMatched &&
      naming.adultScopeMatched &&
      naming.reappraisalMatched
    )
      result.status = 'verified';
    else result.code = 'SEARCH_OR_EVIDENCE_NOT_VERIFIED';
    return { ...result, providerCalls: budget.attempts };
  } catch {
    return { ...result, code: 'RESEARCH_VERIFICATION_UNAVAILABLE', providerCalls: budget.attempts };
  } finally {
    const app = getApps().find(item => item.name === 'mind-color-functions');
    if (app) await deleteApp(app).catch(() => {});
  }
}

async function run(args) {
  if (
    args[0] === '--plan' &&
    (args.length === 1 ||
      (args.length === 3 && args[1] === '--pdf-dir' && args[2] && !args[2].startsWith('--')))
  ) {
    return offlinePlan(process.env, args[2]);
  }
  if (args.length === 2 && args[0] === '--live' && args[1] === '--confirm-two-searches') {
    return live(process.env);
  }
  return { status: 'not-executed', code: 'EXPLICIT_MODE_REQUIRED', providerCalls: 0 };
}

const report = await run(process.argv.slice(2)).catch(() => ({
  status: 'not-executed',
  code: 'RESEARCH_VERIFICATION_UNAVAILABLE',
}));
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
if (!['offline-plan', 'verified'].includes(report.status) || report.files === 'not-verified')
  process.exitCode = 1;
