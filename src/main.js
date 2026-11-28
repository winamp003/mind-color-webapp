import './style.css';
import {createChatController} from './chat.js';
import {renderChat} from './views/chat.js';
import { dateKey } from './data.js';
import { newDraft, validateDraft } from './domain.js';
import { initializeFirebase } from './firebase/client.js';
import { login, logout, observeSession, authErrorMessage, loginWithGoogle, linkGoogleAccount, hasGoogleProvider } from './firebase/auth.js';
import { createFirebaseRepository } from './firebase/repository.js';
import { renderAuth, renderAdmin } from './views/auth.js';
import { icon, flower, escapeHtml as esc, formatDate } from './ui.js';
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
const photoPreviews = new Map();
const feedbackDrafts = new Map();
const emptyAssignment = { id:'', title:'등록된 수행평가가 없어요', description:'승인된 학급에 활동이 등록되면 제출할 수 있어요.', dueDate:'' };
function visibleRecords() {
  return (repository?.records || []).map(record => ({...record, photo:session.role==='student'?(photoPreviews.get(record.id)||''):'', feedback:feedbackDrafts.has(record.id)?feedbackDrafts.get(record.id):record.feedback}));
}
let draft = newDraft();
let teacherSelected = '';
let teacherFilter = 'all';
let teacherQuery = '';
let recordFilter = 'all';
let recordQuery = '';
let toastTimeout;
let photoBusy = false;
let photoRequest = 0;
const app = document.querySelector('#app');
const chat=createChatController({getToken:async()=>{if(!session.user||session.role!=='student')throw Error('학생 계정으로 로그인해 주세요.');return session.user.getIdToken(true);},onChange:()=>{if(route().page==='chat')renderPreservingFocus();}});
const routes = { student: ['chat','home','photo','color','emotion','write','records','record'], teacher: ['overview','shared','submissions','feedback'] };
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
    app.innerHTML=renderAuth({status,error:session.error || loginError,busy:loginBusy,user:session.user,providerBusy,providerError,providerNotice});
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
  const classPicker=repository?.classes?.length?`<label class="class-selector" for="class-selector"><span>승인된 학급</span><select id="class-selector">${repository.classes.map(item=>`<option value="${esc(item.id || item.classId)}" ${(item.id || item.classId)===repository.classId?'selected':''}>${esc(item.className || item.name || item.id || item.classId)}${item.status==="inactive"?" · 이전 학급(철회 가능)":""}</option>`).join('')}</select></label>`:'';
  const {role,page,id}=route();
  const isTeacher=role==='teacher';
  const isAdmin=role==='admin';
  const nav=isAdmin?[]:isTeacher?[['overview','users','학급 현황'],['shared','share','공유한 기록'],['submissions','clipboard','수행평가 제출물'],['feedback','chat','피드백']]:[['home','home','홈'],['photo','pen','마음 기록하기'],['records','book','나의 기록'],['chat','chat','마음 대화']];
  const flow=['photo','color','emotion','write'].includes(page);
  const activePage=!isTeacher && flow?'photo':page==='record'?'records':page;
  app.innerHTML=`<header class="topbar"><a class="brand" href="#/${role}/${isTeacher?'overview':'home'}"><span class="brand-symbol">${flower()}</span><span>오늘의 마음색<small>나를 알아가는 작은 기록</small></span></a><div class="header-right"><span class="account-role">${isAdmin?'운영자':isTeacher?'교사':'학생'}</span><span class="account-identity">${esc(session.user.email || '')}</span><button class="button secondary small google-link-button" data-action="google-link" ${providerBusy||hasGoogleProvider(session.user)?'disabled':''}>${providerBusy?'Google 연결 중…':hasGoogleProvider(session.user)?'Google 연결됨':'Google 계정 연결'}</button><button class="button secondary small" data-action="logout" ${providerBusy?'disabled':''}>로그아웃</button></div></header><div class="app-layout"><aside class="sidebar"><div class="class-label"><span class="class-icon">${icon(isTeacher?'users':'sun')}</span><div><strong>${esc(className)}</strong><span>${isAdmin?"운영자 공간":isTeacher?"교사 공간":esc(profileName)}</span></div></div><p class="nav-label">${isTeacher?'함께 살펴보기':'나의 마음 공간'}</p><nav class="main-nav" aria-label="${isTeacher?'교사':'학생'} 메뉴">${nav.map(([path,glyph,label])=>`<a href="#/${role}/${path}" class="nav-item ${activePage===path?'active':''}" ${activePage===path?'aria-current="page"':''}>${icon(glyph)}<span>${label}</span>${activePage===path?'<span class="nav-active-dot"></span>':''}</a>`).join('')}</nav><div class="sidebar-bottom"><div class="sidebar-message">${icon('leaf')}<p>${isTeacher?'판단보다 경청으로,<br>학생의 표현을 만나요.':'어떤 마음이든 괜찮아요.<br>있는 그대로의 나를 만나요.'}</p></div><button class="help-button" data-action="guide">${icon('info')}마음색 이용 안내</button><span class="sidebar-version">마음색 · 첫 번째 이야기</span></div></aside><div class="workspace"><div class="workspace-topline"><span>${isTeacher?'선생님의 교실':'나의 작은 마음 정원'}</span><span>${formatDate(dateKey(),true)}</span></div><main id="main-content" tabindex="-1">${providerFeedback}${classPicker}${dataError?`<p class="access-note access-error" role="alert">${esc(dataError)}</p>`:''}${dataLoading?'<p class="access-note" role="status">승인된 기록을 불러오고 있어요.</p>':''}${role==="student"&&page==="chat"?renderChat(chat.state):isAdmin?renderAdmin(session.user):dataLoading?'<section class="panel empty-state"><h1>기록을 준비하고 있어요</h1><p class="muted">인증된 사용자와 승인된 학급 정보를 확인하고 있어요.</p></section>':isTeacher&&!repository?.classId?'<section class="panel empty-state"><h1>승인된 학급이 없어요</h1><p class="muted">관리자에게 교사 배정을 요청해 주세요. 다른 학급의 기록에는 접근할 수 없습니다.</p></section>':isTeacher?renderTeacher({page,records,students,assignment,selectedId:teacherSelected,filter:teacherFilter,query:teacherQuery}):renderStudent({page,records,draft,recordId:id,recordFilter,recordQuery,studentId:session.user.uid,studentName:profileName,assignment,canShare:Boolean(repository?.canShare)})}</main><footer class="page-footer"><span>오늘의 마음색</span><p>사진과 색의 의미는 스스로 정해요. 모든 마음을 존중해요.</p><button class="footer-guide" data-action="guide">테스트 계정 전용 · 이용 안내</button></footer></div></div><dialog id="guide-dialog" aria-labelledby="guide-title"><form method="dialog"><button class="dialog-close button ghost small" aria-label="안내 닫기">${icon('close')}</button></form><span class="tiny-icon">${icon('leaf')}</span><h2 id="guide-title">내 마음의 주인은 나예요</h2><p>사진이나 색으로 감정을 단정하지 않아요. 나의 감정은 직접 선택하고 언제든 바꿀 수 있어요.</p><p>기록은 기본 비공개예요. 공유와 수행평가 제출은 각각 동의한 기록에만 적용되며, 두 항목을 모두 해제하면 현재 선택한 학급의 교사 화면에서 숨겨져요. 다른 학급의 동의는 학급을 바꿔 각각 확인해요.</p><p>감정의 종류나 긍정적인 정도로 점수를 매기지 않아요. 관찰하고 표현하며 돌아보는 과정을 함께 살펴봐요.</p><div class="principle-note"><strong>현재는 3단계 테스트 계정 전용입니다.</strong><p>인증된 계정과 승인된 학급에 따라 접근을 제한합니다. 실제 학생 정보는 입력하지 마세요. 글·색·감정은 Firestore에 저장하며 사진은 서버로 전송하지 않습니다. 사진 미리보기와 작성 중인 초안은 새로고침이나 로그아웃 시 사라집니다.</p></div></dialog>`;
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

  const button=event.target.closest('[data-action]');
  if(!button)return;
  const action=button.dataset.action;
  if(action==='logout'){await endSession();return;}
  if(action==='google-login'){await submitGoogleLogin();return;}
  if(action==='google-link'){await connectGoogleAccount();return;}
  if(action==='refresh-role'){if(session.status!=='restoring')await authSession?.refresh();return;}
  if(!session.user || !session.role || mutationBusy)return;
  if(action==='chat-reset'){chat.reset();return;}
  if(action==='chat-end'){chat.reset(true);return;}
  if(action==='chat-cancel'){chat.cancel();return;}
  const restoreSelectionFocus=()=>{const next=Array.from(app.querySelectorAll('[data-action]')).find(node=>node.dataset.action===action&&node.dataset.color===button.dataset.color&&node.dataset.emotion===button.dataset.emotion&&node.dataset.id===button.dataset.id);next?.focus({preventScroll:true});};
  if(action==='start') {draft=newDraft();photoRequest++;photoBusy=false;go('/student/photo');}
  if(action==='view-record')go(`/student/record/${button.dataset.id}`);
  if(action==='edit-record') {const record=visibleRecords().find(r=>r.id===button.dataset.id&&r.studentId===session.user.uid);if(record){draft=structuredClone(record);go('/student/write');}}
  if(action==='select-color') {draft.color=button.dataset.color;draft.colorName=button.dataset.name;render();restoreSelectionFocus();}
  if(action==='toggle-emotion') {const label=button.dataset.emotion; if(draft.emotions.includes(label))draft.emotions=draft.emotions.filter(x=>x!==label);else if(draft.emotions.length<7)draft.emotions.push(label);else toast('감정은 최대 7개까지 담을 수 있어요.');render();restoreSelectionFocus();}
  if(action==='add-emotion') {const input=document.querySelector('#custom-emotion');const label=input.value.trim();if(!label)return toast('내 마음을 표현하는 말을 적어 주세요.');if(!draft.emotions.includes(label)&&draft.emotions.length<7)draft.emotions.push(label);else if(draft.emotions.length>=7)return toast('감정은 최대 7개까지 담을 수 있어요.');render();document.querySelector('#custom-emotion')?.focus();}
  if(action==='next-color') {if(!draft.color)return toast('나를 표현할 색을 골라 주세요.');go('/student/emotion');}
  if(action==='next-emotion') {if(!draft.emotions.length)return toast('감정을 선택하거나 직접 적어 주세요.');go('/student/write');}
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
  if(target.id==='chat-consent')chat.setConsent(target.checked);
  if(target.id==='class-selector'){chat.reset();if(mutationBusy){target.value=repository.classId;return;}draft=newDraft();photoPreviews.clear();photoRequest++;feedbackDrafts.clear();teacherSelected='';dataError='';try{await repository.selectClass(target.value);render();}catch{dataError='승인된 학급을 불러올 수 없어요.';render();}return;}
  if(target.id==='custom-color') {draft.color=target.value.toUpperCase();draft.colorName='내가 만든 색';render();}
  if(target.id==='teacher-filter') {teacherFilter=target.value;render();}
  if(target.id==='record-filter') {recordFilter=target.value;render();}
  if(target.closest('#journal-form')&&['shared','submitted'].includes(target.name))draft[target.name]=target.checked;
  if(target.id==='photo-file'||target.id==='camera-file') {const file=target.files?.[0];if(file)loadPhoto(file);}
});
app.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id==='chat-form'){event.preventDefault();await chat.send();return;}
  if(form.id==='login-form'){event.preventDefault();await submitLogin(form);return;}
  if(!['journal-form','sharing-form','feedback-form'].includes(form.id))return;
  event.preventDefault();
  if(!session.user || !repository || mutationBusy)return;
  const version=sessionVersion;
  mutationBusy=true;
  const submitButton=form.querySelector('button[type=submit]');if(submitButton)submitButton.disabled=true;
  try {
    if(form.id==='journal-form') {
      if(photoBusy)return toast('사진을 준비하고 있어요. 잠시 후 저장해 주세요.');
      const error=validateDraft(draft);
      if(error) {toast(error);if(!draft.color)go('/student/color');else if(!draft.emotions.length)go('/student/emotion');return;}
      const result=await repository.save({...draft,title:draft.title.trim(),body:draft.body.trim()});
      if(version!==sessionVersion)return;
      if(draft.photo)photoPreviews.set(result.record.id,draft.photo);else photoPreviews.delete(result.record.id);
      draft=newDraft();go(`/student/record/${result.record.id}`);persistenceMessage(result.persisted,'오늘의 마음을 소중히 담았어요.');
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
  }catch(error){if(version===sessionVersion)toast(dataErrorMessage(error));}finally{mutationBusy=false;if(submitButton?.isConnected)submitButton.disabled=false;}
});
async function loadPhoto(file) {
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))return toast('JPG, PNG, WebP 형식의 사진을 골라 주세요.');
  if(file.size>8*1024*1024)return toast('8MB 이하의 사진을 골라 주세요.');
  const targetDraft=draft;
  const request=++photoRequest;
  const objectUrl=URL.createObjectURL(file);
  photoBusy=true;
  toast('기기 안에서 사진을 준비하고 있어요.');
  try {
    const image=new Image();image.src=objectUrl;await image.decode();
    const ratio=Math.min(1,1100/Math.max(image.width,image.height));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));
    const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const data=canvas.toDataURL('image/jpeg',0.8);
    if(data.length>1800000)throw new Error('사진을 저장하기 어려워요. 더 작은 사진을 골라 주세요.');
    if(draft!==targetDraft||request!==photoRequest)return;
    draft.photo=data;draft.photoName=file.name;render();toast('사진을 담았어요. 색과 감정의 의미는 직접 골라 주세요.');
  }catch(error){if(request===photoRequest&&draft===targetDraft)toast(error.message.startsWith('사진을')?error.message:'사진을 열 수 없어요. 다른 사진을 골라 주세요.');}
  finally{URL.revokeObjectURL(objectUrl);if(request===photoRequest)photoBusy=false;}
}
document.querySelector('.skip-link').addEventListener('click',event=>{event.preventDefault();document.querySelector('#main-content').focus();});
window.addEventListener('hashchange',()=>{if(route().page!=='chat')chat.cancel();render(true);});

