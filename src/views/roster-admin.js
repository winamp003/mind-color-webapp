// 학생 명렬 on the administrator's 사용자 page (가입·승인 개편 v2 2단계, src/roster-admin.js).
// Every value from the server or the file is escaped. The preview shows counts and numbers only;
// no student name and no memo text reaches this page. Results are drawn right below the step
// that asked for them, and src/roster-admin.js brings them into view.
import { escapeHtml as esc } from '../ui.js';

const sheetReasons = {
  SUMMARY_SHEET: '전체 현황 시트라 읽지 않았어요.',
  HIDDEN_SHEET: '숨긴 시트라 읽지 않았어요.',
  NOT_A_WORKSHEET: '명렬 표가 아닌 시트예요.',
  EXTERNAL_SHEET: '다른 파일에 연결된 시트예요.',
  TITLE_NOT_FOUND: 'A1 칸에서 학년도와 반을 찾지 못했어요.',
  NO_CLASS_TABLE: '그 학년도 학급표가 아직 없어요.',
  CLASS_NOT_IN_TABLE: '학급표에 없는 학과·반이에요.',
  HEADER_NOT_FOUND: '3행에 번호·성명 제목이 없어요.',
  CELL_UNREADABLE: '번호나 이름 칸에 읽을 수 없는 값(수식 등)이 있어요.',
};
const excludedReasons = {
  DUPLICATE_CLASS: '같은 반이 다른 시트에도 있어서 저장하지 않아요.',
  EMPTY_SHEET: '학생이 한 명도 없어서 저장하지 않아요.',
  DUPLICATE_NUMBER: '겹치는 학번이 있어서 저장하지 않아요.',
};
const stopReasons = {
  NUMBER_NOT_INCREASING: '번호가 다시 작아진 줄부터는 읽지 않았어요.',
  HEADER_REPEATED: '제목 줄이 다시 나온 곳부터는 읽지 않았어요.',
  BLANK_ROW: '빈 줄부터는 읽지 않았어요.',
  NOT_A_NUMBER: '번호가 아닌 줄부터는 읽지 않았어요.',
};
const timestamp = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
});
const when = value => (Number.isFinite(value) ? timestamp.format(value) : '');
const button = (action, label, { disabled, style = 'secondary', id } = {}) =>
  `<button type="button" class="button ${style}" data-action="${action}"` +
  `${id ? ` id="${id}"` : ''}${disabled ? ' disabled' : ''}>${esc(label)}</button>`;
const notice = (error, message, id) =>
  (error
    ? `<p class="access-note access-error" id="${id}-error" tabindex="-1" role="alert">` +
      `${esc(error)}</p>`
    : '') +
  (message
    ? `<p class="access-note" id="${id}-message" tabindex="-1" role="status">${esc(message)}</p>`
    : '');
const numbers = list => list.map(number => number + '번').join(', ');

function currentSets(state) {
  if (!state.loaded)
    return state.busy ? '<p class="record-meta" role="status">명렬을 확인하고 있어요.</p>' : '';
  const sets = state.sets.filter(set => set.count > 0);
  if (!sets.length) return '<p class="record-meta">아직 저장된 명렬이 없어요.</p>';
  return (
    '<ul class="roster-sets">' +
    sets
      .map(
        set =>
          '<li><details class="roster-set">' +
          `<summary>${set.schoolYear}학년도 ${set.grade}학년 · ${set.count}명 · ` +
          `${set.classes.length}개 반</summary>` +
          `<p class="record-meta">${esc(when(set.updatedAt))}에 저장 · ${set.version}번째 판</p>` +
          '<ul class="roster-class-list">' +
          set.classes
            .map(
              row =>
                `<li><strong>${esc(row.label)}</strong><span>${row.count}명</span>` +
                `${row.check ? `<span class="roster-check">확인 필요 ${row.check}명</span>` : ''}` +
                `${row.left ? `<span>떠남 ${row.left}명</span>` : ''}</li>`,
            )
            .join('') +
          '</ul></details></li>',
      )
      .join('') +
    '</ul>'
  );
}

