import { test, expect } from '@playwright/test';
import fs from 'node:fs';
test('production cannot activate the development demo through URL or localStorage', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('role', 'student');
    localStorage.setItem('isAdmin', 'true');
  });
  await page.goto('/?demo=student#/student/home');
  await expect(page.locator('.auth-panel')).toBeVisible();
  await expect(page.locator('[data-action="demo-start"]')).toHaveCount(0);
  await expect(page.locator('.demo-entry')).toHaveCount(0);
  await expect(page.locator('.demo-banner')).toHaveCount(0);
  await expect(page.locator('.main-nav')).toHaveCount(0);
  await expect(page.locator('.account-role')).toHaveCount(0);
  const chunks = fs.readdirSync('dist/assets').filter(name => name.endsWith('.js'));
  for (const name of chunks) {
    const source = fs.readFileSync('dist/assets/' + name, 'utf8');
    expect(source.includes('demo-student-memory-only')).toBe(false);
    expect(source.includes('Firebase와 AI를 연결하지 않으며')).toBe(false);
  }
});
