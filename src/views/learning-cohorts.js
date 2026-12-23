// 추가 기능 2: who the worksheet is for, and the group or class steps of the teacher's worksheet
// page. Teacher-only screens: student copies never show a group name, an emotion word or why a
// group was formed. Every value from the server or the teacher is escaped.
import { escapeHtml as esc } from '../ui.js';
import {
  AUDIENCES,
  COHORT_MAX_GROUPS,
  COHORT_PERIOD_TEXT,
  COHORT_PRESET_TEXT,
} from '../learning-cohorts.js';

const PROPOSAL_NOTE = {
  TEACHER_ONLY: 'AI 없이 선생님이 직접 정해요.',
  TOO_FEW_RECORDS: '',
  AI_NOT_CONFIGURED: 'AI 제안을 쓸 수 없어요. 직접 정해 주세요.',
  AI_HELD: 'AI가 제안을 보류했어요. 직접 정해 주세요.',
};
const button = (label, action, attrs = '', kind = 'secondary') =>
  `<button type="button" class="button ${kind}" data-action="worksheet-${action}" ${attrs}>` +
  `${label}</button>`;
const presetOptions = selected =>
  Object.entries(COHORT_PRESET_TEXT)
    .map(
      ([id, [label, hint]]) =>
        `<option value="${id}" ${selected === id ? 'selected' : ''}>` +
        `${esc(label)} · ${esc(hint)}</option>`,
    )
    .join('');
const presetLabel = id => COHORT_PRESET_TEXT[id]?.[0] ?? '원본 그대로';
const nameOf = (s, uid) =>
  s.cohort.roster.find(row => row.uid === uid) ?? { name: '학생', label: '' };
const studentName = (s, uid) => {
  const row = nameOf(s, uid);
  return (
    `<span class="cohort-student"><strong>${esc(row.name || '학생')}</strong>` +
    `${row.label ? `<small>${esc(row.label)}</small>` : ''}</span>`
  );
};

/** 누구에게 줄 학습지인가요? 개인 / 그룹 / 학급 */
export function renderAudienceChoice(s) {
  return (
    `<section class="panel cohort-audience" aria-labelledby="worksheet-audience-title">` +
    `<h2 id="worksheet-audience-title">누구에게 줄 학습지인가요?</h2>` +
    `<div class="cohort-audience-options" role="group" aria-labelledby="worksheet-audience-title">` +
    AUDIENCES.map(
      ([id, label, hint]) =>
        `<button type="button" id="worksheet-audience-${id}" class="cohort-audience-option" ` +
        `data-action="worksheet-audience" data-audience="${id}" aria-pressed="${s.audience === id}">` +
        `<strong>${label}</strong><span>${hint}</span></button>`,
    ).join('') +
    `</div></section>`
  );
}

