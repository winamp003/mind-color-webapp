// A class load waits for the first snapshots of its listeners. When a newer class load starts (or
// the class is cleared), those listeners are stopped and ignore older versions, so the wait must
// be released or the first load, and with it the app's "기록을 준비하고 있어요", never ends. In the
// 2026-12-22 integration runs a class picked during the first load left the teacher screen
// loading forever in 4–6 of 20 runs; with the release, 20 of 20 passed. The Firebase SDK has no
// unit harness here, so the shape is checked in the source.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/firebase/repository.js', import.meta.url), 'utf8');

test('clearing a class releases the class load that is still waiting', () => {
  const clear = source.slice(source.indexOf('function clearClass() {'));
  const body = clear.slice(0, clear.indexOf('\n  }\n'));
  assert.match(body, /classVersion\+\+;\s*releaseClassWait\(\);/);
});

test('the class load waits for its snapshots or for a newer load, whichever comes first', () => {
  const load = source.slice(source.indexOf('async function loadClass(id) {'));
  const body = load.slice(0, load.indexOf('\n  async function refresh('));
  assert.match(body, /releaseClassWait = resolve;/);
  assert.match(
    body,
    /await Promise\.race\(\[\s*Promise\.all\(\[[\s\S]*?\]\),\s*superseded,\s*\]\);/,
  );
  assert.doesNotMatch(body, /\n\s*await Promise\.all\(\[\s*classReady,/);
});
