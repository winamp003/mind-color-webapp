import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runResearchRegistration } from '../scripts/register-research-papers.mjs';

const figure = value => createHash('sha256').update(value).digest('hex');
const sharedEnv = Object.freeze({
  FIREBASE_PROJECT_ID: 'synthetic-research-project',
  VECTOR_STORE_ID: 'vs_synthetic_store',
  OPENAI_API_KEY: 'synthetic-provider-value',
  RESEARCH_UPLOADS_ENABLED: 'true',
});
const fakeToken = 'local-fixture.only.not-real';

async function withBatch(action) {
  const temp = mkdtempSync(path.join(tmpdir(), 'research-registration-fixture-'));
  const root = path.join(temp, 'workspace'),
    directory = path.join(temp, 'external-pdfs');
  const tokenFile = path.join(temp, 'fixture-credential');
  const linkedDirectory = path.join(temp, 'linked-workspace');
  mkdirSync(root);
  mkdirSync(directory);
  writeFileSync(tokenFile, fakeToken);
  const sources = ['fixture-a', 'fixture-b', 'fixture-c'].map((id, index) => ({
    id,
    edition: index === 2 ? 'text-only-extract' : 'publisher-pdf',
    paper: { title: 'Fixture title ' + index },
  }));
  const approvals = {};
  for (const source of sources) {
    const pdf = Buffer.from('%PDF-1.7\nsynthetic ' + source.id + '\n%%EOF\n');
    writeFileSync(path.join(directory, source.id + '.pdf'), pdf);
    approvals[source.id] = { sha256: figure(pdf), version: 'edition-v1', edition: source.edition };
  }
  const corpus = {
    RESEARCH_SOURCES: sources,
    readResearchApprovals: () => approvals,
    authorizeCorpusUpload(paper, pdf) {
      const source = sources.find(value => value.paper === paper);
      return {
        id: source.id,
        paper: { ...paper, sourceVersion: approvals[source.id].version, edition: source.edition },
        sha256: figure(pdf),
      };
    },
  };
  const env = { ...sharedEnv, RESEARCH_ADMIN_TOKEN_FILE: tokenFile };
  const args = ['--pdf-dir', directory];
  try {
    await action({
      env,
      root,
      corpus,
      directory,
      tokenFile,
      linkedDirectory,
      args,
      approvals,
      sources,
    });
  } finally {
    for (const name of readdirSync(directory)) rmSync(path.join(directory, name), { force: true });
    rmdirSync(directory);
    rmSync(linkedDirectory, { force: true });
    rmSync(tokenFile, { force: true });
    rmdirSync(root);
    rmdirSync(temp);
  }
}

function rowFor(fixture, id, state = 'active', version = 5) {
  const entry = fixture.approvals[id];
  return {
    id,
    state,
    version,
    sourceVersion: entry.version,
    edition: entry.edition,
    sha256: entry.sha256,
  };
}

test('default plan is read-only, deterministic and bound to project, store, file bytes and versions', async () =>
  withBatch(async fixture => {
    let handlers = 0;
    const makeHandler = () => {
      handlers++;
      throw Error('no backend in plan');
    };
    const input = {
      ...fixture,
      env: { ...fixture.env, RESEARCH_ADMIN_TOKEN_FILE: 'wrong path' },
      makeHandler,
    };
    const first = await runResearchRegistration(fixture.args, input);
    assert.equal(first.status, 'ready-for-review');
    assert.match(first.review, /^[a-f0-9]{64}$/);
    assert.equal(first.writeAttempted, false);
    assert.equal(first.sources.length, 3);
    assert.deepEqual(await runResearchRegistration(['--plan', ...fixture.args], input), first);
    for (const env of [
      { ...input.env, FIREBASE_PROJECT_ID: 'different-research-project' },
      { ...input.env, VECTOR_STORE_ID: 'vs_different_store' },
    ]) {
      assert.notEqual(
        (await runResearchRegistration(fixture.args, { ...input, env })).review,
        first.review,
      );
    }
    fixture.approvals['fixture-c'].version = 'edition-v2';
    assert.notEqual((await runResearchRegistration(fixture.args, input)).review, first.review);
    const approvedPath = path.join(fixture.directory, 'fixture-c.pdf');
    const otherEdition = Buffer.from('%PDF-1.7\nanother approved fixture\n%%EOF\n');
    writeFileSync(approvedPath, otherEdition);
    const changed = await runResearchRegistration(fixture.args, input);
    assert.equal(changed.code, 'PDF_HASH_MISMATCH');
    assert.equal(handlers, 0);
    const serialized = JSON.stringify(first);
    for (const privateValue of [
      fixture.env.VECTOR_STORE_ID,
      fixture.tokenFile,
      fixture.directory,
      fixture.approvals['fixture-a'].sha256,
      fakeToken,
    ]) {
      assert.equal(serialized.includes(privateValue), false);
    }
  }));