function startStep(s) {
  const c = s.cohort;
  const rooms = c.rooms;
  const roomList =
    rooms === null
      ? '<p role="status">맡은 학급을 확인하고 있어요.</p>'
      : !rooms.length
        ? '<p class="empty-note">그룹·학급 학습지를 만들 수 있는 학급이 없어요. 담임 학급이나 수업 학급이 정해져야 해요.</p>'
        : `<label class="field" for="cohort-class"><span>학급</span>` +
          `<select id="cohort-class"><option value="">학급 고르기</option>` +
          rooms
            .map(
              room =>
                `<option value="${esc(room.id)}" ${c.classId === room.id ? 'selected' : ''}>` +
                `${esc(room.name)} · ` +
                `${esc(
                  [
                    ...(room.duties.includes('homeroom') ? ['담임'] : []),
                    ...(room.subjects?.length ? [room.subjects.join(', ') + ' 수업'] : []),
                  ].join(' · '),
                )}` +
                `</option>`,
            )
            .join('') +
          `</select></label>`;
  return (
    `<section class="panel cohort-step" id="cohort-step-start" tabindex="-1" aria-labelledby="cohort-step-start-title">` +
    `<h2 id="cohort-step-start-title">1. 학급과 기간 고르기</h2>` +
    roomList +
    (rooms?.length
      ? `<div class="cohort-period" role="group" aria-label="기간">` +
        Object.entries(COHORT_PERIOD_TEXT)
          .map(([id, label]) =>
            button(
              label,
              'cohort-period',
              `data-period="${id}" aria-pressed="${c.period === id}"`,
              c.period === id ? 'primary small' : 'secondary small',
            ),
          )
          .join('') +
        `</div>` +
        `<p class="record-meta">종이 동의서에 ‘감정 학습지 활용’을 표시한 학생이 직접 고른 감정 카드만 세요. 이름과 글은 AI에 보내지 않아요.</p>` +
        `<div class="worksheet-actions">` +
        button('AI 제안 받기', 'cohort-start', '', 'primary') +
        button('AI 없이 직접 정하기', 'cohort-start', 'data-ai="false"') +
        `</div>`
      : '') +
    (c.runs?.length && !c.run
      ? `<details class="cohort-runs"><summary>최근에 만든 기록 ${c.runs.length}개</summary><ul>` +
        c.runs
          .map(
            run =>
              `<li><span>${run.kind === 'group' ? '그룹' : '학급'} · ` +
              `${esc(COHORT_PERIOD_TEXT[run.period] ?? '')} ` +
              `${esc(run.range?.from ?? '')}~${esc(run.range?.to ?? '')}` +
              `${run.worksheets ? ` · 학습지 ${esc(run.worksheets)}개` : ''}</span>` +
              button('열기', 'cohort-run', `data-id="${esc(run.id)}"`, 'secondary small') +
              `</li>`,
          )
          .join('') +
        `</ul></details>`
      : '') +
    `</section>`
  );
}

function proposalLine(run) {
  if (run.proposal)
    return (
      `<p class="cohort-proposal">` +
      `${
        run.proposal.origin === 'mock'
          ? '<span class="tag cohort-mock">모의 제안 · 실제 AI 아님</span> '
          : '<span class="tag">AI 제안</span> '
      }` +
      `${
        run.kind === 'class'
          ? `${esc(run.proposal.class.moodLabel)} · ${esc(run.proposal.class.summary)} ` +
            `추천: ${esc(presetLabel(run.proposal.class.preset))}`
          : `그룹 ${run.proposal.groups.length}개로 나누자고 제안했어요. 바꿔도 돼요.`
      }` +
      `</p>`
    );
  const note = PROPOSAL_NOTE[run.proposalCode] ?? 'AI 제안을 받지 못했어요. 직접 정해 주세요.';
  return note ? `<p class="record-meta">${esc(note)}</p>` : '';
}

function classResult(s) {
  const run = s.cohort.run,
    draft = s.cohort.draft,
    locked = Boolean(run.worksheets?.length);
  const max = Math.max(1, ...run.distribution.map(row => row.students));
  return (
    (run.distribution.length
      ? `<ul class="cohort-bars" aria-label="학생이 고른 감정">` +
        run.distribution
          .map(
            row =>
              `<li><span class="cohort-bar-label">${esc(row.emotion)}</span>` +
              `<span class="cohort-bar">` +
              `<span style="width:${Math.max(
                6,
                Math.round((row.students / max) * 100),
              )}%"></span></span>` +
              `<span class="cohort-bar-value">${esc(row.students)}명</span></li>`,
          )
          .join('') +
        `</ul>`
      : '') +
    proposalLine(run) +
    (locked
      ? `<p>분위기 메모: ${esc(draft.moodLabel || '없음')} · 학습지 형태: ${esc(presetLabel(draft.preset))}</p>`
      : `<div class="worksheet-fields-grid">` +
        `<label class="field" for="cohort-mood"><span>분위기 메모 · 선생님만 봐요</span>` +
        `<input id="cohort-mood" data-cohort-mood maxlength="16" ` +
        `value="${esc(draft.moodLabel)}" placeholder="예: 차분한 편"></label>` +
        `<label class="field" for="cohort-preset-class"><span>학습지 형태</span>` +
        `<select id="cohort-preset-class" data-cohort-preset="class">${presetOptions(draft.preset)}</select></label>` +
        `</div>`)
  );
}