if(!location.hash)history.replaceState(null,'','#/student/home');
render();

function dataErrorMessage(error) {
  if(error?.code?.includes('permission-denied'))return '이 기록이나 학급에 접근할 권한이 없어요. 관리자에게 배정을 확인해 주세요.';
  if(error?.code?.includes('unavailable') || error?.code?.includes('network'))return '서버에 연결할 수 없어요. 연결을 확인한 뒤 다시 시도해 주세요.';
  if(error?.code?.includes('failed-precondition'))return '데이터 설정이나 색인을 확인해 주세요. 관리자에게 문의해 주세요.';
  return error?.code ? '요청을 완료하지 못했어요. 연결과 접근 권한을 확인해 주세요.' : error?.message || '요청을 완료하지 못했어요.';
}
function clearSessionData() {
  chat.reset();
  repository?.stop();repository=null;
  draft=newDraft();photoRequest++;photoBusy=false;
  photoPreviews.clear();feedbackDrafts.clear();
  teacherSelected='';teacherFilter='all';teacherQuery='';recordFilter='all';recordQuery='';
  dataError='';dataLoading=false;mutationBusy=false;
}
async function acceptSession(next) {
  if(session.user?.uid!==next.user?.uid)resetProviderState();
  if(session.user?.uid===next.user?.uid && session.role===next.role && repository) {session={...next};renderPreservingFocus();return;}
  const version=++sessionVersion;
  clearSessionData();
  session={...next};
  loginBusy=false;loginError=next.error || '';
  if(!next.user || !next.role) {render();return;}
  if(next.role==='admin') {history.replaceState(null,'','#/admin');render();return;}
  dataLoading=true;
  const activeRepository=createFirebaseRepository({db:firebase.db,uid:next.user.uid,role:next.role,
    onChange:()=>{
      if(version!==sessionVersion || dataLoading || route().page==='chat')return;
      const composing=session.role==='student' && ['photo','color','emotion','write'].includes(route().page);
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
  if(firebase.status!=='ready'||loginBusy)return;
  loginBusy=true;loginError='';render();
  try {await loginWithGoogle(firebase.auth);if(!authSession)authSession=observeSession(firebase.auth,acceptSession);}
  catch(error){loginError=authErrorMessage(error);}
  finally{loginBusy=false;renderPreservingFocus();}
}
function resetProviderState() {
  providerRequest++;providerBusy=false;providerError='';providerNotice='';
}
async function connectGoogleAccount() {
  if(firebase.status!=='ready'||!session.user||providerBusy)return;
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