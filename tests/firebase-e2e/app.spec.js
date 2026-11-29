import {test,expect} from '@playwright/test';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-mind-color';
const app=initializeApp({projectId},'ui-tests');const auth=getAuth(app),db=getFirestore(app);
const password=process.env.MIND_COLOR_TEST_PASSWORD;
const users={a:{uid:'ui-student-a',email:'ui-student-a@example.test',role:'student',name:'테스트 학생 A'},b:{uid:'ui-student-b',email:'ui-student-b@example.test',role:'student',name:'테스트 학생 B'},teacher:{uid:'ui-teacher',email:'ui-teacher@example.test',role:'teacher',name:'테스트 교사'},unapproved:{uid:'ui-unapproved',email:'ui-unapproved@example.test',role:'teacher',name:'미승인 교사'},admin:{uid:'ui-admin',email:'ui-admin@example.test',role:'admin',name:'테스트 운영자'}};
const classId='ui-class';
const baseRecord=(uid,title)=>({authorUid:uid,title,body:'처음 제출한 나의 이야기',color:'#A8BFCF',colorName:'안개 파랑',emotions:['편안해요'],date:'2026-11-28',createdAt:Timestamp.now(),updatedAt:Timestamp.now()});
test.beforeAll(async()=>{
  if(!password||!process.env.FIRESTORE_EMULATOR_HOST||!process.env.FIREBASE_AUTH_EMULATOR_HOST)throw Error('Local emulator runner required.');
  for(const user of Object.values(users)){try{await auth.createUser({uid:user.uid,email:user.email,password,displayName:user.name});}catch(error){if(error.code!=='auth/uid-already-exists'&&error.code!=='auth/email-already-exists')throw error;await auth.updateUser(user.uid,{password});}await auth.setCustomUserClaims(user.uid,{role:user.role});await db.doc(`users/${user.uid}`).set({displayName:user.name,createdAt:Timestamp.now(),updatedAt:Timestamp.now()});}
  const batch=db.batch();batch.set(db.doc(`classes/${classId}`),{name:'테스트 승인 학급',createdAt:Timestamp.now()});
  for(const key of ['a','b','teacher']){const user=users[key];batch.set(db.doc(`classes/${classId}/members/${user.uid}`),{role:user.role,status:'active',displayName:user.name});batch.set(db.doc(`users/${user.uid}/enrollments/${classId}`),{classId,className:'테스트 승인 학급',role:user.role,status:'active'});}
  batch.set(db.doc(`classes/${classId}/activities/color-day`),{title:'테스트 색으로 전하는 하루',description:'가상 테스트 활동입니다.',dueDate:'2026-12-05'});
  batch.set(db.doc(`privateRecords/${users.a.uid}/records/ui-private-a`),baseRecord(users.a.uid,'A만 보는 비공개 하늘'));
  batch.set(db.doc(`privateRecords/${users.b.uid}/records/ui-private-b`),baseRecord(users.b.uid,'B만 보는 비공개 바람'));
  await batch.commit();
});
async function login(page,key){await page.goto('/#/login');await expect(page.getByRole('heading',{name:'오늘의 마음색에 로그인'})).toBeVisible();await page.getByLabel('이메일',{exact:true}).fill(users[key].email);await page.getByLabel('비밀번호',{exact:true}).fill(password);await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.getByRole('button',{name:'로그아웃',exact:true})).toBeVisible();await expect(page.locator('.access-error')).toHaveCount(0);}
async function nav(page,path){await page.goto(`/#/${path}`);await expect(page.locator('main h1')).toBeVisible();}
async function logout(page){await page.getByRole('button',{name:'로그아웃',exact:true}).click();await expect(page.getByRole('heading',{name:'오늘의 마음색에 로그인'})).toBeVisible();}
test('비로그인 차단, 로그인 오류, 새로고침 복원, 로그아웃과 사용자 격리',async({page})=>{
  await page.goto('/#/student/record/ui-private-a');await expect(page.getByRole('heading',{name:'오늘의 마음색에 로그인'})).toBeVisible();await expect(page.locator('#app')).not.toContainText('A만 보는 비공개 하늘');
  await page.getByLabel('이메일',{exact:true}).fill(users.a.email);await page.getByLabel('비밀번호',{exact:true}).fill('incorrect-test-only-password');await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.locator('#auth-error')).not.toBeEmpty();
  await login(page,'a');await nav(page,'student/records');await expect(page.locator('.record-card')).toContainText(['A만 보는 비공개 하늘']);await page.reload();await expect(page.getByRole('button',{name:'로그아웃'})).toBeVisible();await expect(page.locator('main')).toContainText('A만 보는 비공개 하늘');
  await logout(page);await login(page,'b');await nav(page,'student/records');await expect(page.locator('main')).toContainText('B만 보는 비공개 바람');await expect(page.locator('main')).not.toContainText('A만 보는 비공개 하늘');
  await page.evaluate(()=>{localStorage.setItem('role','admin');localStorage.setItem('isAdmin','true');});await nav(page,'teacher/shared');await expect(page.locator('.account-role')).toHaveText('학생');await expect(page.locator('main')).not.toContainText('학생이 나눈 마음색');await expect(page.locator('main')).not.toContainText('운영자 공간');
});
test('색·감정·선택 사진·글·AI 실패 건너뛰기·확인·저장 흐름을 실제 SDK로 마친다',async({page})=>{
 await login(page,'a');await page.getByRole('button',{name:'오늘의 마음 기록하기'}).click();await expect(page).toHaveURL(/student\/color/);await page.getByRole('button',{name:'라일락 보라'}).click();await page.locator('[data-action="next-color"]').click();await page.locator('.emotion-card').first().click();await page.locator('#custom-emotion').fill('조용한 용기');await page.getByRole('button',{name:'추가',exact:true}).click();await page.locator('[data-action="next-emotion"]').click();
 await page.locator('#photo-file').setInputFiles({name:'local-only.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});await expect(page.locator('.photo-upload img')).toBeVisible();await page.locator('[data-action="next-photo"]').click();
 await page.getByLabel('오늘 기록의 제목').fill('Firebase에 저장한 나만의 기록');await page.getByRole('textbox',{name:'나의 이야기',exact:true}).fill('<script>window.unwanted=true</script> 내 말로 쓴 이야기');await page.locator('#journal-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/assist/);
 let requests=0;await page.route('**/.netlify/functions/chat',async route=>{requests++;const body=route.request().postDataJSON();expect(Object.keys(body).sort()).toEqual(['consent','message']);expect(body.message).toBe('대화에 직접 입력한 표현');await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'AI 서버 설정이 필요해요. 기본 기록은 계속 사용할 수 있어요.'}})});});
 await page.locator('#chat-input').fill('대화에 직접 입력한 표현');await page.locator('#chat-consent').check();await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.getByRole('alert')).toContainText('AI 서버 설정');expect(requests).toBe(1);await page.locator('[data-action="skip-assist"]').click();
 await expect(page.getByRole('checkbox',{name:/선생님께 공유할게요/})).not.toBeChecked();await expect(page.getByRole('checkbox',{name:/이 기록을 제출할게요/})).not.toBeChecked();await expect(page.locator('.record-body')).toContainText('<script>window.unwanted=true</script>');await page.locator('#journal-save-form button[type="submit"]').click();await expect(page.locator('main h1')).toHaveText('Firebase에 저장한 나만의 기록');await expect(page.locator('img.detail-image')).toBeVisible();
 const id=new URL(page.url()).hash.split('/').at(-1),saved=(await db.doc(`privateRecords/${users.a.uid}/records/${id}`).get()).data();expect(saved.authorUid).toBe(users.a.uid);expect(saved.photo).toBeUndefined();expect(saved.photoName).toBeUndefined();expect(saved.shared).toBeUndefined();expect(saved.submitted).toBeUndefined();expect(saved.createdAt).toBeTruthy();expect(await page.evaluate(()=>window.unwanted)).toBeUndefined();
 await page.reload();await expect(page.locator('main h1')).toHaveText('Firebase에 저장한 나만의 기록');await expect(page.locator('img.detail-image')).toHaveCount(0);
});
test('공유·제출 사본, 교사 피드백, 제출 불변성, 실시간 동의 철회',async({page,context})=>{
  await login(page,'a');await nav(page,'student/record/ui-private-a');await page.getByRole('checkbox',{name:/선생님께 공유/}).check();await page.getByRole('checkbox',{name:/수행평가로 제출/}).check();await page.getByRole('button',{name:'공유 범위 저장'}).click();await expect(page.locator('#toast')).toContainText('공유 범위를 저장');
  const teacher=await context.newPage();await login(teacher,'teacher');await nav(teacher,'teacher/shared');await teacher.getByLabel('기록 검색',{exact:true}).fill('A만 보는 비공개 하늘');await expect(teacher.locator('.detail-panel h2')).toHaveText('A만 보는 비공개 하늘');await expect(teacher.locator('main')).not.toContainText('B만 보는 비공개 바람');await expect(teacher.locator('main')).not.toContainText('Firebase에 남기는 비공개 기록');
  await teacher.getByLabel('학생에게 전할 피드백').fill('장면을 자신의 말로 표현해 주었네요.');await teacher.getByRole('button',{name:'피드백 전하기'}).click();await expect(page.locator('.feedback-note')).toContainText('장면을 자신의 말로');
  await page.getByRole('button',{name:'기록 수정'}).click();await page.getByLabel('오늘 기록의 제목').fill('수정한 개인 하늘');await page.getByRole('textbox',{name:'나의 이야기',exact:true}).fill('제출 후 바뀐 개인 기록');await page.locator('#journal-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/review/);await page.getByRole('button',{name:'수정한 마음 저장하기'}).click();await expect(page.locator('main h1')).toHaveText('수정한 개인 하늘');
  await teacher.getByLabel('기록 검색',{exact:true}).fill('수정한 개인 하늘');await expect(teacher.locator('.detail-panel .record-body')).toHaveText('제출 후 바뀐 개인 기록');await nav(teacher,'teacher/submissions');await teacher.getByLabel('기록 검색',{exact:true}).fill('A만 보는 비공개 하늘');await expect(teacher.locator('.detail-panel .record-body')).toHaveText('처음 제출한 나의 이야기');
  await page.getByRole('checkbox',{name:/선생님께 공유/}).uncheck();await page.getByRole('checkbox',{name:/수행평가로 제출/}).uncheck();await page.getByRole('button',{name:'공유 범위 저장'}).click();await expect(teacher.locator('#feedback-form')).toHaveCount(0);await expect(teacher.locator('.detail-panel')).not.toContainText('처음 제출한 나의 이야기');
  const submission=(await db.doc(`classes/${classId}/activities/color-day/submissions/ui-private-a`).get()).data();expect(submission.active).toBe(false);expect(submission.body).toBe('처음 제출한 나의 이야기');await teacher.close();
});
test('승인되지 않은 교사와 운영자 화면은 개인 기록을 표시하지 않는다',async({page})=>{
  await login(page,'unapproved');await nav(page,'teacher/shared');await expect(page.getByRole('heading',{name:'승인된 학급이 없어요'})).toBeVisible();await expect(page.locator('main')).not.toContainText('비공개 하늘');await logout(page);await login(page,'admin');await expect(page.getByRole('heading',{name:'운영자 공간'})).toBeVisible();await expect(page.locator('main')).not.toContainText('비공개 하늘');
});
test('교사 배정이 철회되면 이미 열린 상세도 즉시 비운다',async({page})=>{
  const source=(await db.doc(`privateRecords/${users.b.uid}/records/ui-private-b`).get()).data();
  await db.doc(`classes/${classId}/sharedRecords/ui-private-b`).set({...source,recordId:'ui-private-b'});
  try{
    await login(page,'teacher');await nav(page,'teacher/shared');await page.getByLabel('기록 검색',{exact:true}).fill('B만 보는 비공개 바람');await expect(page.locator('.detail-panel h2')).toHaveText('B만 보는 비공개 바람');
    await page.context().setOffline(true);await expect(page.locator('.detail-panel .record-body')).toHaveCount(0);
    await page.context().setOffline(false);await expect(page.locator('.detail-panel h2')).toHaveText('B만 보는 비공개 바람');
    await db.doc(`classes/${classId}/members/${users.teacher.uid}`).update({status:'inactive'});
    await expect(page.getByRole('heading',{name:'승인된 학급이 없어요'})).toBeVisible();await expect(page.locator('main')).not.toContainText('처음 제출한 나의 이야기');await expect(page.locator('#feedback-form')).toHaveCount(0);
  }finally{await db.doc(`classes/${classId}/members/${users.teacher.uid}`).update({status:'active'});await db.doc(`classes/${classId}/sharedRecords/ui-private-b`).delete();}
});
test('키보드 선택과 본문 바로가기가 인증된 화면을 유지한다',async({page})=>{
  await login(page,'a');await nav(page,'student/color');
  const color=page.getByRole('button',{name:'안개 파랑'});await color.focus();await page.keyboard.press('Enter');await expect(color).toBeFocused();await expect(color).toHaveAttribute('aria-pressed','true');
  await nav(page,'student/emotion');const emotion=page.locator('.emotion-card[data-emotion="편안해요"]');await emotion.focus();await page.keyboard.press('Enter');await expect(emotion).toBeFocused();await expect(emotion).toHaveAttribute('aria-pressed','true');
  await page.locator('.skip-link').focus();await page.keyboard.press('Enter');await expect(page.locator('main')).toBeFocused();await expect(page).toHaveURL(/student\/emotion/);
});
test('학급을 이동한 뒤에도 이전 학급 동의를 찾아 철회할 수 있다',async({page})=>{
 const recordId='ui-private-a',source=(await db.doc(`privateRecords/${users.a.uid}/records/${recordId}`).get()).data(),nextClass='ui-class-next';
 const batch=db.batch();batch.set(db.doc(`classes/${classId}/sharedRecords/${recordId}`),{...source,recordId});batch.update(db.doc(`classes/${classId}/activities/color-day/submissions/${recordId}`),{active:true});
 batch.update(db.doc(`classes/${classId}/members/${users.a.uid}`),{status:'inactive'});batch.update(db.doc(`users/${users.a.uid}/enrollments/${classId}`),{status:'inactive'});
 batch.set(db.doc(`classes/${nextClass}`),{name:'새 테스트 학급'});batch.set(db.doc(`classes/${nextClass}/members/${users.a.uid}`),{role:'student',status:'active',displayName:users.a.name});batch.set(db.doc(`users/${users.a.uid}/enrollments/${nextClass}`),{classId:nextClass,className:'새 테스트 학급',role:'student',status:'active'});await batch.commit();
 try{
  await login(page,'a');await nav(page,`student/record/${recordId}`);await expect(page.locator('#class-selector')).toHaveValue(nextClass);await expect(page.getByRole('checkbox',{name:/선생님께 공유/})).not.toBeChecked();
  await page.locator('#class-selector').selectOption(classId);await expect(page.getByRole('checkbox',{name:/선생님께 공유/})).toBeChecked();await expect(page.getByRole('checkbox',{name:/수행평가로 제출/})).toBeChecked();
  await page.getByRole('checkbox',{name:/선생님께 공유/}).uncheck();await page.getByRole('checkbox',{name:/수행평가로 제출/}).uncheck();await page.getByRole('button',{name:'공유 범위 저장'}).click();await expect(page.locator('#toast')).toContainText('공유 범위를 저장');
  await expect(page.getByRole('checkbox',{name:/선생님께 공유/})).toBeDisabled();expect((await db.doc(`classes/${classId}/sharedRecords/${recordId}`).get()).exists).toBe(false);expect((await db.doc(`classes/${classId}/activities/color-day/submissions/${recordId}`).get()).data().active).toBe(false);
 }finally{
  const reset=db.batch();reset.update(db.doc(`classes/${classId}/members/${users.a.uid}`),{status:'active'});reset.update(db.doc(`users/${users.a.uid}/enrollments/${classId}`),{status:'active'});reset.delete(db.doc(`users/${users.a.uid}/enrollments/${nextClass}`));reset.delete(db.doc(`classes/${nextClass}/members/${users.a.uid}`));reset.delete(db.doc(`classes/${nextClass}`));await reset.commit();
 }
});
for(const width of [360,768,1440])test(`인증된 기존 학생·교사 전체 화면 ${width}px`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:1000});const errors=[];page.on('pageerror',error=>errors.push(error.message));await login(page,'a');
  for(const path of ['student/home','student/photo','student/color','student/emotion','student/write','student/assist','student/review','student/chat','student/records','student/record/ui-private-a']){await nav(page,path);expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),path).toBe(false);if(path==='student/home')await page.screenshot({path:testInfo.outputPath('student-home.png'),fullPage:true});}
  await logout(page);await login(page,'teacher');for(const path of ['teacher/overview','teacher/shared','teacher/submissions','teacher/feedback']){await nav(page,path);expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),path).toBe(false);if(path==='teacher/overview')await page.screenshot({path:testInfo.outputPath('teacher-overview.png'),fullPage:true});}expect(errors).toEqual([]);
});
test('실제 인증 토큰으로 서버 핸들러를 거쳐 멀티턴·가림·초기화·키 누락 UI를 검증한다',async({page},testInfo)=>{
 const nativeFetch=globalThis.fetch,inputs=[];
 globalThis.fetch=async(url,options)=>{
  if(String(url)!=='https://api.openai.com/v1/responses')return nativeFetch(url,options);
  const body=JSON.parse(options.body);inputs.push(body);
  const question=body.input.length>1?'고친 표현에서 어떤 부분을 더 이야기하고 싶나요?':'그 순간 어떤 생각이 떠올랐나요?';
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({question})}]}]});
 };
 try{
  const handler=(await import('../../netlify/functions/chat.mjs')).default;
  await page.route('**/.netlify/functions/chat',async route=>{const incoming=route.request(),response=await handler(new Request(incoming.url(),{method:incoming.method(),headers:incoming.headers(),body:incoming.postData()}));await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});});
  await login(page,'a');await nav(page,'student/chat');
  await page.getByLabel('지금 나누고 싶은 이야기',{exact:true}).fill('제 이름은 김서윤, a@example.test 010-1234-5678 오늘은 복잡해요');
  await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.getByRole('alert')).toContainText('동의');expect(inputs).toHaveLength(0);
  await page.locator('#chat-consent').check();await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.locator('.guide-message')).toHaveCount(1);await expect(page.locator('.student-message')).not.toContainText('김서윤');
  expect(inputs[0].store).toBe(false);expect(inputs[0].model).toBe('gpt-6-luna');expect(JSON.stringify(inputs[0])).not.toContain('010-1234');expect(JSON.stringify(inputs[0])).not.toContain(users.a.uid);expect(inputs[0].input).toHaveLength(1);
  await page.getByLabel('지금 나누고 싶은 이야기',{exact:true}).fill('아니요, 복잡하기보다 설레요');await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.locator('.guide-message')).toHaveCount(2);expect(inputs[1].input).toHaveLength(3);expect(inputs[1].input[2].content).toContain('설레요');
  await page.screenshot({path:testInfo.outputPath('authenticated-chat.png'),fullPage:true});
  await page.getByRole('button',{name:'새 대화',exact:true}).click();await expect(page.locator('.chat-message')).toHaveCount(0);await expect(page.locator('#chat-consent')).not.toBeChecked();
  const originalKey=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
  try{await page.getByLabel('지금 나누고 싶은 이야기',{exact:true}).fill('내가 고른 말');await page.locator('#chat-consent').check();await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.getByRole('alert')).toContainText('AI 연결 설정');await expect(page.locator('.guide-message')).toHaveCount(0);expect(inputs).toHaveLength(2);}finally{process.env.OPENAI_API_KEY=originalKey;}
  await logout(page);await login(page,'b');await nav(page,'student/chat');await expect(page.locator('.chat-message')).toHaveCount(0);await expect(page.locator('#chat-consent')).not.toBeChecked();
 }finally{globalThis.fetch=nativeFetch;}
});
test('서버의 실제 토큰 검증·계정 중지·사용자 결합·공유 할당량을 검증한다',async()=>{
 const nativeFetch=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,options)=>String(url)==='https://api.openai.com/v1/responses'?(calls++,Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({question:'어떤 장면이 기억에 남았나요?'})}]}]})):nativeFetch(url,options);
 const handler=(await import('../../netlify/functions/chat.mjs')).default;
 async function token(key){const response=await nativeFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:users[key].email,password,returnSecureToken:true})});const result=await response.json();if(!result.idToken)throw Error('Test sign-in failed.');return result.idToken;}
 const request=(bearer,extra={})=>new Request('https://example.test/.netlify/functions/chat',{method:'POST',headers:{Origin:'https://example.test',Authorization:`Bearer ${bearer}`,'Content-Type':'application/json'},body:JSON.stringify({message:'테스트 나의 표현',consent:true,...extra})});
 try{
  expect((await handler(request('not-a-valid-token'))).status).toBe(401);expect((await handler(request(await token('teacher')))).status).toBe(403);expect(calls).toBe(0);
  const tokenA=await token('a'),tokenB=await token('b');await auth.updateUser(users.b.uid,{disabled:true});expect((await handler(request(tokenB))).status).toBe(401);await auth.updateUser(users.b.uid,{disabled:false});
  const first=await handler(request(tokenA));expect(first.status).toBe(200);const continued=(await first.json()).continuation;
  expect((await handler(request(tokenB,{continuation:continued}))).status).toBe(400);
  for(let i=0;i<6;i++)expect((await handler(request(tokenB))).status).toBe(200);expect((await handler(request(tokenB))).status).toBe(429);
  const counters=await db.collection('aiUsage').get();expect(counters.size).toBeGreaterThan(0);for(const document of counters.docs){expect(document.id).not.toContain('ui-student');expect(Object.keys(document.data()).sort()).toEqual(['day','dayCount','expiresAt','minute','minuteCount','updatedAt']);}
 }finally{globalThis.fetch=nativeFetch;await auth.updateUser(users.b.uid,{disabled:false});}
});test('slow final save locks editing and navigation until the original draft is persisted',async({page})=>{
 await login(page,'b');await page.getByRole('button',{name:'오늘의 마음 기록하기'}).click();await page.locator('.color-option').first().click();await page.locator('[data-action="next-color"]').click();await page.locator('.emotion-card').first().click();await page.locator('[data-action="next-emotion"]').click();await page.locator('[data-action="next-photo"]').click();await page.getByLabel('오늘 기록의 제목').fill('느린 저장 테스트');await page.getByRole('textbox',{name:'나의 이야기',exact:true}).fill('저장 중 수정되지 않는 원래 초안');await page.locator('#journal-form button[type="submit"]').click();await page.locator('[data-action="skip-assist"]').click();
 await page.context().setOffline(true);
 try{await page.locator('#journal-save-form button[type="submit"]').click();await expect(page.locator('#main-content')).toHaveJSProperty('inert',true);await page.locator('.main-nav a[href="#/student/home"]').click();await expect(page).toHaveURL(/student\/review/);await expect(page.locator('.record-body')).toHaveText('저장 중 수정되지 않는 원래 초안');}
 finally{await page.context().setOffline(false);}
 await expect(page.locator('main h1')).toHaveText('느린 저장 테스트',{timeout:15000});await expect(page.locator('#main-content')).toHaveJSProperty('inert',false);
});
