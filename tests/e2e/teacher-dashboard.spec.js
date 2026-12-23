import { test, expect } from '@playwright/test';
import { guardLocalPreview, startDemo, expectNoOverflow } from './helpers/local-preview.js';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
const shift = (key, days) => {
  const value = new Date(key + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
async function metric(page, name, value) {
  await expect(
    page.locator('.teacher-dashboard-summary [data-metric="' + name + '"] [data-count]'),
  ).toHaveAttribute('data-count', String(value));
}
async function period(page, kind, date) {
  if (date) {
    await page.locator('#teacher-date').fill(date);
    await page.locator('#teacher-date').press('Tab');
  }
  await page.locator('#teacher-period').selectOption(kind);
}
async function nav(page, name) {
  const link = page.locator('.main-nav a[href="#/teacher/' + name + '"]');
  await link.focus();
  await page.keyboard.press('Enter');
}
async function scenarios(page) {
  const details = page.locator('.demo-scenario-controls');
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
}

for (const width of [360, 768, 1440])
  test(
    'teacher dashboard and student feedback remain readable and keyboard accessible at ' +
      width +
      'px',
    async ({ page }) => {
      const safety = await guardLocalPreview(page);
      await page.setViewportSize({ width, height: 1000 });
      await startDemo(page, 'teacher');
      await expect(page.locator('#teacher-dashboard')).toBeVisible();
      await expect(page.locator('.sidebar')).toHaveCount(0);
      await metric(page, 'students', 2);
      await metric(page, 'participants', 2);
      await metric(page, 'records', 5);
      await metric(page, 'help-requests', 3);
      // UI v4: counts that ask the teacher to act link to where they act; other counts carry no link.
      await expect(
        page.locator('[data-metric="pending-feedback"] .stat-card-link'),
      ).toHaveAttribute('href', '#/teacher/feedback');
      await expect(page.locator('[data-metric="help-requests"] .stat-card-link')).toHaveAttribute(
        'href',
        '#/teacher/alerts',
      );
      for (const name of ['students', 'participants', 'records'])
        await expect(page.locator('[data-metric="' + name + '"] .stat-card-link')).toHaveCount(0);
      await expectNoOverflow(page);
      const student = page.locator(
        '[data-action="teacher-select-student"][data-student-id="demo-student-a"]',
      );
      await student.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#teacher-student-detail')).toContainText('가상 학생 가');
      const record = page.locator('[data-action="select-record"][data-id="demo-shared-a"]');
      await record.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#feedback-form')).toHaveAttribute('data-id', 'demo-shared-a');
      await page
        .locator('#teacher-feedback')
        .fill('가상 학생이 스스로 정한 표현의 의미를 확인했어요.');
      await page.locator('#feedback-form button[type="submit"]').click();
      // Stage 7: the sent comment appears in the thread and the form is ready for the next one.
      await expect(page.locator('.teacher-talk .feedback-thread')).toContainText(
        '가상 학생이 스스로 정한 표현의 의미를 확인했어요.',
      );
      await expect(page.locator('#teacher-feedback')).toHaveValue('');
      await expect(page.locator('#toast')).toContainText('가상 체험');
      // A sticker alone is a whole comment; the keyboard reaches the choices.
      await page.locator('#feedback-sticker-cheer').focus();
      await page.keyboard.press('Space');
      await expect(page.locator('#feedback-sticker-cheer')).toBeChecked();
      await page.locator('#feedback-form button[type="submit"]').click();
      await expect(
        page.locator('.teacher-talk .feedback-entry .feedback-sticker[data-sticker="cheer"]'),
      ).toHaveCount(1);
      await expect(page.locator('#feedback-sticker-none')).toBeChecked();
      await expectNoOverflow(page);
      await page.locator('[data-action="teacher-dashboard-home"]').focus();
      await page.keyboard.press('Enter');
      // #teacher-dashboard also wraps the student page, so wait for the overview itself: the
      // student detail is gone and the page change has moved the keyboard to the main area.
      // Pressing the next key earlier let the late redraw take the keyboard off the menu link.
      await expect(page).toHaveURL(/#\/teacher\/overview$/);
      await expect(page.locator('#teacher-student-detail')).toHaveCount(0);
      await expect(page.locator('#main-content')).toBeFocused();
      await expect(page.locator('#teacher-dashboard')).toBeVisible();
      await nav(page, 'alerts');
      await expect(page.locator('[data-action="support-select"]')).toHaveCount(3);
      await expectNoOverflow(page);
      expect(
        await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
      ).toEqual({ local: 0, session: 0 });
      safety.assertSafe();
    },
  );

test('demo period controls show the fixture period precisely and preserve an honest empty period', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page, 'teacher');
  const today = await page.locator('#teacher-date').inputValue(),
    previousWeek = shift(today, -8),
    previousMonth = shift(today, -35);
  await period(page, 'day', today);
  await metric(page, 'records', 5);
  await metric(page, 'participants', 2);
  await period(page, 'week', previousWeek);
  await metric(page, 'records', 1);
  await metric(page, 'participants', 1);
  await metric(page, 'help-requests', 0);
  await period(page, 'month', previousMonth);
  await metric(page, 'records', 1 + Number(previousWeek.slice(0, 7) === previousMonth.slice(0, 7)));
  await period(page, 'month', today);
  await metric(page, 'records', 5 + Number(previousWeek.slice(0, 7) === today.slice(0, 7)));
  await period(page, 'day', '2000-01-01');
  await metric(page, 'students', 2);
  await metric(page, 'participants', 0);
  await metric(page, 'records', 0);
  await metric(page, 'help-requests', 0);
  await expect(page.locator('#teacher-dashboard')).toContainText('공유 기록이 없다는 이유');
  // An empty day is shown quietly, never removed or flagged; with nothing to do there is no action link.
  await expect(page.locator('.teacher-trend-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.teacher-trend-table tbody tr.is-empty')).toHaveCount(1);
  await expect(page.locator('.stat-card-link')).toHaveCount(0);
  await period(page, 'week', today);
  await metric(page, 'records', 5);
  await expect(page.locator('.teacher-trend-table tbody tr')).toHaveCount(7);
  await expect(page.locator('.teacher-trend-table tbody tr:not(.is-empty)')).not.toHaveCount(0);
  const helpLink = page.locator('[data-metric="help-requests"] .stat-card-link');
  await helpLink.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/teacher\/alerts$/);
  await expect(page.locator('[data-action="support-select"]')).toHaveCount(3);
  safety.assertSafe();
});

