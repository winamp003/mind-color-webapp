import { dateKey } from './data.js';
import { validateDraft, hasPersistentContent } from './domain.js';
import { createReflectionStore } from './reflection-store.js';
import { demoHistorySamples } from './demo-history-samples.js';
export const DEMO_STUDENT_UID = 'demo-student-memory-only';
export function createDemoRepository() {
  let records = [],
    stopped = false;
  // Stage 7: "마음 돌아보기" notes of this tab only, forgotten on reload or exit.
  const notes = new Map();
  const reflections = createReflectionStore({
    read: async id => notes.get(id) || null,
    write: async (id, text) => {
      notes.set(id, { text, updatedAt: Date.now() });
      return notes.get(id);
    },
    erase: async id => {
      notes.delete(id);
    },
  });
  return {
    get records() {
      return stopped ? [] : structuredClone(records);
    },
    get reflections() {
      return stopped ? null : reflections;
    },
    get hasSamples() {
      return records.some(record => record.id.startsWith('demo-history-sample-'));
    },
    // Synthetic past records for the 마음 달력 screen, only when the demo student asks for them.
    loadSamples() {
      if (stopped || this.hasSamples) return;
      const samples = demoHistorySamples(DEMO_STUDENT_UID, dateKey());
      records = [...records, ...samples.records];
      for (const [id, text] of samples.reflections)
        if (!notes.has(id)) notes.set(id, { text, updatedAt: Date.now() });
    },
    async save(draft) {
      if (stopped) throw Error('체험이 종료되었어요.');
      const error = validateDraft(draft);
      if (error) throw Error(error);
      if (draft.shared || draft.submitted)
        throw Error('체험 기록은 실제 교사에게 공유하거나 제출하지 않습니다.');
      const previous = records.find(record => record.id === draft.id);
      if (draft.id && !previous) throw Error('체험 기록을 찾을 수 없어요.');
      const record = {
        id: previous?.id || crypto.randomUUID(),
        studentId: DEMO_STUDENT_UID,
        date: previous?.date || draft.date || dateKey(),
        title: (draft.title || '').trim(),
        body: (draft.body || '').trim(),
        color: draft.color,
        colorName: draft.colorName,
        emotions: [...(draft.emotions || [])],
        photo: '',
        photoName: '',
        shared: false,
        submitted: false,
        feedback: '',
        temporary: !hasPersistentContent(draft),
        // A confirmed summary stays with its record when another activity is edited.
        ...(draft.mindSummary !== undefined
          ? { mindSummary: structuredClone(draft.mindSummary) }
          : {}),
      };
      records = previous
        ? records.map(item => (item.id === record.id ? record : item))
        : [record, ...records];
      return { record: structuredClone(record), persisted: false };
    },
    async remove(id) {
      if (stopped) throw Error('체험이 종료되었어요.');
      records = records.filter(record => record.id !== id);
    },
    stop() {
      stopped = true;
      records = [];
      notes.clear();
      reflections.stop();
    },
  };
}