test('requires exact PDF set and rejects repository-bound paths including junctions', async () =>
  withBatch(async fixture => {
    const result = await runResearchRegistration(['--pdf-dir', fixture.root], fixture);
    assert.equal(result.code, 'PDF_DIRECTORY_MUST_BE_OUTSIDE_REPOSITORY');
    writeFileSync(path.join(fixture.directory, 'extra.pdf'), 'not-part-of-the-approved-batch');
    assert.equal(
      (await runResearchRegistration(fixture.args, fixture)).code,
      'EXACT_PDF_SET_REQUIRED',
    );
    symlinkSync(fixture.root, fixture.linkedDirectory, 'junction');
    assert.equal(
      (await runResearchRegistration(['--pdf-dir', fixture.linkedDirectory], fixture)).code,
      'PDF_DIRECTORY_MUST_BE_OUTSIDE_REPOSITORY',
    );
  }));

test('apply independently requires correct confirmation, enabled uploads and external token before initializing a backend', async () =>
  withBatch(async fixture => {
    const plan = await runResearchRegistration(fixture.args, fixture);
    const apply = ['--apply', ...fixture.args, '--confirm-review', plan.review];
    let backend = 0;
    const makeHandler = () => {
      backend++;
      throw Error('validation should prevent this');
    };
    assert.equal(
      (
        await runResearchRegistration(
          ['--apply', ...fixture.args, '--confirm-review', '0'.repeat(64)],
          { ...fixture, makeHandler },
        )
      ).code,
      'REVIEW_MISMATCH',
    );
    assert.equal(
      (
        await runResearchRegistration(apply, {
          ...fixture,
          makeHandler,
          env: { ...fixture.env, RESEARCH_UPLOADS_ENABLED: 'false' },
        })
      ).code,
      'WRITES_DISABLED',
    );
    assert.equal(
      (
        await runResearchRegistration(apply, {
          ...fixture,
          makeHandler,
          env: { ...fixture.env, RESEARCH_ADMIN_TOKEN_FILE: 'invalid-local-path' },
        })
      ).code,
      'ADMIN_TOKEN_FILE_MUST_BE_OUTSIDE_REPOSITORY',
    );
    assert.equal(backend, 0);
  }));

test('apply refreshes pending only, registers absent only and rerun skips active verified revisions', async () =>
  withBatch(async fixture => {
    const plan = await runResearchRegistration(fixture.args, fixture);
    const apply = ['--apply', ...fixture.args, '--confirm-review', plan.review];
    const operations = [];
    const known = new Map([
      ['fixture-a', rowFor(fixture, 'fixture-a')],
      ['fixture-b', rowFor(fixture, 'fixture-b', 'indexing', 3)],
    ]);
    const makeHandler = () => async request => {
      assert.equal(request.headers.get('origin'), new URL(request.url).origin);
      assert.equal(request.headers.get('authorization'), 'Bearer ' + fakeToken);
      const body = await request.json();
      operations.push(body.action);
      if (body.action === 'register') {
        assert.equal(body.rightsApproved, true);
        assert.deepEqual(body.paper, fixture.sources[2].paper);
        assert.equal(
          figure(Buffer.from(body.pdf, 'base64')),
          fixture.approvals['fixture-c'].sha256,
        );
        known.set('fixture-c', rowFor(fixture, 'fixture-c', 'indexing', 4));
      }
      if (body.action === 'refresh') {
        assert.equal(body.version, known.get(body.id).version);
        known.set(body.id, rowFor(fixture, body.id));
      }
      return Response.json({ papers: [...known.values()], writesEnabled: true });
    };
    const first = await runResearchRegistration(apply, { ...fixture, makeHandler });
    assert.equal(first.status, 'indexing-pending');
    assert.deepEqual(operations, ['list', 'refresh', 'register']);
    assert.deepEqual(
      first.progress.map(outcome => outcome.state),
      ['active', 'active', 'indexing'],
    );
    assert.equal(JSON.stringify(first).includes(fakeToken), false);
    operations.length = 0;
    assert.equal(
      (await runResearchRegistration(apply, { ...fixture, makeHandler })).status,
      'active-verified',
    );
    assert.deepEqual(operations, ['list', 'refresh']);
    operations.length = 0;
    const repeated = await runResearchRegistration(apply, { ...fixture, makeHandler });
    assert.equal(repeated.status, 'active-verified');
    assert.equal(repeated.writeAttempted, false);
    assert.deepEqual(operations, ['list']);
  }));

