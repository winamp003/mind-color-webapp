import test from 'node:test';
import assert from 'node:assert/strict';
import { createLearningWorksheetController } from '../src/learning-worksheets.js';
const ok = value =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
function setup(fetchImpl = async () => ok({})) {
  const calls = [],
    controller = createLearningWorksheetController({
      getToken: async () => 'synthetic-only',
      fetchImpl: async (url, options) => {
        calls.push(JSON.parse(options.body));
        return fetchImpl(url, options);
      },
    });
  controller.context({ role: 'teacher', classId: 'class-a' });
  controller.setActive(true);
  return { controller, calls };
}
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
test('upload read completing after class change or screen exit sends no request', async () => {
  for (const leave of [
    c => c.context({ role: 'teacher', classId: 'class-b' }),
    c => c.setActive(false),
    c => c.reset(),
  ]) {
    const { controller: c, calls } = setup(),
      read = deferred(),
      input = {
        id: 'worksheet-upload',
        value: '',
        files: [{ name: 'synthetic.pdf', size: 12, arrayBuffer: () => read.promise }],
      };
    const pending = c.change({ target: input });
    leave(c);
    read.resolve(new Uint8Array([1, 2]).buffer);
    await pending;
    assert.equal(calls.length, 0);
    assert.equal(c.state.asset, null);
  }
});
test('a failed file read is a safe visible error, not an unhandled rejection', async () => {
  const { controller: c, calls } = setup();
  await c.change({
    target: {
      id: 'worksheet-upload',
      files: [
        {
          name: 'synthetic.pdf',
          size: 12,
          arrayBuffer: async () => {
            throw Error('PRIVATE_FILE_ERROR');
          },
        },
      ],
    },
  });
  assert.equal(calls.length, 0);
  assert.ok(c.state.error);
  assert.doesNotMatch(c.state.error, /PRIVATE_FILE_ERROR/);
});
test('late HTTP response cannot populate a reset session', async () => {
  const delayed = deferred(),
    { controller: c } = setup(() => delayed.promise),
    pending = c.click('worksheet-open', { dataset: { id: 'old' } });
  c.reset();
  delayed.resolve(ok({ worksheet: { id: 'old' } }));
  await pending;
  assert.equal(c.state.worksheet, null);
  assert.equal(c.state.classId, '');
  assert.deepEqual(c.state.sources, []);
});
test('switching deliveries clears the old public view before a failed read', async () => {
  let fail = false;
  const { controller: c } = setup(() =>
    fail
      ? new Response(JSON.stringify({ code: 'DELIVERY_NOT_FOUND' }), { status: 404 })
      : ok({ publicVersion: { title: 'old' } }),
  );
  c.context({ role: 'student', classId: 'class-a' });
  await c.click('worksheet-student-open', { dataset: { id: 'old' } });
  assert.ok(c.state.publicVersion);
  fail = true;
  await c.click('worksheet-student-open', { dataset: { id: 'new' } });
  assert.equal(c.state.publicVersion, null);
  assert.equal(c.state.selectedDelivery, '');
});
test('source withdrawal and consent errors clear loaded teacher private state', async () => {
  const sheet = {
    id: 'sheet',
    studentId: 'student',
    support: { useEmotion: true, emotionSourceId: 'source' },
    base: { title: 'safe original' },
  };
  const { controller: c } = setup(() => ok({ worksheet: sheet }));
  c.context({
    role: 'teacher',
    classId: 'class-a',
    sources: [{ id: 'source', studentId: 'student' }],
  });
  await c.click('worksheet-open', { dataset: { id: 'sheet' } });
  assert.ok(c.state.worksheet);
  c.context({ role: 'teacher', classId: 'class-a', sources: [] });
  assert.equal(c.state.worksheet, null);
  assert.equal(c.state.publicVersion, null);
  assert.ok(c.state.error);
  const second = setup(
    () => new Response(JSON.stringify({ code: 'LEARNING_CONSENT_REQUIRED' }), { status: 409 }),
  ).controller;
  second.state.worksheet = { id: 'sheet', revision: 1 };
  await second.click('worksheet-search', {});
  assert.equal(second.state.worksheet, null);
});
test('student choice clears the previous emotion source and reset clears presentation state', async () => {
  const { controller: c } = setup();
  c.state.form.emotionSourceId = 'old';
  await c.change({ target: { dataset: { wsField: 'studentId' }, value: 'new-student' } });
  assert.equal(c.state.form.studentId, 'new-student');
  assert.equal(c.state.form.emotionSourceId, '');
  c.state.editing = true;
  c.state.basic = true;
  c.reset();
  assert.equal(c.state.editing, false);
  assert.equal(c.state.basic, false);
});
test('inactive controller refuses mutations and outgoing values are snapshotted before token wait', async () => {
  const { controller: c, calls } = setup();
  c.setActive(false);
  await c.submit({ id: 'worksheet-original-form' });
  assert.equal(calls.length, 0);
  const token = deferred(),
    sent = [];
  const d = createLearningWorksheetController({
    getToken: () => token.promise,
    fetchImpl: async (_url, options) => {
      sent.push(JSON.parse(options.body));
      return ok({});
    },
  });
  d.context({ role: 'teacher', classId: 'class-a' });
  d.setActive(true);
  d.state.form.originalText = 'original';
  const pending = d.submit({ id: 'worksheet-original-form' });
  d.state.form.originalText = 'changed';
  token.resolve('synthetic');
  await pending;
  assert.equal(sent[0].text, 'original');
});

test('target roster removal and fresh role denial immediately hide private detail and lists', async () => {
  const { controller: c } = setup();
  c.state.worksheet = { studentId: 'gone', support: { useEmotion: false } };
  c.context({ role: 'teacher', classId: 'class-a', students: [] });
  assert.equal(c.state.worksheet, null);
  for (const code of ['TEACHER_REQUIRED', 'STUDENT_REQUIRED', 'FORBIDDEN']) {
    const { controller: d } = setup(() => new Response(JSON.stringify({ code }), { status: 403 }));
    d.state.worksheet = { id: 'old', revision: 1 };
    d.state.worksheets = [{ id: 'old' }];
    await d.click('worksheet-search', {});
    assert.equal(d.state.worksheet, null);
    assert.deepEqual(d.state.worksheets, []);
  }
});
test('a file read is discarded when leaving worksheets for consent settings', async () => {
  const { controller: c, calls } = setup(),
    read = deferred();
  c.setActive(true, 'worksheets');
  const pending = c.change({
    target: {
      id: 'worksheet-upload',
      files: [{ name: 'synthetic.pdf', size: 12, arrayBuffer: () => read.promise }],
    },
  });
  c.setActive(true, 'settings');
  read.resolve(new ArrayBuffer(12));
  await pending;
  assert.equal(calls.length, 0);
});

test('replacing an uploaded original discards the earlier file read even in the same class', async () => {
  const { controller: c, calls } = setup(),
    first = deferred();
  const field = (name, arrayBuffer) => ({
    target: { id: 'worksheet-upload', files: [{ name, size: 12, arrayBuffer }] },
  });
  const pending = c.change(field('earlier.pdf', () => first.promise));
  await c.change(field('latest.pdf', async () => new ArrayBuffer(12)));
  first.resolve(new ArrayBuffer(12));
  await pending;
  assert.deepEqual(
    calls.map(v => v.name),
    ['latest.pdf'],
  );
});
