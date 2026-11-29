import './style.css';
import {createAdminController} from './admin.js';
import {createStudentStartController} from './student-start.js';
import {createChatController} from './chat.js';
import {renderChat} from './views/chat.js';
import { dateKey } from './data.js';
import { newDraft, validateDraft } from './domain.js';
import { initializeFirebase } from './firebase/client.js';
import { login, logout, observeSession, authErrorMessage, loginWithGoogle, linkGoogleAccount, hasGoogleProvider } from './firebase/auth.js';
import { createFirebaseRepository } from './firebase/repository.js';
import { renderAuth, renderAdmin } from './views/auth.js';
import { icon, flower, escapeHtml as esc, formatDate } from './ui.js';
import {STUDENT_FLOW_PAGES} from './student-flow.js';
import {readPhoto} from './photo.js';
import { renderStudent } from './views/student.js';
import { renderTeacher } from './views/teacher.js';
let firebase = { status: 'restoring' };
let session = { user: null, role: null, status: 'restoring' };
let authSession = null;
let repository = null;
let sessionVersion = 0;
let loginBusy = false;
let loginError = '';
let providerBusy=false,providerError='',providerNotice='',providerRequest=0;
let dataError = '';
let dataLoading = false;
let renderedClassId = '';
let renderedCanShare = false;
let mutationBusy = false;
let savingRoute='';
const photoPreviews = new Map();
const feedbackDrafts = new Map();
const emptyAssignment = { id:'', title:'등록된 수행평가가 없어요', description:'승인된 학급에 활동이 등록되면 제출할 수 있어요.', dueDate:'' };
function visibleRecords() {
  return (repository?.records || []).map(record => ({...record, photo:session.role==='student'?(photoPreviews.get(record.id)||''):'', feedback:feedbackDrafts.has(record.id)?feedbackDrafts.get(record.id):record.feedback}));
}
let draft = newDraft();
let returningToReview=false;
let draftError='';
let teacherSelected = '';
let teacherFilter = 'all';
let teacherQuery = '';
let recordFilter = 'all';
let recordQuery = '';
let toastTimeout;
let photoBusy = false;
let photoRequest = 0;
const app = document.querySelector('#app');
const chat=createChatController({getToken:async()=>{if(!session.user||session.role!=='student')throw Error('학생 계정으로 로그인해 주세요.');return session.user.getIdToken(true);},onChange:()=>{if(['chat','assist'].includes(route().page))renderPreservingFocus();}});
const admin=createAdminController({getToken:async()=>{if(!session.user||session.role!=='admin')throw Error('관리자 계정으로 로그인해 주세요.');return session.user.getIdToken(true);},onChange:()=>{if(session.role==='admin')renderPreservingFocus();}});
const studentStart=createStudentStartController({getIdentity:()=>({uid:session.user?.uid,role:session.role,status:session.status}),refreshSession:()=>authSession?.refresh({preserveData:true}),onApproved:()=>go('/student/home'),onChange:()=>{if(session.user&&!session.role)renderPreservingFocus();}});
const routes = { student: ['chat','home',...STUDENT_FLOW_PAGES,'records','record'], teacher: ['overview','shared','submissions','feedback'] };
function route() {
  const [, requestedRole, page, id] = location.hash.split('/');
  const role=session.role || 'student';
  return requestedRole===role && routes[role]?.includes(page) ? {role,page,id} : {role,page:role==='teacher'?'overview':role==='admin'?'admin':'home',id:''};
}
function go(path) { if (location.hash === `#${path}`) render(); else location.hash=path; }
function toast(message) {
  const node=document.querySelector('#toast');
  node.textContent=message;
  node.classList.add('visible');
  clearTimeout(toastTimeout);
  toastTimeout=setTimeout(()=>node.classList.remove('visible'),5000);
}
function render(focusMain = false) {
  if(firebase.status !== 'ready' || !session.user || !session.role) {
    const status=firebase.status !== 'ready'?firebase.status:session.status==='restoring'?'restoring':session.status==='error'?'auth-error':session.user?'unassigned':'anonymous';
    app.innerHTML=renderAuth({status,error:session.error || loginError,busy:loginBusy,user:session.user,providerBusy,providerError,providerNotice,studentStartBusy:studentStart.state.busy,studentStartError:studentStart.state.error,demoAvailable:import.meta.env.DEV});
    return;
  }
  renderedClassId=repository?.classId || '';
  renderedCanShare=Boolean(repository?.canShare);
  const providerFeedback=providerError?`<p class="access-note access-error" role="alert">${esc(providerError)}</p>`:providerNotice?`<p class="access-note" role="status">${esc(providerNotice)}</p>`:'';
  const records=visibleRecords();
  const students=repository?.students || [];
  const assignment=repository?.assignment?.id?repository.assignment:emptyAssignment;
  const profileName=repository?.profile?.displayName || session.user.displayName || '학생';
  const className=repository?.className || repository?.classes?.find(item=>item.id===repository.classId)?.className || '학급 배정 없음';
  const classNotice=session.role==='student'&&!repository?.classId&&!dataLoading&&!dataError?'<p class="access-note" id="class-pending-note">학급 미배정 · 개인 기록부터 시작해요. 학급·반·번호는 나중에 관리자가 배정해요. 공유와 제출은 학급 배정 후 직접 동의할 때만 가능해요.</p>':'';
  const classPicker=repository?.classes?.length?`<label class="class-selector" for="class-selector"><span>승인된 학급</span><select id="class-selector">${repository.classes.map(item=>`<option value="${esc(item.id || item.classId)}" ${(item.id || item.classId)===repository.classId?'selected':''}>${esc(item.className || item.name || item.id || item.classId)}${item.status==="inactive"?" · 이전 학급(철회 가능)":""}</option>`).join('')}</select></label>`:'';
  const {role,page,id}=route();
  const isTeacher=role==='teacher';
  const isAdmin=role==='admin';
  const nav=isAdmin?[]:isTeacher?[['overview','users','학급 현황'],['shared','share','공유한 기록'],['submissions','clipboard','수행평가 제출물'],['feedback','chat','피드백']]:[['home','home','홈'],['color','pen','마음 기록하기'],['records','book','나의 기록'],['chat','chat','마음 대화']];
  const flow=STUDENT_FLOW_PAGES.includes(page);
  const activePage=!isTeacher && flow?'color':page==='record'?'records':page;
  app.innerHTML=`<header class="topbar"><a class="brand" href="#/${role}/${isTeacher?'overview':'home'}"><span class="brand-symbol">${flower()}</span><span>오늘의 마음색<small>나를 알아가는 작은 기록</small></span></a><div class="header-right"><span class="account-role">${isAdmin?'운영자':isTeacher?'교사':'학생'}</span><span class="account-identity">${esc(session.user.email || '')}</span><button class="button secondary small google-link-button" data-action="google-link" ${providerBusy||hasGoogleProvider(session.user)?'disabled':''}>${providerBusy?'Google 연결 중…':hasGoogleProvider(session.user)?'Google 연결됨':'Google 계정 연결'}</button><button class="button secondary small" data-action="logout" ${providerBusy?'disabled':''}>로그아웃</button></div></header><div class="app-layout"><aside class="sidebar"><div class="class-label"><span class="class-icon">${icon(isTeacher?'users':'sun')}</span><div><strong>${esc(className)}</strong><span>${isAdmin?"운영자 공간":isTeacher?"교사 공간":esc(profileName)}</span></div></div><p class="nav-label">${isTeacher?'함께 살펴보기':'나의 마음 공간'}</p><nav class="main-nav" aria-label="${isTeacher?'교사':'학생'} 메뉴">${nav.map(([path,glyph,label])=>`<a href="#/${role}/${path}" class="nav-item ${activePage===path?'active':''}" ${activePage===path?'aria-current="page"':''}>${icon(glyph)}<span>${label}</span>${activePage===path?'<span class="nav-active-dot"></span>':''}</a>`).join('')}</nav><div class="sidebar-bottom"><div class="sidebar-message">${icon('leaf')}<p>${isTeacher?'판단보다 경청으로,<br>학생의 표현을 만나요.':'어떤 마음이든 괜찮아요.<br>있는 그대로의 나를 만나요.'}</p></div><button class="help-button" data-action="guide">${icon('info')}마음색 이용 안내</button><span class="sidebar-version">마음색 · 첫 번째 이야기</span></div></aside><div class="workspace"><div class="workspace-topline"><span>${isTeacher?'선생님의 교실':'나의 작은 마음 정원'}</span><span>${formatDate(dateKey(),true)}</span></div><main id="main-content" tabindex="-1">${providerFeedback}${classNotice}${classPicker}${dataError?`<p class="access-note access-error" role="alert">${esc(dataError)}</p>`:''}${dataLoading?'<p class="access-note" role="status">승인된 기록을 불러오고 있어요.</p>':''}${role==="student"&&page==="chat"?renderChat(chat.state):isAdmin?renderAdmin(session.user,admin.state):dataLoading?'<section class="panel empty-state"><h1>기록을 준비하고 있어요</h1><p class="muted">인증된 사용자와 승인된 학급 정보를 확인하고 있어요.</p></section>':isTeacher&&!repository?.classId?'<section class="panel empty-state"><h1>승인된 학급이 없어요</h1><p class="muted">관리자에게 교사 배정을 요청해 주세요. 다른 학급의 기록에는 접근할 수 없습니다.</p></section>':isTeacher?renderTeacher({page,records,students,assignment,selectedId:teacherSelected,filter:teacherFilter,query:teacherQuery}):renderStudent({page,records,draft,recordId:id,recordFilter,recordQuery,studentId:session.user.uid,studentName:profileName,assignment,canShare:Boolean(repository?.canShare),error:draftError,assistContent:page==='assist'?renderChat(chat.state,{embedded:true}):'',returnToReview:returningToReview})}</main><footer class="page-footer"><span>오늘의 마음색</span><p>사진과 색의 의미는 스스로 정해요. 모든 마음을 존중해요.</p><button class="footer-guide" data-action="guide">테스트 계정 전용 · 이용 안내</button></footer></div></div><dialog id="guide-dialog" aria-labelledby="guide-title"><form method="dialog"><button class="dialog-close button ghost small" aria-label="안내 닫기">${icon('close')}</button></form><span class="tiny-icon">${icon('leaf')}</span><h2 id="guide-title">내 마음의 주인은 나예요</h2><p>사진이나 색으로 감정을 단정하지 않아요. 나의 감정은 직접 선택하고 언제든 바꿀 수 있어요.</p><p>기록은 기본 비공개예요. 공유와 수행평가 제출은 각각 동의한 기록에만 적용되며, 두 항목을 모두 해제하면 현재 선택한 학급의 교사 화면에서 숨겨져요. 다른 학급의 동의는 학급을 바꿔 각각 확인해요.</p><p>감정의 종류나 긍정적인 정도로 점수를 매기지 않아요. 관찰하고 표현하며 돌아보는 과정을 함께 살펴봐요.</p><div class="principle-note"><strong>현재는 3단계 테스트 계정 전용입니다.</strong><p>인증된 계정과 승인된 학급에 따라 접근을 제한합니다. 실제 학생 정보는 입력하지 마세요. 글·색·감정은 Firestore에 저장하며 사진은 서버로 전송하지 않습니다. 사진 미리보기와 작성 중인 초안은 새로고침이나 로그아웃 시 사라집니다.</p></div></dialog>`;
  if (focusMain) { document.querySelector('#main-content').focus({preventScroll:true}); window.scrollTo({top:0,behavior:'instant'}); }
}
function renderPreservingFocus() {
  const active=document.activeElement;
  const id=active?.id;
  const position=active?.selectionStart;
  render();
  const next=id&&document.getElementById(id);
  if(next) {next.focus({preventScroll:true}); if(typeof position==='number') next.setSelectionRange(position,position);}
}
function persistenceMessage(persisted, success) { if(persisted)toast(success); }
app.addEventListener('click',async event=>{
  if(mutationBusy&&event.target.closest('a[href^="#/student/"]')){event.preventDefault();toast('저장 중이에요. 완료될 때까지 잠시 기다려 주세요.');return;}

  const button=event.target.closest('[data-action]');
  if(!button)return;
  const action=button.dataset.action;
  if(action==='logout'){await endSession();return;}
  if(action==='google-login'){await submitGoogleLogin();return;}
  if(action==='google-link'){await connectGoogleAccount();return;}
  if(action==='student-start'){if(!providerBusy)await studentStart.start();return;}
  if(action==='refresh-role'){if(session.status!=='restoring'&&!studentStart.state.busy)await authSession?.refresh();return;}
  if(session.role==='admin'){
    if(action==='admin-reload')await admin.load();
    if(action==='admin-next')await admin.load(true);
    if(action==='admin-select')admin.select(button.dataset.uid);
    if(action==='admin-verify')await admin.verify(button.dataset.uid);
  }
  if(!session.user || !session.role || mutationBusy)return;
  if(action==='chat-reset'){chat.reset();return;}
  if(action==='chat-end'){chat.reset(true);return;}
  if(action==='chat-cancel'){chat.cancel();return;}
  const restoreSelectionFocus=()=>{const next=Array.from(app.querySelectorAll('[data-action]')).find(node=>node.dataset.action===action&&node.dataset.color===button.dataset.color&&node.dataset.emotion===button.dataset.emotion&&node.dataset.id===button.dataset.id);next?.focus({preventScroll:true});};
  if(action==='start') {draft=newDraft();returningToReview=false;draftError='';chat.reset();photoRequest++;photoBusy=false;go('/student/color');}
  if(action==='view-record')go(`/student/record/${button.dataset.id}`);
  if(action==='edit-record') {const record=visibleRecords().find(r=>r.id===button.dataset.id&&r.studentId===session.user.uid);if(record){draft=structuredClone(record);returningToReview=true;draftError='';go('/student/write');}}
  if(action==='select-color') {draft.color=button.dataset.color;draft.colorName=button.dataset.name;render();restoreSelectionFocus();}
  if(action==='toggle-emotion') {const label=button.dataset.emotion; if(draft.emotions.includes(label))draft.emotions=draft.emotions.filter(x=>x!==label);else if(draft.emotions.length<7)draft.emotions.push(label);else toast('감정은 최대 7개까지 담을 수 있어요.');render();restoreSelectionFocus();}
  if(action==='add-emotion') {const input=document.querySelector('#custom-emotion');const label=input.value.trim();if(!label)return toast('내 마음을 표현하는 말을 적어 주세요.');if(!draft.emotions.includes(label)&&draft.emotions.length<7)draft.emotions.push(label);else if(draft.emotions.length>=7)return toast('감정은 최대 7개까지 담을 수 있어요.');render();document.querySelector('#custom-emotion')?.focus();}
  if(action==='next-color') {if(!draft.color)return toast('나를 표현할 색을 골라 주세요.');advanceStudent('emotion');}
  if(action==='next-emotion') {if(!draft.emotions.length)return toast('감정을 선택하거나 직접 적어 주세요.');advanceStudent('photo');}
  if(action==='next-photo'){if(photoBusy){toast('사진을 준비하고 있어요. 잠시 기다려 주세요.');return;}advanceStudent('write');}
  if(action==='skip-assist'){draftError='';go('/student/review');}
  if(action==='review-edit'&&STUDENT_FLOW_PAGES.includes(button.dataset.page)){returningToReview=true;draftError='';go('/student/'+button.dataset.page);}
  if(action==='remove-photo') {photoRequest++;photoBusy=false;draft.photo='';draft.photoName='';render();}
  if(action==='select-record') {teacherSelected=button.dataset.id;render();restoreSelectionFocus();}
  if(action==='guide')document.querySelector('#guide-dialog').showModal();



});
app.addEventListener('input',event=>{
  const target=event.target;
  if(target.id==='chat-input'){chat.setDraft(target.value);document.querySelector('#chat-count').textContent=target.value.length;}
  if(target.id==='journal-title')draft.title=target.value;
  if(target.id==='journal-body') {draft.body=target.value;document.querySelector('#body-count').textContent=target.value.length;}
  if(target.id==='teacher-search') {teacherQuery=target.value;renderPreservingFocus();}
  if(target.id==='record-search') {recordQuery=target.value;renderPreservingFocus();}
  if(target.id==='teacher-feedback')feedbackDrafts.set(target.closest('form').dataset.id,target.value);
});
app.addEventListener('change',async event=>{
  const target=event.target;
  if(target.id==='approval-role'&&session.role==='admin'){admin.setRole(target.value);return;}
  if(target.id==='approval-confirm'&&session.role==='admin'){admin.confirm(target.checked);return;}
  if(target.id==='chat-consent')chat.setConsent(target.checked);
  if(target.id==='class-selector'){chat.reset();if(mutationBusy){target.value=repository.classId;return;}draft=newDraft();photoPreviews.clear();photoRequest++;feedbackDrafts.clear();teacherSelected='';dataError='';try{await repository.selectClass(target.value);render();}catch{dataError='승인된 학급을 불러올 수 없어요.';render();}return;}
  if(target.id==='custom-color') {draft.color=target.value.toUpperCase();draft.colorName='내가 만든 색';render();}
  if(target.id==='teacher-filter') {teacherFilter=target.value;render();}
  if(target.id==='record-filter') {recordFilter=target.value;render();}
  if(target.closest('#journal-form,#journal-save-form')&&['shared','submitted'].includes(target.name))draft[target.name]=target.checked;
  if(target.id==='photo-file'||target.id==='camera-file') {const file=target.files?.[0];if(file)loadPhoto(file);}
});
app.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id==='chat-form'){event.preventDefault();await chat.send();return;}
  if(form.id==='approval-form'){event.preventDefault();if(session.role==='admin')await admin.approve();return;}
  if(form.id==='login-form'){event.preventDefault();await submitLogin(form);return;}
  if(form.id==='journal-form'){
    event.preventDefault();if(!session.user||session.role!=='student')return;
    draftError=validateDraft(draft);if(draftError){toast(draftError);renderPreservingFocus();return;}
    advanceStudent('assist');return;
  }
  if(!['journal-save-form','sharing-form','feedback-form'].includes(form.id))return;
  event.preventDefault();
  if(!session.user || !repository || mutationBusy)return;
  const version=sessionVersion;
  mutationBusy=true;
  const savedEditor=form.id==='journal-save-form'?document.querySelector('#main-content'):null;
  if(savedEditor){savingRoute=location.hash;savedEditor.inert=true;savedEditor.setAttribute('aria-busy','true');}
  const submitButton=form.querySelector('button[type=submit]');if(submitButton)submitButton.disabled=true;
  try {
    if(form.id==='journal-save-form') {
      if(photoBusy)return toast('사진을 준비하고 있어요. 잠시 후 저장해 주세요.');
      const error=validateDraft(draft);
      if(error) {toast(error);if(!draft.color)go('/student/color');else if(!draft.emotions.length)go('/student/emotion');return;}
      const savedDraft=structuredClone(draft);
      const result=await repository.save({...savedDraft,title:savedDraft.title.trim(),body:savedDraft.body.trim()});
      if(version!==sessionVersion)return;
      if(savedDraft.photo)photoPreviews.set(result.record.id,savedDraft.photo);else photoPreviews.delete(result.record.id);
      draft=newDraft();returningToReview=false;draftError='';go(`/student/record/${result.record.id}`);persistenceMessage(result.persisted,'오늘의 마음을 소중히 담았어요.');
    }
    if(form.id==='sharing-form') {
      const current=repository.records.find(r=>r.id===form.dataset.id&&r.studentId===session.user.uid);
      if(!current)throw new Error('기록을 찾을 수 없어요.');
      const result=await repository.save({...current,shared:form.elements.shared.checked,submitted:form.elements.submitted.checked});
      if(version!==sessionVersion)return;render();persistenceMessage(result.persisted,'공유 범위를 저장했어요.');
    }
    if(form.id==='feedback-form') {
      const persisted=await repository.feedback(form.dataset.id,form.elements.feedback.value);
      if(version!==sessionVersion)return;feedbackDrafts.delete(form.dataset.id);render();persistenceMessage(persisted,'학생에게 피드백을 전했어요.');
    }
  }catch(error){if(version===sessionVersion){draftError=dataErrorMessage(error);toast(draftError);renderPreservingFocus();}}finally{if(savedEditor){savedEditor.inert=false;savedEditor.removeAttribute('aria-busy');}savingRoute='';mutationBusy=false;if(submitButton?.isConnected)submitButton.disabled=false;}
});
async function loadPhoto(file){
 const targetDraft=draft,request=++photoRequest;photoBusy=true;toast('사진을 준비하고 있어요.');
 try{const photo=await readPhoto(file);if(draft===targetDraft&&request===photoRequest){Object.assign(draft,photo);render();toast('사진을 담았어요.');}}
 catch(error){if(draft===targetDraft&&request===photoRequest)toast(error.message);}
 finally{if(request===photoRequest)photoBusy=false;}
}
function advanceStudent(page){draftError='';if(returningToReview){returningToReview=false;go('/student/review');}else go('/student/'+page);}

