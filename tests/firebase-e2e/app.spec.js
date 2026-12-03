import {test,expect} from '@playwright/test';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {initializeApp as initializeClientApp,deleteApp as deleteClientApp} from 'firebase/app';
import {getAuth as getClientAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';
import {getFirestore as getClientFirestore,connectFirestoreEmulator,doc as clientDoc,setDoc as clientSetDoc,serverTimestamp as clientServerTimestamp} from 'firebase/firestore';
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
async function attemptLockedHomeNavigation(page){
 const link=page.locator('.main-nav a[href="#/student/home"]');
 await expect(link).toHaveAttribute('aria-disabled','true');
 const box=await link.boundingBox();expect(box).not.toBeNull();
 // aria-disabled prevents locator.click(); send the actual pointer event instead.
 await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
}
test('비로그인 차단, 로그인 오류, 새로고침 복원, 로그아웃과 사용자 격리',async({page})=>{
  await page.goto('/#/student/record/ui-private-a');await expect(page.getByRole('heading',{name:'오늘의 마음색에 로그인'})).toBeVisible();await expect(page.locator('#app')).not.toContainText('A만 보는 비공개 하늘');
  await page.getByLabel('이메일',{exact:true}).fill(users.a.email);await page.getByLabel('비밀번호',{exact:true}).fill('incorrect-test-only-password');await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.locator('#auth-error')).not.toBeEmpty();
  await login(page,'a');await nav(page,'student/records');await expect(page.locator('.record-card')).toContainText(['A만 보는 비공개 하늘']);await page.reload();await expect(page.getByRole('button',{name:'로그아웃'})).toBeVisible();await expect(page.locator('main')).toContainText('A만 보는 비공개 하늘');
  await logout(page);await login(page,'b');await nav(page,'student/records');await expect(page.locator('main')).toContainText('B만 보는 비공개 바람');await expect(page.locator('main')).not.toContainText('A만 보는 비공개 하늘');
  await page.evaluate(()=>{localStorage.setItem('role','admin');localStorage.setItem('isAdmin','true');});await nav(page,'teacher/shared');await expect(page.locator('.account-role')).toHaveText('학생');await expect(page.locator('main')).not.toContainText('학생이 나눈 마음색');await expect(page.locator('main')).not.toContainText('운영자 공간');
});
test('새 기록은 로그아웃 후 동일 학생에게 유지되고 다른 학생에게는 보이지 않는다',async({page})=>{
 await login(page,'a');await page.locator('[data-action="start"]').click();await page.locator('.color-option').first().click();await page.locator('[data-action="next-color"]').click();await page.locator('[data-action="next-emotion"]').click();await page.locator('[data-action="next-photo"]').click();
 const title='재로그인 지속성 가상 기록',body='로그아웃 뒤에도 같은 학생에게만 보여야 하는 가상 내용';
 await page.locator('#journal-title').fill(title);await page.locator('#journal-body').fill(body);await page.locator('#journal-form button[type="submit"]').click();await page.locator('[data-action="skip-assist"]').click();await page.locator('#journal-save-form button[type="submit"]').click();
 await expect(page).toHaveURL(/student\/record\/[^/]+$/);const id=new URL(page.url()).hash.split('/').at(-1),reference=db.doc(`privateRecords/${users.a.uid}/records/${id}`);expect(id).toMatch(/^[A-Za-z0-9_-]+$/);await expect(page.locator('main h1')).toHaveText(title);expect((await reference.get()).exists).toBe(true);
 try{
  await logout(page);expect((await reference.get()).exists).toBe(true);await login(page,'a');expect((await reference.get()).exists).toBe(true);await nav(page,'student/records');await expect(page.locator('.record-card')).toContainText([title]);await nav(page,'student/record/'+id);await expect(page.locator('main h1')).toHaveText(title);await expect(page.locator('.record-body')).toHaveText(body);
  await logout(page);await login(page,'b');await nav(page,'student/record/'+id);await expect(page.locator('[data-action="delete-record"]')).toHaveCount(0);await expect(page.locator('main')).not.toContainText(title);await expect(page.locator('main')).not.toContainText(body);
 }finally{await reference.delete();}
});
test('색·감정·선택 사진·글·AI 실패 건너뛰기·확인·저장 흐름을 실제 SDK로 마친다',async({page})=>{
 await login(page,'a');await page.getByRole('button',{name:'오늘의 마음 기록하기'}).click();await expect(page).toHaveURL(/student\/color/);await page.getByRole('button',{name:'라일락 보라'}).click();await page.locator('[data-action="next-color"]').click();await page.locator('.emotion-card').first().click();await page.locator('#custom-emotion').fill('조용한 용기');await page.getByRole('button',{name:'추가',exact:true}).click();await page.locator('[data-action="next-emotion"]').click();
 await page.locator('#photo-file').setInputFiles({name:'local-only.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});await expect(page.locator('.photo-upload img')).toBeVisible();await page.locator('[data-action="next-photo"]').click();
 await page.getByLabel('오늘 기록의 제목').fill('Firebase에 저장한 나만의 기록');await page.getByRole('textbox',{name:'나의 이야기',exact:true}).fill('<script>window.unwanted=true</script> 내 말로 쓴 이야기');await page.locator('#journal-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/assist/);
 let requests=0;await page.route('**/.netlify/functions/chat',async route=>{requests++;const body=route.request().postDataJSON();expect(Object.keys(body).sort()).toEqual(['consent','message']);expect(body.message).toBe('대화에 직접 입력한 표현');await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'AI 서버 설정이 필요해요. 기본 기록은 계속 사용할 수 있어요.'}})});});
 await page.locator('#chat-input').fill('대화에 직접 입력한 표현');await page.locator('#chat-consent').click();await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.getByRole('alert')).toContainText('AI 서버 설정');expect(requests).toBe(1);await page.locator('[data-action="skip-assist"]').click();
 await expect(page.locator('#journal-save-form input[type="checkbox"]')).toHaveCount(0);await expect(page.locator('.record-body')).toContainText('<script>window.unwanted=true</script>');await page.locator('#journal-save-form button[type="submit"]').click();await expect(page.locator('main h1')).toHaveText('Firebase에 저장한 나만의 기록');await expect(page.locator('img.detail-image')).toBeVisible();
 const id=new URL(page.url()).hash.split('/').at(-1),saved=(await db.doc(`privateRecords/${users.a.uid}/records/${id}`).get()).data();expect(saved.authorUid).toBe(users.a.uid);expect(saved.photo).toBeUndefined();expect(saved.photoName).toBeUndefined();expect(saved.shared).toBeUndefined();expect(saved.submitted).toBeUndefined();expect(saved.createdAt).toBeTruthy();expect(await page.evaluate(()=>window.unwanted)).toBeUndefined();
 await page.reload();await expect(page.locator('main h1')).toHaveText('Firebase에 저장한 나만의 기록');await expect(page.locator('img.detail-image')).toHaveCount(0);
});
test('공유·제출 사본, 교사 피드백, 제출 불변성, 실시간 동의 철회',async({page,context})=>{
  await login(page,'a');await nav(page,'student/record/ui-private-a');await page.getByRole('link',{name:'공유·제출 관리'}).click();await page.getByRole('checkbox',{name:/선생님께 공유/}).check();await page.getByRole('checkbox',{name:/수행평가로 제출/}).check();await page.getByRole('button',{name:'공유 범위 저장'}).click();await expect(page.locator('#toast')).toContainText('공유 범위를 저장');
  await page.getByRole('link',{name:'기록으로 돌아가기'}).click();
  const teacher=await context.newPage();await login(teacher,'teacher');await nav(teacher,'teacher/shared');await teacher.getByLabel('기록 검색',{exact:true}).fill('A만 보는 비공개 하늘');await expect(teacher.locator('.detail-panel h2')).toHaveText('A만 보는 비공개 하늘');await expect(teacher.locator('main')).not.toContainText('B만 보는 비공개 바람');await expect(teacher.locator('main')).not.toContainText('Firebase에 남기는 비공개 기록');
  await teacher.getByLabel('학생에게 전할 피드백').fill('장면을 자신의 말로 표현해 주었네요.');await teacher.getByRole('button',{name:'피드백 전하기'}).click();await expect(page.locator('.feedback-note')).toContainText('장면을 자신의 말로');
  await page.getByRole('button',{name:'기록 수정'}).click();await page.getByLabel('오늘 기록의 제목').fill('수정한 개인 하늘');await page.getByRole('textbox',{name:'나의 이야기',exact:true}).fill('제출 후 바뀐 개인 기록');await page.locator('#journal-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/review/);await page.getByRole('button',{name:'수정한 마음 저장하기'}).click();await expect(page.locator('main h1')).toHaveText('수정한 개인 하늘');
  await expect(teacher.locator('.detail-panel .record-body')).toHaveText('처음 제출한 나의 이야기');
  await page.getByRole('link',{name:'공유·제출 관리'}).click();
  await page.getByRole('button',{name:'공유 범위 저장'}).click();
  await teacher.getByLabel('기록 검색',{exact:true}).fill('수정한 개인 하늘');await expect(teacher.locator('.detail-panel .record-body')).toHaveText('제출 후 바뀐 개인 기록');await nav(teacher,'teacher/submissions');await teacher.getByLabel('기록 검색',{exact:true}).fill('A만 보는 비공개 하늘');await expect(teacher.locator('.detail-panel .record-body')).toHaveText('처음 제출한 나의 이야기');
  await page.getByRole('checkbox',{name:/선생님께 공유/}).uncheck();await page.getByRole('checkbox',{name:/수행평가로 제출/}).uncheck();await page.getByRole('button',{name:'공유 범위 저장'}).click();await expect.poll(async()=>{const shared=await db.doc(`classes/${classId}/sharedRecords/ui-private-a`).get(),submission=await db.doc(`classes/${classId}/activities/color-day/submissions/ui-private-a`).get();return [shared.exists,submission.data()?.active];}).toEqual([false,false]);await expect(teacher.locator('#feedback-form')).toHaveCount(0);await expect(teacher.locator('.detail-panel')).not.toContainText('처음 제출한 나의 이야기');
  const submission=(await db.doc(`classes/${classId}/activities/color-day/submissions/ui-private-a`).get()).data();expect(submission.active).toBe(false);expect(submission.body).toBe('처음 제출한 나의 이야기');await teacher.close();
});
test('교사 데이터는 새로고침과 재로그인 후 유지되고 빈 담당 학급은 안전하게 표시된다',async({page})=>{
 const recordId='ui-teacher-persistence',emptyClass='ui-empty-class',source=baseRecord(users.a.uid,'교사 재로그인 가상 공유 기록');
 const setup=db.batch();setup.set(db.doc(`classes/${classId}/sharedRecords/${recordId}`),{...source,recordId});setup.set(db.doc(`classes/${emptyClass}`),{name:'기록 없는 가상 학급'});setup.set(db.doc(`classes/${emptyClass}/members/${users.teacher.uid}`),{role:'teacher',status:'active',displayName:users.teacher.name});setup.set(db.doc(`users/${users.teacher.uid}/enrollments/${emptyClass}`),{classId:emptyClass,className:'기록 없는 가상 학급',role:'teacher',status:'active'});await setup.commit();
 try{
  await login(page,'teacher');await page.locator('#class-selector').selectOption(classId);await nav(page,'teacher/shared');await page.getByLabel('기록 검색',{exact:true}).fill('교사 재로그인');await expect(page.locator('.detail-panel h2')).toHaveText('교사 재로그인 가상 공유 기록');
  await page.reload();await expect(page.getByRole('button',{name:'로그아웃'})).toBeVisible();await page.locator('#class-selector').selectOption(classId);await nav(page,'teacher/shared');await page.getByLabel('기록 검색',{exact:true}).fill('교사 재로그인');await expect(page.locator('.detail-panel h2')).toHaveText('교사 재로그인 가상 공유 기록');
  await logout(page);await login(page,'teacher');await page.locator('#class-selector').selectOption(classId);await nav(page,'teacher/shared');await page.getByLabel('기록 검색',{exact:true}).fill('교사 재로그인');await expect(page.locator('.detail-panel h2')).toHaveText('교사 재로그인 가상 공유 기록');
  await page.locator('#class-selector').selectOption(emptyClass);await nav(page,'teacher/overview');await expect(page.locator('.stat-card').first().locator('h2')).toContainText('0');await expect(page.locator('.data-table tbody tr')).toHaveCount(0);await nav(page,'teacher/shared');await expect(page.getByRole('heading',{name:'아직 도착한 기록이 없어요'})).toBeVisible();
  await logout(page);
 }finally{const cleanup=db.batch();cleanup.delete(db.doc(`classes/${classId}/sharedRecords/${recordId}`));cleanup.delete(db.doc(`users/${users.teacher.uid}/enrollments/${emptyClass}`));cleanup.delete(db.doc(`classes/${emptyClass}/members/${users.teacher.uid}`));cleanup.delete(db.doc(`classes/${emptyClass}`));await cleanup.commit();}
});

test('학생 공유·제출부터 교사 피드백, 철회, 개인 원본 삭제까지 한 흐름으로 보존 정책을 지킨다',async({page,context})=>{
 const title='학생 교사 연계 가상 기록',body='공유와 제출 뒤 피드백을 확인하고 철회할 가상 내용';
 await login(page,'a');await page.locator('[data-action="start"]').click();await page.locator('.color-option').first().click();await page.locator('[data-action="next-color"]').click();await page.locator('.emotion-card').first().click();await page.locator('[data-action="next-emotion"]').click();await page.locator('[data-action="next-photo"]').click();await page.locator('#journal-title').fill(title);await page.locator('#journal-body').fill(body);await page.locator('#journal-form button[type="submit"]').click();await page.locator('[data-action="skip-assist"]').click();await page.locator('#journal-save-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/record\/[^/]+$/);const id=new URL(page.url()).hash.split('/').at(-1);
 const submissionRef=db.doc(`classes/${classId}/activities/color-day/submissions/${id}`),feedbackRef=db.doc(`classes/${classId}/feedback/shared_${id}`),privateRef=db.doc(`privateRecords/${users.a.uid}/records/${id}`);
 const teacher=await context.newPage();
 try{
  await page.getByRole('link',{name:'공유·제출 관리'}).click();await page.getByRole('checkbox',{name:/선생님께 공유/}).check();await page.getByRole('checkbox',{name:/수행평가로 제출/}).check();await page.getByRole('button',{name:'공유 범위 저장'}).click();
  await login(teacher,'teacher');await teacher.locator('#class-selector').selectOption(classId);await nav(teacher,'teacher/shared');await teacher.getByLabel('기록 검색',{exact:true}).fill(title);await expect(teacher.locator('.detail-panel h2')).toHaveText(title);await teacher.getByLabel('학생에게 전할 피드백').fill('첫 번째 가상 피드백');await teacher.getByRole('button',{name:'피드백 전하기'}).click();await expect.poll(async()=>(await feedbackRef.get()).data()?.text).toBe('첫 번째 가상 피드백');await teacher.getByLabel('학생에게 전할 피드백').fill('수정된 가상 피드백');await teacher.getByRole('button',{name:'피드백 수정하기'}).click();await expect.poll(async()=>(await feedbackRef.get()).data()?.text).toBe('수정된 가상 피드백');
  await page.getByRole('link',{name:'기록으로 돌아가기'}).click();await expect(page.locator('.feedback-note')).toContainText('수정된 가상 피드백');
  await nav(teacher,'teacher/submissions');await teacher.getByLabel('기록 검색',{exact:true}).fill(title);await expect(teacher.locator('.detail-panel h2')).toHaveText(title);
  await page.getByRole('link',{name:'공유·제출 관리'}).click();await page.getByRole('checkbox',{name:/선생님께 공유/}).uncheck();await page.getByRole('checkbox',{name:/수행평가로 제출/}).uncheck();await page.getByRole('button',{name:'공유 범위 저장'}).click();await expect.poll(async()=>{const shared=await db.doc(`classes/${classId}/sharedRecords/${id}`).get(),submission=await submissionRef.get();return [shared.exists,submission.data()?.active];}).toEqual([false,false]);await expect(teacher.locator('.detail-panel')).not.toContainText(title);await expect(teacher.locator('#feedback-form')).toHaveCount(0);
  await page.getByRole('link',{name:'기록으로 돌아가기'}).click();await page.locator('[data-action="delete-record"]').click();await expect(page.locator('#record-delete-dialog')).toContainText('철회된 제출 사본과 교사 피드백 이력은 보존');await page.locator('#record-delete-form button[type="submit"]').click();await expect(page).toHaveURL(/student\/records/);
  expect((await privateRef.get()).exists).toBe(false);const submission=await submissionRef.get();expect(submission.exists).toBe(true);expect(submission.data().active).toBe(false);expect((await feedbackRef.get()).exists).toBe(true);await nav(teacher,'teacher/shared');await expect(teacher.locator('main')).not.toContainText(title);await nav(teacher,'teacher/submissions');await expect(teacher.locator('main')).not.toContainText(title);
 }finally{await teacher.close();const cleanup=db.batch();cleanup.delete(privateRef);cleanup.delete(db.doc(`classes/${classId}/sharedRecords/${id}`));cleanup.delete(submissionRef);cleanup.delete(feedbackRef);await cleanup.commit();}
});

test('공유 생성과 개인 원본 삭제가 동시에 발생해도 고아 공유 사본을 만들지 않는다',async()=>{
 const id='ui-delete-share-race',source=baseRecord(users.a.uid,'삭제 공유 경합 가상 기록'),privateRef=db.doc(`privateRecords/${users.a.uid}/records/${id}`),shareRef=db.doc(`classes/${classId}/sharedRecords/${id}`);await privateRef.set(source);
 const clientApp=initializeClientApp({projectId,apiKey:'emulator-only-not-a-real-key',authDomain:'demo-mind-color.firebaseapp.com'},'delete-share-race');const clientAuth=getClientAuth(clientApp);connectAuthEmulator(clientAuth,`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`,{disableWarnings:true});const clientDb=getClientFirestore(clientApp);const [firestoreHost,firestorePort]=process.env.FIRESTORE_EMULATOR_HOST.split(':');connectFirestoreEmulator(clientDb,firestoreHost,Number(firestorePort));
 try{
  const credential=await signInWithEmailAndPassword(clientAuth,users.a.email,password),token=await credential.user.getIdToken();const handler=(await import('../../netlify/functions/record-delete.mjs')).default;const request=new Request('http://127.0.0.1:5174/.netlify/functions/record-delete',{method:'POST',headers:{Origin:'http://127.0.0.1:5174','Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({recordId:id})});
  const content={authorUid:users.a.uid,recordId:id,title:source.title,body:source.body,color:source.color,colorName:source.colorName,emotions:source.emotions,date:source.date,createdAt:clientServerTimestamp(),updatedAt:clientServerTimestamp()};await Promise.allSettled([handler(request),clientSetDoc(clientDoc(clientDb,'classes',classId,'sharedRecords',id),content)]);
  const original=await privateRef.get(),share=await shareRef.get();expect(original.exists).toBe(share.exists);if(share.exists)expect(share.data().authorUid).toBe(users.a.uid);
 }finally{await deleteClientApp(clientApp);const cleanup=db.batch();cleanup.delete(privateRef);cleanup.delete(shareRef);await cleanup.commit();}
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
  await login(page,'a');await nav(page,`student/sharing/${recordId}`);await expect(page.locator('#class-selector')).toHaveValue(nextClass);await expect(page.getByRole('checkbox',{name:/선생님께 공유/})).not.toBeChecked();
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
  await page.locator('#chat-consent').click();
  const composer=page.locator('#chat-input');
  await composer.dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true});expect(inputs).toHaveLength(0);
  await composer.press('Shift+Enter');await expect(composer).toHaveValue(/\n/);expect(inputs).toHaveLength(0);
  await composer.press('Enter');await expect(page.locator('.guide-message')).toHaveCount(1);await expect(page.locator('.student-message')).not.toContainText('김서윤');
  expect(inputs[0].store).toBe(false);expect(inputs[0].model).toBe('gpt-6-luna');expect(JSON.stringify(inputs[0])).not.toContain('010-1234');expect(JSON.stringify(inputs[0])).not.toContain(users.a.uid);expect(inputs[0].input).toHaveLength(1);
  await page.getByLabel('지금 나누고 싶은 이야기',{exact:true}).fill('아니요, 복잡하기보다 설레요');await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.locator('.guide-message')).toHaveCount(2);expect(inputs[1].input).toHaveLength(3);expect(inputs[1].input[2].content).toContain('설레요');
  await page.screenshot({path:testInfo.outputPath('authenticated-chat.png'),fullPage:true});
  await page.getByRole('button',{name:'새 대화',exact:true}).click();await expect(page.locator('.chat-message')).toHaveCount(0);await expect(page.locator('#chat-consent')).toHaveCount(0);
  await page.reload();await expect(page.locator('#chat-input')).toBeVisible();await expect(page.locator('#chat-consent')).toHaveCount(0);
  const originalKey=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
  try{await page.getByLabel('지금 나누고 싶은 이야기',{exact:true}).fill('내가 고른 말');await page.getByRole('button',{name:'이야기 보내기'}).click();await expect(page.getByRole('alert')).toContainText('AI 연결 설정');await expect(page.locator('.guide-message')).toHaveCount(0);expect(inputs).toHaveLength(2);}finally{process.env.OPENAI_API_KEY=originalKey;}
  await nav(page,'student/settings');await expect(page.locator('#ai-consent-text')).toBeChecked();await expect(page.locator('#ai-consent-photo')).not.toBeChecked();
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
});test('double submit during a delayed final save creates one document and locks navigation',async({page})=>{
 await login(page,'b');await page.getByRole('button',{name:'오늘의 마음 기록하기'}).click();await page.locator('.color-option').first().click();await page.locator('[data-action="next-color"]').click();await page.locator('.emotion-card').first().click();await page.locator('[data-action="next-emotion"]').click();await page.locator('[data-action="next-photo"]').click();await page.getByLabel('오늘 기록의 제목').fill('느린 저장 테스트');await page.getByRole('textbox',{name:'나의 이야기',exact:true}).fill('저장 중 수정되지 않는 원래 초안');await page.locator('#journal-form button[type="submit"]').click();await page.locator('[data-action="skip-assist"]').click();
 await page.context().setOffline(true);
 try{await page.evaluate(()=>{const form=document.querySelector('#journal-save-form');form.requestSubmit();form.requestSubmit();});await expect(page.locator('#main-content')).toHaveJSProperty('inert',true);await attemptLockedHomeNavigation(page);await expect(page).toHaveURL(/student\/review/);await expect(page.locator('.record-body')).toHaveText('저장 중 수정되지 않는 원래 초안');}
 finally{await page.context().setOffline(false);}
 await expect(page.locator('main h1')).toHaveText('느린 저장 테스트',{timeout:15000});await expect(page.locator('#main-content')).toHaveJSProperty('inert',false);
 const saved=await db.collection(`privateRecords/${users.b.uid}/records`).where('title','==','느린 저장 테스트').get();expect(saved.size).toBe(1);
});

test('delete confirmation cancels safely and delayed deletion blocks navigation',async({page})=>{
 const id='ui-delete-dialog';await db.doc(`privateRecords/${users.a.uid}/records/${id}`).set(baseRecord(users.a.uid,'삭제 확인 가상 기록'));
 await login(page,'a');await nav(page,'student/record/'+id);await page.locator('[data-action="delete-record"]').click();await expect(page.locator('#record-delete-dialog')).toBeVisible();await page.locator('[data-action="cancel-record-delete"]').click();await expect(page.locator('#record-delete-dialog')).not.toBeVisible();expect((await db.doc(`privateRecords/${users.a.uid}/records/${id}`).get()).exists).toBe(true);
 let release,startedResolve;const started=new Promise(resolve=>{startedResolve=resolve;});const gate=new Promise(resolve=>{release=resolve;});
 await page.route('**/.netlify/functions/record-delete',async route=>{startedResolve();await gate;await route.continue();});
 await page.locator('[data-action="delete-record"]').click();await page.locator('#record-delete-form button[type="submit"]').click();await started;await expect(page.locator('#main-content')).toHaveJSProperty('inert',true);await attemptLockedHomeNavigation(page);await expect(page).toHaveURL(new RegExp('student/record/'+id));release();
 await expect(page).toHaveURL(/student\/records/,{timeout:15000});expect((await db.doc(`privateRecords/${users.a.uid}/records/${id}`).get()).exists).toBe(false);
});

test('trusted deletion rejects active copies, preserves withdrawn history, and is idempotent',async()=>{
 const handler=(await import('../../netlify/functions/record-delete.mjs')).default;
 const token=async key=>{const response=await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:users[key].email,password,returnSecureToken:true})});return (await response.json()).idToken;};
 const request=(bearer,recordId)=>new Request('http://127.0.0.1:5174/.netlify/functions/record-delete',{method:'POST',headers:{Origin:'http://127.0.0.1:5174','Content-Type':'application/json',Authorization:'Bearer '+bearer},body:JSON.stringify({recordId})});
 const protectedId='ui-delete-protected',duplicateId='ui-delete-duplicate',otherId='ui-delete-other',feedbackId='shared_'+protectedId;
 const batch=db.batch();batch.set(db.doc(`privateRecords/${users.a.uid}/records/${protectedId}`),baseRecord(users.a.uid,'철회 전 삭제 금지'));batch.set(db.doc(`classes/${classId}/sharedRecords/${protectedId}`),{...baseRecord(users.a.uid,'철회 전 삭제 금지'),recordId:protectedId});batch.set(db.doc(`classes/${classId}/activities/color-day/submissions/${protectedId}`),{...baseRecord(users.a.uid,'보존할 제출 이력'),recordId:protectedId,active:true});batch.set(db.doc(`classes/${classId}/feedback/${feedbackId}`),{authorUid:users.teacher.uid,studentUid:users.a.uid,targetType:'shared',recordId:protectedId,activityId:'',text:'보존할 가상 피드백',createdAt:Timestamp.now(),updatedAt:Timestamp.now()});batch.set(db.doc(`privateRecords/${users.a.uid}/records/${otherId}`),baseRecord(users.a.uid,'다른 학생 삭제 금지'));await batch.commit();
 const tokenA=await token('a'),tokenB=await token('b');
 expect((await handler(request(tokenA,protectedId))).status).toBe(409);expect((await db.doc(`privateRecords/${users.a.uid}/records/${protectedId}`).get()).exists).toBe(true);
 const withdraw=db.batch();withdraw.delete(db.doc(`classes/${classId}/sharedRecords/${protectedId}`));withdraw.update(db.doc(`classes/${classId}/activities/color-day/submissions/${protectedId}`),{active:false,updatedAt:Timestamp.now()});await withdraw.commit();
 expect((await handler(request(tokenA,protectedId))).status).toBe(200);expect((await db.doc(`privateRecords/${users.a.uid}/records/${protectedId}`).get()).exists).toBe(false);expect((await db.doc(`classes/${classId}/activities/color-day/submissions/${protectedId}`).get()).data().active).toBe(false);expect((await db.doc(`classes/${classId}/feedback/${feedbackId}`).get()).exists).toBe(true);
 expect((await handler(request(tokenB,otherId))).status).toBe(200);expect((await db.doc(`privateRecords/${users.a.uid}/records/${otherId}`).get()).exists).toBe(true);
 await db.doc(`privateRecords/${users.a.uid}/records/${duplicateId}`).set(baseRecord(users.a.uid,'중복 삭제 가상 기록'));const responses=await Promise.all([handler(request(tokenA,duplicateId)),handler(request(tokenA,duplicateId))]);expect(responses.map(response=>response.status)).toEqual([200,200]);expect((await db.doc(`privateRecords/${users.a.uid}/records/${duplicateId}`).get()).exists).toBe(false);
 await db.doc(`privateRecords/${users.a.uid}/records/${otherId}`).delete();
});

