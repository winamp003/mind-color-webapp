import {test,expect} from '@playwright/test';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {RESEARCH_SOURCES} from '../../server/research-sources.mjs';
// UI fixtures only; actual function HTTP integration is tested separately.
const student={uid:'research-ux-student',email:'research-ux-student@example.test'};
const password=process.env.MIND_COLOR_TEST_PASSWORD;
const topics=[{id:'self-understanding',label:'색상과 감정의 관계',source:'colour-emotion'},{id:'communication',label:'사진을 활용한 청소년 자기표현',source:'photo-elicitation'},{id:'expression',label:'감정에 이름 붙이기와 정서조절',source:'emotion-naming'}];
let adminApp;
function cardFor(id){const source=RESEARCH_SOURCES.find(item=>item.id===id);const {title,authors,year,journal,doi,url,claim,quote}=source.paper;return {title,authors,year,journal,doi,url,claim,quote,sourceVersion:'ux-fixture-v1',edition:source.edition,scopeNote:source.scopeNote,licenceUrl:source.licenceUrl,...(source.additionalEvidence.length?{additionalEvidence:source.additionalEvidence}:{})};}
test.beforeAll(async()=>{
 const local=/^(?:127\.0\.0\.1|localhost):\d+$/;
 if(!password||!local.test(process.env.FIREBASE_AUTH_EMULATOR_HOST||'')||!local.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Loopback Firebase emulator runner required.');
 adminApp=initializeApp({projectId:'demo-mind-color'},'research-ux-tests');const auth=getAuth(adminApp);
 try{await auth.createUser({...student,password});}catch(error){if(error.code!=='auth/uid-already-exists'&&error.code!=='auth/email-already-exists')throw error;await auth.updateUser(student.uid,{password});}
 await auth.setCustomUserClaims(student.uid,{role:'student'});await getFirestore(adminApp).doc('users/'+student.uid).set({displayName:'가상 연구 UX 학생',createdAt:Timestamp.now(),updatedAt:Timestamp.now()});
});
test.afterAll(async()=>{if(adminApp)await deleteApp(adminApp);});
async function openChat(page){await page.route('https://api.openai.com/**',route=>route.abort('blockedbyclient'));await page.goto('/#/login');await page.getByLabel('이메일',{exact:true}).fill(student.email);await page.getByLabel('비밀번호',{exact:true}).fill(password);await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.getByRole('button',{name:'로그아웃',exact:true})).toBeVisible();await page.locator('.main-nav a[href="#/student/chat"]').click();await expect(page.locator('#chat-input')).toBeVisible();}
async function checkBounds(page){
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 const boxes=await page.locator('.research-panel,#research-topic,#research-search,.research-source').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width,viewport:innerWidth};}));
 for(const box of boxes){expect(box.left).toBeGreaterThanOrEqual(-1);expect(box.right).toBeLessThanOrEqual(box.viewport+1);expect(box.width).toBeGreaterThan(0);}
}
async function checkChatInput(page){
 let calls=0,release,notify;const started=new Promise(resolve=>{notify=resolve;}),pending=new Promise(resolve=>{release=resolve;});
 await page.route('**/.netlify/functions/chat',async route=>{const body=route.request().postDataJSON();const index=++calls;if(index===1){notify();await pending;await route.fulfill({json:{question:'그 순간의 어떤 부분을 더 이야기하고 싶나요?',acceptedMessage:body.message,continuation:'ux-only-continuation',turns:1,remaining:7}});}else await route.fulfill({status:503,json:{error:{message:'잠시 연결이 어려워요. 마음 기록은 계속 사용할 수 있어요.'}}});});
 try{
  const consent=page.locator('#chat-consent');if(await consent.count())await consent.click();const input=page.locator('#chat-input');await input.fill('첫째 줄');
  await input.dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true});await input.dispatchEvent('keydown',{key:'Enter',keyCode:229,bubbles:true});await input.dispatchEvent('keydown',{key:'Enter',repeat:true,bubbles:true});expect(calls).toBe(0);
  await input.press('Shift+Enter');await expect(input).toHaveValue('첫째 줄\n');expect(calls).toBe(0);
  await input.fill('첫째 줄\n'+'가상 대화입니다. '.repeat(40));await input.press('Enter');await started;
  await expect(page.locator('#chat-request-status')).toContainText('답변 작성 중');await expect(page.locator('.pending-message')).toHaveCount(1);await expect(page.locator('#chat-input')).toHaveJSProperty('readOnly',true);await expect(page.getByRole('button',{name:'이야기 보내기'})).toBeDisabled();
  release();await expect(page.locator('.guide-message')).toHaveCount(1);
  const alignment=await page.locator('#chat-messages').evaluate(log=>{const bounds=log.getBoundingClientRect(),student=log.querySelector('.student-message').getBoundingClientRect(),guide=log.querySelector('.guide-message').getBoundingClientRect();return{studentCenter:student.left+student.width/2,guideCenter:guide.left+guide.width/2,logCenter:bounds.left+bounds.width/2};});expect(alignment.studentCenter).toBeGreaterThan(alignment.logCenter);expect(alignment.guideCenter).toBeLessThan(alignment.logCenter);
  await expect.poll(()=>page.locator('#chat-messages').evaluate(log=>Math.abs(log.scrollHeight-log.clientHeight-log.scrollTop)<3)).toBe(true);
  await page.locator('#chat-input').fill('오류가 있어도 표현은 남겨 주세요.');await page.locator('#chat-input').press('Enter');await expect(page.locator('.chat-panel>.form-error')).toContainText('마음 기록은 계속');await expect(page.locator('#chat-input')).toHaveValue('오류가 있어도 표현은 남겨 주세요.');await expect(page.locator('.guide-message')).toHaveCount(1);expect(calls).toBe(2);
 }finally{release();}
}
for(const width of [360,768,1440])test('열린 연구 카드와 세 주제의 표시·배치를 확인한다 '+width+'px',async({page})=>{
 await page.setViewportSize({width,height:1000});const calls=[];
 await page.route('**/.netlify/functions/research-search',async route=>{const body=route.request().postDataJSON();expect(Object.keys(body).sort()).toEqual(['consent','topic']);expect(body.consent).toBe(true);const topic=topics.find(item=>item.id===body.topic);expect(topic).toBeTruthy();calls.push(body.topic);await route.fulfill({json:{status:'ok',sources:[cardFor(topic.source)]}});});
 await openChat(page);await page.locator('#research-toggle').click();await expect(page.locator('#research-topic option')).toHaveText(['주제를 골라 주세요',...topics.map(topic=>topic.label)]);
 for(const[index,topic]of topics.entries()){
  await page.locator('#research-topic').selectOption(topic.id);await expect(page.locator('#research-results')).toHaveCount(0);
  if(index===0){await expect(page.locator('#research-search')).toBeDisabled();await page.locator('#research-consent').check();}
  expect(calls.length).toBe(index);await page.locator('#research-search').click();const card=cardFor(topic.source);await expect(page.locator('.research-source')).toHaveCount(1);await expect(page.locator('.research-source h3')).toHaveText(card.title);
  for(const value of[card.authors.join(', '),String(card.year),card.journal,card.doi,card.quote,card.scopeNote])await expect(page.locator('.research-source')).toContainText(value);
  await expect(page.locator('.research-source a').filter({hasText:'원문 보기'})).toHaveAttribute('href',card.url);
  if(topic.source==='photo-elicitation')await expect(page.locator('.research-excerpt-note')).toContainText('개인정보 보호');if(topic.source==='emotion-naming')await expect(page.locator('.research-source')).toContainText('성인');await checkBounds(page);
  const boxes=await page.locator('#research-search,.research-source').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return{top:r.top,bottom:r.bottom};}));expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom);
 }
 expect(calls).toEqual(topics.map(topic=>topic.id));if(width===360)await checkChatInput(page);
});
test('연구 검색은 키보드로 열고 취소하며 재열기만으로 전송하지 않는다',async({page})=>{
 let calls=0,release,notify;const started=new Promise(resolve=>{notify=resolve;}),pending=new Promise(resolve=>{release=resolve;});
 await page.route('**/.netlify/functions/research-search',async route=>{calls++;notify();await pending;await route.fulfill({json:{status:'ok',sources:[cardFor('colour-emotion')]}}).catch(()=>{});});
 try{
  await openChat(page);await page.locator('#research-toggle').focus();await page.keyboard.press('Enter');const topic=page.locator('#research-topic');await topic.focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await expect(topic).toHaveValue('self-understanding');
  await page.keyboard.press('Tab');await expect(page.locator('#research-consent')).toBeFocused();await page.keyboard.press('Space');await expect(page.locator('#research-consent')).toBeChecked();await page.keyboard.press('Tab');await expect(page.locator('#research-search')).toBeFocused();expect(calls).toBe(0);
  await page.keyboard.press('Enter');await started;await expect(page.locator('#research-status')).toContainText('찾고 있어요');const cancel=page.locator('[data-action="research-cancel"]');await expect(cancel).toBeVisible();await cancel.focus();await page.keyboard.press('Enter');await expect(cancel).toHaveCount(0);await expect(page.locator('#research-results')).toHaveCount(0);
  await page.locator('#research-toggle').focus();await page.keyboard.press('Enter');await expect(page.locator('#research-toggle')).toBeFocused();await page.keyboard.press('Enter');await expect(page.locator('#research-consent')).toBeChecked();expect(calls).toBe(1);release();await expect(page.locator('#research-results')).toHaveCount(0);await page.locator('#research-consent').uncheck();await expect(page.locator('#research-search')).toBeDisabled();
 }finally{release();}
});
