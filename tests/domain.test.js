import test from 'node:test';
import assert from 'node:assert/strict';
import {newDraft,validateDraft,canTeacherRead} from '../src/domain.js';
const valid=()=>({...newDraft(),color:'#A8BFCF',colorName:'내가 고른 색',emotions:['복잡해요'],title:'나의 하루',body:'내 말로 남겨요.'});
test('새 기록은 공유/제출 동의 없이 시작한다',()=>{const draft=newDraft();assert.equal(draft.shared,false);assert.equal(draft.submitted,false);assert.equal(canTeacherRead(draft),false);assert.equal(canTeacherRead(null),false);});
test('각 초안의 감정 배열은 독립적이다',()=>{const a=newDraft(),b=newDraft();a.emotions.push('설렘');assert.deepEqual(b.emotions,[]);});
test('색·감정·제목·글 필수 입력을 검사한다',()=>{assert.equal(validateDraft(valid()),'');for(const patch of [{color:''},{color:'#badhex'},{emotions:[]},{emotions:[' ']},{title:' '},{body:' '}])assert.ok(validateDraft({...valid(),...patch}));});
test('공유와 제출 동의를 각각 읽기 조건으로 표현한다',()=>{assert.equal(canTeacherRead({...valid(),shared:true}),true);assert.equal(canTeacherRead({...valid(),submitted:true}),true);assert.equal(canTeacherRead({...valid(),shared:false,submitted:false}),false);});