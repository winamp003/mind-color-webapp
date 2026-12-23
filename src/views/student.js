import { renderSavePrivacy } from './auto-sharing.js';
import { renderStudentHome } from './student-home.js';
import { COLORS, EMOTIONS } from '../data.js';
import { escapeHtml as esc, icon, formatDate } from '../ui.js';
import { recordLabel } from '../domain.js';
import { PHOTO_DESCRIPTION_MAX_LENGTH } from '../photo-analysis.js';
import { renderSavedMindSummary } from './mind-summary.js';
import { renderFeedbackBadge, renderTeacherTalk } from './feedback-notes.js';
import { renderStudentHistory, renderRecordViewSwitch } from './student-history.js';
const ownRecords = (records, studentId) =>
  records
    .filter(record => record.studentId === studentId)
    .sort((a, b) => b.date.localeCompare(a.date));
const heading = (label, title, subtitle) =>
  `<div class="page-heading"><div><p class="eyebrow">${label}</p><h1>${title}` +
  `</h1><p class="muted">${subtitle}</p></div></div>`;
const colorAndEmotions = value =>
  value.color || value.emotions.length
    ? `<div class="detail-color">` +
      `${
        value.color
          ? `<span class="record-swatch" style="background:${esc(value.color)}"></span>` +
            `<span>${esc(value.colorName)}</span>`
          : ''
      }${value.emotions.map(emotion => `<span class="tag">${esc(emotion)}</span>`).join('')}` +
      `</div>`
    : '';
const recordBody = value =>
  (value.body.trim() ? `<div class="record-body">${esc(value.body)}</div>` : '') +
  renderSavedMindSummary(value);
const recordEditors = record =>
  `<div class="review-editor-actions" aria-label="기록의 활동별 수정">` +
  `${(record.temporary
    ? [['photo', '사진 확인·수정']]
    : [
        ['color', '색 수정'],
        ['emotion', '감정 수정'],
        ['write', '글 수정'],
        ['photo', '사진 확인·수정'],
      ]
  )
    .map(
      ([page, label]) =>
        `<button type="button" class="button secondary small" data-action="edit-record" data-page="${page}" data-id="${esc(record.id)}">` +
        `${label}</button>`,
    )
    .join('')}` +
  `</div>`;
const recordCard = record =>
  `<button class="record-card" data-action="view-record" data-id="${esc(record.id)}">` +
  `<span class="card-art" style="--record-color:${record.color}">` +
  `${
    record.photo
      ? `<img src="${esc(record.photo)}" alt="${esc(record.title)}에 담은 사진">`
      : `${icon('leaf')}<span>${esc(record.colorName)}</span>`
  }` +
  `</span><span class="card-copy"><span class="record-meta">` +
  `${formatDate(record.date)}</span><strong>${esc(recordLabel(record))}</strong>` +
  `${
    record.emotions.length
      ? `<span class="card-emotions">${record.emotions.map(esc).join(' · ')}</span>`
      : ''
  }` +
  `<span class="record-meta visibility">` +
  `${icon(record.autoShared || record.shared || record.submitted ? 'share' : 'lock')}${
    record.temporary
      ? '이 탭에 임시 보관'
      : record.autoShared
        ? record.shared
          ? '자동·개별 공유 중'
          : '자동 공유 중'
        : record.needsTeacherConsent
          ? '이전 동의 보존 · 현재 교사 비공개'
          : record.shared
            ? '교사에게 공유'
            : record.submitted
              ? '수행평가 제출'
              : '현재 학급에 공유 안 함'
  }${renderFeedbackBadge(record)}` +
  `</span></span></button>`;