test('mock support states require a reason and withdrawal removes both the detail and derived request', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page, 'teacher');
  await nav(page, 'alerts');
  await expect(page.locator('main')).toContainText(
    '실제 학생을 감시하거나 교사에게 알림을 보내지 않습니다.',
  );
  await expect(page.locator('main')).toContainText(
    '색·감정의 종류를 위험 점수로 평가하지 않습니다.',
  );
  const id = 'support-demo-safety-a',
    request = page.locator('[data-action="support-select"][data-support-id="' + id + '"]');
  await request.click();
  await expect(page.locator('#support-detail')).toContainText('자동 진단이 아닙니다.');
  await page.locator('#support-status').selectOption('acknowledged');
  await page.locator('#support-update-form button[type="submit"]').click();
  await expect(page.locator('#support-detail ol li')).toHaveCount(0);
  await expect(page.locator('#support-detail')).toContainText('아직 교사 확인 이력이 없습니다.');
  for (const [index, status] of ['acknowledged', 'counseling', 'completed'].entries()) {
    await page.locator('#support-status').selectOption(status);
    await page
      .locator('#support-reason')
      .fill('가상 학생의 요청을 직접 확인하는 모의 후속 조치 ' + (index + 1));
    await page.locator('#support-update-form button[type="submit"]').click();
    await expect(page.locator('#support-detail ol li')).toHaveCount(index + 1);
  }
  await expect(page.locator('#support-detail ol')).toContainText('가상 담당 교사');
  await nav(page, 'overview');
  await metric(page, 'help-requests', 2);
  await nav(page, 'alerts');
  await request.click();
  await page.locator('[data-action="support-open-source"]').click();
  await expect(page.locator('#feedback-form')).toHaveAttribute('data-id', 'demo-safety-a');
  await scenarios(page);
  await page.locator('[data-action="demo-withdraw-source"][data-id="demo-safety-a"]').click();
  await expect(page.locator('#feedback-form[data-id="demo-safety-a"]')).toHaveCount(0);
  await nav(page, 'alerts');
  await expect(request).toHaveCount(0);
  await expect(page.locator('#support-detail')).toHaveCount(0);
  await expect(page.locator('[data-action="support-select"]')).toHaveCount(2);
  await scenarios(page);
  const restore = page.locator('[data-action="demo-restore-source"][data-id="demo-safety-a"]');
  await expect(restore).toBeDisabled();
  await page.locator('#demo-restore-consent').check();
  await scenarios(page);
  await restore.click();
  await expect(request).toBeVisible();
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  safety.assertSafe();
});

test('switching to an empty approved demo class clears selected students, copies and support requests', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page, 'teacher');
  await page
    .locator('[data-action="teacher-select-student"][data-student-id="demo-student-a"]')
    .click();
  await expect(page.locator('#teacher-student-detail')).toContainText('가상 학생 가');
  await page.locator('#class-selector').selectOption('demo-class-2');
  await expect(page.locator('main')).not.toContainText('함께 나눈 가상 기록');
  await expect(page.locator('main')).not.toContainText('가상 학생 가');
  await expect(page.locator('.teacher-copy-card')).toHaveCount(0);
  await expect(page.locator('#feedback-form')).toHaveCount(0);
  await nav(page, 'overview');
  await metric(page, 'students', 0);
  await metric(page, 'participants', 0);
  await metric(page, 'records', 0);
  await metric(page, 'help-requests', 0);
  await expect(page.locator('#teacher-student-list tbody tr')).toHaveCount(0);
  await nav(page, 'alerts');
  await expect(page.locator('[data-action="support-select"]')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('이 기간에 확인할 요청이 없어요');
  await page.locator('#class-selector').selectOption('demo-class-1');
  await nav(page, 'overview');
  await metric(page, 'students', 2);
  await metric(page, 'records', 5);
  await metric(page, 'help-requests', 3);
  safety.assertSafe();
});

