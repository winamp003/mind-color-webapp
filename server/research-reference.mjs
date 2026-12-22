// Stage 6: a short-lived, account-bound reference that lets the chat server use the research
// claims that the research-search server has just verified for this student. The reference
// carries only the topic and approved source ids: the chat server reads each claim from the
// approved source definitions, never from the browser, and never searches again.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { RESEARCH_SOURCES, getResearchSource } from './research-sources.mjs';
import { RESEARCH_TOPICS } from '../src/research-topics.js';
import { ChatError } from './server-errors.mjs';

export const RESEARCH_REFERENCE_TTL_MS = 10 * 60_000;
const MAX_SOURCES = 3;
const sourcesById = new Map(RESEARCH_SOURCES.map(source => [source.id, source]));
const keyFor = secret =>
  createHash('sha256').update('mind-color-research-reference:v1\0').update(secret).digest();
const usableSecret = secret => typeof secret === 'string' && Buffer.byteLength(secret) >= 32;
const mac = (secret, uid, payload) =>
  createHmac('sha256', keyFor(secret))
    .update(`mind-color-research-reference:v1:${uid}\0${payload}`)
    .digest();

// Only sources that the search server verified against a retrieved excerpt reach this point;
// a source without its approved revision (sourceVersion) is never referenced.
export function issueResearchReference({ uid, topic, sources, secret, now = Date.now() }) {
  if (
    !usableSecret(secret) ||
    typeof uid !== 'string' ||
    !uid ||
    !Object.hasOwn(RESEARCH_TOPICS, topic)
  )
    return null;
  const ids = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    const definition = getResearchSource(source?.doi);
    if (
      definition &&
      definition.paper.topic === topic &&
      typeof source.sourceVersion === 'string' &&
      source.claim === definition.paper.claim &&
      !ids.includes(definition.id)
    )
      ids.push(definition.id);
  }
  if (!ids.length) return null;
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      topic,
      sources: ids.slice(0, MAX_SOURCES),
      exp: now + RESEARCH_REFERENCE_TTL_MS,
    }),
  ).toString('base64url');
  return {
    reference: `r1.${payload}.${mac(secret, uid, payload).toString('base64url')}`,
    expiresAt: now + RESEARCH_REFERENCE_TTL_MS,
  };
}

export function openResearchReference(token, uid, secret, now = Date.now()) {
  try {
    if (!usableSecret(secret) || typeof token !== 'string' || token.length > 1000) throw Error();
    const parts = token.split('.');
    if (
      parts.length !== 3 ||
      parts[0] !== 'r1' ||
      parts.slice(1).some(v => !/^[A-Za-z0-9_-]+$/.test(v))
    )
      throw Error();
    const expected = mac(secret, uid, parts[1]),
      given = Buffer.from(parts[2], 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw Error();
    const value = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (
      !value ||
      value.v !== 1 ||
      Object.keys(value).length !== 4 ||
      !Object.hasOwn(RESEARCH_TOPICS, value.topic) ||
      !Number.isSafeInteger(value.exp) ||
      value.exp <= now ||
      value.exp > now + RESEARCH_REFERENCE_TTL_MS + 60_000 ||
      !Array.isArray(value.sources) ||
      !value.sources.length ||
      value.sources.length > MAX_SOURCES ||
      new Set(value.sources).size !== value.sources.length ||
      value.sources.some(id => sourcesById.get(id)?.paper.topic !== value.topic)
    )
      throw Error();
    return { topic: value.topic, sources: [...value.sources] };
  } catch {
    throw new ChatError(400, 'RESEARCH_REFERENCE_EXPIRED');
  }
}

// The chat session keeps only { topic, sources }; validate it when a continuation is opened.
export function isResearchState(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    Object.keys(value).length === 2 &&
    Object.hasOwn(RESEARCH_TOPICS, value.topic) &&
    Array.isArray(value.sources) &&
    value.sources.length > 0 &&
    value.sources.length <= MAX_SOURCES &&
    value.sources.every(id => sourcesById.get(id)?.paper.topic === value.topic),
  );
}

// The provider sees only the approved Korean claim of each referenced source, framed as a
// general tendency in other people, never as a fact about this student.
export function researchFraming(research) {
  const claims = research.sources.map(id => sourcesById.get(id).paper.claim);
  return (
    '앱이 확인한 연구의 일반적 경향(이 학생에 대한 판단이 아님)\n' +
    claims.map(claim => '- ' + claim).join('\n')
  );
}

export const RESEARCH_GUIDANCE = [
  '[연구 참고 사용 규칙]',
  '연구 참고는 다른 사람들을 대상으로 한 일반적 경향일 뿐입니다. 이 학생의 감정·상태·원인을 판단하거나 예측하는 데 쓰지 마세요.',
  '연구 내용을 설명하거나 인용하지 말고, 논문·연구·저자·연도를 언급하지 마세요. 연구는 학생이 스스로 표현하기 쉬운 열린 질문 하나를 고르는 데만 참고하세요.',
  '색이나 사진으로 학생의 감정을 정하지 말고, 학생이 직접 말한 표현을 우선하세요.',
].join('\n');
