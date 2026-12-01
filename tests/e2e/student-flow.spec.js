import {test,expect} from '@playwright/test';
test.use({trace:'off',video:'off',screenshot:'off'});
function monitor(page){const forbidden=[],modules=[],errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{const url=new URL(request.url());if(/(^|\.)(firestore|identitytoolkit|securetoken)\.googleapis\.com$|firebaseio\.com$|firebaseapp\.com$|openai\.com$/.test(url.hostname)||url.pathname.startsWith('/.netlify/functions/'))forbidden.push(url.hostname+url.pathname);if(url.pathname.includes('/src/firebase/')||url.pathname.includes('/deps/firebase_')||url.pathname==='/src/main.js')modules.push(url.pathname);});return {forbidden,modules,errors};}
async function enter(page){await page.goto('/?demo=student');await page.getByRole('button',{name:'학생으로 시작',exact:true}).click();await expect(page.locator('.account-role')).toHaveText('체험 학생');await page.getByRole('button',{name:'오늘의 마음 기록하기'}).click();await expect(page).toHaveURL(/student\/color/);}
async function choose(page,{photo=false}={}){await page.locator('.color-option').first().click();await page.locator('[data-action="next-color"]').click();await expect(page).toHaveURL(/student\/emotion/);await page.locator('.emotion-card').first().click();await page.locator('[data-action="next-emotion"]').click();await expect(page).toHaveURL(/student\/photo/);if(photo){await page.locator('#photo-file').setInputFiles({name:'virtual.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});await expect(page.locator('.photo-upload img')).toBeVisible();}await page.locator('[data-action="next-photo"]').click();await expect(page).toHaveURL(/student\/write/);}
async function write(page){await page.getByLabel('오늘 기록의 제목').fill('가상 학생의 마음');await page.getByRole('textbox',{name:'나의 이야기',exact:true}).fill('내가 고른 색과 감정을 내 말로 표현했어요.');await page.locator('#journal-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/assist/);}
test('demo button completes color, emotions, optional photo, writing, optional AI, review and save without Firebase',async({page})=>{
 const network=monitor(page);await page.addInitScript(()=>{localStorage.setItem('role','admin');localStorage.setItem('mind-color-demo-v1',JSON.stringify({version:1,records:[{id:'secret',title:'NEVER_IMPORT_OLD_PRIVATE_DATA'}]}));});await enter(page);
 await choose(page);await write(page);await expect(page.locator('#chat-form')).toHaveCount(0);await page.locator('[data-action="skip-assist"]').click();
 await expect(page).toHaveURL(/student\/review/);await expect(page.locator('.journal-detail')).toContainText('가상 학생의 마음');await expect(page.locator('#journal-save-form input[name="shared"], #journal-save-form input[name="submitted"]')).toHaveCount(0);
 await page.locator('[data-action="review-edit"][data-page="color"]').click();await page.locator('.color-option').nth(1).click();await page.locator('[data-action="next-color"]').click();await expect(page).toHaveURL(/student\/review/);await expect(page.locator('.journal-detail')).toContainText('내가 고른 색과 감정을');
 await page.locator('[data-action="review-edit"][data-page="write"]').click();await expect(page.getByLabel('오늘 기록의 제목')).toHaveValue('가상 학생의 마음');await page.getByLabel('오늘 기록의 제목').fill('확인하고 수정한 마음');await page.locator('#journal-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/review/);
 await page.locator('.main-nav a[href="#/student/records"]').click();await expect(page.locator('.record-card')).toHaveCount(0);await page.goBack();await expect(page).toHaveURL(/student\/review/);await page.locator('#journal-save-form button[type="submit"]').click();await expect(page.locator('main h1')).toHaveText('확인하고 수정한 마음');
 await page.locator('.main-nav a[href="#/student/records"]').click();await expect(page.locator('.record-card')).toHaveCount(1);await page.locator('#record-search').fill('없는 가상 제목');await expect(page.locator('.record-card')).toHaveCount(0);await page.locator('#record-search').fill('확인하고 수정한 마음');await expect(page.locator('.record-card')).toHaveCount(1);await page.locator('#record-filter').selectOption('shared');await expect(page.locator('.record-card')).toHaveCount(0);await page.locator('#record-filter').selectOption('all');await expect(page.locator('.record-card')).toHaveCount(1);await expect(page.locator('#app')).not.toContainText('NEVER_IMPORT_OLD_PRIVATE_DATA');
 expect(network.forbidden).toEqual([]);expect(network.modules).toEqual([]);expect(network.errors).toEqual([]);
});
test('demo can navigate every optional step empty and finish without saving',async({page})=>{
 const network=monitor(page);
 await enter(page);
 await page.getByRole('button',{name:'색 없이 다음',exact:true}).click();
 await page.getByRole('button',{name:'감정 카드 없이 다음',exact:true}).click();
 await page.getByRole('button',{name:'사진 없이 다음',exact:true}).click();
 await expect(page.getByLabel('오늘 기록의 제목')).toHaveValue('');
 await expect(page.getByRole('textbox',{name:'나의 이야기',exact:true})).toHaveValue('');
 await page.locator('#journal-form button[type="submit"]').click();
 await expect(page).toHaveURL(/student\/assist/);
 await page.locator('[data-action="skip-assist"]').click();
 await expect(page).toHaveURL(/student\/review/);
 await expect(page.locator('#journal-save-form button[type="submit"]')).toHaveCount(0);
 await page.getByRole('button',{name:'기록 없이 마치기',exact:true}).click();
 await expect(page).toHaveURL(/student\/home/);
 await page.locator('.main-nav a[href="#/student/records"]').click();
 await expect(page.locator('.record-card')).toHaveCount(0);
 expect(network.forbidden).toEqual([]);expect(network.modules).toEqual([]);expect(network.errors).toEqual([]);
});
test('a photo-only demo record stays in the tab and resets on reload',async({page})=>{
 const network=monitor(page);
 await enter(page);
 await page.locator('[data-action="next-color"]').click();
 await page.locator('[data-action="next-emotion"]').click();
 await expect(page.locator('#camera-file')).toHaveAttribute('capture','environment');
 await page.locator('#camera-file').setInputFiles({name:'camera-test.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});
 await expect(page.locator('.photo-upload img')).toBeVisible();
 await page.locator('[data-action="next-photo"]').click();
 await page.locator('#journal-form button[type="submit"]').click();
 await page.locator('[data-action="skip-assist"]').click();
 await expect(page.locator('img.detail-image')).toBeVisible();
 await page.locator('#journal-save-form button[type="submit"]').click();
 await expect(page.locator('main h1')).toHaveText('오늘의 마음 기록');
 await expect(page.locator('img.detail-image')).toBeVisible();
 await expect(page.getByRole('link',{name:'공유·제출 관리'})).toHaveCount(0);
 await page.reload();
 await page.getByRole('button',{name:'학생으로 시작',exact:true}).click();
 await page.locator('.main-nav a[href="#/student/records"]').click();
 await expect(page.locator('.record-card')).toHaveCount(0);
 expect(network.forbidden).toEqual([]);expect(network.modules).toEqual([]);expect(network.errors).toEqual([]);
});
for(const width of [360,768,1440])test(`demo activity screens fit ${width}px with no runtime errors`,async({page})=>{const network=monitor(page);await page.setViewportSize({width,height:1000});await enter(page);await choose(page);await write(page);for(const step of ['color','emotion','photo','write','assist','review']){await page.goto('/?demo=student#/student/'+step);await expect(page.locator('main h1')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)).toBe(false);}expect(network.forbidden).toEqual([]);expect(network.modules).toEqual([]);expect(network.errors).toEqual([]);});
