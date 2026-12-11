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
      await expect(page.locator('#teacher-feedback')).toHaveValue(
        '가상 학생이 스스로 정한 표현의 의미를 확인했어요.',
      );
      await expect(page.locator('#toast')).toContainText('가상 체험');
      await expectNoOverflow(page);
      await page.locator('[data-action="teacher-dashboard-home"]').focus();
      await page.keyboard.press('Enter');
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

test('student mock help requires consent for the chosen class and can be withdrawn without a server request', async ({
  page,
}) => {
  const safety = await guardLocalPreview(page);
  await startDemo(page, 'student');
  const helpLink = page.locator('.main-nav a[href="#/student/help"]');
  await helpLink.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#student-help-demo')).toBeVisible();
  await expect(page.locator('#student-help-demo')).toContainText(
    '개인 기록과 사진은 자동으로 첨부하지 않습니다.',
  );
  await expect(page.locator('#help-class option[value="demo-class-2"]')).toHaveCount(0);
  await page.locator('#help-class').selectOption('demo-class-1');
  await page.locator('#help-message').fill('선생님과 학습 방법을 직접 이야기하고 싶어요.');
  await expect(page.locator('#help-consent')).not.toBeChecked();
  await page.locator('#student-help-form button[type="submit"]').click();
  await expect(page.locator('#student-help-demo .error-message')).toContainText('동의');
  await expect(page.locator('#student-help-demo [role="status"]')).toHaveCount(0);
  await expect(page.locator('#help-class')).toHaveValue('demo-class-1');
  await page.locator('#help-consent').check();
  await page.locator('#student-help-form button[type="submit"]').click();
  await expect(page.locator('#student-help-demo [role="status"]')).toContainText(
    '이 탭에 모의 요청을 만들었어요. 실제 교사에게는 전송하지 않았습니다.',
  );
  await expect(page.locator('#help-message')).toHaveValue('');
  await expect(page.locator('#help-consent')).not.toBeChecked();
  await page.locator('[data-action="demo-student-help-withdraw"]').click();
  await expect(page.locator('#student-help-demo [role="status"]')).toHaveCount(0);
  await expect(page.locator('[data-action="demo-student-help-withdraw"]')).toHaveCount(0);
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  safety.assertSafe();
});
