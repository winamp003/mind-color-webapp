// Stage 9 "AI 도움 단계" text rules. Pure functions only: no I/O, no model calls.
// Level 1 runs entirely here and is labelled '문장 규칙' (a local edit rule).
// The same requirement checks guard level 2 tone output, level 6 tasks and every
// teacher direct edit, so a rewrite can never silently change what is asked.

const SENTENCE = /[^.?!。\n]+(?:[.?!。]+|$)(?:\s*\([^()\n]{0,40}\))?\s*/g;
const SAFETY =
  /(안전|주의|경고|보호구|보안경|안전모|장갑|절연|감전|화상|화재|차단기|전원을\s*(?:끄|차단|분리)|금지|위험)/;
const NEGATIVE_COMMAND = /(지\s*마시오|지\s*말\s*것|지\s*마라|않도록\s*하시오|하지\s*마|금지)/;
const GRAMMAR_QUESTION =
  /(어미|문법|맞춤법|띄어쓰기|높임\s*표현|높임법|종결\s*표현|품사|활용형|문장\s*성분)/;
const CHOICE_LINE = /^\s*(?:[①-⑳]|\(\s*\d+\s*\)|[ㄱ-ㅎ]\s*[.)]|[1-9]\s*\))/;
const QUOTES = /["“”「」『』'‘’]/g;

// Suffix conversion list. Each entry is matched only at the very end of a
// sentence and replaces only that ending; everything before it stays byte-identical.
// Irregular verbs (르, ㅡ, ㅅ) are listed explicitly. The generic 하다 rule is last.
export const ENDING_RULES = Object.freeze([
  ['채우시오', '채워 볼까요', '채워 볼까'],
  ['쓰시오', '써 볼까요', '써 볼까'],
  ['고르시오', '골라 볼까요', '골라 볼까'],
  ['그리시오', '그려 볼까요', '그려 볼까'],
  ['찾으시오', '찾아 볼까요', '찾아 볼까'],
  ['적으시오', '적어 볼까요', '적어 볼까'],
  ['읽으시오', '읽어 볼까요', '읽어 볼까'],
  ['나타내시오', '나타내 볼까요', '나타내 볼까'],
  ['세우시오', '세워 볼까요', '세워 볼까'],
  ['만드시오', '만들어 볼까요', '만들어 볼까'],
  ['그으시오', '그어 볼까요', '그어 볼까'],
  ['붙이시오', '붙여 볼까요', '붙여 볼까'],
  ['이으시오', '이어 볼까요', '이어 볼까'],
  ['연결하시오', '연결해 볼까요', '연결해 볼까'],
  ['하시오', '해 볼까요', '해 볼까'],
  ['쓰라', '써 볼까요', '써 볼까'],
  ['하라', '해 볼까요', '해 볼까'],
]);
// The single explicit exception from the specification. It applies only when a
// sentence is exactly this text, only in practice worksheets, and only when the
// teacher picks it in the preview.
export const BLANK_SENTENCE = '빈칸을 채우시오.';
export const BLANK_ALTERNATIVE = '빈칸에 뭐가 들어가면 좋을까?';

export function splitSentences(value) {
  const text = String(value ?? '');
  const parts = [];
  for (const line of text.split(/(\n)/)) {
    if (line === '\n') {
      parts.push('\n');
      continue;
    }
    const found = line.match(SENTENCE);
    if (found) parts.push(...found);
    else if (line) parts.push(line);
  }
  if (parts.join('') !== text) return [text];
  return parts;
}

function sentenceParts(sentence) {
  const match = sentence.match(/^([\s\S]*?)([.?!。]*)(\s*\([^()\n]{0,40}\))?(\s*)$/);
  return {
    body: match[1],
    punctuation: match[2],
    trailer: (match[3] ?? '') + (match[4] ?? ''),
  };
}

function quoteOpenAt(text, index) {
  return ((text.slice(0, index).match(QUOTES) ?? []).length & 1) === 1;
}

/**
 * Converts only the endings of stiff instructions. Returns per-sentence results so
 * the teacher sees exactly what changed and why the rest was kept.
 */
export function convertEndings(prompt, { tone = 'polite' } = {}) {
  const source = String(prompt ?? '');
  const sentences = splitSentences(source);
  const grammar = GRAMMAR_QUESTION.test(source);
  const changes = [],
    kept = [];
  let text = '',
    offset = 0,
    alternative = null;
  for (const sentence of sentences) {
    const start = offset;
    offset += sentence.length;
    if (sentence === '\n' || !sentence.trim()) {
      text += sentence;
      continue;
    }
    const { body, punctuation, trailer } = sentenceParts(sentence);
    let code = null,
      replaced = null;
    if (grammar) code = 'GRAMMAR_PROTECTED';
    else if (CHOICE_LINE.test(sentence)) code = 'CHOICE_PROTECTED';
    else if (NEGATIVE_COMMAND.test(body)) code = 'NEGATIVE_COMMAND';
    else if (SAFETY.test(body)) code = 'SAFETY_PROTECTED';
    else if (/["”」』'’]\s*$/.test(body)) code = 'QUOTED_PROTECTED';
    else {
      const rule = ENDING_RULES.find(([ending]) => body.endsWith(ending));
      if (!rule) code = /[가-힣]/.test(body) ? 'ENDING_RULE_MISMATCH' : 'NOT_AN_INSTRUCTION';
      else if (quoteOpenAt(body, body.length - rule[0].length)) code = 'QUOTED_PROTECTED';
      else if (punctuation && !/^[.。]$/.test(punctuation)) code = 'ENDING_RULE_MISMATCH';
      else {
        const prefix = body.slice(0, body.length - rule[0].length);
        if (rule[0] === '하시오' || rule[0] === '하라') {
          // The generic 하다 rule needs a Hangul stem right before it (구하시오, 설명하시오).
          if (!/[가-힣]$/.test(prefix)) code = 'ENDING_RULE_MISMATCH';
        }
        if (!code) {
          replaced = prefix + (tone === 'friendly' ? rule[2] : rule[1]) + '?' + trailer;
          if (sentence.trim() === BLANK_SENTENCE && !trailer.trim())
            alternative = BLANK_ALTERNATIVE;
        }
      }
    }
    if (replaced) {
      changes.push({ start, before: sentence, after: replaced });
      text += replaced;
    } else {
      if (code !== 'NOT_AN_INSTRUCTION') kept.push({ sentence: sentence.trim(), code });
      text += sentence;
    }
  }
  return {
    text,
    changed: changes.length > 0,
    changes,
    kept,
    alternative:
      changes.length === 1 && sentences.filter(s => s.trim()).length === 1 ? alternative : null,
    code: changes.length
      ? null
      : grammar
        ? 'GRAMMAR_PROTECTED'
        : (kept[0]?.code ?? 'ENDING_RULE_MISMATCH'),
  };
}

// --- Requirement analysis -------------------------------------------------

const UNIT = String.raw`(?:kWh|MWh|Wh|kW|MW|mW|W|mA|kV|mV|V|A|Ω|kΩ|Hz|%|℃|°C|kg|g|km\/h|km|m\/s|m|cm|mm|원|초|분|시간|개|명|회|장|일|대)`;
const NUMBER_UNIT = new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT})(?![A-Za-z/])`, 'g');
const NUMBER = /\d+(?:[.,]\d+)?/g;
const COUNT =
  /([가-힣A-Za-z]+\s*)?(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|\d+)\s*(가지|개|문장|단어|줄|곳|명|단계)(\s*(?:이상|이하|이내))?/g;
const QUANTIFIERS = ['각각', '모두', '전부', '반드시', '직접', '모든', '스스로'];
const NEGATION = /(옳지\s*않은|않은|않는|않도록|않을|아닌|아니|없는|없이|말고|마시오|금지)/g;
// A safety or prohibition sentence may change only its final ending, and only by these swaps
// (2026-12-23 user decision after the worksheet human review: "절대 만지지 마시오." left as it was
// read stiffly in a friendly worksheet). Every other character stays as written; dropping 절대,
// a negation, the warning or using any other ending is still SAFETY_CHANGED.
export const SAFETY_ENDING_SWAPS = Object.freeze({
  마시오: Object.freeze(['마세요', '마십시오']),
  하시오: Object.freeze(['하세요', '하십시오']),
});
const SAFETY_ENDING = /(마시오|하시오)([.!。]*(?:\s*\([^()\n]{0,40}\))?)$/;
const SWAPPED_PROHIBITION = /마세요|마십시오/g;
const PROHIBITION = /마시오/g;
function safetyVariants(sentence) {
  const match = sentence.match(SAFETY_ENDING);
  if (!match) return [sentence];
  const head = sentence.slice(0, match.index);
  return [sentence, ...SAFETY_ENDING_SWAPS[match[1]].map(ending => head + ending + match[2])];
}
const BLANK = /_{2,}|\(\s*\)|□|\[\s*\]|（\s*）/g;
const SYMBOL = /[=×÷√∑∫≤≥±]/g;
export const ACTION_VERBS = Object.freeze([
  { key: '구하기', match: /구하|구해|구할|구한/, accept: /구하|구해|구할|구한|계산/ },
  { key: '쓰기', match: /쓰시오|쓰고|쓰라|써\s|써서|쓸\s|쓴\s|쓰세요/, accept: /쓰|써|적|작성/ },
  { key: '적기', match: /적으시오|적고|적어/, accept: /적|쓰|써|작성/ },
  { key: '서술', match: /서술/, accept: /서술|글로|써|쓰|적/ },
  { key: '설명', match: /설명/, accept: /설명/ },
  { key: '비교', match: /비교/, accept: /비교/ },
  { key: '판단', match: /판단/, accept: /판단|판정/ },
  { key: '예측', match: /예측/, accept: /예측/ },
  { key: '계산', match: /계산/, accept: /계산|구하|구해/ },
  { key: '그리기', match: /그리시오|그려|그릴/, accept: /그리|그려|그릴/ },
  { key: '고르기', match: /고르|골라/, accept: /고르|골라|선택/ },
  { key: '찾기', match: /찾으|찾아|찾고/, accept: /찾/ },
  { key: '분석', match: /분석/, accept: /분석/ },
  { key: '정리', match: /정리/, accept: /정리/ },
  // Performance verbs count only as actions ("실험하시오"), not as nouns ("실험 결과").
  { key: '발표', match: /발표(?:하|해|할|한)/, accept: /발표/ },
  { key: '실험', match: /실험(?:하|해|할|한|을\s*(?:하|수행|진행))/, accept: /실험/ },
  { key: '측정', match: /측정(?:하|해|할|한)/, accept: /측정/ },
  { key: '관찰', match: /관찰(?:하|해|할|한)/, accept: /관찰/ },
  { key: '채우기', match: /채우|채워/, accept: /채우|채워|들어가|완성/ },
  { key: '완성', match: /완성/, accept: /완성|채우|채워/ },
]);
export const OUTPUT_WORDS = Object.freeze([
  { key: '풀이 과정', match: /풀이\s*과정/, accept: /과정/ },
  { key: '과정', match: /과정/, accept: /과정/ },
  { key: '근거', match: /근거/, accept: /근거/ },
  { key: '이유', match: /이유/, accept: /이유|까닭/ },
  { key: '단위', match: /단위/, accept: /단위/ },
  { key: '결과', match: /결과/, accept: /결과/ },
  { key: '차이', match: /차이/, accept: /차이/ },
  { key: '의견', match: /의견/, accept: /의견|생각/ },
  { key: '그래프', match: /그래프/, accept: /그래프/ },
  { key: '식', match: /(?:^|[^가-힣])식(?:[을를이으]|\s|$)/, accept: /식/ },
]);

const collapse = value => value.replace(/\s+/g, ' ').trim();
export function analyzeRequirements(value) {
  const text = String(value ?? '').normalize('NFC');
  const counts = [...text.matchAll(COUNT)].map(m => ({
    context: (m[1] ?? '').trim().replace(/(?<=[가-힣])(?:을|를|이|가|은|는|와|과|도|의|만)$/, ''),
    count: m[2],
    unit: m[3],
    bound: (m[4] ?? '').trim(),
    text: collapse(m[0]),
  }));
  return {
    numbers: text.match(NUMBER) ?? [],
    units: [...text.matchAll(NUMBER_UNIT)].map(m => m[1] + ' ' + m[2]),
    counts,
    quantifiers: QUANTIFIERS.filter(word => text.includes(word)),
    negations: (text.match(NEGATION) ?? []).length,
    blanks: (text.match(BLANK) ?? []).length,
    symbols: (text.match(SYMBOL) ?? []).sort().join(''),
    verbs: ACTION_VERBS.filter(v => v.match.test(text)).map(v => v.key),
    outputs: OUTPUT_WORDS.filter(v => v.match.test(text)).map(v => v.key),
    // Safety warnings and negative commands ("만지지 마시오") must survive verbatim, apart from the
    // final-ending swaps in SAFETY_ENDING_SWAPS.
    safety: splitSentences(text)
      .map(s => s.trim())
      .filter(s => s && (SAFETY.test(s) || NEGATIVE_COMMAND.test(s))),
  };
}

/** Short, teacher-facing summary used in the item review and the level 6 mapping table. */
export function requirementSummary(prompt) {
  const r = analyzeRequirements(prompt);
  const parts = [];
  for (const key of r.verbs) parts.push(key);
  for (const c of r.counts) parts.push(c.text);
  for (const key of r.outputs) if (!parts.some(part => part.includes(key))) parts.push(key);
  for (const q of r.quantifiers) parts.push(q);
  if (r.negations) parts.push('부정 표현 ' + r.negations + '개');
  if (r.units.length) parts.push('단위 ' + r.units.join(', '));
  return parts.join(' · ') || '문항 원문 확인';
}

const wordFor = count => count.context + ' ' + count.count + ' ' + count.unit;
/**
 * Compares a rewritten text with its original. Every number, unit, count,
 * quantifier, negation, blank, symbol, required action, output word and safety
 * sentence must survive. Returns a list of issues; an empty list passes.
 */
export function requirementIssues(original, candidate, { allowNewNumbers = [] } = {}) {
  const before = analyzeRequirements(original),
    after = analyzeRequirements(candidate),
    text = String(candidate ?? '').normalize('NFC');
  const issues = [];
  for (const count of before.counts) {
    const same = after.counts.some(
      c => c.count === count.count && c.unit === count.unit && c.bound === count.bound,
    );
    if (!same) {
      const replaced = after.counts.find(
        c => c.unit === count.unit && (!count.context || c.context === count.context),
      );
      issues.push({
        code: 'COUNT_CHANGED',
        expected: wordFor(count).trim(),
        found: replaced
          ? wordFor({ ...replaced, context: count.context || replaced.context }).trim()
          : '',
      });
    }
  }
  const remaining = [...after.numbers];
  for (const number of before.numbers) {
    const index = remaining.indexOf(number);
    if (index < 0) issues.push({ code: 'NUMBER_CHANGED', expected: number });
    else remaining.splice(index, 1);
  }
  const added = remaining.filter(n => !before.numbers.includes(n) && !allowNewNumbers.includes(n));
  if (added.length) issues.push({ code: 'NUMBER_ADDED', found: added.join(', ') });
  for (const unit of before.units)
    if (!after.units.includes(unit)) issues.push({ code: 'UNIT_CHANGED', expected: unit });
  for (const word of before.quantifiers)
    if (!text.includes(word)) issues.push({ code: 'QUANTIFIER_CHANGED', expected: word });
  // 마세요/마십시오 stand in for a 마시오 of the original only (never for another negation).
  const swapped = Math.min(
    (text.match(SWAPPED_PROHIBITION) ?? []).length,
    Math.max(
      0,
      (
        String(original ?? '')
          .normalize('NFC')
          .match(PROHIBITION) ?? []
      ).length - (text.match(PROHIBITION) ?? []).length,
    ),
  );
  if (after.negations + swapped < before.negations) issues.push({ code: 'NEGATION_CHANGED' });
  if (after.blanks !== before.blanks) issues.push({ code: 'BLANK_CHANGED' });
  if (after.symbols !== before.symbols) issues.push({ code: 'SYMBOL_CHANGED' });
  for (const key of before.verbs) {
    const verb = ACTION_VERBS.find(v => v.key === key);
    if (!verb.accept.test(text)) issues.push({ code: 'ACTION_CHANGED', expected: key });
  }
  for (const key of before.outputs) {
    const word = OUTPUT_WORDS.find(v => v.key === key);
    if (!word.accept.test(text)) issues.push({ code: 'OUTPUT_CHANGED', expected: key });
  }
  for (const sentence of before.safety)
    if (!safetyVariants(sentence).some(variant => text.includes(variant)))
      issues.push({ code: 'SAFETY_CHANGED', expected: sentence });
  return issues;
}

/** Level 1 edits may only touch the final word of each sentence. */
export function endingOnlyIssues(original, edited) {
  const a = splitSentences(original).filter(s => s.trim() && s !== '\n'),
    b = splitSentences(edited).filter(s => s.trim() && s !== '\n');
  if (a.length !== b.length) return [{ code: 'SENTENCE_STRUCTURE_CHANGED' }];
  const body = s => sentenceParts(s).body.trim();
  const head = s => {
    const value = body(s);
    const cut = value.lastIndexOf(' ');
    return cut < 0 ? '' : value.slice(0, cut + 1);
  };
  // The front check comes first; the requirement issues are listed too so the
  // teacher sees what changed ("'근거 한 가지'가 '근거 두 가지'로 …").
  const front = a.some((s, i) => s.trim() !== b[i].trim() && !body(b[i]).startsWith(head(s)));
  return [
    ...(front ? [{ code: 'SENTENCE_FRONT_CHANGED' }] : []),
    ...requirementIssues(original, edited),
  ];
}

// --- Safety of generated or edited student-facing text -------------------

const PRIVATE_TEXT =
  /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+82[- .]?)?0?1[016789][- .]?\d{3,4}[- .]?\d{4}|\b\d{6}[- ]?[1-4]\d{6}\b|\bsk-[A-Za-z0-9_-]{8,}|\bBearer\s+\S+|-----BEGIN|data\s*:\s*(?:image|application)\/|(?:https?:\/\/|gs:\/\/|www\.)|(?:privateRecords|sharedRecords|learningWorksheetAssets)\/|(?:이름|성명|학생명|교사명|uid|email|phone|학번)\s*[:=]|\d{1,2}\s*학년\s*\d{1,2}\s*반|(?:교사용\s*)?(?:정답|모범\s*답안|해설지|answer\s*key)\s*[:=])/i;
const PRIVATE_MENTION =
  /(불안(?!정)|우울|짜증|다퉈|다툰|싸웠|힘들지|힘들었|속상|외로|무서워|두려워|스트레스|너의\s*감정|기분이\s*(?:안|나쁜)|상담)/;
const EXEMPTION =
  /(건너뛰어도|건너뛰세요|넘어가도|안\s*해도|하지\s*않아도|생략해도|쉬운\s*문제만|몰라도\s*괜찮|원하는\s*문제만|일부만|선택해서\s*풀)/;
const HINT =
  /(힌트|정답|답은|빼면|더하면|곱하면|나누면|공식은|예를\s*들어|예시\s*답|먼저\s*[^.?!]{0,20}(?:빼|더하|곱하|나누))/;
const MARKUP = /[<>|#*`{}\\]|\]\(|javascript:/i;

export function studentTextIssues(original, candidate, { forbidden = [] } = {}) {
  const text = String(candidate ?? '');
  const source = String(original ?? '');
  const issues = [];
  if (!text.trim()) issues.push({ code: 'EMPTY_OUTPUT' });
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
    issues.push({ code: 'INVALID_CHARACTERS' });
  if (PRIVATE_TEXT.test(text)) issues.push({ code: 'PRIVATE_TEXT' });
  if (PRIVATE_MENTION.test(text) && !PRIVATE_MENTION.test(source))
    issues.push({ code: 'PRIVATE_MENTION' });
  if (EXEMPTION.test(text) && !EXEMPTION.test(source)) issues.push({ code: 'TASK_EXEMPTION' });
  if (HINT.test(text) && !HINT.test(source)) issues.push({ code: 'HINT_ADDED' });
  if (MARKUP.test(text) && !MARKUP.test(source)) issues.push({ code: 'MARKUP' });
  const comparable = v => v.normalize('NFKC').replace(/\s/g, '').toLowerCase();
  if (
    forbidden
      .filter(v => typeof v === 'string' && v.length >= 2)
      .some(v => comparable(text).includes(comparable(v)))
  )
    issues.push({ code: 'PRIVATE_TEXT' });
  return issues;
}

export function isSafetyText(value) {
  return SAFETY.test(String(value ?? ''));
}