function moveSelect(s, uid, current) {
  const groups = s.cohort.draft.groups;
  const name = nameOf(s, uid).name || '학생';
  return (
    `<label class="cohort-move"><span class="sr-only">${esc(name)} 옮기기</span>` +
    `<select id="cohort-move-${esc(uid)}" data-cohort-move="${esc(uid)}">` +
    groups
      .map(
        (g, i) =>
          `<option value="${g.id}" ${current === g.id ? 'selected' : ''}>` +
          `${esc(g.name.trim() || '그룹 ' + (i + 1))}</option>`,
      )
      .join('') +
    `<option value="basic" ${current === 'basic' ? 'selected' : ''}>기본 학습지</option>` +
    `</select></label>`
  );
}

function groupResult(s) {
  const run = s.cohort.run,
    draft = s.cohort.draft,
    locked = Boolean(run.worksheets?.length);
  const basicOnly = run.members.basic;
  const common = id => run.proposal?.groups?.find(g => g.id === id)?.common ?? [];
  return (
    proposalLine(run) +
    `<div class="cohort-groups" id="cohort-groups" tabindex="-1">` +
    draft.groups
      .map((g, i) => {
        const shown = common(g.id);
        return (
          `<fieldset class="cohort-group"><legend>${esc(g.name.trim() || '그룹 ' + (i + 1))}</legend>` +
          (shown.length && !locked
            ? `<p class="record-meta">함께 고른 감정 · 선생님만 봐요: ${esc(shown.join(', '))}</p>`
            : '') +
          (locked
            ? `<p class="record-meta">학습지 형태: ${esc(presetLabel(g.preset))}</p>`
            : `<div class="worksheet-fields-grid">` +
              `<label class="field" for="cohort-name-${g.id}"><span>그룹 이름 · 학생에게 안 보여요</span>` +
              `<input id="cohort-name-${g.id}" data-cohort-name="${g.id}" maxlength="12" ` +
              `value="${esc(g.name)}" placeholder="그룹 ${i + 1}"></label>` +
              `<label class="field" for="cohort-preset-${g.id}"><span>학습지 형태</span>` +
              `<select id="cohort-preset-${g.id}" data-cohort-preset="${g.id}">${presetOptions(g.preset)}</select></label>` +
              `</div>`) +
          (g.members.length
            ? `<ul class="cohort-members">` +
              g.members
                .map(
                  uid => `<li>${studentName(s, uid)}${locked ? '' : moveSelect(s, uid, g.id)}</li>`,
                )
                .join('') +
              `</ul>`
            : '<p class="empty-note">학생이 없어요. 학습지를 만들 때 이 그룹은 빠져요.</p>') +
          (!locked && draft.groups.length > 1
            ? button(
                '이 그룹 빼기',
                'cohort-remove-group',
                `data-group="${g.id}"`,
                'secondary small',
              )
            : '') +
          `</fieldset>`
        );
      })
      .join('') +
    (!locked && draft.groups.length < COHORT_MAX_GROUPS
      ? button('그룹 더하기', 'cohort-add-group')
      : '') +
    `<section class="cohort-basic"><h3>기본 학습지 · 원본 그대로</h3>` +
    (draft.basic.length || basicOnly.length
      ? `<ul class="cohort-members">` +
        draft.basic
          .map(uid => `<li>${studentName(s, uid)}${locked ? '' : moveSelect(s, uid, 'basic')}</li>`)
          .join('') +
        // No reason per student (the server does not send one either).
        basicOnly.map(uid => `<li>${studentName(s, uid)}</li>`).join('') +
        `</ul>`
      : '<p class="record-meta">기본 학습지를 받는 학생이 없어요.</p>') +
    `<p class="record-meta">${draft.basic.length + basicOnly.length}명은 기본 학습지를 받아요. ` +
    `동의서가 없거나 이 기간 기록이 없는 학생은 감정으로 나누지 않아요.</p>` +
    `</section></div>` +
    `<p class="principle-note">그룹 이름과 나눈 까닭은 학생에게 보이지 않아요. 그룹 이름에는 감정 낱말이나 학생 이름을 쓰지 않아요.</p>`
  );
}

