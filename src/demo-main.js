import './style.css';
import {newDraft,validateDraft} from './domain.js';
import {createDemoRepository,DEMO_STUDENT_UID} from './demo-repository.js';
import {readPhoto} from './photo.js';
import {STUDENT_FLOW_PAGES} from './student-flow.js';
import {renderStudent} from './views/student.js';
import {renderChat} from './views/chat.js';
import {escapeHtml as esc,flower,icon} from './ui.js';
if(!import.meta.env.DEV)throw Error('Development-only entry.');
const app=document.querySelector('#app'),repository=createDemoRepository(),photos=new Map();
const assignment={id:'',title:'체험에서는 실제 과제를 제출하지 않아요',description:'개인 기록의 작성과 수정을 시험해요.',dueDate:''};
let active=false,draft=newDraft(),error='',returningToReview=false,photoBusy=false,photoRequest=0,saving=false,recordQuery='',recordFilter='all';
let photoLoadAbort=null;
function cancelPhotoLoad(){photoLoadAbort?.abort();photoLoadAbort=null;}
function page(){const [,role,value,id]=location.hash.split('/');return role==='student'&&['home',...STUDENT_FLOW_PAGES,'records','record','chat'].includes(value)?{name:value,id}:{name:'home',id:''};}
function go(value){if(location.hash==='#/student/'+value)render();else location.hash='/student/'+value;}
function toast(value){const node=document.querySelector('#toast');node.textContent=value;node.classList.add('visible');setTimeout(()=>node.classList.remove('visible'),5000);}
function advance(value){error='';if(returningToReview){returningToReview=false;go('review');}else go(value);}
function render(){
 if(!active){app.innerHTML=`<main id="main-content" class="auth-main"><section class="panel auth-panel"><h1>학생 활동 체험</h1><p>실제 계정 없이 색·감정·사진·글쓰기부터 기록 확인과 저장까지 시험해요.</p><p class="principle-note">개발용 체험입니다. Firebase와 AI를 연결하지 않으며, 입력한 내용은 새로고침하면 사라져요.</p><button class="button primary full" data-action="demo-start">학생으로 시작</button><a class="button secondary full" href="/">실제 로그인으로 돌아가기</a></section></main>`;return;}
 const current=page(),records=repository.records.map(record=>({...record,photo:photos.get(record.id)||''}));
 app.innerHTML=`<header class="topbar"><a class="brand" href="#/student/home"><span class="brand-symbol">${flower()}</span><span>오늘의 마음색<small>학생 활동 체험</small></span></a><div class="header-right"><span class="account-role">체험 학생</span><button class="button secondary small" data-action="demo-exit">체험 끝내기</button></div></header><div class="app-layout"><aside class="sidebar"><div class="class-label"><strong>가상 학생 · 학급 미배정</strong></div><nav class="main-nav" aria-label="체험 메뉴">${[['home','home','홈'],['color','pen','마음 기록하기'],['records','book','나의 기록'],['chat','chat','AI 연결 안내']].map(([path,glyph,label])=>`<a class="nav-item" href="#/student/${path}">${icon(glyph)}${label}</a>`).join('')}</nav></aside><div class="workspace"><main id="main-content" tabindex="-1"><p class="access-note demo-banner" role="status">개발용 체험 · 실제 Firebase·AI 연결 없음 · 기록은 이 탭의 메모리에만 저장</p>${current.name==='chat'?renderChat({}, {demo:true}):renderStudent({page:current.name,records,draft,recordId:current.id,studentId:DEMO_STUDENT_UID,studentName:'가상 학생',assignment,canShare:false,error,demo:true,recordQuery,recordFilter,returnToReview:returningToReview,assistContent:renderChat({}, {demo:true,embedded:true})})}</main></div></div>`;
}
app.addEventListener('click',async event=>{
 const button=event.target.closest('[data-action]');if(!button)return;const action=button.dataset.action;
 if(action==='demo-start'){active=true;go('home');render();return;}
 if(action==='demo-exit'){photos.clear();repository.stop();location.assign('/');return;}
 if(!active||saving)return;
 if(action==='start'){draft=newDraft();returningToReview=false;error='';photoRequest++;photoBusy=false;go('color');}
 if(action==='view-record')go('record/'+button.dataset.id);
 if(action==='edit-record'){const record=repository.records.find(record=>record.id===button.dataset.id);if(record){draft={...record,photo:photos.get(record.id)||'',photoName:''};returningToReview=true;error='';go('write');}}
 if(action==='select-color'){draft.color=button.dataset.color;draft.colorName=button.dataset.name;error='';render();document.querySelector(`[data-color="${draft.color}"]`)?.focus({preventScroll:true});}
 if(action==='toggle-emotion'){const label=button.dataset.emotion;if(draft.emotions.includes(label))draft.emotions=draft.emotions.filter(value=>value!==label);else if(draft.emotions.length<7)draft.emotions.push(label);error='';render();}
 if(action==='add-emotion'){const value=document.querySelector('#custom-emotion').value.trim();if(value&&!draft.emotions.includes(value)&&draft.emotions.length<7)draft.emotions.push(value);render();}
 if(action==='clear-color'){draft.color='';draft.colorName='';render();}
 if(action==='next-color')advance('emotion');
 if(action==='next-emotion')advance('photo');
 if(action==='next-photo'){if(photoBusy){photoRequest++;photoBusy=false;}advance('write');}
 if(action==='remove-photo'){cancelPhotoLoad();photoRequest++;photoBusy=false;draft.photo='';draft.photoName='';render();}
 if(action==='skip-assist'){returningToReview=false;error='';go('review');}
 if(action==='finish-without-record'){draft=newDraft();returningToReview=false;error='';photoRequest++;photoBusy=false;go('home');}
 if(action==='review-edit'&&STUDENT_FLOW_PAGES.includes(button.dataset.page)){returningToReview=true;error='';go(button.dataset.page);}
});
app.addEventListener('input',event=>{
 if(event.target.id==='record-search'){const input=event.target,position=input.selectionStart;recordQuery=input.value;render();const next=document.querySelector('#record-search');next?.focus();if(typeof position==='number')next?.setSelectionRange(position,position);}
 if(event.target.id==='journal-title')draft.title=event.target.value;
 if(event.target.id==='journal-body'){draft.body=event.target.value;document.querySelector('#body-count').textContent=draft.body.length;}
});
app.addEventListener('change',async event=>{
 const target=event.target;
 if(target.id==='record-filter'){recordFilter=target.value;render();}
 if(target.id==='custom-color'){draft.color=target.value.toUpperCase();draft.colorName='나만의 색';render();}
 if(['photo-file','camera-file'].includes(target.id)&&target.files?.[0]){
  const file=target.files[0];target.value='';
  cancelPhotoLoad();const cancellation=new AbortController();photoLoadAbort=cancellation;
  const current=draft,request=++photoRequest;photoBusy=true;
  try{const photo=await readPhoto(file,{signal:cancellation.signal});if(current===draft&&request===photoRequest){Object.assign(draft,photo);render();}}
  catch(failure){if(current===draft&&request===photoRequest){error=failure.message;render();}}
  finally{if(request===photoRequest){photoBusy=false;photoLoadAbort=null;}}
 }
});
app.addEventListener('submit',async event=>{
 const form=event.target;if(!['journal-form','journal-save-form','sharing-form'].includes(form.id))return;event.preventDefault();if(saving||!active)return;
 if(form.id==='sharing-form'){toast('체험에서는 실제 교사에게 공유하지 않아요.');return;}
 if(form.id==='journal-form'){advance('assist');return;}
 error=validateDraft(draft);if(error){render();return;}
 if(photoBusy){toast('사진을 준비하고 있어요.');return;}
 saving=true;
 try{const result=await repository.save(draft);if(draft.photo)photos.set(result.record.id,draft.photo);else photos.delete(result.record.id);draft=newDraft();error='';returningToReview=false;go('record/'+result.record.id);toast('체험용 메모리에 저장했어요. 새로고침하면 사라져요.');}
 catch(failure){error=failure.message;render();}
 finally{saving=false;}
});
window.addEventListener('hashchange',()=>{if(page().name!=='photo'&&photoBusy){cancelPhotoLoad();photoRequest++;photoBusy=false;}render();document.querySelector('#main-content')?.focus({preventScroll:true});});
window.addEventListener('pagehide',()=>{cancelPhotoLoad();repository.stop();photos.clear();draft=newDraft();});
document.querySelector('.skip-link').addEventListener('click',event=>{event.preventDefault();document.querySelector('#main-content')?.focus();});
render();