const photoImageFixture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const photoPath='**/.netlify/functions/photo-analyze';
const samplePhoto=name=>({name,mimeType:'image/png',buffer:photoImageFixture});

async function openPhotoStep(page){
 await login(page,'a');
 await page.locator('[data-action="start"]').click();
 await page.locator('.color-option').first().click();
 await page.locator('[data-action="next-color"]').click();
 await page.locator('.emotion-card').first().click();
 await page.locator('[data-action="next-emotion"]').click();
 await expect(page).toHaveURL(/student\/photo/);
}
async function writeSyntheticEntry(page,title,body){
 await page.locator('#journal-title').fill(title);
 await page.locator('#journal-body').fill(body);
 await page.locator('#journal-form button[type="submit"]').click();
}
async function handleLocalFunction(route,handler){
 const incoming=route.request();
 const response=await handler(new Request(incoming.url(),{method:incoming.method(),headers:incoming.headers(),body:incoming.postData()}));
 await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
}

test('사진 분석에 별도 동의하고 확인한 설명을 대화에 선택해서 전달한다',async({page})=>{
 const suggestion='회색 하늘 아래 운동장이 보입니다.';
 const corrected='운동장 옆에 작은 나무가 보입니다.';
 const statement='이 장면에서 나는 편안함을 느껴요.';
 const nativeFetch=globalThis.fetch,providerCalls=[];
 globalThis.fetch=async(url,options)=>{
  if(String(url)!=='https://api.openai.com/v1/responses')return nativeFetch(url,options);
  const body=JSON.parse(options.body);
  const photo=body.input.some(message=>Array.isArray(message.content)&&message.content.some(item=>item.type==='input_image'));
  providerCalls.push({photo,body});
  const content=photo?{description:suggestion}:{question:'이 장면의 어떤 부분이 편안함을 느끼는 데 도움이 되었나요?'};
  return Response.json({status:'completed',model:'gpt-6-luna',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(content)}]}]});
 };
 try{
  const photoHandler=(await import('../../netlify/functions/photo-analyze.mjs')).default;
  const chatHandler=(await import('../../netlify/functions/chat.mjs')).default;
  const rejectedRequest=(headers={})=>new Request('http://127.0.0.1:5174/.netlify/functions/photo-analyze',{
   method:'POST',headers:{Origin:'http://127.0.0.1:5174','Content-Type':'application/json',...headers},
   body:JSON.stringify({image:'invalid-fixture',consent:true}),
  });
  expect((await photoHandler(rejectedRequest())).status).toBe(401);
  const signedIn=await nativeFetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-only',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({email:users.teacher.email,password,returnSecureToken:true}),
  });
  const teacherToken=(await signedIn.json()).idToken;
  if(!teacherToken)throw Error('The emulator could not sign in the synthetic teacher.');
  expect((await photoHandler(rejectedRequest({Authorization:'Bearer '+teacherToken}))).status).toBe(403);
  expect(providerCalls).toHaveLength(0);

  let photoRequests=0;
  await page.route(photoPath,route=>{photoRequests++;return handleLocalFunction(route,photoHandler);});
  await page.route('**/.netlify/functions/chat',route=>handleLocalFunction(route,chatHandler));
  await openPhotoStep(page);
  await page.locator('#photo-file').setInputFiles(samplePhoto('synthetic-source.png'));
  await expect(page.locator('.photo-upload img')).toBeVisible();
  const analyze=page.locator('[data-action="analyze-photo"]');
  const consent=page.locator('#photo-analysis-consent');
  await expect(consent).not.toBeChecked();
  await expect(analyze).toBeDisabled();
  expect(photoRequests).toBe(0);
  await consent.click();
  expect(photoRequests).toBe(0);

  await analyze.click();
  await expect(page.locator('#photo-description')).toHaveValue(suggestion);
  await page.locator('#photo-description').fill(corrected);
  await page.locator('[data-action="confirm-photo-description"]').click();
  await expect(page.locator('button[data-action="analyze-photo"]:enabled')).toHaveCount(0);
  expect(photoRequests).toBe(1);
  expect(providerCalls).toHaveLength(1);
  expect(providerCalls[0].photo).toBe(true);
  expect(providerCalls[0].body.store).toBe(false);
  const image=providerCalls[0].body.input[0].content.find(item=>item.type==='input_image');
  expect(image.image_url.startsWith('data:image/jpeg;base64,')).toBe(true);
  expect(JSON.stringify(providerCalls[0].body)).not.toContain('synthetic-source.png');

  await page.locator('[data-action="next-photo"]').click();
  await writeSyntheticEntry(page,'사진 관찰 개인 기록',statement);
  await expect(page).toHaveURL(/student\/assist/);
  for(const key of ['emotions','colorName','statement','photoDescription']){
   const option=page.locator('#chat-context-'+key);
   await expect(option).not.toBeChecked();
   await option.check();
  }
  await page.locator('#chat-input').fill('이 순간에 대해 더 이야기하고 싶어요.');
  await page.locator('#chat-consent').click();
  await page.locator('#chat-form button[type="submit"]').click();
  await expect(page.locator('.guide-message')).toHaveCount(1);
  const forwarded=JSON.stringify(providerCalls[1].body.input);
  expect(forwarded).toContain(corrected);
  expect(forwarded).toContain(statement);
  expect(forwarded).not.toContain(suggestion);
  expect(forwarded).not.toContain('data:image/');
  expect(forwarded).not.toContain('synthetic-source.png');
  await page.locator('[data-action="skip-assist"]').click();
  await page.locator('[data-action="review-edit"][data-page="photo"]').click();
  await page.locator('[data-action="clear-photo-description"]').click();
  await expect(page.locator('main')).not.toContainText(corrected);
  await page.locator('[data-action="next-photo"]').click();
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page.locator('main h1')).toHaveText('사진 관찰 개인 기록');
  const id=new URL(page.url()).hash.split('/').at(-1);
  const saved=(await db.doc('privateRecords/'+users.a.uid+'/records/'+id).get()).data();
  expect(Object.keys(saved).sort()).toEqual(['authorUid','body','color','colorName','createdAt','date','emotions','title','updatedAt']);
  expect(saved.body).toBe(statement);
  expect(photoRequests).toBe(1);
  expect(providerCalls).toHaveLength(2);
 }finally{globalThis.fetch=nativeFetch;}
});

