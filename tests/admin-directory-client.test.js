import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminDirectoryController } from '../src/admin-directory.js';
import { renderAdminDirectory } from '../src/views/admin-directory.js';
import { createResearchAdminController } from '../src/research-admin.js';

const user = (overrides = {}) => ({
  uid: 'pending-user',
  displayName: '가상 학생',
  email: 'pending@example.test',
  role: 'pending',
  disabled: false,
  approvalEligible: true,
  classes: [],
  membershipStatus: 'unassigned',
  ...overrides,
});
function payload(overrides = {}) {
  return {
    users: [user()],
    counts: {
      total: 1,
      student: 0,
      teacher: 0,
      admin: 0,
      pending: 1,
      other: 0,
      enabled: 1,
      disabled: 0,
    },
    filteredTotal: 1,
    page: 1,
    pageSize: 20,
    pageCount: 1,
    snapshotId: 'snapshot-one',
    asOf: '2026-12-03T07:00:00.000Z',
    expiresAt: '2026-12-03T07:01:00.000Z',
    complete: true,
    ...overrides,
  };
}
const waitForTask = () => new Promise(resolve => setImmediate(resolve));

test('research authorization denial clears the shared admin boundary while stale token failures do not', async () => {
  for (const mode of [401, 403, 'token']) {
    let denied = 0;
    const controller = createResearchAdminController({
      getToken: async () => {
        if (mode === 'token') throw Error('sensitive-token-detail');
        return 'synthetic-token';
      },
      onAccessDenied: () => denied++,
      fetchImpl: async () => Response.json({ error: { code: 'ADMIN_REQUIRED' } }, { status: mode }),
    });
    await controller.load();
    assert.equal(denied, 1);
    assert.equal(controller.state.loaded, false);
    assert.deepEqual(controller.state.papers, []);
    assert.doesNotMatch(controller.state.error, /sensitive-token-detail/);
  }
  let rejectToken,
    denied = 0;
  const stale = createResearchAdminController({
    getToken: () =>
      new Promise((resolve, reject) => {
        rejectToken = reject;
      }),
    onAccessDenied: () => denied++,
  });
  const pending = stale.load();
  stale.reset();
  rejectToken(Error('sensitive-old-token-detail'));
  await pending;
  assert.equal(denied, 0);
  assert.equal(stale.state.error, '');
});

test('directory request sends only query controls and reuses a completed snapshot', async () => {
  const sent = [];
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      sent.push({ url, body: JSON.parse(options.body) });
      return Response.json(payload());
    },
  });
  controller.setQuery(' 가상 ');
  await controller.load();
  assert.match(sent[0].url, /admin-directory$/);
  assert.deepEqual(sent[0].body, {
    action: 'list',
    query: '가상',
    role: 'all',
    status: 'all',
    sort: 'displayName',
    direction: 'asc',
    page: 1,
    pageSize: 20,
  });
  assert.equal(controller.state.appliedQuery, '가상');
  assert.equal(controller.state.counts.total, 1);
  await controller.updateFilters({
    role: 'pending',
    status: 'enabled',
    sort: 'email',
    direction: 'desc',
  });
  assert.equal(sent[1].body.snapshotId, 'snapshot-one');
  assert.equal(sent[1].body.page, 1);
  assert.equal(sent[1].body.role, 'pending');
  assert.equal(sent[1].body.sort, 'email');
  await controller.load({ refresh: true });
  assert.equal(sent[2].body.refresh, true);
  assert.equal(sent[2].body.page, 1);
  assert.equal('snapshotId' in sent[2].body, false);
});

test('directory totals and filtered count remain distinct across pagination', async () => {
  const requests = [];
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      const request = JSON.parse(options.body);
      requests.push(request);
      return Response.json(
        payload({
          users: [user({ uid: 'page-' + request.page })],
          counts: {
            total: 30,
            student: 5,
            teacher: 2,
            admin: 1,
            pending: 20,
            other: 2,
            enabled: 28,
            disabled: 2,
          },
          filteredTotal: 21,
          page: request.page,
          pageCount: 2,
        }),
      );
    },
  });
  await controller.load();
  await controller.load({ page: 2 });
  assert.equal(controller.state.page, 2);
  assert.equal(controller.state.filteredTotal, 21);
  assert.equal(controller.state.counts.total, 30);
  assert.equal(controller.state.users[0].uid, 'page-2');
  await controller.updateFilters({ role: 'student' });
  assert.equal(requests.at(-1).page, 1);
});

test('pending directory results cannot restore account data after logout/reset', async () => {
  let resolveFetch, signal;
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) => {
      signal = options.signal;
      return new Promise(resolve => {
        resolveFetch = resolve;
      });
    },
  });
  controller.setQuery('private-search');
  const request = controller.load();
  await waitForTask();
  controller.reset();
  assert.equal(signal.aborted, true);
  resolveFetch(Response.json(payload()));
  await request;
  assert.equal(controller.state.query, '');
  assert.equal(controller.state.snapshotId, '');
  assert.equal(controller.state.users.length, 0);
  assert.equal(controller.state.counts, null);
  assert.equal(controller.state.loading, false);
});