test('conflicting catalog version, edition or bytes aborts the whole batch before provider operations', async () =>
  withBatch(async fixture => {
    const plan = await runResearchRegistration(fixture.args, fixture);
    for (const patch of [
      { sourceVersion: 'other-version' },
      { edition: 'other-edition' },
      { sha256: '0'.repeat(64) },
    ]) {
      const operations = [];
      const makeHandler = () => async request => {
        operations.push((await request.json()).action);
        return Response.json({
          papers: [{ ...rowFor(fixture, 'fixture-c'), ...patch }],
          writesEnabled: true,
        });
      };
      const result = await runResearchRegistration(
        ['--apply', ...fixture.args, '--confirm-review', plan.review],
        { ...fixture, makeHandler },
      );
      assert.equal(result.code, 'CATALOG_VERSION_CONFLICT');
      assert.equal(result.writeAttempted, false);
      assert.deepEqual(operations, ['list']);
    }
  }));

test('plan validates every approved PDF offline before a Vector Store is selected', async () =>
  withBatch(async fixture => {
    let handlers = 0;
    const makeHandler = () => {
      handlers++;
      throw Error('no backend before store review');
    };
    const env = { ...fixture.env };
    delete env.VECTOR_STORE_ID;
    const input = { ...fixture, env, makeHandler };
    const plan = await runResearchRegistration(['--plan', ...fixture.args], input);
    assert.equal(plan.status, 'ready-for-store');
    assert.equal(plan.writeAttempted, false);
    assert.equal(plan.sources.length, 3);
    assert.equal(Object.hasOwn(plan, 'review'), false);
    assert.equal(
      (
        await runResearchRegistration(
          ['--apply', ...fixture.args, '--confirm-review', '0'.repeat(64)],
          input,
        )
      ).code,
      'VECTOR_STORE_REQUIRED',
    );
    writeFileSync(
      path.join(fixture.directory, 'fixture-c.pdf'),
      '%PDF-1.7\nanother edition\n%%EOF\n',
    );
    assert.equal(
      (await runResearchRegistration(['--plan', ...fixture.args], input)).code,
      'PDF_HASH_MISMATCH',
    );
    assert.equal(handlers, 0);
  }));

test('local preflight accepts a publisher-size fixture and enforces the 5 MiB ceiling', async () =>
  withBatch(async fixture => {
    const approvedPath = path.join(fixture.directory, 'fixture-c.pdf');
    const syntheticPdf = Buffer.alloc(4_197_000, 0x20);
    syntheticPdf.write('%PDF-1.7\n');
    syntheticPdf.write('\n%%EOF\n', syntheticPdf.length - 7);
    writeFileSync(approvedPath, syntheticPdf);
    fixture.approvals['fixture-c'].sha256 = figure(syntheticPdf);
    const plan = await runResearchRegistration(fixture.args, fixture);
    assert.equal(plan.status, 'ready-for-review');
    assert.equal(plan.writeAttempted, false);

    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1, 0x20);
    oversized.write('%PDF-1.7\n');
    oversized.write('\n%%EOF\n', oversized.length - 7);
    writeFileSync(approvedPath, oversized);
    fixture.approvals['fixture-c'].sha256 = figure(oversized);
    assert.equal((await runResearchRegistration(fixture.args, fixture)).code, 'INVALID_PDF_FILE');
  }));
