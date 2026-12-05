import './style.css';
import {createAdminController} from './admin.js';
import {createAdminDirectoryController} from './admin-directory.js';
import {renderAdminDirectory} from './views/admin-directory.js';
import {createAccountManagementController} from './account-management.js';
import {renderAccountManagement, syncAccountManagementDialog} from './views/account-management.js';
import {createClassManagementController,bindClassManagement} from './class-management.js';
import {renderClassManagement,syncClassManagementDialog} from './views/class-management.js';
import {observeAccountSession} from './firebase/account-session.js';
import {createStudentStartController} from './student-start.js';
import {createChatController,normalizeExpressionContext} from './chat.js';
import {createPhotoAnalysisController} from './photo-analysis.js';
import {renderChat,renderAiConsentSettings} from './views/chat.js';
import {createResearchController} from './research.js';
import {renderResearch} from './views/research.js';
import {createResearchAdminController} from './research-admin.js';
import {renderResearchAdmin} from './views/research-admin.js';
import {createAiConsentStore} from './ai-consent.js';
import { dateKey } from './data.js';
import { newDraft, validateDraft, hasPersistentContent } from './domain.js';
import { initializeFirebase } from './firebase/client.js';
import { login, logout, observeSession, authErrorMessage, loginWithGoogle, linkGoogleAccount, hasGoogleProvider } from './firebase/auth.js';
import { createFirebaseRepository } from './firebase/repository.js';
import { renderAuth, renderAdmin } from './views/auth.js';
import { icon, flower, escapeHtml as esc, formatDate } from './ui.js';
import {STUDENT_FLOW_PAGES} from './student-flow.js';
import {readPhoto} from './photo.js';
import { renderStudent } from './views/student.js';
import { renderTeacher } from './views/teacher.js';
import {deletePrivateRecord} from './record-delete.js';
let firebase = { status: 'restoring' };
let session = { user: null, role: null, status: 'restoring' };
let authSession = null;
let accountSession = null;
let repository = null;
let sessionVersion = 0;
let loginBusy = false;
let loginError = '';
let providerBusy=false,providerError='',providerNotice='',providerRequest=0;
let adminDirectoryDenied=false;
let dataError = '';
let dataLoading = false;
let renderedClassId = '';
let renderedCanShare = false;
let mutationBusy = false;
let savingRoute='';
const photoPreviews = new Map();
const temporaryRecords = new Map();
const aiConsent=createAiConsentStore();
const feedbackDrafts = new Map();
const emptyAssignment = { id:'', title:'등록된 수행평가가 없어요', description:'승인된 학급에 활동이 등록되면 제출할 수 있어요.', dueDate:'' };
function visibleRecords() {
  const records=(repository?.records||[]).map(record=>({...record,photo:session.role==='student'?(photoPreviews.get(record.id)||''):'',feedback:feedbackDrafts.has(record.id)?feedbackDrafts.get(record.id):record.feedback}));
  return session.role==='student'?records.concat([...temporaryRecords.values()]):records;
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
let photoLoadAbort = null;
const app = document.querySelector('#app');
const getStudentToken=async()=>{
 if(!session.user||session.role!=='student')throw Error('학생 계정으로 로그인해 주세요.');
 return session.user.getIdToken(true);
};
const photoAnalysis=createPhotoAnalysisController({
 getToken:getStudentToken,
 onChange:()=>{if(session.role==='student'&&route().page==='photo')renderPreservingFocus();},
});
let hasDraftChatContext=false;
const chat=createChatController({getToken:getStudentToken,onChange:()=>{if(['chat','assist'].includes(route().page))renderPreservingFocus();}});
const getAdminToken=async()=>{
 if(!session.user||session.role!=='admin')throw Error('관리자 계정으로 로그인해 주세요.');
 return session.user.getIdToken(true);
};
const onAdminChange=()=>{if(session.role==='admin')renderPreservingFocus();};
function denyAdminAccess(fromDirectory=false){
 adminDirectoryDenied=true;admin.reset();researchAdmin.reset();
 accountManagement.reset();
 classManagement.reset();
 if(!fromDirectory)adminDirectory.reset();
 renderPreservingFocus();
}
const admin=createAdminController({getToken:getAdminToken,onChange:onAdminChange,onAccessDenied:()=>denyAdminAccess()});
const researchAdmin=createResearchAdminController({getToken:getAdminToken,onChange:onAdminChange,onAccessDenied:()=>denyAdminAccess()});
const adminDirectory=createAdminDirectoryController({
 getToken:getAdminToken,
 onAccessDenied:()=>denyAdminAccess(true),
 onChange:state=>{
  if(session.role!=='admin')return;
  if(adminDirectoryDenied&&state.counts&&!state.loading&&!state.error){adminDirectoryDenied=false;void admin.load();}
  renderPreservingFocus();
 },
});
const accountManagement = createAccountManagementController({
 getToken: getAdminToken,
 onChange: onAdminChange,
 onAccessDenied: () => denyAdminAccess(),
 onApplied: () => {
   if(session.role==='admin'&&!adminDirectoryDenied){
     void adminDirectory.load({refresh:true});
     void admin.load();
   }
 },
});
function accountManagementAvailable(){
 return firebase.emulator || import.meta.env.VITE_ACCOUNT_MANAGEMENT_ENABLED==='true';
}
const classManagement=createClassManagementController({getToken:getAdminToken,onChange:onAdminChange,onAccessDenied:()=>denyAdminAccess(),onApplied:()=>{void adminDirectory.load({refresh:true});}});
function classManagementAvailable(){return firebase.emulator||import.meta.env.VITE_CLASS_MANAGEMENT_ENABLED==='true';}
bindClassManagement(app,classManagement);
function startAuthSession(){
 accountSession?.stop();
 const checkAccess=accountManagementAvailable();
 accountSession=checkAccess?observeAccountSession(firebase.db,acceptSession):null;
 return observeSession(firebase.auth,accountSession?.accept||acceptSession,{includeAccess:checkAccess});
}
function renderAdminUserManagement(){
 const enabled=accountManagementAvailable();
 return renderAdminDirectory(adminDirectory.state,{manage:enabled,currentUid:session.user.uid})+
   (enabled?renderAccountManagement(accountManagement.state):'')+
   (classManagementAvailable()?renderClassManagement(classManagement.state):'');
}
function renderAdminAccessDenied(){
 return `<section class="panel"><h1>운영자 권한을 확인해 주세요</h1><p class="access-note access-error" role="alert">${esc(adminDirectory.state.error||'현재 관리자 권한을 확인할 수 없어 사용자 정보를 숨겼습니다.')}</p><button class="button secondary" data-action="directory-reload" ${adminDirectory.state.loading?'disabled':''}>관리자 권한 다시 확인</button></section>`;
}
const research=createResearchController({
 getToken:getStudentToken,
 onChange:()=>{if(session.role==='student'&&['chat','assist'].includes(route().page))renderPreservingFocus();},
});
const studentStart=createStudentStartController({getIdentity:()=>({uid:session.user?.uid,role:session.role,status:session.status}),refreshSession:()=>authSession?.refresh({preserveData:true}),onApproved:()=>go('/student/home'),onChange:()=>{if(session.user&&!session.role)renderPreservingFocus();}});
const routes = { student: ['chat','home',...STUDENT_FLOW_PAGES,'records','record','sharing','settings'], teacher: ['overview','shared','submissions','feedback'] };
function availableExpressionContext(){
 return normalizeExpressionContext({
  emotions:draft.emotions,
  colorName:draft.colorName,
  statement:draft.body,
  photoDescription:photoAnalysis.confirmedDescription,
 });
}
function invalidateDraftChatContext(){
 if(!hasDraftChatContext)return;
 hasDraftChatContext=false;
 if(chat.state.continuation||chat.state.busy)chat.reset(false,{keepConsent:true});
 else chat.setExpressionContext(null);
}
function resetPhotoAnalysis(newDraft=false){
 invalidateDraftChatContext();
 photoAnalysis.clear({newDraft,notify:false});
}
function applyAiConsent(){
 const choices=aiConsent.state;
 chat.setConsent(choices.text);
 if(!choices.photo&&photoAnalysis.state.phase!=='idle')resetPhotoAnalysis();
}
function changeAiConsent(kind,checked){
 aiConsent.set(kind,checked);
 applyAiConsent();
 renderPreservingFocus();
}
function discardPhotoLoad(){
 photoLoadAbort?.abort();photoLoadAbort=null;
 if(photoBusy){photoRequest++;photoBusy=false;}
}
function finishDraft(){
 resetPhotoAnalysis(true);
 discardPhotoLoad();
 draft=newDraft();
 returningToReview=false;
 draftError='';
}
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
function syncMutationLock() {
  const locked=Boolean(mutationBusy&&savingRoute);
  const main=document.querySelector('#main-content');
  if(main){
    main.inert=locked;
    if(locked)main.setAttribute('aria-busy','true');else main.removeAttribute('aria-busy');
  }
  for(const link of app.querySelectorAll('a[href^="#/"]')){
    if(locked){link.dataset.mutationLocked='true';link.setAttribute('aria-disabled','true');link.tabIndex=-1;}
    else if(link.dataset.mutationLocked){delete link.dataset.mutationLocked;link.removeAttribute('aria-disabled');link.removeAttribute('tabindex');}
  }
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
  const classNotice=(session.role==='student'&&!repository?.classId&&!dataLoading&&!dataError?'<p class="access-note" id="class-pending-note">학급 미배정 · 개인 기록부터 시작해요. 학급·반·번호는 나중에 관리자가 배정해요. 공유와 제출은 학급 배정 후 직접 동의할 때만 가능해요.</p>':'')+(session.role==='student'&&repository?.consentEpoch>0?'<p class="access-note">담당 교사 변경 전의 기록은 새 교사에게 자동으로 공개되지 않아요. 공유·제출 관리에서 현재 교사에게 공유할지 다시 확인해 주세요. 이전 제출 사본은 그대로 보존되며 새 활동에서 따로 제출할 수 있어요.</p>':'');
  const classPicker=repository?.classes?.length?`<label class="class-selector" for="class-selector"><span>승인된 학급</span><select id="class-selector">${repository.classes.map(item=>`<option value="${esc(item.id || item.classId)}" ${(item.id || item.classId)===repository.classId?'selected':''}>${esc(item.className || item.name || item.id || item.classId)}${item.status==="inactive"?" · 이전 학급(철회 가능)":""}</option>`).join('')}</select></label>`:'';
  const {role,page,id}=route();
  const isTeacher=role==='teacher';
  const isAdmin=role==='admin';
  const consent=aiConsent.state;
  const privacyNotice=role==='student'&&page!=='settings'&&!consent.noticeRead?'<aside class="access-note privacy-notice" aria-label="개인정보 이용 안내"><p>내 기록은 기본 비공개예요. AI를 사용할 때는 텍스트와 사진 전송을 각각 선택할 수 있어요.</p><a class="text-link" href="#/student/settings">개인정보와 AI 이용 안내</a><button type="button" class="button secondary small" data-action="dismiss-consent-notice">확인</button></aside>':'';
  const nav=isAdmin?[]:isTeacher?[['overview','users','학급 현황'],['shared','share','공유한 기록'],['submissions','clipboard','수행평가 제출물'],['feedback','chat','피드백']]:[['home','home','홈'],['color','pen','마음 기록하기'],['records','book','나의 기록'],['chat','chat','마음 대화'],['settings','lock','개인정보와 AI']];
  const flow=STUDENT_FLOW_PAGES.includes(page);
  const activePage=!isTeacher && flow?'color':['record','sharing'].includes(page)?'records':page;
  app.innerHTML=`<header class="topbar"><a class="brand" href="#/${role}/${isTeacher?'overview':'home'}"><span class="brand-symbol">${flower()}</span><span>오늘의 마음색<small>나를 알아가는 작은 기록</small></span></a><div class="header-right"><span class="account-role">${isAdmin?'운영자':isTeacher?'교사':'학생'}</span><span class="account-identity">${esc(session.user.email || '')}</span><button class="button secondary small google-link-button" data-action="google-link" ${providerBusy||hasGoogleProvider(session.user)?'disabled':''}>${providerBusy?'Google 연결 중…':hasGoogleProvider(session.user)?'Google 연결됨':'Google 계정 연결'}</button><button class="button secondary small" data-action="logout" ${providerBusy?'disabled':''}>로그아웃</button></div></header><div class="app-layout"><aside class="sidebar"><div class="class-label"><span class="class-icon">${icon(isTeacher?'users':'sun')}</span><div><strong>${esc(className)}</strong><span>${isAdmin?"운영자 공간":isTeacher?"교사 공간":esc(profileName)}</span></div></div><p class="nav-label">${isTeacher?'함께 살펴보기':'나의 마음 공간'}</p><nav class="main-nav" aria-label="${isTeacher?'교사':'학생'} 메뉴">${nav.map(([path,glyph,label])=>`<a href="#/${role}/${path}" class="nav-item ${activePage===path?'active':''}" ${activePage===path?'aria-current="page"':''}>${icon(glyph)}<span>${label}</span>${activePage===path?'<span class="nav-active-dot"></span>':''}</a>`).join('')}</nav><div class="sidebar-bottom"><div class="sidebar-message">${icon('leaf')}<p>${isTeacher?'판단보다 경청으로,<br>학생의 표현을 만나요.':'어떤 마음이든 괜찮아요.<br>있는 그대로의 나를 만나요.'}</p></div><button class="help-button" data-action="guide">${icon('info')}마음색 이용 안내</button><span class="sidebar-version">마음색 · 첫 번째 이야기</span></div></aside><div class="workspace"><div class="workspace-topline"><span>${isTeacher?'선생님의 교실':'나의 작은 마음 정원'}</span><span>${formatDate(dateKey(),true)}</span></div><main id="main-content" tabindex="-1">${providerFeedback}${privacyNotice}${classNotice}${classPicker}${dataError?`<p class="access-note access-error" role="alert">${esc(dataError)}</p>`:''}${dataLoading?'<p class="access-note" role="status">승인된 기록을 불러오고 있어요.</p>':''}${role==="student"&&page==="chat"?renderChat(chat.state,{referencePanel:renderResearch(research.state)}):role==="student"&&page==="settings"?renderAiConsentSettings(consent):isAdmin?(adminDirectoryDenied?renderAdminAccessDenied():renderAdmin(session.user,admin.state,renderAdminUserManagement())+renderResearchAdmin(researchAdmin.state)):dataLoading?'<section class="panel empty-state"><h1>기록을 준비하고 있어요</h1><p class="muted">인증된 사용자와 승인된 학급 정보를 확인하고 있어요.</p></section>':isTeacher&&!repository?.classId?'<section class="panel empty-state"><h1>승인된 학급이 없어요</h1><p class="muted">관리자에게 교사 배정을 요청해 주세요. 다른 학급의 기록에는 접근할 수 없습니다.</p></section>':isTeacher?renderTeacher({page,records,students,assignment,selectedId:teacherSelected,filter:teacherFilter,query:teacherQuery}):renderStudent({page,records,draft,recordId:id,recordFilter,recordQuery,studentId:session.user.uid,studentName:profileName,assignment,canShare:Boolean(repository?.canShare),error:draftError,assistContent:page==='assist'?renderChat(chat.state,{embedded:true,availableExpressionContext:availableExpressionContext(),referencePanel:renderResearch(research.state)}):'',returnToReview:returningToReview,photoAnalysis:photoAnalysis.state,photoConsent:consent.photo})}</main><footer class="page-footer"><span>오늘의 마음색</span><p>사진과 색의 의미는 스스로 정해요. 모든 마음을 존중해요.</p><button class="footer-guide" data-action="guide">테스트 계정 전용 · 이용 안내</button></footer></div></div><dialog id="guide-dialog" aria-labelledby="guide-title"><form method="dialog"><button class="dialog-close button ghost small" aria-label="안내 닫기">${icon('close')}</button></form><span class="tiny-icon">${icon('leaf')}</span><h2 id="guide-title">내 마음의 주인은 나예요</h2><p>사진이나 색으로 감정을 단정하지 않아요. 나의 감정은 직접 선택하고 언제든 바꿀 수 있어요.</p><p>기록은 기본 비공개예요. 공유와 수행평가 제출은 각각 동의한 기록에만 적용되며, 두 항목을 모두 해제하면 현재 선택한 학급의 교사 화면에서 숨겨져요. 다른 학급의 동의는 학급을 바꿔 각각 확인해요.</p><p>감정의 종류나 긍정적인 정도로 점수를 매기지 않아요. 관찰하고 표현하며 돌아보는 과정을 함께 살펴봐요.</p><div class="principle-note"><strong>현재는 테스트 계정으로 이용해요.</strong><p>인증된 계정과 승인된 학급에 따라 접근을 제한합니다. 실제 학생 정보는 입력하지 마세요. 글·색·감정은 Firestore에 저장하며 사진 설명을 요청할 때 별도로 동의한 사진만 OpenAI로 보내요. 사진과 설명은 기록에 자동으로 저장되지 않아요. 사진 미리보기와 작성 중인 초안은 새로고침이나 로그아웃 시 사라집니다.</p></div></dialog>`;
  syncMutationLock();
  if(isAdmin&&!adminDirectoryDenied&&accountManagementAvailable()){
    syncAccountManagementDialog(accountManagement.state,{onCancel:()=>accountManagement.cancelConfirmation()});
    if(classManagementAvailable())syncClassManagementDialog(classManagement.state,{onCancel:()=>classManagement.cancelConfirmation()});
  }
  if (focusMain&&!mutationBusy) { document.querySelector('#main-content').focus({preventScroll:true}); window.scrollTo({top:0,behavior:'instant'}); }
}
function renderPreservingFocus() {
  const active=document.activeElement;
  const id=active?.id;
  const position=active?.selectionStart;
  const log=document.querySelector('#chat-messages');
  const scrollTop=log?.scrollTop||0;
  const atBottom=!log||log.scrollHeight-log.clientHeight-scrollTop<32;
  render();
  const nextLog=document.querySelector('#chat-messages');
  if(nextLog)nextLog.scrollTop=atBottom?nextLog.scrollHeight:scrollTop;
  const next=(id&&document.getElementById(id))||(id==='research-cancel'&&document.getElementById('research-search'));
  if(next) {next.focus({preventScroll:true}); if(typeof position==='number'&&typeof next.setSelectionRange==='function'&&['text','search','url','tel','password'].includes(next.type)) next.setSelectionRange(position,position);}
}
function persistenceMessage(persisted, success) { if(persisted)toast(success); }
app.addEventListener('click',async event=>{
  if(mutationBusy&&event.target.closest('a[href^="#/"]')){event.preventDefault();toast('저장 중이에요. 완료될 때까지 잠시 기다려 주세요.');return;}

  const button=event.target.closest('[data-action]');
  if(!button)return;
  const action=button.dataset.action;
  if(action==='logout'){await endSession();return;}
  if(mutationBusy){event.preventDefault();toast('저장 중이에요. 완료될 때까지 잠시 기다려 주세요.');return;}
  if(action==='google-login'){await submitGoogleLogin();return;}
  if(action==='google-link'){await connectGoogleAccount();return;}
  if(action==='student-start'){if(!providerBusy)await studentStart.start();return;}
  if(action==='refresh-role'){if(session.status!=='restoring'&&!studentStart.state.busy)await authSession?.refresh();return;}
  if(session.role==='admin'){
    if(accountManagementAvailable()&&!adminDirectoryDenied){
      const operations={
        'account-open-confirm':()=>accountManagement.openConfirmation(),
        'account-cancel-confirm':()=>accountManagement.cancelConfirmation(),
        'account-apply':()=>accountManagement.apply(),
        'account-retry-apply':()=>accountManagement.retryApply(),
        'account-recover':()=>accountManagement.recover(button.dataset.operationId),
        'account-history-reload':()=>accountManagement.loadHistory(),
        'account-history-next':()=>accountManagement.loadHistory({next:true}),
        'account-clear-target':()=>accountManagement.clearTarget(),
      };
      if(action==='account-management-open'){
        const user=adminDirectory.state.users.find(item=>item.uid===button.dataset.uid&&item.uid!==session.user.uid);
        if(user){
          accountManagement.selectTarget(user);
          document.getElementById('account-change-type')?.focus();
        }
        return;
      }
      if(Object.hasOwn(operations,action)){await operations[action]();return;}
    }
    if(action==='directory-reload'&&!adminDirectory.state.loading)await adminDirectory.load({refresh:true});
    if(action==='directory-prev'&&!adminDirectory.state.loading)await adminDirectory.load({page:adminDirectory.state.page-1});
    if(action==='directory-next'&&!adminDirectory.state.loading)await adminDirectory.load({page:adminDirectory.state.page+1});
    if(action==='directory-approval'){
      const user=adminDirectory.state.users.find(item=>item.uid===button.dataset.uid&&item.approvalEligible);
      if(user){await admin.openTarget(user.uid);const target=document.querySelector('#approval-form')||document.querySelector('#admin-approval-section');target?.scrollIntoView({block:'start',behavior:'instant'});target?.querySelector('select,button')?.focus({preventScroll:true});}
    }
    if(action==='research-admin-load')await researchAdmin.load();
    if(action==='research-admin-choose')researchAdmin.choose(button.dataset.id);
    if(action==='research-admin-new')researchAdmin.choose('');
    if(action==='research-admin-refresh')await researchAdmin.refresh(button.dataset.id,Number(button.dataset.version));
    if(action==='research-admin-withdraw')await researchAdmin.withdraw(button.dataset.id,Number(button.dataset.version));
    if(action==='admin-reload')await admin.load();
    if(action==='admin-next')await admin.load(true);
    if(action==='admin-select')admin.select(button.dataset.uid);
    if(action==='admin-verify')await admin.verify(button.dataset.uid);
  }
  if(!session.user || !session.role || mutationBusy)return;
  if(action==='research-toggle'&&session.role==='student'&&['chat','assist'].includes(route().page)){research.toggle();return;}
   if(action==='research-cancel'&&session.role==='student'&&['chat','assist'].includes(route().page)){research.cancel();return;}
  if(action==='dismiss-consent-notice'&&session.role==='student'){aiConsent.markNoticeRead();renderPreservingFocus();return;}
  if(action==='finish-without-record'&&session.role==='student'&&route().page==='review'){finishDraft();chat.reset(false,{keepConsent:true});go('/student/home');return;}
  if(session.role==='student'&&route().page==='photo'){
    if(action==='analyze-photo'){
      if(!photoBusy&&aiConsent.state.photo){photoAnalysis.setConsent(true);await photoAnalysis.analyze(draft.photo);}
      return;
    }
    if(action==='confirm-photo-description'){photoAnalysis.confirm();return;}
    if(action==='edit-photo-description'){invalidateDraftChatContext();photoAnalysis.edit();return;}
    if(action==='clear-photo-description'){invalidateDraftChatContext();photoAnalysis.clear();return;}
    if(action==='skip-photo-analysis'){
      discardPhotoLoad();resetPhotoAnalysis();advanceStudent('write');
      return;
    }
  }
  if(action==='chat-reset'){research.reset({keepConsent:true});hasDraftChatContext=false;chat.reset(false,{keepConsent:true});return;}
  if(action==='chat-end'){research.reset({keepConsent:true});hasDraftChatContext=false;chat.reset(true,{keepConsent:true});return;}
  if(action==='chat-cancel'){chat.cancel();return;}
  const restoreSelectionFocus=()=>{const next=Array.from(app.querySelectorAll('[data-action]')).find(node=>node.dataset.action===action&&node.dataset.color===button.dataset.color&&node.dataset.emotion===button.dataset.emotion&&node.dataset.id===button.dataset.id);next?.focus({preventScroll:true});};
  if(action==='start') {finishDraft();chat.reset(false,{keepConsent:true});go('/student/color');}
  if(action==='view-record')go(`/student/record/${button.dataset.id}`);
  if(action==='delete-record'){
    const record=visibleRecords().find(item=>item.id===button.dataset.id&&item.studentId===session.user.uid&&!item.temporary);
    if(!record)return toast('삭제할 개인 기록을 찾을 수 없어요.');
    if(record.shared||record.submitted)return toast('모든 공유와 제출을 먼저 철회해 주세요.');
    document.querySelector('#record-delete-dialog')?.showModal();return;
  }
  if(action==='cancel-record-delete'){document.querySelector('#record-delete-dialog')?.close();return;}
  if(action==='edit-record') {const record=visibleRecords().find(r=>r.id===button.dataset.id&&r.studentId===session.user.uid);if(record){resetPhotoAnalysis(true);draft=structuredClone(record);returningToReview=true;draftError='';go('/student/write');}}
  if(action==='select-color') {invalidateDraftChatContext();draft.color=button.dataset.color;draft.colorName=button.dataset.name;render();restoreSelectionFocus();}
  if(action==='toggle-emotion') {invalidateDraftChatContext();const label=button.dataset.emotion; if(draft.emotions.includes(label))draft.emotions=draft.emotions.filter(x=>x!==label);else if(draft.emotions.length<7)draft.emotions.push(label);else toast('감정은 최대 7개까지 담을 수 있어요.');render();restoreSelectionFocus();}
  if(action==='add-emotion') {const input=document.querySelector('#custom-emotion');const label=input.value.trim();if(!label)return toast('내 마음을 표현하는 말을 적어 주세요.');if(!draft.emotions.includes(label)&&draft.emotions.length<7){invalidateDraftChatContext();draft.emotions.push(label);}else if(draft.emotions.length>=7)return toast('감정은 최대 7개까지 담을 수 있어요.');render();document.querySelector('#custom-emotion')?.focus();}
  if(action==='clear-color'){invalidateDraftChatContext();draft.color='';draft.colorName='';render();}
  if(action==='next-color')advanceStudent('emotion');
  if(action==='next-emotion')advanceStudent('photo');
  if(action==='next-photo'){discardPhotoLoad();if(!photoAnalysis.confirmedDescription)resetPhotoAnalysis();advanceStudent('write');}
  if(action==='skip-assist'){returningToReview=false;draftError='';go('/student/review');}
  if(action==='review-edit'&&STUDENT_FLOW_PAGES.includes(button.dataset.page)){returningToReview=true;draftError='';go('/student/'+button.dataset.page);}
  if(action==='remove-photo') {resetPhotoAnalysis();discardPhotoLoad();photoRequest++;photoBusy=false;draft.photo='';draft.photoName='';render();}
  if(action==='select-record') {teacherSelected=button.dataset.id;render();restoreSelectionFocus();}
  if(action==='guide')document.querySelector('#guide-dialog').showModal();



});
app.addEventListener('input',event=>{
  const target=event.target;
  if(session.role==='admin'&&target.id==='admin-directory-search'){adminDirectory.setQuery(target.value);return;}
  if(target.id==='chat-input'){chat.setDraft(target.value);document.querySelector('#chat-count').textContent=target.value.length;}
  if(target.id==='photo-description'){photoAnalysis.setDescription(target.value);return;}
  if(target.id==='journal-title')draft.title=target.value;
  if(target.id==='journal-body') {if(draft.body!==target.value)invalidateDraftChatContext();draft.body=target.value;document.querySelector('#body-count').textContent=target.value.length;}
  if(target.id==='teacher-search') {teacherQuery=target.value;renderPreservingFocus();}
  if(target.id==='record-search') {recordQuery=target.value;renderPreservingFocus();}
  if(target.id==='teacher-feedback')feedbackDrafts.set(target.closest('form').dataset.id,target.value);
});
app.addEventListener('change',async event=>{
  const target=event.target;
  if(session.role==='admin'){
    if(accountManagementAvailable()&&!adminDirectoryDenied){
      if(target.id==='account-change-type'){accountManagement.setChangeType(target.value);return;}
      if(target.id==='account-next-role'){accountManagement.setRole(target.value);return;}
      if(target.id==='account-next-disabled'){accountManagement.setDisabled(target.value==='disabled');return;}
      if(target.id==='account-change-reason'){accountManagement.setReason(target.value);return;}
    }
    const field={'admin-directory-role':'role','admin-directory-status':'status','admin-directory-sort':'sort','admin-directory-direction':'direction','admin-directory-page-size':'pageSize'}[target.id];
    if(field){await adminDirectory.updateFilters({[field]:field==='pageSize'?Number(target.value):target.value});return;}
  }
  if(session.role==='student'&&route().page==='photo'&&target.id==='photo-analysis-consent'){
    changeAiConsent('photo',target.checked);
    if(aiConsent.state.photo)document.querySelector('[data-action="analyze-photo"]')?.focus({preventScroll:true});
    return;
  }
  if(session.role==='student'&&route().page==='assist'&&target.hasAttribute('data-expression-context')){
    const field=target.dataset.expressionContext,available=availableExpressionContext();
    if(!Object.hasOwn(available||{},field))return;
    const next={...chat.state.expressionContext};
    if(target.checked)next[field]=available[field];else delete next[field];
    hasDraftChatContext=Object.keys(next).length>0;
    chat.setExpressionContext(next);
    return;
  }
  if(session.role==='student'&&['chat','assist'].includes(route().page)){
    if(target.id==='research-topic'){research.setTopic(target.value);return;}
    if(target.id==='research-consent'){research.setConsent(target.checked);return;}
  }
  if(target.id==='approval-role'&&session.role==='admin'){admin.setRole(target.value);return;}
  if(target.id==='approval-confirm'&&session.role==='admin'){admin.confirm(target.checked);return;}
  if(session.role==='student'&&target.id==='chat-consent'){
    changeAiConsent('text',target.checked);
    if(aiConsent.state.text)document.querySelector('#chat-input')?.focus({preventScroll:true});
    return;
  }
  if(session.role==='student'&&route().page==='settings'&&target.dataset.aiConsent){changeAiConsent(target.dataset.aiConsent,target.checked);return;}
  if(target.id==='class-selector'){if(mutationBusy){target.value=repository.classId;return;}resetPhotoAnalysis(true);chat.reset(false,{keepConsent:true});draft=newDraft();photoPreviews.clear();photoRequest++;photoBusy=false;feedbackDrafts.clear();teacherSelected='';dataError='';try{await repository.selectClass(target.value);render();}catch{dataError='승인된 학급을 불러올 수 없어요.';render();}return;}
  if(target.id==='custom-color') {invalidateDraftChatContext();draft.color=target.value.toUpperCase();draft.colorName='내가 만든 색';render();}
  if(target.id==='teacher-filter') {teacherFilter=target.value;render();}
  if(target.id==='record-filter') {recordFilter=target.value;render();}
  if(target.id==='photo-file'||target.id==='camera-file') {const file=target.files?.[0];target.value='';if(file)loadPhoto(file);}
});
app.addEventListener('keydown',event=>{
  const input=event.target;
  if(input.id!=='chat-input'||event.key!=='Enter'||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.isComposing||event.keyCode===229)return;
  event.preventDefault();
  if(event.repeat)return;
  if(!input.readOnly&&!input.disabled&&!chat.state.busy)input.form.requestSubmit();
});
window.addEventListener('storage',event=>{
  if(session.role==='student'&&aiConsent.ownsStorageKey(event.key)){applyAiConsent();renderPreservingFocus();}
});
app.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id==='account-change-preview-form'){
    event.preventDefault();
    if(session.role==='admin'&&!adminDirectoryDenied&&accountManagementAvailable())await accountManagement.preview();
    return;
  }
  if(form.id==='admin-directory-search-form'){event.preventDefault();if(session.role==='admin'&&!adminDirectory.state.loading)await adminDirectory.load({page:1});return;}
  if(form.id==='research-search-form'){
    event.preventDefault();
    if(session.role==='student'&&['chat','assist'].includes(route().page)){
      const pending=research.search();
      if(research.state.busy)document.querySelector('#research-cancel')?.focus({preventScroll:true});
      await pending;
    }
    return;
  }
  if(form.id==='research-admin-form'){
    event.preventDefault();
    if(session.role==='admin')await researchAdmin.submit(new FormData(form));
    return;
  }
  if(form.id==='chat-form'){
    event.preventDefault();if(session.role!=='student')return;
    chat.setConsent(aiConsent.state.text);
    const pending=chat.send();
    document.querySelector('#chat-input')?.focus({preventScroll:true});
    await pending;
    if(chat.state.ended){research.reset({keepConsent:true,notify:true});hasDraftChatContext=false;}
    return;
  }
  if(form.id==='approval-form'){event.preventDefault();if(session.role==='admin'){await admin.approve();if(session.role==='admin'&&!admin.state.error)await adminDirectory.load({refresh:true});}return;}
  if(form.id==='login-form'){event.preventDefault();await submitLogin(form);return;}
  if(form.id==='journal-form'){
    event.preventDefault();if(!session.user||session.role!=='student')return;
    advanceStudent('assist');return;
  }
  if(!['journal-save-form','sharing-form','feedback-form','record-delete-form'].includes(form.id))return;
  event.preventDefault();
  if(!session.user || !repository || mutationBusy)return;
  const version=sessionVersion;
  mutationBusy=true;
  const savedEditor=['journal-save-form','record-delete-form'].includes(form.id)?document.querySelector('#main-content'):null;
  if(form.id==='record-delete-form')form.closest('dialog')?.close();
  if(savedEditor){savingRoute=location.hash;syncMutationLock();}
  const submitButton=form.querySelector('button[type=submit]');if(submitButton)submitButton.disabled=true;
  try {
    if(form.id==='journal-save-form') {
      const validation=validateDraft(draft);
      if(validation){draftError=validation;renderPreservingFocus();return;}
      const savedDraft=structuredClone(draft);
      if(!hasPersistentContent(savedDraft)){
        if(savedDraft.id&&!savedDraft.temporary)return;
        const id=savedDraft.id||crypto.randomUUID();
        temporaryRecords.set(id,{...savedDraft,id,studentId:session.user.uid,temporary:true,shared:false,submitted:false,feedback:''});
        finishDraft();
        go('/student/record/'+id);
        toast('이 탭에서만 사진을 볼 수 있어요.');
        return;
      }
      const result=await repository.save({...savedDraft,id:savedDraft.temporary?'':savedDraft.id});
      if(version!==sessionVersion)return;
      if(savedDraft.temporary)temporaryRecords.delete(savedDraft.id);
      if(savedDraft.photo)photoPreviews.set(result.record.id,savedDraft.photo);else photoPreviews.delete(result.record.id);
      finishDraft();
      go('/student/record/'+result.record.id);
      persistenceMessage(result.persisted,'나만 볼 수 있는 기록으로 저장했어요.');
    }
    if(form.id==='sharing-form') {
      const current=repository.records.find(r=>r.id===form.dataset.id&&r.studentId===session.user.uid);
      if(!current)throw new Error('기록을 찾을 수 없어요.');
      const result=await repository.setVisibility(current.id,{shared:form.elements.shared.checked,submitted:form.elements.submitted.checked});
      if(version!==sessionVersion)return;render();persistenceMessage(result.persisted,'공유 범위를 저장했어요.');
    }
    if(form.id==='record-delete-form'){
      const recordId=form.dataset.id;
      const current=repository.records.find(record=>record.id===recordId&&record.studentId===session.user.uid);
      if(!current)throw new Error('삭제할 개인 기록을 찾을 수 없어요.');
      if(current.shared||current.submitted)throw new Error('모든 공유와 제출을 먼저 철회해 주세요.');
      await deletePrivateRecord({recordId,getToken:getStudentToken});
      if(version!==sessionVersion)return;
      await repository.refresh();
      if(version!==sessionVersion)return;
      photoPreviews.delete(recordId);temporaryRecords.delete(recordId);feedbackDrafts.delete(recordId);
      if(draft.id===recordId)finishDraft();
      savingRoute='';go('/student/records');toast('개인 기록을 삭제했어요. 삭제한 기록은 복구할 수 없어요.');
    }
    if(form.id==='feedback-form') {
      const persisted=await repository.feedback(form.dataset.id,form.elements.feedback.value);
      if(version!==sessionVersion)return;feedbackDrafts.delete(form.dataset.id);render();persistenceMessage(persisted,'학생에게 피드백을 전했어요.');
    }
  }catch(error){if(version===sessionVersion){draftError=dataErrorMessage(error);toast(draftError);renderPreservingFocus();}}finally{
    // A previous account's late response must not release the current mutation.
    if(version===sessionVersion){savingRoute='';mutationBusy=false;syncMutationLock();if(submitButton?.isConnected)submitButton.disabled=false;}
  }
});
async function loadPhoto(file){
 discardPhotoLoad();
 resetPhotoAnalysis();
 const cancellation=new AbortController();photoLoadAbort=cancellation;
 const targetDraft=draft,request=++photoRequest;photoBusy=true;toast('사진을 준비하고 있어요.');
 try{const photo=await readPhoto(file,{signal:cancellation.signal});if(draft===targetDraft&&request===photoRequest){Object.assign(draft,photo);render();toast('사진을 담았어요.');}}
 catch(error){if(draft===targetDraft&&request===photoRequest)toast(error.message);}
 finally{if(request===photoRequest){photoBusy=false;photoLoadAbort=null;}}
}
function advanceStudent(page){draftError='';if(returningToReview){returningToReview=false;go('/student/review');}else go('/student/'+page);}

