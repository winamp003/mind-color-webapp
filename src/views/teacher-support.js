import { escapeHtml as esc, formatDate } from '../ui.js';
import { DEMO_SUPPORT_STATUSES } from '../teacher-support-demo.js';

export function renderTeacherAlerts({
  alerts = [],
  students = [],
  period = 'week',
  anchor = '',
  demo = false,
  selectedId = '',
  nextStatus = '',
  reason = '',
  error = '',
} = {}) {
  const selected = alerts.find(alert => alert.id === selectedId),
    studentFor = id => students.find(student => student.id === id)?.name || '학생';
  const reviewed = alert => ['acknowledged', 'counseling', 'completed'].includes(alert.status);
  const generatedAt = alert =>
    alert.createdAt
      ? `<time datetime="${esc(alert.createdAt)}">${esc(alert.createdAt)}</time>`
      : '미확인';
  const metadata = alert =>
    `<dl class="support-metadata"><dt>` +
    `${alert.sourceKind === 'help' ? '요청 날짜' : '공유 기록 날짜'}</dt><dd>` +
    `${formatDate(alert.date)}</dd><dt>시연 생성 시각</dt><dd>${generatedAt(alert)}</dd>` +
    `<dt>학생 직접 도움 요청</dt><dd>${alert.requestedHelp === true ? '예' : '아니요'}</dd>` +
    `<dt>교사 확인 여부</dt><dd>${reviewed(alert) ? '확인함' : '확인 전'}</dd></dl>` +
    `<p class="record-meta">시연 생성 시각은 모의 요청을 이 탭에 만든 때이며, 실제 사건 발생 시각을 뜻하지 않습니다.</p>`;
  const notice = demo
    ? '<p class="principle-note">가상 시나리오의 모의 확인 요청입니다. 실제 학생을 감시하거나 교사에게 알림을 보내지 않습니다. 색·감정의 종류를 위험 점수로 평가하지 않습니다.</p>'
    : '<p class="principle-note">실제 알림은 아직 활성화되지 않았습니다.</p>';
  const list =
    `<section class="panel"><h2>확인이 필요한 요청</h2><p class="record-meta">` +
    `${esc(anchor)} 기준 · ${{ day: '일', week: '주', month: '월' }[period] || '주'} 단위 · ${alerts.length}건</p>` +
    `${
      alerts.length
        ? `<div class="table-wrap"><table class="data-table">` +
          `<caption class="sr-only">학생의 명시 요청 및 모의 공유 표현 확인 목록</caption><thead><tr>` +
          `<th scope="col">학생</th><th scope="col">확인 내용</th>` +
          `<th scope="col">기록 날짜 및 시연 시각</th><th scope="col">처리 및 확인 상태</th>` +
          `<th scope="col">상세</th></tr></thead><tbody>` +
          `${alerts
            .map(
              alert =>
                `<tr><th scope="row">${esc(studentFor(alert.studentId))}</th><td>` +
                `${esc(alert.label)}${
                  alert.kind === 'safety' ? '<span class="tag peach">신속히 직접 확인</span>' : ''
                }` +
                `<p class="record-meta">학생 직접 도움 요청 · ${alert.requestedHelp === true ? '예' : '아니요'}` +
                `</p></td><td>${formatDate(alert.date)}` +
                `<p class="record-meta">시연 생성 시각 · ${generatedAt(alert)}</p></td><td>` +
                `${esc(DEMO_SUPPORT_STATUSES[alert.status])}` +
                `<p class="record-meta">교사 확인 · ${reviewed(alert) ? '확인함' : '확인 전'}</p></td>` +
                `<td>` +
                `<button type="button" class="button secondary small" data-action="support-select" data-support-id="${esc(alert.id)}">요청 확인</button>` +
                `</td></tr>`,
            )
            .join('')}` +
          `</tbody></table></div>`
        : '<div class="empty-state"><h3>이 기간에 확인할 요청이 없어요</h3>' +
          '<p class="muted">요청이 없다는 사실로 학생의 안전이나 감정을 판단하지 않습니다.</p></div>'
    }` +
    `</section>`;
  const detail = selected
    ? `<section class="panel" id="support-detail"><h2>` +
      `${esc(studentFor(selected.studentId))} · ${esc(selected.label)}</h2>` +
      `<p class="record-body">${esc(selected.explanation)}</p><p class="record-meta">` +
      `${
        selected.sourceKind === 'help'
          ? '학생이 직접 동의한 도움 요청 내용입니다.'
          : '교사에게 공개된 사본의 가상 시나리오에서만 생성한 모의 결과입니다.'
      }` +
      `</p>` +
      `${
        selected.sourceKind !== 'help'
          ? `<button type="button" class="button secondary" data-action="support-open-source" data-id="${esc(selected.sourceId)}">동의한 기록 확인</button>`
          : ''
      }` +
      `<form id="support-update-form" data-support-id="${esc(selected.id)}">` +
      `<label class="field" for="support-status"><span>처리 상태</span>` +
      `<select id="support-status" data-support-id="${esc(selected.id)}">` +
      `${Object.entries(DEMO_SUPPORT_STATUSES)
        .map(
          ([value, label]) =>
            `<option value="${value}" ${
              value === (nextStatus || selected.status) ? 'selected' : ''
            }>` + `${label}</option>`,
        )
        .join('')}` +
      `</select></label><label class="field" for="support-reason">` +
      `<span>교사 확인 및 후속 조치 사유</span>` +
      `<textarea id="support-reason" rows="3" maxlength="400" required placeholder="교사가 직접 확인한 내용과 다음 조치를 간단히 적어 주세요.">` +
      `${esc(reason)}</textarea></label>` +
      `<p class="record-meta">학생을 진단하거나 감정·색상에 점수를 매기지 않습니다. 체험에서는 이 탭에만 남습니다.</p>` +
      `${error ? `<p class="error-message" role="alert">${esc(error)}</p>` : ''}` +
      `<button class="button primary" type="submit">모의 처리 상태 저장</button></form>` +
      `<h3>확인 이력</h3>` +
      `${
        selected.history.length
          ? `<ol>` +
            `${selected.history
              .map(
                item =>
                  `<li><strong>${esc(DEMO_SUPPORT_STATUSES[item.to])}` +
                  `</strong> · ${esc(item.actor)} · <time datetime="${esc(item.at)}">` +
                  `${esc(item.at)}</time><p>${esc(item.reason)}</p></li>`,
              )
              .join('')}` +
            `</ol>`
          : '<p class="muted">아직 교사 확인 이력이 없습니다.</p>'
      }` +
      `</section>`
    : '';
  return (
    `<div class="page-heading"><div><h1>확인 필요</h1>` +
    `<p class="muted">학생의 표현을 직접 확인하고 필요한 도움을 연결해요.</p></div></div>` +
    `${notice}${list}${
      selected
        ? `<section class="panel" aria-label="선택한 요청의 시각 및 확인 여부">${metadata(selected)}` +
          `</section>`
        : ''
    }${detail}`
  );
}

