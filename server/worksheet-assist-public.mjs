// Shared strict check for the schemaVersion 2 public copy (AI 도움 단계).
// The PDF and the PPTX writers both run this before drawing anything so the
// two files can only come from the same approved, hashed public version.
import { createHash } from 'node:crypto';
import { worksheetHash, WorksheetError } from './learning-worksheet-core.mjs';
import { SLIDE_STYLE, WORKSHEET_TEMPLATES } from './learning-assist-levels.mjs';

const KEYS = [
  'schemaVersion',
  'id',
  'version',
  'hash',
  'title',
  'subject',
  'unit',
  'fixed',
  'studentAssessment',
  'layout',
  'intro',
  'activities',
  'items',
  'closing',
  'practice',
  'slides',
];
export const ASSIST_PUBLIC_FIXED = Object.freeze([
  'topic',
  'learningObjectives',
  'achievementStandards',
  'coreContent',
  'requiredTasks',
  'points',
  'achievementLevel',
]);
const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const sha = value => createHash('sha256').update(value).digest('hex');

export function isAssistPublicVersion(value) {
  return plain(value) && value.schemaVersion === 2;
}

/**
 * Validates a schemaVersion 2 public version. `prefix` is 'PDF' or 'PPTX' so the
 * caller keeps its own error codes. Returns the same object.
 */