function renderPhotoAnalysis(state, allowed, linked = false) {
  let controls;
  if (state.phase === 'loading')
    controls = '<p class="chat-status" role="status">장면 설명을 준비하고 있어요.</p>';
  else if (state.phase === 'review')
    controls =
      `<label class="field" for="photo-description">` +
      `<span>장면 설명을 확인하고 원하는 말로 고쳐 보세요.</span>` +
      `<textarea id="photo-description" rows="3" maxlength="${PHOTO_DESCRIPTION_MAX_LENGTH}">` +
      `${esc(state.description)}</textarea></label>` +
      `<div class="review-editor-actions">` +
      `<button type="button" class="button primary small" data-action="confirm-photo-description">이 설명으로 확인</button>` +
      `<button type="button" class="button secondary small" data-action="clear-photo-description">설명 삭제</button>` +
      `</div>`;
  else if (state.phase === 'confirmed')
    controls =
      `<p class="record-body">${esc(state.description)}</p>` +
      `<div class="review-editor-actions">` +
      `<button type="button" class="button secondary small" data-action="edit-photo-description">설명 수정</button>` +
      `<button type="button" class="button secondary small" data-action="clear-photo-description">설명 삭제</button>` +
      `</div>` +
      (linked
        ? '<p class="record-meta">이 사진을 고른 이유나 나에게 담긴 의미를 이야기하고 싶다면 위의 AI 대화에서 이 설명을 골라 보세요.</p>'
        : '');
  else
    controls =
      `<button type="button" class="button secondary small" data-action="write-photo-description">사진 설명 직접 적기</button>` +
      `${
        allowed
          ? ''
          : `<label class="check-option">` +
            `<input id="photo-analysis-consent" type="checkbox"><span>` +
            `<strong>내가 요청할 때 선택한 사진을 OpenAI로 보내는 데 동의해요.</strong>` +
            `<small>이번 학년도 동안 이 계정에 선택을 기억해요. 얼굴·이름·학교 등 개인정보가 없는 사진을 골라 주세요.</small></span>` +
            `</label>`
      }` +
      `<button type="button" class="button secondary small" data-action="analyze-photo" ${allowed ? '' : 'disabled'}>AI 장면 설명 받기</button>`;
  return (
    `<section class="panel photo-analysis" aria-labelledby="photo-analysis-title">` +
    `<h2 id="photo-analysis-title">사진 설명 · 선택</h2>` +
    `<p class="muted">장면 설명을 내 말로 고친 뒤 확인해 주세요. AI 대화에서는 내가 따로 고른 설명만 보내요. 사진은 첨부하지 않아요.</p>` +
    `${controls}<p id="photo-analysis-error" class="form-error" role="alert">` +
    `${esc(state.error)}</p>` +
    `${
      state.phase === 'confirmed'
        ? ''
        : '<button type="button" class="button secondary small" data-action="skip-photo-analysis">설명 건너뛰기</button>'
    }` +
    `</section>`
  );
}
export function renderStudent({
  page,
  records,
  draft,
  recordId,
  recordFilter = 'all',
  recordQuery = '',
  studentId,
  studentName,
  assignment,
  canShare = false,
  error = '',
  assistContent = '',
  expressionSwitch = '',
  expressionDrafts = {},
  demo = false,
  photoAnalysis = null,
  photoConsent = false,
  teacherPermission = true,
  savePlan = null,
  researchContent = '',
  chatCompleted = false,
  history = null,
  demoSamples = false,
  // Stage 7: a record opened from 마음 달력 goes back to the calendar (same period and day).
  fromHistory = false,
  // Stage 8: the 도움 요청하기 entry in the home help area ('open' | 'closed').
  helpRequests,
}) {
  const mine = ownRecords(records, studentId);
  const backLink = fromHistory
    ? `<a class="text-link back-link" href="#/student/history">${icon('back')}마음 달력</a>`
    : `<a class="text-link back-link" href="#/student/records">${icon('back')}나의 기록</a>`;
  if (page === 'home')
    return renderStudentHome({
      records,
      studentId,
      chatCompleted,
      expressionDrafts,
      helpRequests,
    });
  // Stage 7: 마음 달력 over the same saved records (src/views/student-history.js).
  if (page === 'history' && history)
    return renderStudentHistory({ records, studentId, history, demo, demoSamples });
  if (page === 'records') {
    const needle = recordQuery.trim().toLocaleLowerCase('ko-KR');
    const visible = mine.filter(
      r =>
        (recordFilter === 'all' ||
          (recordFilter === 'private' && !r.shared && !r.autoShared && !r.submitted) ||
          (recordFilter === 'shared' && (r.shared || r.autoShared)) ||
          (recordFilter === 'submitted' && r.submitted)) &&
        (!needle ||
          `${r.title} ${r.body} ${r.emotions.join(' ')}`
            .toLocaleLowerCase('ko-KR')
            .includes(needle)),
    );
    return (
      `${heading(
        'MY JOURNAL',
        '차곡차곡, 나의 마음 기록',
        '서로 다른 날의 마음을 있는 그대로 간직해요.',
      )}` +
      renderRecordViewSwitch('records') +
      `<div class="toolbar"><label class="field" for="record-search">` +
      `<span>나의 기록 검색</span>` +
      `<input id="record-search" type="search" value="${esc(recordQuery)}" placeholder="제목, 이야기, 감정으로 찾기">` +
      `</label><label class="field" for="record-filter"><span>기록 범위</span>` +
      `<select id="record-filter">` +
      `${[
        ['all', '모든 기록'],
        ['private', '현재 학급에 공유 안 함'],
        ['shared', '교사에게 공유'],
        ['submitted', '수행평가 제출'],
      ]
        .map(
          ([v, l]) => `<option value="${v}" ${recordFilter === v ? 'selected' : ''}>${l}</option>`,
        )
        .join('')}` +
      `</select></label><button class="button primary" data-action="start">` +
      `${icon('plus')}새 기록</button></div><p class="record-meta result-count">` +
      `${visible.length}개의 기록</p><div class="record-grid">` +
      `${visible.map(recordCard).join('')}</div>` +
      `${
        !visible.length
          ? `<div class="empty-state panel">${icon('book')}<h2>아직 이곳에 기록이 없어요</h2>` +
            `<p class="muted">검색 조건을 바꾸거나 오늘의 마음을 남겨 보세요.</p></div>`
          : ''
      }`
    );
  }
  if (page === 'record' || page === 'sharing') {
    const record = mine.find(r => r.id === recordId);
    if (!record)
      return (
        `${heading('MY JOURNAL', '기록을 찾을 수 없어요', '기록 목록에서 다시 선택해 주세요.')}` +
        `<a class="button secondary" href="#/student/records">기록 목록으로</a>`
      );
    if (page === 'record' && !record.temporary && !demo) {
      const blocked = record.shared || record.autoShared || record.submitted;
      const deleteHelp = blocked
        ? '다른 학급을 포함한 모든 공유와 제출을 철회한 뒤 삭제할 수 있어요.'
        : '삭제한 개인 기록은 복구할 수 없어요.';
      return (
        `${backLink}<div class="reading-layout">` +
        `<article class="panel journal-detail"><div class="detail-heading">` +
        `<span class="record-meta">${formatDate(record.date, true)}</span>` +
        `<button class="button secondary small" data-action="edit-record" data-id="${esc(record.id)}">` +
        `${icon('pen')}기록 수정</button></div><h1>${esc(recordLabel(record))}</h1>` +
        `${colorAndEmotions(record)}${
          record.photo
            ? `<img class="detail-image" src="${esc(record.photo)}" alt="${esc(record.title)}에 직접 담은 사진">`
            : ''
        }${recordBody(record)}${recordEditors(record)}${renderTeacherTalk(record, { demo })}` +
        `</article><aside class="panel sharing-panel">` +
        (record.autoShared
          ? '<p class="access-note">자동 공유 중 · 공유·제출 관리에서 이 기록만 취소할 수 있어요.</p>'
          : '') +
        `<a class="button secondary full" href="#/student/sharing/${esc(record.id)}">공유·제출 관리</a>` +
        `<div class="record-delete-panel"><h2>개인 기록 관리</h2><p class="record-meta">` +
        `${deleteHelp}</p>` +
        `<button class="button danger full" type="button" data-action="delete-record" data-id="${esc(record.id)}" ${blocked ? 'disabled aria-disabled="true"' : ''}>개인 기록 삭제</button>` +
        `</div></aside></div>` +
        `<dialog id="record-delete-dialog" aria-labelledby="record-delete-title">` +
        `<h2 id="record-delete-title">이 개인 기록을 삭제할까요?</h2>` +
        `<p>삭제한 기록은 복구할 수 없어요. 철회된 제출 사본과 교사 피드백 이력은 보존되지만 교사 화면에는 다시 표시되지 않아요.</p>` +
        `<p class="principle-note">공유 또는 제출 중인 기록은 먼저 모든 학급에서 철회해야 해요.</p>` +
        `<div class="dialog-actions">` +
        `<button class="button secondary" type="button" data-action="cancel-record-delete">취소</button>` +
        `<form id="record-delete-form" data-id="${esc(record.id)}">` +
        `<button class="button danger" type="submit">복구할 수 없게 삭제</button></form></div>` +
        `</dialog>`
      );
    }
    if (page === 'record' || record.temporary || demo)
      return (
        `${backLink}<div class="reading-layout">` +
        `<article class="panel journal-detail"><div class="detail-heading">` +
        `<span class="record-meta">${formatDate(record.date, true)}</span>` +
        `<button class="button secondary small" data-action="edit-record" data-id="${esc(record.id)}">` +
        `${icon('pen')}기록 수정</button></div><h1>${esc(recordLabel(record))}</h1>` +
        `${colorAndEmotions(record)}${
          record.temporary
            ? '<p class="record-meta">이 사진은 이 탭에만 임시 보관 중이에요.</p>'
            : ''
        }${
          record.photo
            ? `<img class="detail-image" src="${esc(record.photo)}" alt="${esc(record.title)}에 직접 담은 사진">`
            : ''
        }${recordBody(record)}${recordEditors(record)}${renderTeacherTalk(record, { demo })}` +
        `</article>` +
        `${
          record.temporary || demo
            ? ''
            : `<aside class="panel sharing-panel">` +
              `<a class="button secondary full" href="#/student/sharing/${esc(record.id)}">공유·제출 관리</a>` +
              `</aside>`
        }` +
        `</div>`
      );
    return (
      `<a class="button secondary" href="#/student/record/${esc(record.id)}">기록으로 돌아가기</a>` +
      `<section class="panel sharing-panel"><span class="tiny-icon">${icon('lock')}` +
      `</span><h1>공유·제출 관리</h1>` +
      `<p class="muted">학급별로 동의를 확인해요. 이전 학급에서도 기존 공유·제출을 철회할 수 있어요.</p>` +
      (teacherPermission
        ? ''
        : '<p class="principle-note">새로 공유하려면 <a href="#/student/settings" class="text-link">개인정보와 AI 이용</a>에서 교사 공유를 켜 주세요. 기존 공유는 여기서 취소할 수 있어요.</p>') +
      `<form id="sharing-form" data-id="${esc(record.id)}">` +
      (record.autoShared
        ? '<label class="check-option"><input type="checkbox" name="automatic" checked><span><strong>이 기록의 자동 공유 유지</strong><small>선택을 해제하고 저장하면 자동 공유가 취소돼요. 다시 자동 공유되지 않아요.</small></span></label>'
        : '') +
      `<label class="check-option">` +
      `<input type="checkbox" name="shared" ${(canShare && teacherPermission) || record.shared ? '' : 'disabled'} ${record.shared ? 'checked' : ''}>` +
      `<span><strong>선생님께 공유</strong>` +
      `<small>이 기록의 ${
        record.mindSummary ? '색, 감정, 글과 내가 확인한 마음 정리를' : '색, 감정, 글을'
      } 승인된 학급의 선생님께 공유해요. 사진은 전송하지 않아요.${
        record.mindSummary ? ' AI 대화 원문과 AI 초안은 공유하지 않아요.' : ''
      }</small></span></label>` +
      `<label class="check-option">` +
      `<input type="checkbox" name="submitted" ${
        (canShare && assignment.id) || record.submitted ? '' : 'disabled'
      } ${record.submitted ? 'checked' : ''}>` +
      `<span><strong>수행평가로 제출</strong>` +
      // The submitted copy carries the confirmed summary too (contentOf, Rules source()).
      `<small>제출 당시의 ${
        record.mindSummary ? '글, 색·감정과 내가 확인한 마음 정리' : '글과 색·감정'
      } 사본을 보존해 선생님께 보여줘요. 사진은 전송하지 않아요.</small></span></label>` +
      `<p class="record-meta">공유와 제출을 모두 해제하면 현재 학급의 선생님 화면에서 숨겨져요. 다른 학급은 학급을 바꿔 별도로 확인해요. 제출 사본의 내용은 보존되며, 제출 취소는 교사 열람을 차단해요. 이전 학급에서는 새 공유·제출을 할 수 없으며 기존 사본은 원본 수정과 분리됩니다.</p>` +
      `<button class="button primary full" type="submit">공유 범위 저장</button></form>` +
      `</section>`
    );
  }
  const actions = (kind, submit = '저장하고 홈으로') =>
    `<div class="flow-actions">` +
    (demo || kind === 'photo' ? '' : renderSavePrivacy(savePlan, draft)) +
    `<button type="button" class="button secondary" data-action="activity-home">홈으로 돌아가기</button>` +
    `<button class="button primary" type="submit">${submit}</button></div>` +
    `<p class="save-note">` +
    `${
      kind === 'photo'
        ? '사진 원본과 설명은 서버에 저장하지 않아요. 새로고침하거나 로그아웃하면 사라져요.'
        : demo
          ? '이 체험의 기록은 탭 메모리에만 보관해요.'
          : '이 활동의 기록만 저장해요. 일기 원문 공유와 수행평가 제출은 저장한 기록에서 따로 선택해요.'
    }` +
    `</p>`;
  let content = '';
  if (page === 'color')
    content =
      `${heading(
        '',
        '색으로 표현하기',
        '색에는 정해진 감정이 없어요. 나에게 어떤 의미인지 직접 골라요.',
      )}` +
      `<form id="journal-save-form" data-activity="color"><div class="color-layout">` +
      `<div class="color-preview" style="--preview-color:${draft.color || '#F5F5F5'}">` +
      `<span>${draft.color ? esc(draft.colorName) : '마음에 가까운 색을 선택해요'}</span></div>` +
      `<section class="panel color-choices"><h2>오늘의 마음색</h2><div class="color-grid">` +
      `${COLORS.map(
        c =>
          `<button type="button" class="color-option ${draft.color === c.hex ? 'selected' : ''}" data-action="select-color" data-color="${c.hex}" data-name="${c.name}" aria-pressed="${draft.color === c.hex}">` +
          `<span style="background:${c.hex}">` +
          `${draft.color === c.hex ? icon('check') : ''}</span><strong>${c.name}</strong>` +
          `</button>`,
      ).join('')}` +
      `</div><label class="custom-color field"><span>나만의 색 직접 고르기</span>` +
      `<input type="color" id="custom-color" value="${draft.color || '#A8BFCF'}">` +
      `</label><label class="field" for="color-meaning">` +
      `<span>이 색의 이름이나 나에게 담긴 의미</span>` +
      `<input id="color-meaning" maxlength="30" value="${esc(draft.colorName)}" placeholder="예: 오늘은 조용히 쉬고 싶은 색">` +
      `</label>` +
      `${
        draft.color
          ? '<button type="button" class="button secondary small" data-action="clear-color">색 선택 지우기</button>'
          : ''
      }` +
      `</section></div>${actions('color')}</form>`;
  if (page === 'emotion')
    content =
      `${heading('', '감정 선택하기', '여러 감정을 함께 고르거나 내 말로 표현할 수 있어요.')}` +
      `<form id="journal-save-form" data-activity="emotion">` +
      `<div class="emotion-grid">` +
      `${EMOTIONS.map(
        e =>
          `<button type="button" class="emotion-card ${draft.emotions.includes(e.label) ? 'selected' : ''}" data-action="toggle-emotion" data-emotion="${e.label}" aria-pressed="${draft.emotions.includes(e.label)}">` +
          `<strong>${e.label}</strong><span>${e.hint}</span><span class="emotion-check">` +
          `${draft.emotions.includes(e.label) ? icon('check') : icon('plus')}</span>` +
          `</button>`,
      ).join('')}` +
      `</div><section class="panel custom-emotion">` +
      `<label class="field" for="custom-emotion"><span>내 말로 직접 표현하기</span>` +
      `<span class="inline-input">` +
      `<input id="custom-emotion" value="${esc(draft.pendingEmotion || '')}" maxlength="30" placeholder="예: 뿌듯하면서 조금 아쉬워요">` +
      `<button class="button secondary" data-action="add-emotion" type="button">추가</button>` +
      `</span></label><div class="selected-emotions" aria-live="polite">` +
      `${draft.emotions
        .map(
          e =>
            `<button type="button" class="tag removable" data-action="toggle-emotion" data-emotion="${esc(e)}" aria-label="${esc(e)} 선택 해제">` +
            `${esc(e)} ${icon('close')}</button>`,
        )
        .join('')}` +
      `</div></section>${actions('emotion')}</form>`;
  if (page === 'photo')
    content =
      `${heading(
        '',
        '사진으로 표현하기',
        '직접 찍은 사진이나 앨범 속 장면을 선택해요. 사진의 의미는 내가 정해요.',
      )}` +
      `<form id="journal-save-form" data-activity="photo">` +
      `<section class="photo-upload ${draft.photo ? 'has-photo' : ''}">` +
      `${
        draft.photo
          ? `<img src="${esc(draft.photo)}" alt="선택한 사진 미리보기">` +
            `<button type="button" class="remove-photo button secondary small" data-action="remove-photo">사진 지우기</button>`
          : `${icon('image')}<h2>오늘의 한 장면</h2><p class="muted">인물의 표정으로 감정을 판단하지 않아요.</p>`
      }` +
      `<div class="photo-actions"><label class="button primary file-label">` +
      `${draft.photo ? '사진 바꾸기' : '사진 선택'}` +
      `<input type="file" id="photo-file" accept="image/jpeg,image/png,image/webp" aria-label="앨범에서 사진 선택">` +
      `</label>` +
      `<label class="button secondary file-label">사진 촬영<input type="file" id="camera-file" accept="image/*" capture="environment" aria-label="카메라로 사진 촬영">` +
      `</label></div>` +
      `<span class="record-meta">JPG, JPEG, PNG, WebP · 최대8MB · 3,200만 화소</span>` +
      `</section>` +
      `${
        draft.photo && photoAnalysis
          ? renderPhotoAnalysis(photoAnalysis, photoConsent, Boolean(expressionSwitch))
          : ''
      }${actions('photo', '이 탭에 보관하고 홈으로')}` +
      `</form>`;
  if (page === 'write' || page === 'review')
    content =
      `${heading(
        '',
        '글로 표현하기',
        '오늘의 생각을 내 말로 적어 보세요. 다른 활동을 먼저 할 필요는 없어요.',
      )}` +
      `<form id="journal-save-form" data-activity="write">` +
      `<section class="panel writing-panel"><label class="field" for="journal-title">` +
      `<span>오늘 기록의 제목</span>` +
      `<input id="journal-title" name="title" value="${esc(draft.title)}" maxlength="80" placeholder="제목은 선택사항이에요">` +
      `</label><label class="field" for="journal-body"><span>나의 이야기</span>` +
      `<textarea id="journal-body" name="body" maxlength="2000" rows="8" placeholder="짧은 한 줄도 괜찮아요.">` +
      `${esc(draft.body)}</textarea></label>` +
      `<span class="record-meta character-count"><span id="body-count">` +
      `${draft.body.length}</span> /2,000자</span></section>${actions('write')}</form>`;
  if (page === 'assist')
    content =
      `${heading('', 'AI와 대화하기', '원할 때 이야기하고 원할 때 마칠 수 있어요.')}${assistContent}` +
      `<div class="flow-actions">` +
      `<button type="button" class="button secondary" data-action="activity-home">홈으로 돌아가기</button>` +
      `<button type="button" class="button primary" data-action="activity-chat-finish">대화 마치고 홈으로</button>` +
      `</div><p class="save-note">AI 대화는 개인 기록에 자동 저장하지 않아요.</p>`;
  return (
    `<div class="activity-editor">` +
    `${
      error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''
    }${expressionSwitch}${content}${researchContent}` +
    `</div>`
  );
}