// Stage 8 (docs/HELP_REQUESTS_20261220.md): the earlier consent-and-class mock form became the
// help request page. Nothing is attached automatically and nothing leaves the tab in the demo.
test('student help request: one choice, emergency numbers first, honest status, duplicate guard and cancel without a server request', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await page.setViewportSize({ width: 360, height: 900 });
  await startDemo(page, 'student');
  // The home help area keeps 1388, 109 and the teachers, and leads to the request page.
  await expect(page.locator('.help-contacts')).toContainText('1388');
  await expect(page.locator('.help-contacts')).toContainText('담임·상담 선생님');
  const entry = page.locator('.help-contacts .help-request-entry');
  await expect(entry).toHaveAttribute('href', '#/student/help');
  await entry.focus();
  await page.keyboard.press('Enter');
  const help = page.locator('#help-request');
  await expect(help).toBeVisible();
  await expect(help).toContainText('내가 쓴 내용만 전달돼요');
  // 지금 도움이 필요해요: the numbers appear at once, before anything is sent.
  await page.locator('#help-type-urgent').check();
  const emergency = page.locator('#help-emergency');
  await expect(emergency).toBeVisible();
  for (const tel of ['112', '119', '1388', '109'])
    await expect(emergency.locator('a[href="tel:' + tel + '"]')).toHaveCount(1);
  await expect(emergency).toContainText(
    '이 앱은 바로 답하지 못할 수 있어요. 급하면 지금 전화해 주세요.',
  );
  // A homeroom request with one phrase and a short message.
  await page.locator('#help-type-homeroom').check();
  await expect(page.locator('#help-emergency')).toHaveCount(0);
  await expect(help).toContainText('마음 기록, AI 대화, 사진, 색, 감정은 함께 보내지 않아요');
  await page.locator('#help-preset-meet').check();
  await page.locator('#help-message').fill('선생님과 학습 방법을 직접 이야기하고 싶어요.');
  await page.locator('[data-help-action="send"]').click();
  const result = page.locator('#help-result');
  await expect(result).toBeFocused();
  await expect(result).toContainText('보냈어요. 선생님이 아직 확인하지 않았어요.');
  await expect(help).not.toContainText('전달 완료');
  const card = page.locator('#help-request .help-card').first();
  await expect(card).toContainText('보냈어요 · 선생님이 아직 확인하지 않았어요');
  await expect(card).toContainText('선생님과 학습 방법을 직접 이야기하고 싶어요.');
  await expect(card).toContainText('직접 만나서 이야기하고 싶어요');
  // The same kind again shows the open request instead of making a second one.
  await page.locator('#help-type-homeroom').check();
  await expect(help).toContainText('이미 보낸 요청이 있어요');
  await expect(page.locator('[data-help-action="send"]')).toHaveCount(0);
  // Cancelling keeps the request as cancelled.
  await card.locator('[data-help-action="cancel-ask"]').click();
  await page.locator('[data-help-action="cancel-confirm"]').click();
  await expect(page.locator('#help-request .help-card').first()).toContainText('내가 취소했어요');
  await expectNoOverflow(page);
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  safety.assertSafe();
});

test('teacher help list: new requests first, one click to acknowledge, closing asks for a note', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await page.setViewportSize({ width: 360, height: 900 });
  await startDemo(page, 'teacher');
  await nav(page, 'alerts');
  const inbox = page.locator('#help-inbox');
  await expect(inbox).toBeVisible();
  await expect(inbox).toContainText('앱 밖으로 알림을 보내지 않아요');
  const cards = inbox.locator('.help-card');
  await expect(cards).toHaveCount(3);
  const first = cards.first();
  await expect(first).toContainText('지금 도움이 필요해요');
  await expect(first).toContainText('학교의 긴급 대응 절차');
  await first.locator('[data-help-action="status"][data-status="acknowledged"]').click();
  await expect(first.locator('.help-chip').first()).toHaveText('확인함');
  await first.locator('[data-help-action="status"][data-status="closed"]').click();
  const confirm = first.locator('.help-confirm');
  await expect(confirm).toBeFocused();
  await expect(confirm).toContainText('마무리하면 되돌릴 수 없어요');
  await confirm.locator('[data-help-action="status-confirm"]').click();
  await expect(confirm).toContainText('마무리 메모');
  await confirm.locator('textarea').fill('체험용 가상 메모: 직접 만나 이야기했어요.');
  await confirm.locator('[data-help-action="status-confirm"]').click();
  await expect(first.locator('.help-chip').first()).toHaveText('마무리');
  // The earlier mock alerts stay below the list.
  await expect(page.locator('[data-action="support-select"]')).toHaveCount(3);
  await expectNoOverflow(page);
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  safety.assertSafe();
});