export function validateAssistPublicVersion(version, prefix) {
  const invalid = () => {
    throw new WorksheetError(422, prefix + '_PUBLIC_CONTENT_INVALID');
  };
  const only = (value, allowed) => {
    if (!plain(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid();
  };
  const text = (value, max = 5000, empty = false) => {
    if (
      typeof value !== 'string' ||
      value.length > max ||
      (!empty && !value.trim()) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    )
      invalid();
    return value;
  };
  const count = (value, min, max) => {
    if (!Number.isInteger(value) || value < min || value > max) invalid();
    return value;
  };
  const list = (value, min, max) => {
    if (!Array.isArray(value) || value.length < min || value.length > max) invalid();
    return value;
  };
  const cell = value => {
    only(value, ['text', 'ref']);
    text(value.text, 60, true);
    if (value.ref !== null) {
      only(value.ref, ['itemId', 'block', 'start', 'end']);
      text(value.ref.itemId, 128);
      for (const key of ['block', 'start', 'end']) count(value.ref[key], 0, 100000);
    }
  };
  const simpleTable = (value, cellMax = 400) => {
    only(value, ['headers', 'rows']);
    list(value.headers, 1, 6).forEach(h => text(h, 60));
    list(value.rows, 0, 30).forEach(row => {
      if (list(row, 1, 6).length !== value.headers.length) invalid();
      row.forEach(c => text(c, cellMax, true));
    });
  };

  only(version, KEYS);
  if (
    version.schemaVersion !== 2 ||
    typeof version.id !== 'string' ||
    !Number.isInteger(version.version) ||
    version.version < 1 ||
    !/^[a-f0-9]{64}$/.test(version.hash || '') ||
    !['worksheet', 'template', 'redesign'].includes(version.layout)
  )
    invalid();
  const { hash, ...content } = version;
  if (worksheetHash(content) !== hash) throw new WorksheetError(409, prefix + '_VERSION_MISMATCH');
  only(version.fixed, ASSIST_PUBLIC_FIXED);
  for (const key of ASSIST_PUBLIC_FIXED) text(version.fixed[key]);
  text(version.title, 100);
  text(version.subject, 80);
  text(version.unit, 100);
  text(version.studentAssessment ?? '', 2000, true);
  if (version.intro !== null) {
    only(version.intro, ['title', 'text']);
    text(version.intro.title, 200);
    text(version.intro.text, 2000);
  }
  list(version.activities, 0, 10);
  for (const activity of version.activities) {
    only(activity, ['id', 'title', 'text']);
    text(activity.id, 40);
    text(activity.title, 200);
    text(activity.text, 2000, true);
  }
  const activityIds = version.activities.map(a => a.id);
  if (new Set(activityIds).size !== activityIds.length) invalid();
  if (version.closing !== null) text(version.closing, 2000);
  if (version.practice !== null) {
    only(version.practice, ['title', 'text', 'graded']);
    text(version.practice.title, 200);
    text(version.practice.text, 2000);
    if (version.practice.graded !== false) invalid();
  }
  list(version.items, 1, 30);
  if (new Set(version.items.map(item => item.id)).size !== version.items.length) invalid();
  for (const item of version.items) {
    only(item, [
      'id',
      'prompt',
      'points',
      'answerLines',
      'blocks',
      'visuals',
      'template',
      'activity',
    ]);
    text(item.id, 128);
    text(item.prompt);
    if (!Number.isFinite(item.points) || item.points < 0 || item.points > 1000) invalid();
    count(item.answerLines, 0, 30);
    list(item.blocks, 0, 20);
    for (const block of item.blocks) {
      if (block.type === 'paragraph' || block.type === 'formula') {
        only(block, ['type', 'text']);
        text(block.text, 4000);
      } else if (block.type === 'table') {
        only(block, ['type', 'headers', 'rows']);
        simpleTable({ headers: block.headers, rows: block.rows });
      } else if (block.type === 'image') {
        only(block, ['type', 'mediaType', 'dataBase64', 'alt', 'sha256']);
        text(block.alt, 200);
        if (
          !['image/png', 'image/jpeg'].includes(block.mediaType) ||
          typeof block.dataBase64 !== 'string' ||
          block.dataBase64.length > 90000 ||
          !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(block.dataBase64) ||
          Buffer.from(block.dataBase64, 'base64').length > 65536 ||
          sha(Buffer.from(block.dataBase64, 'base64')) !== block.sha256
        )
          throw new WorksheetError(422, prefix + '_IMAGE_INVALID');
      } else invalid();
    }
    list(item.visuals, 0, 4);
    for (const visual of item.visuals) {
      if (visual.kind === 'table' || visual.kind === 'blank-table') {
        only(visual, ['kind', 'headers', 'rows', 'alt']);
        list(visual.headers, 2, 6).forEach(h => text(h, 40));
        list(visual.rows, 1, 12).forEach(row => {
          if (list(row, 2, 6).length !== visual.headers.length) invalid();
          row.forEach(cell);
        });
      } else if (visual.kind === 'flow') {
        only(visual, ['kind', 'nodes', 'alt']);
        list(visual.nodes, 2, 8).forEach(cell);
      } else if (visual.kind === 'structure') {
        only(visual, ['kind', 'root', 'children', 'alt']);
        cell(visual.root);
        list(visual.children, 2, 6).forEach(cell);
      } else invalid();
      text(visual.alt, 1000);
    }
    if (item.template !== null) {
      only(item.template, ['kind', 'materialFrom', 'fields', 'recordTable', 'selfCheck']);
      if (!WORKSHEET_TEMPLATES.includes(item.template.kind)) invalid();
      if (item.template.materialFrom !== null) text(item.template.materialFrom, 128);
      list(item.template.fields, 1, 6);
      let lines = 0;
      for (const field of item.template.fields) {
        only(field, ['label', 'lines', 'mode']);
        text(field.label, 40);
        count(field.lines, 0, 30);
        if (!['write', 'check'].includes(field.mode)) invalid();
        if (field.mode === 'write') lines += field.lines;
      }
      if (lines < item.answerLines) invalid();
      if (item.template.recordTable !== null) simpleTable(item.template.recordTable, 60);
      list(item.template.selfCheck, 0, 6).forEach(v => text(v, 60));
    }
    if (version.layout === 'redesign') {
      if (!activityIds.includes(item.activity)) invalid();
    } else if (item.activity !== null) invalid();
  }
  if (version.slides !== null) validateDeck(version, { invalid, only, text, list, count });
  return version;
}

function validateDeck(version, { invalid, only, text, list, count }) {
  const deck = version.slides;
  only(deck, ['style', 'slides']);
  only(deck.style, Object.keys(SLIDE_STYLE));
  for (const [key, value] of Object.entries(SLIDE_STYLE)) if (deck.style[key] !== value) invalid();
  list(deck.slides, 1, 200);
  const itemIds = version.items.map(item => item.id);
  const scored = [];
  const validateMaterial = material => {
    only(material, ['label', 'fromItemId', 'paragraphs', 'images', 'table', 'diagram', 'alt']);
    text(material.label, 60);
    if (!itemIds.includes(material.fromItemId)) invalid();
    list(material.paragraphs, 0, 20).forEach(v => text(v, 4000));
    const source = version.items.find(v => v.id === material.fromItemId);
    list(material.images, 0, 6).forEach(image => {
      only(image, ['block', 'alt']);
      count(image.block, 0, 19);
      text(image.alt, 200);
      if (source.blocks[image.block]?.type !== 'image') invalid();
    });
    if (material.table !== null) {
      only(material.table, ['headers', 'rows']);
      list(material.table.headers, 1, 6).forEach(h => text(h, 60));
      list(material.table.rows, 0, 30).forEach(row => {
        if (list(row, 1, 6).length !== material.table.headers.length) invalid();
        row.forEach(c => text(c, 400, true));
      });
    }
    if (material.diagram !== null) {
      const diagram = material.diagram;
      if (diagram.kind === 'flow') only(diagram, ['kind', 'nodes']);
      else if (diagram.kind === 'structure') {
        only(diagram, ['kind', 'root', 'nodes']);
        text(diagram.root, 60);
      } else invalid();
      list(diagram.nodes, 2, 8).forEach(v => text(v, 60));
    }
    if (material.alt !== null) text(material.alt, 1000);
  };
  for (const slide of deck.slides) {
    if (['title', 'intro', 'closing'].includes(slide.kind)) {
      only(slide, ['kind', 'heading', 'lines']);
      text(slide.heading, 200);
      list(slide.lines, 0, 6).forEach(v => text(v, 2000, true));
      continue;
    }
    if (slide.kind === 'material') {
      only(slide, ['kind', 'heading', 'material']);
      text(slide.heading, 200);
      if (!plain(slide.material)) invalid();
      validateMaterial(slide.material);
      continue;
    }
    if (slide.kind !== 'question') invalid();
    only(slide, [
      'kind',
      'itemId',
      'heading',
      'points',
      'continued',
      'text',
      'material',
      'answer',
      'template',
    ]);
    if (!itemIds.includes(slide.itemId)) invalid();
    text(slide.heading, 200);
    text(slide.text, 5000, true);
    if (typeof slide.continued !== 'boolean') invalid();
    if (slide.points !== null) {
      const item = version.items.find(v => v.id === slide.itemId);
      if (slide.points !== item.points || slide.continued) invalid();
      scored.push(slide.itemId);
    }
    if (slide.material !== null) validateMaterial(slide.material);
    if (slide.answer !== null) {
      only(slide.answer, ['fields']);
      list(slide.answer.fields, 1, 6).forEach(field => {
        only(field, ['label', 'lines']);
        text(field.label, 40);
        count(field.lines, 0, 30);
      });
    }
    if (slide.template !== null) {
      only(slide.template, ['kind', 'recordTable', 'selfCheck']);
      if (!WORKSHEET_TEMPLATES.includes(slide.template.kind)) invalid();
      if (slide.template.recordTable !== null) {
        only(slide.template.recordTable, ['headers', 'rows']);
        list(slide.template.recordTable.headers, 1, 6).forEach(h => text(h, 60));
        list(slide.template.recordTable.rows, 0, 12).forEach(row => {
          if (list(row, 1, 6).length !== slide.template.recordTable.headers.length) invalid();
          row.forEach(c => text(c, 60, true));
        });
      }
      list(slide.template.selfCheck, 0, 6).forEach(v => text(v, 60));
    }
  }
  // Points are counted once per original item, however many slides it spans.
  if (scored.length !== itemIds.length || new Set(scored).size !== itemIds.length) invalid();
  for (const id of itemIds)
    if (!deck.slides.some(s => s.kind === 'question' && s.itemId === id && s.answer)) invalid();
}
