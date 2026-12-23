// Matching a student's self-reported school details against the school roster (가입·승인 개편 v2,
// 2단계 "신청 및 승인 시 대조"). Pure: no Firebase, no logging, no clock. The roster is server-only
// (schoolRosterEntries, schoolRosterSets); nothing from here is ever sent to a student.
//
// A match is a hint for the administrator, never authority: a matching student is still approved
// by an administrator, and a mismatch can still be approved after the administrator checks it.
// Only a student number another account already holds cannot be approved by a simple check.

// Statuses, in the words the administrator sees (src/views/class-requests.js):
//   match 일치 · number 번호 다름 · other-class 다른 반에 있음 · similar 비슷한 이름 ·
//   not-found 명단에 없음 · left 떠난 학생 · check 확인 필요 (the roster marks the student for a
//   check: 휴학, 전과, an unknown note) · no-roster 명렬 없음 · taken 이미 다른 계정이 사용 중
export const ROSTER_STATUSES = Object.freeze([
  'match',
  'number',
  'other-class',
  'similar',
  'not-found',
  'left',
  'check',
  'no-roster',
  'taken',
]);
// The roster agrees with what the student typed (the same class, number and name). A student is
// told nothing more than "accepted"; the administrator sees which one it was.
const SELF_ACCEPTED = ['match', 'left', 'check', 'no-roster'];
export const MAX_CANDIDATES = 5;