function previewClasses(set) {
  return (
    '<ul class="roster-class-list roster-preview-classes">' +
    set.classes
      .map(
        row =>
          `<li><strong>${esc(row.label)}</strong><span>${row.count}명</span>` +
          `${row.added ? `<span>추가 ${row.added}</span>` : ''}` +
          `${row.changed.length ? `<span>수정 ${esc(numbers(row.changed))}</span>` : ''}` +
          `${row.removed.length ? `<span>빠짐 ${esc(numbers(row.removed))}</span>` : ''}` +
          `${row.check.length ? `<span class="roster-check">확인 필요 ${esc(numbers(row.check))}</span>` : ''}` +
          `${!row.added && !row.changed.length && !row.removed.length ? '<span>변경 없음</span>' : ''}` +
          '</li>',
      )
      .join('') +
    '</ul>'
  );
}
function previewBlock(state) {
  const preview = state.preview;
  if (!preview) return '';
  const problems = preview.sheets.filter(sheet => sheet.state === 'unreadable');
  const excluded = preview.sheets.filter(sheet => sheet.excluded);
  const skipped = preview.sheets.filter(sheet => sheet.state === 'skipped');
  const stopped = preview.sheets.filter(
    sheet => sheet.state === 'read' && !sheet.excluded && stopReasons[sheet.stop],
  );
  const sheetLine = (sheet, text) =>
    `<li><strong>${esc(sheet.name || sheet.index + '번째 시트')}</strong> ${esc(text)}</li>`;
  return (
    '<section class="roster-preview" id="roster-preview" tabindex="-1" aria-labelledby="roster-preview-title">' +
    '<h4 id="roster-preview-title">미리보기</h4>' +
    preview.sets
      .map(
        set =>
          '<div class="roster-preview-set">' +
          `<h5>${set.schoolYear}학년도 ${set.grade}학년</h5>` +
          '<p class="roster-totals">' +
          `<span>추가 ${set.totals.added}명</span><span>수정 ${set.totals.changed}명</span>` +
          `<span>변경 없음 ${set.totals.unchanged}명</span><span>빠짐 ${set.totals.removed}명</span>` +
          `<span class="roster-check">확인 필요 ${set.totals.check}명</span></p>` +
          previewClasses(set) +
          (set.missing.length
            ? '<p class="record-meta"><strong>파일에 없는 반</strong> (지금 명렬을 그대로 둬요): ' +
              esc(
                set.missing
                  .map(row => row.label + (row.kept ? ' ' + row.kept + '명' : ' 없음'))
                  .join(', '),
              ) +
              '</p>'
            : '') +
          '</div>',
      )
      .join('') +
    (preview.duplicates.length
      ? '<p class="access-note access-error">겹치는 학번: ' +
        esc(
          preview.duplicates
            .slice(0, 10)
            .map(row => row.studentNumber)
            .join(', ') + (preview.duplicates.length > 10 ? ' 외' : ''),
        ) +
        '. 그 반은 저장하지 않아요.</p>'
      : '') +
    (problems.length || excluded.length
      ? '<div class="roster-problems"><p><strong>저장하지 않는 시트</strong></p><ul>' +
        problems.map(sheet => sheetLine(sheet, sheetReasons[sheet.reason] || '')).join('') +
        excluded.map(sheet => sheetLine(sheet, excludedReasons[sheet.excluded] || '')).join('') +
        '</ul></div>'
      : '') +
    (stopped.length || skipped.length
      ? '<details class="roster-notes"><summary>읽으면서 건너뛴 곳</summary><ul>' +
        skipped.map(sheet => sheetLine(sheet, sheetReasons[sheet.reason] || '')).join('') +
        stopped
          .map(sheet =>
            sheetLine(sheet, (sheet.label ? sheet.label + ': ' : '') + stopReasons[sheet.stop]),
          )
          .join('') +
        '</ul></details>'
      : '') +
    '<p class="record-meta">명렬이 바뀌어도 이미 승인된 학생의 역할과 학급은 바뀌지 않아요.</p>' +
    '<div class="roster-actions">' +
    button('roster-save', state.uncertain ? '다시 저장' : '저장', {
      style: 'primary',
      id: 'roster-save',
      disabled: state.busy || !preview.canSave,
    }) +
    button('roster-cancel', '취소', { disabled: state.busy }) +
    '</div></section>'
  );
}