export function renderStudentHelpDemo({
  classes = [],
  classId = '',
  message = '',
  consent = false,
  error = '',
  sent = false,
} = {}) {
  return (
    `<section class="panel" id="student-help-demo"><div class="page-heading"><div>` +
    `<h1>선생님께 도움 요청 체험</h1><p class="muted">가상 학생이 직접 선택한 말만 보내는 과정을 살펴봐요.</p>` +
    `</div></div>` +
    `<p class="principle-note">개발용 모의 기능입니다. 실제 교사에게 전달되지 않으며 이 탭을 닫거나 새로고침하면 사라집니다. 현재 대화, 감정, 개인 기록과 사진은 자동으로 첨부하지 않습니다.</p>` +
    `<p>이 기능은 긴급 대응을 보장하지 않습니다. 지금 안전에 도움이 필요하다면 이 화면의 답을 기다리지 말고 가까운 신뢰할 수 있는 어른이나 긴급 도움을 직접 찾아 주세요.</p>` +
    `<form id="student-help-form"><label class="field" for="help-class">` +
    `<span>요청을 받을 가상 담당 학급</span><select id="help-class" required>` +
    `<option value="">학급 선택</option>` +
    `${classes
      .map(
        classroom =>
          `<option value="${esc(classroom.id)}" ${classId === classroom.id ? 'selected' : ''}>` +
          `${esc(classroom.name)}</option>`,
      )
      .join('')}` +
    `</select></label><label class="field" for="help-message">` +
    `<span>직접 전하고 싶은 말</span>` +
    `<textarea id="help-message" rows="5" maxlength="400" required placeholder="교사에게 전하고 싶은 내용만 직접 적어 주세요.">` +
    `${esc(message)}</textarea></label>` +
    `<p class="record-meta">전송 범위: 선택한 가상 담당 학급, 가상 학생 표시, 지금 입력한 요청 내용과 요청 시각만. 실제 계정·이메일·대화는 포함하지 않습니다.</p>` +
    `<label class="consent-row" for="help-consent">` +
    `<input id="help-consent" type="checkbox" ${consent ? 'checked' : ''}>` +
    `<span>위 범위를 확인했고, 내가 적은 내용을 가상 담당 교사가 확인하는 과정에 자발적으로 동의해요.</span></label>` +
    `${error ? `<p class="error-message" role="alert">${esc(error)}</p>` : ''}${
      sent
        ? '<p class="access-note" role="status">이 탭에 모의 요청을 만들었어요. 실제 교사에게는 전송하지 않았습니다.</p>' +
          '<button class="button secondary" type="button" data-action="demo-student-help-withdraw">이 탭의 모의 요청 철회</button>'
        : ''
    }` +
    `<div class="action-row">` +
    `<a class="button secondary" href="#/student/home">홈으로 돌아가기</a>` +
    `<button class="button primary" type="submit">모의 도움 요청 만들기</button></div>` +
    `</form></section>`
  );
}
