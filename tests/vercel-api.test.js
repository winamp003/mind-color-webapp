import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import chat from '../api/chat.mjs';
import admin from '../api/admin-users.mjs';
import start from '../api/student-start.mjs';
import recordDelete from '../api/record-delete.mjs';
import directory from '../api/admin-directory.mjs';
import accountManagement from '../api/account-management.mjs';
import classManagement from '../api/class-management.mjs';
import rosterAdmin from '../api/roster-admin.mjs';
const entries = [
  ['chat', chat],
  ['admin-users', admin],
  ['student-start', start],
  ['record-delete', recordDelete],
  ['admin-directory', directory],
  ['account-management', accountManagement],
  ['class-management', classManagement],
  ['roster-admin', rosterAdmin],
];
const request = (name, headers = {}) =>
  new Request('https://example.test/api/' + name, {
    method: 'POST',
    headers: { Origin: 'https://example.test', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ message: 'Synthetic fixture', consent: true }),
  });
test('Vercel Web fetch exports reject anonymous requests without contacting a provider', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error('Network access is forbidden in this unit test.');
  };
  try {
    for (const [name, entry] of entries) {
      assert.equal(typeof entry.fetch, 'function');
      const response = await entry.fetch(request(name));
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('cache-control').includes('no-store'), true);
      const body = await response.json();
      assert.equal(body.api, undefined);
    }
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});
test('Vercel entries do not reconstruct the trusted URL from Origin or forwarded host', async () => {
  for (const [name, entry] of entries)
    assert.equal(
      (
        await entry.fetch(
          request(name, { Origin: 'https://attacker.test', 'X-Forwarded-Host': 'attacker.test' }),
        )
      ).status,
      403,
    );
});
test('Vercel entries preserve unsupported-method rejection', async () => {
  for (const [name, entry] of entries) {
    const response = await entry.fetch(new Request('https://example.test/api/' + name));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
  }
});
test('all Vercel entry modules load with require(ESM) disabled', () => {
  const source =
    "for(const name of ['chat','admin-users','student-start','record-delete','admin-directory','account-management']){const entry=(await import('./api/'+name+'.mjs')).default;if(typeof entry.fetch!=='function')throw Error('Missing Web fetch entry.');}console.log('loaded');";
  const r = spawnSync(
    process.execPath,
    ['--no-experimental-require-module', '--input-type=module', '-e', source],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, DEBUG: '', PWDEBUG: '', NODE_DEBUG: '' },
    },
  );
  assert.equal(r.status, 0, 'Vercel entries must load in the restricted module runtime.');
  assert.equal(r.stdout.trim(), 'loaded');
});
