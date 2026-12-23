// Firestore query shapes the server must not use. limitToLast on a document-id order scans keys
// backwards, which Firestore refuses ("descending key scans"); the memory stores in unit tests
// accept it, so only the emulator run showed it (excellence AI recommend, 2026-12-22).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('server Firestore adapters never use limitToLast', () => {
  const folder = new URL('../server/', import.meta.url);
  const adapters = readdirSync(folder).filter(name => name.endsWith('-firebase.mjs'));
  assert.ok(adapters.length > 5);
  for (const name of adapters)
    assert.doesNotMatch(readFileSync(new URL(name, folder), 'utf8'), /\.limitToLast\(/, name);
});