function deleteBlock(state) {
  const target = state.remove;
  const years = [...new Set(state.sets.filter(set => set.count > 0).map(set => set.schoolYear))];
  const preview = target.preview;
  return (
    '<div class="roster-step roster-delete">' +
    '<h3 id="roster-delete-title">학년도 지우기</h3>' +
    '<p class="muted">그 학년도 명렬만 지워요. 계정, 학급, 공유는 그대로예요.</p>' +
    '<div class="roster-row">' +
    '<label class="field"><span>지울 학년도</span>' +
    `<select id="roster-delete-year" data-roster-field="delete-year"${target.busy ? ' disabled' : ''}>` +
    '<option value="">고르기</option>' +
    years
      .map(
        year =>
          `<option value="${year}"${String(year) === String(target.year) ? ' selected' : ''}>` +
          `${year}학년도</option>`,
      )
      .join('') +
    '</select></label>' +
    button('roster-delete-preview', '지울 내용 보기', {
      id: 'roster-delete-open',
      disabled: target.busy || !target.year,
    }) +
    '</div>' +
    notice(target.error, target.message, 'roster-delete') +
    (preview
      ? '<div class="roster-preview" id="roster-delete-preview" tabindex="-1">' +
        `<p><strong>${preview.schoolYear}학년도 명렬 ${preview.total}명을 지워요.</strong> ` +
        esc(preview.sets.map(set => set.grade + '학년 ' + set.count + '명').join(', ')) +
        '</p>' +
        '<p class="record-meta">이 학년도 학교 정보가 있는 승인된 학생 ' +
        `${preview.links.accounts}명과 명렬 연결 ${preview.links.claims}건은 그대로 둬요. ` +
        '역할, 학급, 공유도 바뀌지 않아요.</p>' +
        '<label class="roster-confirm"><input type="checkbox" id="roster-delete-confirm" ' +
        `data-roster-field="delete-confirm"${target.confirmed ? ' checked' : ''}` +
        `${target.busy ? ' disabled' : ''}> 명렬만 지우고 계정은 그대로 둔다는 것을 확인했어요.</label>` +
        '<div class="roster-actions">' +
        button('roster-delete-commit', '학년도 지우기', {
          style: 'danger',
          id: 'roster-delete-commit',
          disabled: target.busy || !target.confirmed || !preview.total,
        }) +
        button('roster-delete-cancel', '취소', { disabled: target.busy }) +
        '</div></div>'
      : '') +
    '</div>'
  );
}

export function renderRosterAdmin(state) {
  const file = state.file;
  return (
    '<section class="panel roster-admin" id="roster-admin" aria-labelledby="roster-admin-title">' +
    '<div class="panel-heading"><h2 id="roster-admin-title">학생 명렬</h2>' +
    button('roster-reload', '새로고침', { id: 'roster-reload', disabled: state.busy }) +
    '</div>' +
    '<p class="muted">학교 명렬 엑셀(.xlsx)을 올리면 학년도·학년·반별로 저장해요. ' +
    '파일에 있는 반만 바꾸고, 올린 파일과 메모는 저장하지 않아요.</p>' +
    '<div class="roster-step"><h3>지금 저장된 명렬</h3>' +
    currentSets(state) +
    (state.stuck
      ? '<p class="access-note access-error">멈춘 명렬 저장이 있어서 다른 관리 작업을 막고 있어요.</p>' +
        button('roster-recover', '멈춘 저장 정리하기', {
          id: 'roster-recover',
          disabled: state.busy,
        })
      : '') +
    '</div>' +
    '<div class="roster-step"><h3>명렬 올리기</h3>' +
    '<div class="roster-row">' +
    '<label class="field roster-file"><span>엑셀 파일 (.xlsx, 1MB까지)</span>' +
    '<input type="file" id="roster-file" data-roster-field="file" ' +
    'accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"' +
    `${state.busy ? ' disabled' : ''}></label>` +
    button('roster-preview', '미리보기', {
      id: 'roster-preview-open',
      style: state.preview ? 'secondary' : 'primary',
      disabled: state.busy || !file,
    }) +
    '</div>' +
    (file
      ? `<p class="record-meta" id="roster-file-name" tabindex="-1">고른 파일: ${esc(file.name)} ` +
        `(${Math.max(1, Math.round(file.size / 1024))}KB)</p>`
      : '') +
    (state.busy && state.loaded
      ? '<p class="record-meta" role="status">처리하고 있어요.</p>'
      : '') +
    notice(state.error, state.message, 'roster') +
    (state.uncertain
      ? '<p class="record-meta">저장 결과를 확인하지 못했어요. 다시 저장을 누르면 같은 요청으로 확인해요.</p>'
      : '') +
    previewBlock(state) +
    '</div>' +
    deleteBlock(state) +
    '</section>'
  );
}