// Spaces, commas, dots (and the middle dot), hyphens and apostrophes never make two names differ.
const SEPARATORS = /[\s,.·\-‐-―]+/gu;
const APOSTROPHES = /['’‘`ʼ]/gu;
const LATIN = /\p{Script=Latin}/u;
const lower = value => value.normalize('NFC').toLowerCase();
// The words of a name: separators split, apostrophes vanish ("O'Neil" = "ONeil").
export function nameWords(value) {
  if (typeof value !== 'string') return [];
  return lower(value)
    .replace(APOSTROPHES, '')
    .split(SEPARATORS)
    .map(word => word.replace(/[()[\]{}]/g, ''))
    .filter(Boolean);
}
// A name and the parts of it in brackets: "KIM ALEKSEI (김가상)" is compared as itself, as
// "KIM ALEKSEI" and as "김가상" (the roster keeps such names as two variants).
export function nameVariants(value) {
  if (typeof value !== 'string') return [];
  const text = value.normalize('NFC');
  const inside = [...text.matchAll(/\(([^()]*)\)/g)].map(part => part[1]);
  const outside = text.replace(/\([^()]*\)/g, ' ');
  return [...new Set([text, outside, ...inside].filter(part => nameWords(part).length))];
}
function keys(value) {
  const words = nameWords(value);
  return {
    compact: words.join(''),
    // English word order never matters ("ALEKSEI KIM" = "KIM, ALEKSEI"); Korean names keep theirs.
    ordered: LATIN.test(value) ? [...words].sort().join(' ') : null,
    words,
  };
}
function sameVariant(a, b) {
  const x = keys(a),
    y = keys(b);
  return (
    Boolean(x.compact) &&
    (x.compact === y.compact || (x.ordered !== null && x.ordered === y.ordered))
  );
}
export function sameName(a, b) {
  return nameVariants(a).some(left => nameVariants(b).some(right => sameVariant(left, right)));
}
// "비슷한 이름": only part of the name is the same. One of these, for any pair of variants:
//   - one name inside the other, the shorter at least 2 letters ("김가상" and "김가상희");
//   - a shared word of at least 2 letters when a name has several words ("KIM ALEKSEI", "KIM ALEX");
//   - the same length of at least 3 letters with exactly one letter different ("김가상", "김가산").
function similarVariant(a, b) {
  const x = keys(a),
    y = keys(b);
  if (!x.compact || !y.compact || x.compact === y.compact) return false;
  const [short, long] = x.compact.length <= y.compact.length ? [x, y] : [y, x];
  if ([...short.compact].length >= 2 && long.compact.includes(short.compact)) return true;
  if (
    (x.words.length > 1 || y.words.length > 1) &&
    x.words.some(word => [...word].length >= 2 && y.words.includes(word))
  )
    return true;
  const p = [...x.compact],
    q = [...y.compact];
  return p.length >= 3 && p.length === q.length && p.filter((c, i) => c !== q[i]).length === 1;
}
export function similarName(a, b) {
  if (sameName(a, b)) return false;
  return nameVariants(a).some(left => nameVariants(b).some(right => similarVariant(left, right)));
}

// The comparison names of a roster entry: its name and the stored variants (1–2 raw names).
export function entryNames(entry) {
  const list = [entry?.name, ...(Array.isArray(entry?.names) ? entry.names : [])];
  return [...new Set(list.filter(item => typeof item === 'string' && item.trim()))];
}
const named = (entry, name) => entryNames(entry).some(item => sameName(item, name));
const nearly = (entry, name) => entryNames(entry).some(item => similarName(item, name));
const entryStatus = entry =>
  entry.status === 'left' ? 'left' : entry.status === 'enrolled' ? 'match' : 'check';

// A grade has a roster when its set exists and holds entries. A deleted school year keeps its set
// document with no codes and a count of 0 (and a new version): that is 명렬 없음 too.
export const hasRoster = set =>
  Boolean(set) &&
  typeof set === 'object' &&
  set.count !== 0 &&
  !(Array.isArray(set.codes) && set.codes.length === 0);
// A short token of the roster set an administrator saw: the set's version and the start of its
// content hash. 'none' when that school year and grade have no set document. Compared for equality
// only: a roster saved class by class moves the version by more than one.
export function rosterStamp(set) {
  if (!set || typeof set !== 'object') return 'none';
  const version = Number.isSafeInteger(set.version) && set.version >= 0 ? set.version : 0;
  const hash =
    typeof set.contentHash === 'string'
      ? set.contentHash
          .toLowerCase()
          .replace(/[^a-f0-9]/g, '')
          .slice(0, 16)
      : '';
  return String(version) + (hash ? '.' + hash : '');
}
export const ROSTER_STAMP = /^(none|\d{1,12}(\.[a-f0-9]{1,16})?)$/;

// What the administrator sees of one roster entry. Only the administrator: never a student.
export const candidateView = entry => ({
  studentNumber: String(entry.studentNumber || ''),
  code: entry.code,
  number: entry.number,
  names: entryNames(entry).slice(0, 2),
  status: ['enrolled', 'left', 'check'].includes(entry.status) ? entry.status : 'check',
});

// Match a student profile (school year, grade, class code in `section`, number, name) against the
// roster of that school year and grade.
//   set: schoolRosterSets/{year}_{grade} or null (명렬 없음)
//   entries: schoolRosterEntries of that year and grade
//   holders: uids that hold this student number this school year (claims and older roster entries)
//   rivals: other open signups asking for the same student number
// Returns { status, rosterStatus, ambiguous, candidates }. rosterStatus is the status before an
// account conflict is applied; status is what the administrator sees. Ambiguous (동명이인, several
// candidates, duplicate student numbers, a rival signup) stays out of bulk selection until checked.
export function matchRoster({ profile, set, entries = [], holders = [], rivals = 0, uid = '' }) {
  const list = (Array.isArray(entries) ? entries : []).filter(
    entry =>
      entry &&
      Number.isInteger(entry.code) &&
      Number.isInteger(entry.number) &&
      (entry.schoolYear === undefined || entry.schoolYear === profile.schoolYear) &&
      (entry.grade === undefined || entry.grade === profile.grade),
  );
  let rosterStatus,
    ambiguous = false,
    picked = [];
  if (!hasRoster(set)) rosterStatus = 'no-roster';
  else {
    const slot = list.filter(
      entry => entry.code === profile.section && entry.number === profile.number,
    );
    const sameNamed = list.filter(entry => named(entry, profile.name));
    const exact = slot.filter(entry => sameNamed.includes(entry));
    // Two roster lines with one student number.
    if (slot.length > 1) ambiguous = true;
    if (exact.length) {
      rosterStatus = entryStatus(exact[0]);
      // 동명이인 elsewhere in the grade: a student may have typed the other one's number.
      if (sameNamed.length > exact.length || exact.length > 1) ambiguous = true;
      picked = [...exact, ...sameNamed];
    } else if (sameNamed.length) {
      rosterStatus = sameNamed.some(entry => entry.code === profile.section)
        ? 'number'
        : 'other-class';
      if (sameNamed.length > 1) ambiguous = true;
      picked = [...slot, ...sameNamed];
    } else {
      const close = list.filter(
        entry => entry.code === profile.section && nearly(entry, profile.name),
      );
      rosterStatus = close.length ? 'similar' : 'not-found';
      if (close.length > 1) ambiguous = true;
      picked = [...slot, ...close];
    }
  }
  const taken = (Array.isArray(holders) ? holders : []).some(holder => holder && holder !== uid);
  if (rivals > 0) ambiguous = true;
  return {
    status: taken ? 'taken' : rosterStatus,
    rosterStatus,
    ambiguous,
    candidates: [...new Set(picked)].slice(0, MAX_CANDIDATES).map(candidateView),
  };
}
// The roster agrees with what the student typed: the signup is taken without a warning.
export const selfAccepted = match => SELF_ACCEPTED.includes(match?.rosterStatus);
// An administrator must check it before approving it (and before it can join a bulk approval).
export const needsCheck = match =>
  Boolean(match) && (!['match', 'no-roster'].includes(match.status) || match.ambiguous === true);
// Never approved by a simple check: another account holds the student number.
export const blocked = match => match?.status === 'taken';
