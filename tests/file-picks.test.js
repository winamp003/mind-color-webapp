// A file chosen while the page was redrawn (src/file-picks.js): the choice is passed on to the
// input with the same id that took the old one's place, and only then.
import test from 'node:test';
import assert from 'node:assert/strict';
import { forwardFilePick, keepFilePicks } from '../src/file-picks.js';

function fileInput(id, { connected = true, disabled = false, files = [] } = {}) {
  const listeners = [];
  return {
    id,
    type: 'file',
    disabled,
    isConnected: connected,
    files,
    value: files.length ? 'C:\\fakepath\\' + files[0].name : '',
    events: [],
    addEventListener(type, listener) {
      listeners.push({ type, listener });
    },
    listeners,
    dispatchEvent(event) {
      this.events.push(event);
      return true;
    },
  };
}
const page = inputs => ({
  querySelector: selector => inputs.find(input => '#' + input.id === selector) || null,
  querySelectorAll: selector => {
    assert.equal(selector, 'input[type="file"][id]');
    return inputs;
  },
});
const chosen = [{ name: 'roster-sample.xlsx' }];

test('a choice on an input that left the page goes to the input that replaced it', () => {
  const old = fileInput('roster-file', { connected: false, files: chosen });
  const current = fileInput('roster-file');
  assert.equal(forwardFilePick(page([current]), old), true);
  assert.equal(current.files, chosen);
  assert.equal(current.events.length, 1);
  assert.equal(current.events[0].type, 'change');
  assert.equal(current.events[0].bubbles, true);
});

test('nothing is passed on while the input is still on the page or nothing was chosen', () => {
  const current = fileInput('roster-file');
  const onPage = fileInput('roster-file', { files: chosen });
  assert.equal(forwardFilePick(page([current]), onPage), false);
  const empty = fileInput('roster-file', { connected: false });
  assert.equal(forwardFilePick(page([current]), empty), false);
  assert.equal(current.events.length, 0);
});

test('nothing is passed on to a missing, switched-off or different input', () => {
  const old = () => fileInput('photo-file', { connected: false, files: chosen });
  // Another page or signed out: no input with that id.
  assert.equal(forwardFilePick(page([fileInput('roster-file')]), old()), false);
  // Switched off while something runs: the page says the choice cannot be taken now.
  const off = fileInput('photo-file', { disabled: true });
  assert.equal(forwardFilePick(page([off]), old()), false);
  assert.equal(off.events.length, 0);
  const text = { ...fileInput('photo-file'), type: 'text' };
  assert.equal(forwardFilePick(page([text]), old()), false);
  // An input without an id cannot be found again.
  const noId = fileInput('', { connected: false, files: chosen });
  assert.equal(forwardFilePick(page([fileInput('')]), noId), false);
});

test('each file input is watched once, and the watcher passes a later choice on', () => {
  const old = fileInput('camera-file');
  const root = page([old]);
  keepFilePicks(root);
  keepFilePicks(root);
  assert.equal(old.listeners.length, 1);
  assert.equal(old.listeners[0].type, 'change');
  // The page is redrawn: the old input leaves, a new one with the same id takes its place.
  const current = fileInput('camera-file');
  old.isConnected = false;
  old.files = chosen;
  const redrawn = page([current]);
  root.querySelector = redrawn.querySelector;
  old.listeners[0].listener();
  assert.equal(current.files, chosen);
  assert.equal(current.events.length, 1);
});
