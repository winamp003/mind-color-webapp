import test from 'node:test';
import assert from 'node:assert/strict';
import {newDraft,validateDraft,canTeacherRead,hasPersistentContent,hasRecordContent,encodeRecordContent,decodeRecordContent} from '../src/domain.js';
const valid=()=>({...newDraft(),color:'#A8BFCF',colorName:'내가 고른 색',emotions:['복잡해요'],title:'나의 하루',body:'내 말로 남겨요.'});
test('새 기록은 공유/제출 동의 없이 시작한다',()=>{const draft=newDraft();assert.equal(draft.shared,false);assert.equal(draft.submitted,false);assert.equal(canTeacherRead(draft),false);assert.equal(canTeacherRead(null),false);});
test('각 초안의 감정 배열은 독립적이다',()=>{const a=newDraft(),b=newDraft();a.emotions.push('설렘');assert.deepEqual(b.emotions,[]);});
test('선택 입력의 형식만 검증하고 비어 있는 기록은 저장하지 않는다',()=>{
 assert.ok(validateDraft(newDraft()));
 for(const patch of [{color:'#badhex'},{emotions:[' ']},{title:'가'.repeat(81)},{body:'가'.repeat(2001)}])assert.ok(validateDraft({...valid(),...patch}));
 for(const patch of [{color:'#E9ECE7',colorName:'고른 색'},{emotions:['편안해요']},{body:'내가 쓴 글'},{title:'내가 쓴 제목'}]){
  const draft={...newDraft(),...patch};
  assert.equal(validateDraft(draft),'');
  const decoded=decodeRecordContent(encodeRecordContent(draft));
  for(const field of ['title','body','color','colorName','emotions','date'])assert.deepEqual(decoded[field],draft[field]);
 }
 const photoOnly={...newDraft(),photo:'synthetic'};
 assert.equal(hasRecordContent(photoOnly),true);
 assert.equal(hasPersistentContent(photoOnly),false);
 assert.throws(()=>encodeRecordContent(photoOnly));
 assert.ok(validateDraft({...newDraft(),emotions:encodeRecordContent({...newDraft(),body:'가상 글'}).emotions}));
});
test('공유와 제출 동의를 각각 읽기 조건으로 표현한다',()=>{assert.equal(canTeacherRead({...valid(),shared:true}),true);assert.equal(canTeacherRead({...valid(),submitted:true}),true);assert.equal(canTeacherRead({...valid(),shared:false,submitted:false}),false);});