test('사진을 교체하면 이전 응답을 폐기하고 분석 오류 후에도 개인 기록을 저장한다',async({page})=>{
 let startImage,releaseImage,finishImage;
 const imageStarted=new Promise(resolve=>{startImage=resolve;});
 const imageHeld=new Promise(resolve=>{releaseImage=resolve;});
 const imageFinished=new Promise(resolve=>{finishImage=resolve;});
 let requests=0;
 await page.route(photoPath,async route=>{
  requests++;
  if(requests===1){
   startImage();
   await imageHeld;
   try{
    await route.fulfill({json:{description:'이전 사진 설명은 표시되면 안 됩니다.'}});
   }catch(error){
    if(!/abort|close|cancel|interception/i.test(error.message))throw error;
   }finally{finishImage();}
   return;
  }
  await route.fulfill({status:503,json:{error:{code:'AI_UNAVAILABLE',message:'사진 설명을 불러오지 못했어요.'}}});
 });
 try{
  await openPhotoStep(page);
  await page.locator('#photo-file').setInputFiles(samplePhoto('first-scene.png'));
  await page.locator('#photo-analysis-consent').click();
  await page.locator('[data-action="analyze-photo"]').click();
  await imageStarted;
  await page.locator('[data-action="remove-photo"]').click();
  const replacement=await page.evaluate(()=>{
   const canvas=document.createElement('canvas');
   canvas.width=6;
   canvas.height=4;
   const ctx=canvas.getContext('2d');
   ctx.fillStyle='#8598aa';
   ctx.fillRect(0,0,6,4);
   return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#camera-file').setInputFiles({
   name:'replacement-scene.png',mimeType:'image/png',buffer:Buffer.from(replacement,'base64'),
  });
  await expect(page.locator('.photo-upload img')).toBeVisible();
  await expect(page.locator('#photo-analysis-consent')).toHaveCount(0);
  expect(requests).toBe(1);
  releaseImage();
  await imageFinished;
  await expect(page.locator('#photo-description')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('이전 사진 설명은 표시되면 안 됩니다.');
  await page.locator('[data-action="analyze-photo"]').click();
  await expect(page.locator('#photo-analysis-error')).not.toBeEmpty();
  await page.locator('[data-action="next-photo"]').click();
  await writeSyntheticEntry(page,'분석 오류 후 기록','사진 설명 없이 내 마음을 글로 남겨요.');
  await page.locator('[data-action="skip-assist"]').click();
  await page.locator('#journal-save-form button[type="submit"]').click();
  await expect(page.locator('main h1')).toHaveText('분석 오류 후 기록');
  expect(requests).toBe(2);
 }finally{releaseImage();}
});

test('전부 건너뛰기는 저장하지 않고 감정만 남긴 기록은 비공개로 다시 불러온다',async({page})=>{
 await login(page,'a');
 const originals=db.collection('privateRecords/'+users.a.uid+'/records');
 const initialSize=(await originals.get()).size;
 const step=action=>page.locator('[data-action="'+action+'"]').click();
 await step('start');
 await step('next-color');
 await step('next-emotion');
 await step('next-photo');
 await page.locator('#journal-form button[type="submit"]').click();
 await step('skip-assist');
 await expect(page.locator('#journal-save-form button[type="submit"]')).toHaveCount(0);
 await expect(page.locator('.journal-detail .detail-color, .journal-detail .record-body, .journal-detail img')).toHaveCount(0);
 await step('finish-without-record');
 await expect(page).toHaveURL(/student\/home/);
 expect((await originals.get()).size).toBe(initialSize);

 await step('start');
 await step('next-color');
 await page.locator('.emotion-card').first().click();
 const emotion=await page.locator('.emotion-card.selected strong').textContent();
 await step('next-emotion');
 await step('next-photo');
 await page.locator('#journal-form button[type="submit"]').click();
 await step('skip-assist');
 await expect(page.locator('.journal-detail .tag')).toHaveText(emotion);
 await expect(page.locator('.journal-detail .record-swatch,.journal-detail .record-body,.journal-detail h2')).toHaveCount(0);
 await page.locator('#journal-save-form button[type="submit"]').click();
 await expect(page).toHaveURL(/student\/record\/[^/]+$/);
 const id=new URL(page.url()).hash.split('/').at(-1);
 expect((await db.doc('classes/'+classId+'/sharedRecords/'+id).get()).exists).toBe(false);
 expect((await db.doc('classes/'+classId+'/activities/color-day/submissions/'+id).get()).exists).toBe(false);
 await page.reload();
 await expect(page.locator('.journal-detail .tag')).toHaveText(emotion);
 await expect(page.locator('.journal-detail .record-swatch,.journal-detail .record-body')).toHaveCount(0);
 expect((await originals.get()).size).toBe(initialSize+1);
});

test('설정에서 텍스트와 사진 동의를 각각 철회하면 전송을 막는다',async({page})=>{
 let requests=0;
 await page.route('**/.netlify/functions/chat',async route=>{requests++;await route.fulfill({status:503,json:{}});});
 await login(page,'a');
 await nav(page,'student/settings');
 await page.locator('#ai-consent-text').check();
 await page.locator('#ai-consent-photo').check();
 await page.reload();
 await expect(page.locator('#ai-consent-text')).toBeChecked();
 await expect(page.locator('#ai-consent-photo')).toBeChecked();
 await page.locator('#ai-consent-text').uncheck();
 await expect(page.locator('#ai-consent-photo')).toBeChecked();
 await nav(page,'student/chat');
 await page.locator('#chat-input').fill('가상 이야기입니다.');
 await page.locator('#chat-input').press('Enter');
 await expect(page.locator('.form-error')).toContainText('동의');
 expect(requests).toBe(0);
 await nav(page,'student/settings');
 await page.locator('#ai-consent-photo').uncheck();
 await page.reload();
 await expect(page.locator('#ai-consent-text')).not.toBeChecked();
 await expect(page.locator('#ai-consent-photo')).not.toBeChecked();
});

test('연구 검색은 별도 요청에서만 승인된 근거를 표시하고 실패해도 대화를 계속한다',async({page})=>{
 const {createResearchSearchHandler,RESEARCH_SEARCH_TERMS}=await import('../../server/research-search.mjs');
 const {verifyFirebaseToken}=await import('../../server/firebase-admin.mjs');
 const {researchPaper,researchHit,fileSearchResponse}=await import('../fixtures/research.js');
 const papers=Array.from({length:4},(_,index)=>researchPaper(index+1));
 let researchCalls=0,providerCalls=0,chatCalls=0,failSearch=false,now=0;
 const handler=createResearchSearchHandler({
  verifyToken:verifyFirebaseToken,consumeQuota:async()=>{},catalog:{listActive:async()=>papers},approvePaper:()=>true,now:()=>now,
  env:{RESEARCH_API_ENABLED:'true',OPENAI_API_KEY:'synthetic-key',VECTOR_STORE_ID:'vs_fixture'},
  fetchImpl:async(url,init)=>{
   providerCalls++;
   const payload=JSON.parse(init.body);
   expect(String(url)).toBe('https://api.openai.com/v1/responses');
   expect(payload.input).toBe(RESEARCH_SEARCH_TERMS.expression);
   if(failSearch)return Response.json({error:'private fixture body'},{status:503});
   return fileSearchResponse([researchHit(papers[0]),researchHit(researchPaper(999)),researchHit(papers[1]),researchHit(papers[2])]);
  },
 });
 await page.route('**/.netlify/functions/research-search',async route=>{
  researchCalls++;
  expect(route.request().postDataJSON()).toEqual({topic:'expression',consent:true});
  await handleLocalFunction(route,handler);
 });
 await page.route('**/.netlify/functions/chat',async route=>{
  chatCalls++;
  const body=route.request().postDataJSON();
  expect(Object.keys(body).sort()).toEqual(['consent','message']);
  await route.fulfill({json:{question:'그 순간을 어떻게 표현하고 싶나요?',continuation:'mock-continuation',
   acceptedMessage:body.message,turns:1,remaining:7}});
 });
 await login(page,'a');
 await nav(page,'student/chat');
 await page.locator('#research-toggle').click();
 await page.locator('#research-topic').selectOption('expression');
 await expect(page.locator('#research-search')).toBeDisabled();
 expect(researchCalls).toBe(0);
 await page.locator('#research-consent').check();
 expect(researchCalls).toBe(0);
 await page.locator('#research-search').click();
 await expect(page.locator('#research-results li')).toHaveCount(2);
 await expect(page.locator('#research-results')).toContainText(papers[0].authors[0]);
 await expect(page.locator('#research-results')).toContainText(papers[0].journal);
 await expect(page.locator('#research-results')).toContainText(papers[0].quote);
 await expect(page.locator('#research-results')).not.toContainText('위조 논문');
 await expect(page.locator('#research-results')).not.toContainText('모의 논문 999');
 expect(researchCalls).toBe(1);
 expect(providerCalls).toBe(1);

 await page.locator('#research-toggle').click();
 await expect(page.locator('#research-results')).toHaveCount(0);
 await page.locator('#research-toggle').click();
 await page.locator('#research-topic').selectOption('expression');
 await page.locator('#research-consent').check();
 now+=5*60_000;
 failSearch=true;
 await page.locator('#research-search').click();
 await expect(page.locator('#research-error')).toBeVisible();
 expect(researchCalls).toBe(2);
 expect(providerCalls).toBe(2);
 await page.locator('#chat-consent').click();
 await page.locator('#chat-input').fill('가상 대화를 이어갈래요.');
 await page.locator('#chat-input').press('Enter');
 await expect(page.locator('.guide-message')).toHaveCount(1);
 expect(researchCalls).toBe(2);
 expect(chatCalls).toBe(1);
});

test('운영자만 모의 PDF를 등록하고 철회하며 실제 Firestore 공개 범위는 서버에 묶인다',async({page})=>{
 const {createResearchAdminHandler,researchAdminDependencies}=await import('../../server/research-admin.mjs');
 const {RESEARCH_SOURCES}=await import('../../server/research-sources.mjs');
 const {createHash}=await import('node:crypto');
 const {paper,id,edition}=RESEARCH_SOURCES.find(source=>source.id==='emotion-naming');
 const pdf=Buffer.from('%PDF-1.7\n1 0 obj\nendobj\n%%EOF\n');
 const approvedRevision={sha256:createHash('sha256').update(pdf).digest('hex'),version:'fixture-v1',edition};
 const deps=researchAdminDependencies(),storeId='vs_admin_browser_fixture',events=[];
 const handler=createResearchAdminHandler({...deps,
  env:{VECTOR_STORE_ID:storeId,OPENAI_API_KEY:'synthetic-only',RESEARCH_UPLOADS_ENABLED:'true',
   RESEARCH_APPROVED_DOCUMENTS:JSON.stringify({[id]:approvedRevision})},
  provider:{
   async upload({pdf}){expect(pdf.subarray(0,5).toString()).toBe('%PDF-');events.push('upload');return 'file-admin-browser-fixture';},
   async attach(){events.push('attach');return 'completed';},
   async remove(){events.push('remove');},
  },
 });
 await page.route('**/.netlify/functions/research-admin',route=>handleLocalFunction(route,handler));
 await login(page,'a');
 await expect(page.locator('#research-admin-title')).toHaveCount(0);
 await logout(page);
 await login(page,'admin');
 await page.locator('[data-action="research-admin-load"]').click();
 await page.locator('[data-action="research-admin-new"]').click();
 const form=page.locator('#research-admin-form');
 for(const [name,value] of Object.entries({title:paper.title,authors:paper.authors.join('\n'),year:String(paper.year),journal:paper.journal,
  url:paper.url,doi:paper.doi,claim:paper.claim,quote:paper.quote})){
  await form.locator('[name="'+name+'"]').fill(value);
 }
 await form.locator('[name="topic"]').selectOption(paper.topic);
 await form.locator('[name="pdf"]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:pdf});
 const approval=form.locator('[name="rightsApproved"]');
 await expect(approval).not.toBeChecked();
 expect(events).toEqual([]);
 await approval.check();
 await form.locator('button[type="submit"]').click();
 const withdraw=page.locator('[data-action="research-admin-withdraw"]');
 await expect(withdraw).toHaveCount(1);
 expect((await deps.catalog.listActive(storeId)).map(source=>source.title)).toEqual([paper.title]);
 expect(events).toEqual(['upload','attach']);
 await withdraw.locator('..').locator('summary').click();
 await withdraw.click();
 await expect(withdraw).toHaveCount(0);
 expect(await deps.catalog.listActive(storeId)).toEqual([]);
 expect(events).toEqual(['upload','attach','remove']);
});
