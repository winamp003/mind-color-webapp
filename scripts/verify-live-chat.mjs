/** Real browser verification. Never logs credentials, prompts, responses, or raw errors. */
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {chromium} from '@playwright/test';

export const LIVE_MESSAGES=Object.freeze([
 "가상 활동 '종이별 접기'를 마쳐 뿌듯했어요. 이 활동 이야기를 이어가고 싶어요.",
 '내가 앞서 말한 활동명을 그대로 넣어, 그 활동을 마친 느낌을 질문 하나로 물어봐 주세요.',
]);
const integer=value=>Number.isSafeInteger(value)&&value>=0?value:null;
const model=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(value)&&!value.startsWith('sk-')?value:null;
const codes=new Set(['AUTH_REQUIRED','FORBIDDEN','INVALID_REQUEST','INVALID_SESSION','CONSENT_REQUIRED','NOT_CONFIGURED','SESSION_LIMIT','REQUEST_TOO_LARGE','QUOTA_EXCEEDED','AI_RATE_LIMIT','AI_TIMEOUT','INVALID_AI_OUTPUT','AI_UNAVAILABLE','SERVER_UNAVAILABLE']);
const providerCodes=new Set(['invalid_api_key','model_not_found','insufficient_quota','rate_limit_exceeded','unsupported_parameter','unsupported_value','invalid_request_error','context_length_exceeded','permission_denied','model_not_available','billing_hard_limit_reached','organization_deactivated','account_deactivated','unclassified_provider_error']);
const firebaseCodes=new Set(['app/invalid-credential','app/invalid-app-options','app/network-error','auth/invalid-credential','auth/insufficient-permission','auth/internal-error','auth/project-not-found','auth/configuration-not-found','auth/argument-error','auth/invalid-argument','auth/invalid-id-token','auth/id-token-expired','auth/id-token-revoked','auth/user-disabled','auth/user-not-found']);
const authDiagnostic=value=>value&&['bearer-header','admin-initialization','token-verification'].includes(value.stage)?{stage:value.stage,firebaseCode:firebaseCodes.has(value.firebaseCode)?value.firebaseCode:null,projectMatchesToken:typeof value.projectMatchesToken==='boolean'?value.projectMatchesToken:null}:null;
export function summarizeResponse(httpStatus,body){
 const api=body?.api;
 return {
  httpStatus:integer(httpStatus),success:httpStatus===200&&typeof body?.question==='string'&&typeof body?.continuation==='string',
  appErrorCode:codes.has(body?.error?.code)?body.error.code:null,
  authDiagnostic:authDiagnostic(body?.error?.authDiagnostic),
  turns:integer(body?.turns),remaining:integer(body?.remaining),
  api:api&&api.provider==='openai'?{
   provider:'openai',requestedModel:model(api.requestedModel),model:model(api.model),httpStatus:integer(api.httpStatus),
   errorCode:providerCodes.has(api.errorCode)?api.errorCode:null,
   usage:{inputTokens:integer(api.usage?.inputTokens),outputTokens:integer(api.usage?.outputTokens),totalTokens:integer(api.usage?.totalTokens)},
   contextMessageCount:integer(api.contextMessageCount),priorTurnCount:integer(api.priorTurnCount),
  }:null,
 };
}
export function isAllowedTarget(value){try{const u=new URL(value);return !u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/'&&(u.origin==='https://mindcolorwebapp.netlify.app'||u.origin==='http://localhost:8888');}catch{return false;}}
export function isExpectedStudentRequest(request,uid,turn){
 try{
  const body=request.postDataJSON(),bearer=request.headers().authorization?.match(/^Bearer ([A-Za-z0-9._-]+)$/);
  if(!bearer||!body||body.message!==LIVE_MESSAGES[turn]||body.consent!==true||Object.keys(body).some(k=>!['message','consent','continuation'].includes(k)))return false;
  const claims=JSON.parse(Buffer.from(bearer[1].split('.')[1],'base64url').toString('utf8'));
  return claims.sub===uid&&claims.role==='student'&&claims.aud==='mind-color-webapp'&&(turn===0?!body.continuation:typeof body.continuation==='string'&&Boolean(body.continuation));
 }catch{return false;}
}
function browserFailure(error){
 const message=String(error?.message||'');
 return /has been closed|Target.*closed|Browser.*closed/i.test(message)?'BROWSER_CLOSED':error?.name==='TimeoutError'?'BROWSER_TIMEOUT':/ERR_HTTP_RESPONSE_CODE_FAILURE|ERR_INVALID_AUTH_CREDENTIALS/.test(message)?'SITE_ACCESS_BLOCKED':/ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_|ERR_TIMED_OUT/.test(message)?'NETWORK_UNAVAILABLE':'BROWSER_OPERATION_NOT_COMPLETED';
}
export async function runLiveChat(args=process.argv.slice(2)){
 const options={};for(let i=0;i<args.length;i++){const key=args[i];if(key==='--confirm-live')options.live=true;else if(['--url','--student-uid'].includes(key)&&args[i+1]&&!args[i+1].startsWith('--'))options[key]=args[++i];else return {status:'NOT_EXECUTED',reason:'INVALID_ARGUMENTS'};}
 const url=options['--url']||'https://mindcolorwebapp.netlify.app/',uid=options['--student-uid'];
 if(!options.live||!isAllowedTarget(url)||typeof uid!=='string'||!uid.trim()||uid.length>128)return {status:'NOT_EXECUTED',reason:'EXPLICIT_LIVE_FLAG_AND_APPROVED_TEST_UID_REQUIRED'};
 if(['DEBUG','PWDEBUG','NODE_DEBUG'].some(name=>process.env[name]?.trim()))return {status:'NOT_EXECUTED',reason:'DISABLE_DEBUG_LOGGING_FIRST'};
 const result={status:'INCOMPLETE',requestedModel:'gpt-6-luna',chatEndpointAttempted:false,actualApiAttempted:false,unauthenticated:{verified:false},turns:[],contextTransmissionVerified:false,contextReferenceObserved:false,serverLogInspection:'UNVERIFIED',toolInitiatedStudentRecordWrites:false,studentRecordAccessObservation:'UNVERIFIED'};
 let browser,allowedTurn=0,rejectedUnexpectedRequest=false,stage='launch';
 try{
  browser=await chromium.launch({channel:'chrome',headless:false});
  const context=await browser.newContext({serviceWorkers:'block'});let page=await context.newPage();
  await context.route('**/.netlify/functions/chat',async route=>{
   if(route.request().url()!==new URL('/.netlify/functions/chat',url).href){await route.abort();return;}
   // The unauthenticated probe is a fixed synthetic body and has no Bearer token.
   const r=route.request();let body;try{body=r.postDataJSON();}catch{rejectedUnexpectedRequest=true;await route.abort();return;}
   if(!r.headers().authorization&&body?.message==='가상 비로그인 차단 검사'&&body?.consent===true){await route.continue();return;}
   if(allowedTurn>1||!isExpectedStudentRequest(r,uid,allowedTurn)){rejectedUnexpectedRequest=true;await route.abort();return;}
   result.chatEndpointAttempted=true;if(result.actualApiAttempted!==true)result.actualApiAttempted=null;await route.continue();
  });
  process.stdout.write(JSON.stringify({stage:'WAITING_FOR_PRIVATE_BROWSER_LOGIN',instruction:'Use the opened Chrome window to access the site and sign in with the approved student test account. Do not enter secrets in chat.'})+'\n');
  stage='navigate';
  try{await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});}
  catch(error){result.initialNavigationIssue=browserFailure(error);process.stdout.write(JSON.stringify({stage:'MANUAL_SITE_ACCESS_REQUIRED',reason:result.initialNavigationIssue})+'\n');}
  stage='student-login';const deadline=Date.now()+600000;let studentPage=null,lastLoginState='';
  while(Date.now()<deadline&&!studentPage){
   if(!browser.isConnected())throw Error('Browser closed');
   const states=[];
   for(const candidate of context.pages()){
    try{
     const address=new URL(candidate.url());
     if(address.origin!==new URL(url).origin){states.push(address.hostname==='app.netlify.com'?'NETLIFY_ACCESS':address.hostname==='accounts.google.com'?'GOOGLE_AUTH':'OTHER_TAB');continue;}
     if(await candidate.locator('a[href="#/student/chat"]').count()){studentPage=candidate;states.push('STUDENT_SCREEN_READY');break;}
     const appExists=await candidate.locator('#app').count()>0;
     const state=await candidate.locator('[data-action="student-start"]').count()?'STUDENT_APPROVAL_REQUIRED':await candidate.locator('.account-role').count()?'OTHER_APP_ROLE':await candidate.locator('#login-form').count()?'APP_SIGN_IN':appExists?'APP_LOADING_OR_CONFIGURATION':'SITE_ACCESS_PAGE';
     states.push(state);
    }catch{states.push('TAB_NAVIGATING');}
   }
   const loginState=[...new Set(states)].sort().join(',');
   if(loginState!==lastLoginState){lastLoginState=loginState;result.lastLoginState=loginState;process.stdout.write(JSON.stringify({stage:'LOGIN_SCREEN_STATUS',states:[...new Set(states)].sort()})+'\n');}
   if(!studentPage)await new Promise(resolve=>setTimeout(resolve,750));
  }
  if(!studentPage)throw Object.assign(Error(),{name:'TimeoutError'});
  page=studentPage;stage='unauthenticated-probe';
  const unauth=await page.evaluate(async()=>{try{const r=await fetch('/.netlify/functions/chat',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({message:'가상 비로그인 차단 검사',consent:true})});const b=await r.json().catch(()=>null);return {httpStatus:r.status,appErrorCode:b?.error?.code==='AUTH_REQUIRED'?'AUTH_REQUIRED':null,apiMetadataPresent:Boolean(b?.api)};}catch{return {httpStatus:null,appErrorCode:null,apiMetadataPresent:false};}});
  result.unauthenticated={...unauth,verified:unauth.httpStatus===401&&unauth.appErrorCode==='AUTH_REQUIRED'&&!unauth.apiMetadataPresent};
  if(!result.unauthenticated.verified){result.reason='APPLICATION_AUTH_BLOCK_NOT_VERIFIED';return result;}
  stage='chat-navigation';await page.evaluate(()=>{location.hash='#/student/chat';});
  await page.locator('[data-action="chat-reset"]').click();
  await page.locator('#chat-consent').check();
  for(let i=0;i<2;i++){
   stage='turn-'+String(i+1);allowedTurn=i;await page.locator('#chat-input').fill(LIVE_MESSAGES[i]);
   const responsePromise=page.waitForResponse(r=>r.url()===new URL('/.netlify/functions/chat',url).href&&r.request().method()==='POST',{timeout:45000});
   await page.locator('#chat-form button[type="submit"]').click();
   const response=await responsePromise,body=await response.json().catch(()=>null),summary=summarizeResponse(response.status(),body);
   result.turns.push(summary);if(summary.api)result.actualApiAttempted=true;
   if(!summary.success){result.reason='ACTUAL_CHAT_REQUEST_FAILED';break;}
   if(!summary.api){result.reason='DEPLOYED_FUNCTION_LACKS_USAGE_METADATA';break;}
   if(summary.api.requestedModel!=='gpt-6-luna'){result.reason='UNEXPECTED_MODEL_CONFIGURATION';break;}
   if(summary.api.model&&!/^gpt-6-luna(?:$|-)/.test(summary.api.model)){result.reason='UNEXPECTED_RESPONSE_MODEL';break;}
   if(i===1){result.contextTransmissionVerified=summary.turns===2&&summary.api.contextMessageCount===3&&summary.api.priorTurnCount===1;result.contextReferenceObserved=typeof body.question==='string'&&body.question.includes('종이별');}
   await page.locator('#chat-form button[type="submit"]').waitFor({state:'visible'});
   await page.waitForFunction(()=>!document.querySelector('#chat-form button[type="submit"]')?.disabled);
  }
  const hasUsage=result.turns.length===2&&result.turns.every(t=>t.api?.model&&t.api.httpStatus===200&&Object.values(t.api.usage).every(v=>v!==null));
  if(result.turns.length===2&&result.turns.every(t=>t.success)&&result.contextTransmissionVerified&&result.contextReferenceObserved&&hasUsage&&!rejectedUnexpectedRequest){result.status='API_AND_MULTITURN_VERIFIED';delete result.reason;}
  else result.reason ||= 'LIVE_VERIFICATION_INCOMPLETE';
 }catch(error){result.reason=rejectedUnexpectedRequest?'TEST_UID_OR_REQUEST_MISMATCH':'BROWSER_LOGIN_OR_REQUEST_NOT_COMPLETED';result.failureStage=stage;result.failureKind=browserFailure(error);}
 finally{await browser?.close();}
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await runLiveChat();fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/live-ai-summary.json',JSON.stringify(result,null,2));process.stdout.write(JSON.stringify(result,null,2)+'\n');process.exitCode=result.status==='API_AND_MULTITURN_VERIFIED'?0:2;
}