test('an old token lookup cannot start a request after reset', async () => {
  let resolveToken,
    calls = 0;
  const controller = createAdminDirectoryController({
    getToken: () =>
      new Promise(resolve => {
        resolveToken = resolve;
      }),
    fetchImpl: async () => {
      calls++;
      return Response.json(payload());
    },
  });
  const request = controller.load();
  controller.reset();
  resolveToken('synthetic-token');
  await request;
  assert.equal(calls, 0);
  assert.equal(controller.state.users.length, 0);
});

test('new queries discard late fetches and preserve the latest result', async () => {
  const pending = [];
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async (url, options) =>
      new Promise(resolve =>
        pending.push({ resolve, body: JSON.parse(options.body), signal: options.signal }),
      ),
  });
  const old = controller.load();
  await waitForTask();
  controller.setQuery('latest');
  const latest = controller.load();
  await waitForTask();
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(Response.json(payload({ users: [user({ uid: 'latest-user' })] })));
  await latest;
  pending[0].resolve(Response.json(payload({ users: [user({ uid: 'old-user' })] })));
  await old;
  assert.equal(controller.state.users[0].uid, 'latest-user');
  assert.equal(controller.state.appliedQuery, 'latest');
  assert.equal(controller.state.loading, false);
});

test('loading and every failed request clear previous users and global counts without retrying', async () => {
  let calls = 0,
    resolveFetch;
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return Response.json(payload());
      return new Promise(resolve => {
        resolveFetch = resolve;
      });
    },
  });
  await controller.load();
  const changed = controller.load({ page: 1 });
  assert.equal(controller.state.users.length, 0);
  assert.equal(controller.state.counts, null);
  assert.equal(controller.state.loading, true);
  await waitForTask();
  resolveFetch(
    Response.json(
      { code: 'DIRECTORY_CHANGED', message: 'do-not-render-upstream-content' },
      { status: 409 },
    ),
  );
  await changed;
  assert.equal(calls, 2);
  assert.equal(controller.state.users.length, 0);
  assert.equal(controller.state.counts, null);
  assert.equal(controller.state.snapshotId, '');
  assert.equal(controller.state.errorCode, 'DIRECTORY_CHANGED');
  assert.doesNotMatch(controller.state.error, /do-not-render/);
});

for (const [status, code] of [
  [401, 'AUTH_REQUIRED'],
  [403, 'ADMIN_REQUIRED'],
  [500, 'DIRECTORY_UNAVAILABLE'],
]) {
  test(`directory HTTP ${status} hides previous data and uses a safe message`, async () => {
    let round = 0;
    const controller = createAdminDirectoryController({
      getToken: async () => 'synthetic-token',
      fetchImpl: async () =>
        ++round === 1
          ? Response.json(payload())
          : Response.json({ message: 'sensitive upstream error' }, { status }),
    });
    await controller.load();
    await controller.load();
    assert.equal(controller.state.users.length, 0);
    assert.equal(controller.state.counts, null);
    assert.equal(controller.state.errorCode, code);
    assert.doesNotMatch(controller.state.error, /sensitive/);
  });
}

test('incomplete or inconsistent responses fail closed instead of claiming complete totals', async () => {
  const invalid = [
    payload({ complete: false }),
    payload({ counts: { ...payload().counts, total: 2 } }),
    payload({ pageCount: 2 }),
    payload({ users: [user({ role: 'unsupported' })] }),
  ];
  for (const data of invalid) {
    const controller = createAdminDirectoryController({
      getToken: async () => 'synthetic-token',
      fetchImpl: async () => Response.json(data),
    });
    await controller.load();
    assert.equal(controller.state.complete, false);
    assert.equal(controller.state.loaded, false);
    assert.equal(controller.state.counts, null);
    assert.equal(controller.state.users.length, 0);
    assert.equal(controller.state.errorCode, 'DIRECTORY_UNAVAILABLE');
  }
});

test('transport and token errors never expose raw exception text', async () => {
  for (const deps of [
    {
      getToken: async () => {
        throw Error('private token detail');
      },
      fetchImpl: async () => Response.json(payload()),
    },
    {
      getToken: async () => 'synthetic-token',
      fetchImpl: async () => {
        throw Error('private transport detail');
      },
    },
  ]) {
    const controller = createAdminDirectoryController(deps);
    await controller.load();
    assert.equal(controller.state.counts, null);
    assert.doesNotMatch(controller.state.error, /private/);
  }
});