document.querySelector('.skip-link').addEventListener('click',event=>{event.preventDefault();document.querySelector('#main-content').focus();});
window.addEventListener('hashchange',()=>{if(mutationBusy&&savingRoute&&location.hash!==savingRoute){history.replaceState(null,'',savingRoute);toast('저장 중에는 현재 화면에서 기다려 주세요.');return;}if(!['chat','assist'].includes(route().page))chat.cancel();render(true);});

if(!location.hash)history.replaceState(null,'','#/student/home');
render();

function dataErrorMessage(error) {
  if(error?.code?.includes('permission-denied'))return '이 기록이나 학급에 접근할 권한이 없어요. 관리자에게 배정을 확인해 주세요.';
  if(error?.code?.includes('unavailable') || error?.code?.includes('network'))return '서버에 연결할 수 없어요. 연결을 확인한 뒤 다시 시도해 주세요.';
  if(error?.code?.includes('failed-precondition'))return '데이터 설정이나 색인을 확인해 주세요. 관리자에게 문의해 주세요.';
  return error?.code ? '요청을 완료하지 못했어요. 연결과 접근 권한을 확인해 주세요.' : error?.message || '요청을 완료하지 못했어요.';
}

function clearSessionData() {
  studentStart.reset();
  admin.reset();
  chat.reset();
  repository?.stop();repository=null;
  draft=newDraft();returningToReview=false;draftError='';photoRequest++;photoBusy=false;
  photoPreviews.clear();feedbackDrafts.clear();
  teacherSelected='';teacherFilter='all';teacherQuery='';recordFilter='all';recordQuery='';
  dataError='';dataLoading=false;mutationBusy=false;savingRoute='';
}
async function acceptSession(next) {
  if(session.user?.uid!==next.user?.uid)resetProviderState();
  if(session.user?.uid===next.user?.uid && session.role===next.role && (repository||next.role==='admin'||session.status==='unapproved'&&next.status==='unapproved')) {session={...next};renderPreservingFocus();return;}
  const version=++sessionVersion;
  clearSessionData();
  session={...next};
  loginBusy=false;loginError=next.error || '';
  if(!next.user || !next.role) {render();return;}
  if(next.role==='admin') {history.replaceState(null,'','#/admin');render();void admin.load();return;}
  if(!location.hash.startsWith('#/'+next.role+'/'))history.replaceState(null,'','#/'+next.role+'/'+(next.role==='teacher'?'overview':'home'));
  dataLoading=true;
  const activeRepository=createFirebaseRepository({db:firebase.db,uid:next.user.uid,role:next.role,
    onChange:()=>{
      if(version!==sessionVersion || dataLoading || ['chat','assist'].includes(route().page))return;
      const composing=session.role==='student' && STUDENT_FLOW_PAGES.includes(route().page);
      // Keep the native file picker and active editor DOM alive during unrelated
      // record/feedback snapshots. Approval changes still invalidate the view.
      if(composing && repository?.classId===renderedClassId&&Boolean(repository?.canShare)===renderedCanShare)return;
      if(composing&&repository?.classId!==renderedClassId){draft.shared=false;draft.submitted=false;}
      renderPreservingFocus();
    },
    onError:error=>{if(version===sessionVersion){dataError=dataErrorMessage(error);renderPreservingFocus();}}
  });
  repository=activeRepository;
  render();
  try { await activeRepository.start(); }
  catch(error) { if(version===sessionVersion)dataError=dataErrorMessage(error); }
  finally {if(version===sessionVersion){dataLoading=false;renderPreservingFocus();}}
}
async function submitLogin(form) {
  if(firebase.status!=='ready' || loginBusy)return;
  const email=form.elements.email.value.trim();
  const password=form.elements.password.value;
  loginBusy=true;loginError='';render();
  try {await login(firebase.auth,email,password);if(!authSession)authSession=observeSession(firebase.auth,acceptSession);}
  catch(error){loginBusy=false;loginError=authErrorMessage(error);render();document.querySelector('#login-email')?.focus();}
}
async function submitGoogleLogin() {
  if(firebase.status!=='ready'||loginBusy||studentStart.state.busy)return;
  loginBusy=true;loginError='';render();
  try {await loginWithGoogle(firebase.auth);if(!authSession)authSession=observeSession(firebase.auth,acceptSession);}
  catch(error){loginError=authErrorMessage(error);}
  finally{loginBusy=false;renderPreservingFocus();}
}
function resetProviderState() {
  providerRequest++;providerBusy=false;providerError='';providerNotice='';
}
async function connectGoogleAccount() {
  if(firebase.status!=='ready'||!session.user||providerBusy||studentStart.state.busy)return;
  const uid=session.user.uid,request=++providerRequest;
  providerBusy=true;providerError='';providerNotice='';renderPreservingFocus();
  try {
    await linkGoogleAccount(firebase.auth);
    if(request!==providerRequest||session.user?.uid!==uid)return;
    await authSession?.refresh({preserveData:true});
    if(request===providerRequest&&session.user?.uid===uid)providerNotice='Google 계정이 연결되었어요. 다음부터 Google로 로그인할 수 있어요.';
  } catch(error) {
    if(request===providerRequest&&session.user?.uid===uid)providerError=authErrorMessage(error);
  } finally {
    if(request===providerRequest){providerBusy=false;renderPreservingFocus();}
  }
}

async function endSession() {
  resetProviderState();
  authSession?.stop();authSession=null;
  ++sessionVersion;clearSessionData();
  session={user:null,role:null,status:'ready'};loginError='';render();
  try {await logout(firebase.auth);history.replaceState(null,'','#/login');window.location.reload();}
  catch {loginError='로그아웃을 완료하지 못했어요. 다시 시도하거나 이 탭을 닫아 주세요.';render();}
}
try {
  firebase=await initializeFirebase();
  if(firebase.status==='ready')authSession=observeSession(firebase.auth,acceptSession);
  else render();
} catch { firebase={status:'error'};render(); }
window.addEventListener('offline',()=>{if(session.role==='teacher'){dataError='서버 연결이 끊겨 기록을 숨겼어요. 연결이 복원되면 권한을 다시 확인해요.';repository?.suspend();render();}});
window.addEventListener('online',()=>{if(session.role==='teacher'&&repository){dataError='';repository.refresh().catch(error=>{dataError=dataErrorMessage(error);render();});}});