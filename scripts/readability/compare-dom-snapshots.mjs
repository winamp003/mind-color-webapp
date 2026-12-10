// Compares two screen HTML captures, such as the real-app capture that
// tests/firebase-e2e/app-dom-snapshot.spec.js writes to output/readability/app-dom-latest.json.
// Copy app-dom-latest.json aside before a change (for example to app-dom-before.json), run
// npm run test:firebase again after it, then compare. Captures hold synthetic test data only.
// Usage: node scripts/readability/compare-dom-snapshots.mjs <before.json> <after.json>
// Exit code 1 when a screen was added, removed or changed.
import { readFileSync } from 'node:fs';

const [beforeFile, afterFile] = process.argv.slice(2);
if (!beforeFile || !afterFile) {
  console.error(
    'Usage: node scripts/readability/compare-dom-snapshots.mjs <before.json> <after.json>',
  );
  process.exit(2);
}
const read = file => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  return data.screens || data.captures || data;
};
const before = read(beforeFile),
  after = read(afterFile);
const removed = Object.keys(before).filter(key => !(key in after));
const added = Object.keys(after).filter(key => !(key in before));
const changed = Object.keys(before).filter(key => key in after && before[key] !== after[key]);
for (const key of removed) console.log('REMOVED  ' + key);
for (const key of added) console.log('ADDED    ' + key);
for (const key of changed) {
  const a = before[key],
    b = after[key];
  let at = 0;
  while (at < a.length && at < b.length && a[at] === b[at]) at++;
  console.log('CHANGED  ' + key + ' (first difference at character ' + at + ')');
  console.log('  before: ' + JSON.stringify(a.slice(Math.max(0, at - 60), at + 100)));
  console.log('  after:  ' + JSON.stringify(b.slice(Math.max(0, at - 60), at + 100)));
}
const same = Object.keys(before).length - removed.length - changed.length;
console.log(
  `${same} identical, ${changed.length} changed, ${added.length} added, ${removed.length} removed`,
);
process.exitCode = removed.length || added.length || changed.length ? 1 : 0;