function resultStep(s) {
  const run = s.cohort.run;
  if (!run) return '';
  const sparseText =
    run.kind === 'class'
      ? '기록이 적어서 학급 분위기를 말하기 어려워요.'
      : '기록이 적어서 감정으로 그룹을 나누기 어려워요. 직접 나눠 주세요.';
  return (
    `<section class="panel cohort-step" id="cohort-result" tabindex="-1" aria-labelledby="cohort-result-title">` +
    `<div class="panel-heading"><h2 id="cohort-result-title">` +
    `2. ${run.kind === 'class' ? '우리 반이 고른 감정' : '그룹 나누기'}</h2>` +
    button('새로 시작', 'cohort-restart', '', 'secondary small') +
    `</div>` +
    `<p class="record-meta">${esc(COHORT_PERIOD_TEXT[run.period] ?? '')} ` +
    `${esc(run.range.from)}~${esc(run.range.to)} · 함께한 학생 ${esc(run.counts.included)}명 · ` +
    `기본 학습지 ${esc(run.counts.basic)}명</p>` +
    (run.sparse ? `<p class="cohort-sparse" role="status">${sparseText}</p>` : '') +
    (run.kind === 'class' ? classResult(s) : groupResult(s)) +
    `</section>`
  );
}

function baseStep(s) {
  const run = s.cohort.run;
  if (!run || run.worksheets?.length) return '';
  const sources = s.worksheets.filter(w => w.status);
  return (
    `<section class="panel cohort-step" id="cohort-step-base" aria-labelledby="cohort-step-base-title">` +
    `<h2 id="cohort-step-base-title">3. 바탕 학습지 고르기</h2>` +
    `<p>문항, 배점, 학습목표는 그대로 두고 말투와 형태만 바꿔요.</p>` +
    (sources.length
      ? `<label class="field" for="cohort-source"><span>이미 등록한 학습지</span>` +
        `<select id="cohort-source"><option value="">학습지 고르기</option>` +
        sources
          .map(
            w =>
              `<option value="${esc(w.id)}" ${s.cohort.sourceId === w.id ? 'selected' : ''}>` +
              `${esc(w.title)} · 판본 ${esc(w.revision)}</option>`,
          )
          .join('') +
        `</select></label>`
      : '<p class="record-meta">이 학급에 등록한 학습지가 없어요. 새 원본을 등록해 주세요.</p>') +
    `<div class="worksheet-actions">` +
    (sources.length ? button('이 학습지로 만들기', 'cohort-create', '', 'primary') : '') +
    button('새 원본 등록하기', 'cohort-base', 'data-mode="new"') +
    `</div></section>`
  );
}

function sheetsStep(s) {
  const run = s.cohort.run;
  if (!run?.worksheets?.length) return '';
  return (
    `<section class="panel cohort-step" id="cohort-sheets" tabindex="-1" aria-labelledby="cohort-sheets-title">` +
    `<h2 id="cohort-sheets-title">3. 만든 학습지</h2>` +
    `<p>하나씩 열어 AI 도움 단계를 검토하고 승인한 뒤 배포해 주세요. 문항과 배점은 모두 같아요.</p>` +
    `<ul class="cohort-sheet-list">` +
    run.worksheets
      .map(
        row =>
          `<li><span><strong>${esc(row.name)}</strong> · ${esc(presetLabel(row.preset))}` +
          `${row.members === null ? ' · 반 전체' : ` · 학생 ${esc(row.members)}명`}</span>` +
          button('열기', 'cohort-open', `data-id="${esc(row.id)}"`, 'secondary small') +
          `</li>`,
      )
      .join('') +
    `</ul></section>`
  );
}

/** The group or class steps: class and period → counts and proposal → original → worksheets. */
export function renderCohortSteps(s, original = '') {
  return startStep(s) + resultStep(s) + baseStep(s) + original + sheetsStep(s);
}

/** Teacher-only list label of a group or class worksheet. */
export function cohortListLabel(w) {
  if (!w.cohort) return '';
  return w.cohort.kind === 'class' ? '학급 학습지' : '그룹 학습지 · ' + w.cohort.name;
}

/** Teacher-only target line of an opened group or class worksheet. */
export function cohortTarget(sheet) {
  const c = sheet.cohort;
  if (c.kind === 'class') return '학급 전체 · 지금 학급의 모든 학생';
  return (
    c.name +
    ' · 학생 ' +
    (c.members?.length ?? 0) +
    '명' +
    (c.groupId === 'basic' ? ' · 원본 그대로' : ' · ' + presetLabel(c.preset))
  );
}