document.querySelector('.skip-link').addEventListener('click',event=>{event.preventDefault();document.querySelector('#main-content').focus();});
window.addEventListener('hashchange',()=>{if(mutationBusy&&savingRoute&&location.hash!==savingRoute){history.replaceState(null,'',savingRoute);toast('저장 중에는 현재 화면에서 기다려 주세요.');return;}const page=route().page;if(page!=='photo'){discardPhotoLoad();photoAnalysis.cancel({notify:false});}if(page!=='assist')invalidateDraftChatContext();research.reset({keepConsent:true});if(!['chat','assist'].includes(page))chat.cancel();render(true);});

if(!location.hash)history.replaceState(null,'','#/student/home');
render();

function dataErrorMessage(error) {
  if(error?.code?.includes('permission-denied'))return '이 기록이나 학급에 접근할 권한이 없어요. 관리자에게 배정을 확인해 주세요.';
  if(error?.code?.includes('unavailable') || error?.code?.includes('network'))return '서버에 연결할 수 없어요. 연결을 확인한 뒤 다시 시도해 주세요.';
  if(error?.code?.includes('failed-precondition'))return '데이터 설정이나 색인을 확인해 주세요. 관리자에게 문의해 주세요.';
  return error?.code ? '요청을 완료하지 못했어요. 연결과 접근 권한을 확인해 주세요.' : error?.message || '요청을 완료하지 못했어요.';
}