test('authorization failures notify the app once, while reset and stale denials cannot hide a new session', async () => {
  const denied = [];
  let resolveOld;
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    onAccessDenied: code => denied.push(code),
    fetchImpl: async () =>
      new Promise(resolve => {
        resolveOld = resolve;
      }),
  });
  const old = controller.load();
  await waitForTask();
  controller.reset();
  resolveOld(Response.json({ code: 'ADMIN_REQUIRED' }, { status: 403 }));
  await old;
  assert.deepEqual(denied, []);
  const rejected = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    onAccessDenied: code => denied.push(code),
    fetchImpl: async () => Response.json({ code: 'ADMIN_REQUIRED' }, { status: 403 }),
  });
  await rejected.load();
  assert.deepEqual(denied, ['ADMIN_REQUIRED']);
  assert.equal(rejected.state.counts, null);
  rejected.reset();
  assert.deepEqual(denied, ['ADMIN_REQUIRED']);
  const tokenFailure = createAdminDirectoryController({
    getToken: async () => {
      throw Error('private-token-error');
    },
    onAccessDenied: code => denied.push(code),
  });
  await tokenFailure.load();
  assert.deepEqual(denied, ['ADMIN_REQUIRED', 'AUTH_REQUIRED']);
  assert.equal(tokenFailure.state.errorCode, 'AUTH_REQUIRED');
});

test('typing clears the old result page, keeps search in memory and waits for explicit submission', async () => {
  let calls = 0;
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async () => {
      calls++;
      return Response.json(payload());
    },
  });
  await controller.load();
  controller.setQuery('이름 검색');
  assert.equal(calls, 1);
  assert.equal(controller.state.page, 1);
  assert.equal(controller.state.counts, null);
  assert.equal(controller.state.users.length, 0);
  assert.equal(controller.state.snapshotId, 'snapshot-one');
  assert.equal(controller.state.query, '이름 검색');
  controller.setQuery('x'.repeat(121));
  assert.equal(controller.state.query.length, 120);
  assert.equal(calls, 1);
});

test('directory sanitizes rows and never marks disabled or other accounts as approval eligible', async () => {
  const rows = [
    user({ uid: 'disabled', disabled: true, providerCredential: 'not-retained' }),
    user({ uid: 'other', role: 'other', customClaims: { role: 'admin' } }),
  ];
  const controller = createAdminDirectoryController({
    getToken: async () => 'synthetic-token',
    fetchImpl: async () =>
      Response.json(
        payload({
          users: rows,
          counts: {
            total: 2,
            student: 0,
            teacher: 0,
            admin: 0,
            pending: 1,
            other: 1,
            enabled: 1,
            disabled: 1,
          },
          filteredTotal: 2,
        }),
      ),
  });
  await controller.load();
  assert.deepEqual(
    controller.state.users.map(row => row.approvalEligible),
    [false, false],
  );
  assert.equal('providerCredential' in controller.state.users[0], false);
  assert.equal('customClaims' in controller.state.users[1], false);
});

test('directory rendering escapes account, class, query and error content and offers approval only through the existing flow', () => {
  const row = user({
    uid: '<uid>',
    displayName: '<script>bad</script>',
    email: '" onmouseover="bad',
    classes: [{ id: 'class', name: '<img src=x>' }],
    membershipStatus: 'verified',
  });
  const html = renderAdminDirectory({
    ...payload({ users: [row] }),
    loaded: true,
    query: '"><script>query</script>',
  });
  assert.doesNotMatch(html, /<script>|<img src=x>| onmouseover="bad/);
  assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /data-action="directory-approval"/);
  assert.match(html, /가입 승인에서 확인/);
  assert.doesNotMatch(html, /data-action="admin-select"|id="approval-form"/);
  const errorHtml = renderAdminDirectory({ error: '<script>error</script>' });
  assert.match(errorHtml, /role="alert"/);
  assert.doesNotMatch(errorHtml, /<script>/);
});

test('directory rendering distinguishes initial, loading, empty, error and paginated complete results', () => {
  assert.match(renderAdminDirectory(), /사용자 목록을 조회하면/);
  const loading = renderAdminDirectory({ loading: true });
  assert.match(loading, /aria-busy="true"/);
  assert.doesNotMatch(loading, /<table/);
  const empty = renderAdminDirectory({ ...payload({ users: [], filteredTotal: 0 }), loaded: true });
  assert.match(empty, /조건에 맞는 사용자가 없습니다/);
  const complete = renderAdminDirectory({ ...payload(), loaded: true });
  assert.match(complete, /조회 목록 기준/);
  assert.match(complete, /조건에 맞는 사용자/);
  assert.match(complete, /tabindex="0" role="region"/);
  assert.match(complete, /id="admin-directory-next"[^>]*disabled/);
  const hidden = renderAdminDirectory({ ...payload(), loaded: true, error: '권한 확인 실패' });
  assert.doesNotMatch(hidden, /<table/);
  assert.match(hidden, /이전 조회 결과는 숨겼습니다/);
  const ids = [...loading.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});
