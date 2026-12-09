import {test,expect} from '@playwright/test';
import {guardLocalPreview,startDemo,expectNoOverflow} from './helpers/local-preview.js';
test.use({trace:'off',video:'off',screenshot:'off'});

async function expectDialogContained(page,selector){
 const dialog=page.locator(selector);await expect(dialog).toBeVisible();
 const bounds=await dialog.boundingBox();expect(bounds).not.toBeNull();expect(bounds.x).toBeGreaterThanOrEqual(-1);
 expect(bounds.x+bounds.width).toBeLessThanOrEqual(await page.evaluate(()=>innerWidth)+1);
}

for(const width of [360,768,1440])test('teacher preview keeps shared-copy search and feedback local at '+width+'px',async({page})=>{
 const safety=await guardLocalPreview(page);await page.setViewportSize({width,height:1000});await startDemo(page,'teacher');
 await expect(page.locator('.sidebar')).toHaveCount(0);await expect(page.locator('#teacher-student-list .data-table')).toBeVisible();
 await expectNoOverflow(page);
 const recordsNav=page.locator('.main-nav a[href="#/teacher/shared"]');await recordsNav.focus();await page.keyboard.press('Enter');
 const feedbackNav=page.locator('main a[href="#/teacher/feedback"]');await feedbackNav.focus();await page.keyboard.press('Enter');
 await expect(page.locator('#teacher-search')).toBeVisible();await page.locator('#teacher-search').fill('없는 가상 기록');
 await expect(page.locator('.record-row')).toHaveCount(0);
 await page.locator('#teacher-search').fill('함께 나눈');await expect(page.locator('.record-row')).toHaveCount(1);
 await page.locator('#teacher-feedback').fill('가상 피드백을 작성하고 자신의 표현을 다시 살펴보세요.');
 await page.locator('#feedback-form button[type="submit"]').click();
 await expect(page.locator('#teacher-feedback')).toHaveValue('가상 피드백을 작성하고 자신의 표현을 다시 살펴보세요.');
 await expect(page.locator('#toast')).toContainText('가상 체험');
 await expectNoOverflow(page);safety.assertSafe();
});

for(const width of [360,768,1440])test('administrator preview keeps user filters and change dialogs local at '+width+'px',async({page})=>{
 const safety=await guardLocalPreview(page);await page.setViewportSize({width,height:1000});await startDemo(page,'admin');
 await expect(page.locator('.sidebar')).toHaveCount(0);
 await expect(page.locator('.admin-directory-table')).toBeVisible();await expectNoOverflow(page);
 await page.locator('#admin-directory-search').fill('student-c@example.test');
 await page.locator('#admin-directory-search-form button[type="submit"]').click();
 await expect(page.locator('.admin-directory-table tbody tr')).toHaveCount(1);
 await page.locator('[data-action="account-management-open"]').click();
 await page.locator('#account-next-role').selectOption('teacher');await page.locator('#account-change-reason').selectOption({index:1});
 await page.locator('#account-change-preview-form button[type="submit"]').click();
 await page.locator('#account-open-confirm').click();await expectDialogContained(page,'#account-change-confirm-dialog');
 await page.locator('#account-change-cancel').focus();await page.keyboard.press('Enter');
 await expect(page.locator('#account-change-confirm-dialog')).toHaveCount(0);
 await page.locator('#account-open-confirm').click();await page.locator('#account-change-apply').click();
 await expect(page.locator('#account-change-result')).toContainText('교사');await expect(page.locator('#toast')).toContainText('가상 체험');
 await page.locator('#class-create').click();
 await page.locator('#class-editor-name').fill('가상 확인용 학급');await page.locator('#class-editor-section').fill('9');
 await page.locator('#class-change-reason').selectOption({index:1});
 await page.locator('#class-editor-preview').click();await page.locator('#class-open-confirm').click();
 await expectDialogContained(page,'#class-change-confirm-dialog');await page.keyboard.press('Escape');
 await expect(page.locator('#class-change-confirm-dialog')).toHaveCount(0);
 await expectNoOverflow(page);safety.assertSafe();
});