function clearSessionData() {
  discardPhotoLoad();
  adminDirectoryDenied=false;
  adminDirectory.reset();
  accountManagement.reset();
  classManagement.reset();
  studentStart.reset();
  admin.reset();
  research.reset();
  researchAdmin.reset();
  resetPhotoAnalysis(true);
  chat.reset();
  aiConsent.bind(null);
  temporaryRecords.clear();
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
  if(next.user&&next.role==='student')chat.setConsent(aiConsent.bind(next.user.uid).text);
  loginBusy=false;loginError=next.error || '';
  if(!next.user || !next.role) {render();return;}
  if(next.role==='admin') {history.replaceState(null,'','#/admin');render();void admin.load();void adminDirectory.load();if(classManagementAvailable())void classManagement.loadList();return;}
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
  try {await login(firebase.auth,email,password);if(!authSession)authSession=startAuthSession();}
  catch(error){loginBusy=false;loginError=authErrorMessage(error);render();document.querySelector('#login-email')?.focus();}
}
async function submitGoogleLogin() {
  if(firebase.status!=='ready'||loginBusy||studentStart.state.busy)return;
  loginBusy=true;loginError='';render();
  try {await loginWithGoogle(firebase.auth);if(!authSession)authSession=startAuthSession();}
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
  accountSession?.stop();accountSession=null;
  ++sessionVersion;clearSessionData();
  session={user:null,role:null,status:'ready'};loginError='';render();
  try {await logout(firebase.auth);history.replaceState(null,'','#/login');window.location.reload();}
  catch {loginError='로그아웃을 완료하지 못했어요. 다시 시도하거나 이 탭을 닫아 주세요.';render();}
}
try {
  firebase=await initializeFirebase();
  if(firebase.status==='ready')authSession=startAuthSession();
  else render();
} catch { firebase={status:'error'};render(); }
window.addEventListener('offline',()=>{if(session.role==='teacher'){dataError='서버 연결이 끊겨 기록을 숨겼어요. 연결이 복원되면 권한을 다시 확인해요.';repository?.suspend();render();}});
window.addEventListener('online',()=>{if(session.role==='teacher'&&repository){dataError='';repository.refresh().catch(error=>{dataError=dataErrorMessage(error);render();});}});
