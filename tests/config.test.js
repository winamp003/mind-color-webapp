import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeFirebase} from '../src/firebase/client.js';
import {authErrorMessage} from '../src/firebase/auth.js';
test('설정이 비어 있으면 Firebase 인증과 DB를 만들지 않는다',async()=>{const result=await initializeFirebase({});assert.equal(result.status,'unconfigured');assert.ok(!result.auth);assert.ok(!result.db);});
test('일부 설정만 있어도 개인 기록 접근을 열지 않는다',async()=>{const result=await initializeFirebase({VITE_FIREBASE_PROJECT_ID:'not-a-real-project'});assert.equal(result.status,'unconfigured');assert.ok(!result.db);});
test('로그인 오류는 비밀번호나 내부 토큰을 노출하지 않는 안내로 바꾼다',()=>{for(const code of ['auth/invalid-credential','auth/wrong-password','auth/user-not-found','auth/too-many-requests','auth/network-request-failed']){const text=authErrorMessage({code,message:'SECRET-DO-NOT-SHOW'});assert.equal(typeof text,'string');assert.ok(text.length);assert.ok(!text.includes('SECRET'));}});
test('운영 빌드 에뮬레이터·실제 프로젝트 혼용·원격 호스트를 차단한다',async()=>{
  const {readFirebaseConfig}=await import('../src/firebase/client.js');
  const config={VITE_FIREBASE_API_KEY:'emulator-only',VITE_FIREBASE_AUTH_DOMAIN:'demo-mind-color.firebaseapp.com',VITE_FIREBASE_PROJECT_ID:'demo-mind-color',VITE_FIREBASE_APP_ID:'emulator-only',VITE_FIREBASE_USE_EMULATORS:'true',DEV:true};
  assert.equal(readFirebaseConfig(config).status,'ready');
  for(const patch of [{DEV:false},{VITE_FIREBASE_PROJECT_ID:'actual-project-not-used'},{VITE_FIREBASE_AUTH_EMULATOR_HOST:'example.com'},{VITE_FIREBASE_FIRESTORE_EMULATOR_HOST:'example.com'},{VITE_FIREBASE_AUTH_EMULATOR_PORT:'0'},{VITE_FIREBASE_USE_EMULATORS:'false'}])assert.equal(readFirebaseConfig({...config,...patch}).status,'error');
});
test('Custom Claims 이외의 값으로 역할을 부여하지 않는다',async()=>{const {trustedRole}=await import('../src/firebase/auth.js');assert.equal(trustedRole({role:'student'}),'student');assert.equal(trustedRole({role:'teacher'}),'teacher');assert.equal(trustedRole({role:'admin'}),'admin');assert.equal(trustedRole({isAdmin:true}),null);assert.equal(trustedRole({role:'owner'}),null);assert.equal(trustedRole(null),null);});