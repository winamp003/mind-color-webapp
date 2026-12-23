// Stage 7: tab memory for the student's own "마음 돌아보기" notes. The storage adapter (Firestore in
// the real app, a Map in the DEV demo) reads, writes and erases one note; this keeps what was read,
// the unsaved drafts and the stop rule in one place. stop() runs on logout or account change and
// forgets every note and draft, and a late answer after stop() is never kept.
import { parseReflectionId, reflectionError } from './student-history.js';

const entryOf = value =>
  value && typeof value.text === 'string'
    ? { text: value.text, updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : null }
    : null;

export function createReflectionStore({ read, write, erase }) {
  let stopped = false;
  const saved = new Map(),
    drafts = new Map();
  const check = id => {
    if (stopped) throw Error('REFLECTIONS_STOPPED');
    if (!parseReflectionId(id)) throw Error('INVALID_REFLECTION');
  };
  return {
    // undefined: not read yet. null: no note for this period. Otherwise { text, updatedAt }.
    peek(id) {
      if (stopped || !saved.has(id)) return undefined;
      const value = saved.get(id);
      return value ? { ...value } : null;
    },
    draft(id) {
      return stopped ? undefined : drafts.get(id);
    },
    setDraft(id, text) {
      if (stopped || !parseReflectionId(id)) return;
      if (typeof text === 'string') drafts.set(id, text);
      else drafts.delete(id);
    },
    // Periods whose typed text differs from the saved note: the leave question asks about these.
    unsaved() {
      if (stopped) return [];
      return [...drafts]
        .filter(([id, text]) => text.trim() !== (saved.get(id)?.text ?? '').trim())
        .map(([id]) => id);
    },
    discardDrafts() {
      drafts.clear();
    },
    async load(id) {
      check(id);
      const value = entryOf(await read(id));
      if (stopped) throw Error('REFLECTIONS_STOPPED');
      saved.set(id, value);
      return value ? { ...value } : null;
    },
    async save(id, text) {
      check(id);
      const error = reflectionError(text);
      if (error) throw Error(error);
      const value = entryOf(await write(id, text.trim()));
      if (stopped) throw Error('REFLECTIONS_STOPPED');
      saved.set(id, value);
      return value ? { ...value } : null;
    },
    async remove(id) {
      check(id);
      await erase(id);
      if (stopped) throw Error('REFLECTIONS_STOPPED');
      saved.set(id, null);
    },
    stop() {
      stopped = true;
      saved.clear();
      drafts.clear();
    },
  };
}
