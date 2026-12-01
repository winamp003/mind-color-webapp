import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {AGENT_POLICY} from './agent-policy.mjs';
export class ChatError extends Error {constructor(status,code){super(code);this.status=status;this.code=code;}}
const TTL=30*60*1000,MAX_TURNS=8,MAX_BODY=32768;
const keyFor=secret=>createHash('sha256').update('mind-color-chat:v1\0').update(secret).digest();
export function sealSession(state,uid,secret){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyFor(secret),iv);cipher.setAAD(Buffer.from(`mind-color-chat:v1:${uid}`));
 const bytes=Buffer.concat([cipher.update(JSON.stringify(state),'utf8'),cipher.final()]);
 return ['v1',iv.toString('base64url'),bytes.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
}
export function openSession(token,uid,secret,now=Date.now()){
 try{
  if(typeof token!=='string'||token.length>30000)throw Error();
  const parts=token.split('.');if(parts.length!==4||parts[0]!=='v1'||parts.slice(1).some(v=>!v||!/^[A-Za-z0-9_-]+$/.test(v)))throw Error();
  const iv=Buffer.from(parts[1],'base64url'),tag=Buffer.from(parts[3],'base64url');if(iv.length!==12||tag.length!==16)throw Error();
  const decipher=createDecipheriv('aes-256-gcm',keyFor(secret),iv);decipher.setAAD(Buffer.from(`mind-color-chat:v1:${uid}`));decipher.setAuthTag(tag);
  const state=JSON.parse(Buffer.concat([decipher.update(Buffer.from(parts[2],'base64url')),decipher.final()]).toString('utf8'));
  if(state.v!==1||state.uid!==uid||!Number.isInteger(state.startedAt)||!Number.isInteger(state.expiresAt)||state.startedAt>now+60000||state.expiresAt>state.startedAt+TTL||state.expiresAt<=now||!Array.isArray(state.messages)||state.messages.length%2||state.messages.length>MAX_TURNS*2)throw Error();
  state.messages.forEach((turn,i)=>{if(turn.role!==(i%2?'assistant':'user')||typeof turn.content!=='string'||!turn.content.trim()||turn.content.length>(i%2?180:600))throw Error();});
  if(state.expressionContext!==undefined)readExpressionContext(state.expressionContext);
  return state;
 }catch{throw new ChatError(400,'INVALID_SESSION');}
}
export function minimizeText(value){
 const text=value.normalize('NFC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
 .replace(/sk-[A-Za-z0-9_-]{12,}/g,'[비밀키 가림]')
 .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[이메일 가림]')
 .replace(/(?:\+82[- .]?)?0?1[016789][- .]?\d{3,4}[- .]?\d{4}/g,'[전화번호 가림]')
 .replace(/\b\d{6}[- ]?[1-4]\d{6}\b/g,'[식별번호 가림]')
 .replace(/https?:\/\/\S+/gi,'[링크 가림]')
 .replace(/(?:제|내)\s*이름은\s*[가-힣]{2,5}/g,'이름은 [이름 가림]')
 .replace(/[가-힣A-Za-z]{2,20}(?:초등학교|중학교|고등학교|대학교)/g,'[학교 가림]')
 .replace(/\d{1,2}\s*학년\s*\d{1,2}\s*반/g,'[학급 가림]').trim();
 return {text,redacted:text!==value.trim()};
}
const contextLimits={colorName:40,statement:280,photoDescription:240};
function readExpressionContext(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw new ChatError(400,'INVALID_REQUEST');
 const entries=Object.entries(value);
 if(!entries.length||entries.some(([field])=>field!=='emotions'&&!Object.hasOwn(contextLimits,field)))throw new ChatError(400,'INVALID_REQUEST');
 const context={};
 let redacted=false;
 function read(text,limit){
  if(typeof text!=='string'||!text.trim()||text.length>limit||/data\s*:\s*image\//i.test(text))throw new ChatError(400,'INVALID_REQUEST');
  const minimized=minimizeText(text.toWellFormed());
  const safe=minimized.text.slice(0,limit).trim();
  if(!safe)throw new ChatError(400,'INVALID_REQUEST');
  redacted||=minimized.redacted||safe!==minimized.text;
  return safe;
 }
 for(const [field,entry] of entries){
  if(field==='emotions'){
   if(!Array.isArray(entry)||!entry.length||entry.length>7)throw new ChatError(400,'INVALID_REQUEST');
   context.emotions=entry.map(item=>read(item,30));
  }else context[field]=read(entry,contextLimits[field]);
 }
 return {context,redacted};
}
export function validateQuestion(value){
 if(typeof value!=='string')throw new ChatError(502,'INVALID_AI_OUTPUT');
 const text=value.trim().replace(/？/g,'?');
 if(!text||text.length>180||!/^[^?\n\r]*\?$/.test(text)||/진단|우울증|불안장애|조현병|확실히|분명히|반드시|^[-*#]|https?:/i.test(text)||minimizeText(text).text!==text)throw new ChatError(502,'INVALID_AI_OUTPUT');
 return text;
}
async function bodyJson(request){
 if(Number(request.headers.get('content-length'))>MAX_BODY)throw new ChatError(413,'REQUEST_TOO_LARGE');
 const reader=request.body?.getReader();if(!reader)throw new ChatError(400,'INVALID_REQUEST');
 let size=0;const chunks=[];
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw new ChatError(413,'REQUEST_TOO_LARGE');}chunks.push(value);}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw new ChatError(400,'INVALID_REQUEST');}
}
const providerAccountLimitCodes=new Set(["insufficient_quota","credit_balance_exhausted","billing_hard_limit_reached","organization_spend_limit_exceeded","project_spend_limit_exceeded","organization_usage_limit_exceeded"]);
const providerErrorCodes=new Set(['invalid_api_key','model_not_found','insufficient_quota','rate_limit_exceeded','credit_balance_exhausted','organization_spend_limit_exceeded','project_spend_limit_exceeded','organization_usage_limit_exceeded','slow_down','unsupported_parameter','unsupported_value','invalid_request_error','context_length_exceeded','permission_denied','model_not_available','billing_hard_limit_reached','organization_deactivated','account_deactivated','unclassified_provider_error']);
const safeModel=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(value)&&!value.startsWith('sk-')?value:null;
const safeTokenCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function safeApiMetadata(value={}){
 return {provider:'openai',requestedModel:safeModel(value.requestedModel),model:safeModel(value.model),httpStatus:Number.isInteger(value.httpStatus)&&value.httpStatus>=100&&value.httpStatus<=599?value.httpStatus:null,errorCode:providerErrorCodes.has(value.errorCode)?value.errorCode:null,usage:{inputTokens:safeTokenCount(value.usage?.inputTokens),outputTokens:safeTokenCount(value.usage?.outputTokens),totalTokens:safeTokenCount(value.usage?.totalTokens)}};
}
export async function askOpenAI({env,messages,signal,fetchImpl=fetch,onResult}){
 const metadata=safeApiMetadata({requestedModel:env.OPENAI_MODEL?.trim()||'gpt-6-luna'});
 const report=()=>{try{onResult?.(safeApiMetadata(metadata));}catch{}};
 const timeout=AbortSignal.timeout(20000),combined=signal?AbortSignal.any([signal,timeout]):timeout;
 let response;report();
 try{response=await fetchImpl('https://api.openai.com/v1/responses',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${env.OPENAI_API_KEY}`},body:JSON.stringify({model:env.OPENAI_MODEL?.trim()||'gpt-6-luna',instructions:AGENT_POLICY,input:messages,store:false,max_output_tokens:800,text:{format:{type:'json_schema',name:'mind_color_question',strict:true,schema:{type:'object',properties:{question:{type:'string'}},required:['question'],additionalProperties:false}}}}),redirect:'error',signal:combined});}
 catch{if(timeout.aborted)throw new ChatError(504,'AI_TIMEOUT');throw new ChatError(502,'AI_UNAVAILABLE');}
 metadata.httpStatus=response.status;report();
 if(!response.ok){
  const failure=await response.json().catch(()=>null);
  const code=failure?.error?.code||failure?.error?.type;
  metadata.errorCode=providerErrorCodes.has(code)?code:'unclassified_provider_error';
  report();
  if(response.status===429){
   const appCode=providerAccountLimitCodes.has(code)?'AI_ACCOUNT_LIMIT':'AI_RATE_LIMIT';
   throw new ChatError(429,appCode);
  }
  const status=[401,403,404].includes(response.status)?503:502;
  throw new ChatError(status,'AI_UNAVAILABLE');
 }
 let result;try{result=await response.json();}catch{throw new ChatError(502,'INVALID_AI_OUTPUT');}
 metadata.model=safeModel(result.model);metadata.usage={inputTokens:safeTokenCount(result.usage?.input_tokens),outputTokens:safeTokenCount(result.usage?.output_tokens),totalTokens:safeTokenCount(result.usage?.total_tokens)};report();
 if(result.status!=='completed')throw new ChatError(502,'INVALID_AI_OUTPUT');
 const output=(result.output||[]).filter(item=>item.type==='message').flatMap(item=>item.content||[]);
 if(output.some(item=>item.type==='refusal'))throw new ChatError(502,'AI_UNAVAILABLE');
 try{const parsed=JSON.parse(output.filter(item=>item.type==='output_text').map(item=>item.text).join(''));if(Object.keys(parsed).length!==1)throw Error();return validateQuestion(parsed.question);}catch{throw new ChatError(502,'INVALID_AI_OUTPUT');}
}
const notices={AUTH_REQUIRED:'로그인 후 이용해 주세요.',FORBIDDEN:'학생 계정만 대화를 이용할 수 있어요.',INVALID_REQUEST:'입력 내용을 확인해 주세요.',INVALID_SESSION:'대화가 만료되었거나 확인되지 않아요. 새 대화를 시작해 주세요.',CONSENT_REQUIRED:'직접 입력한 대화 전송에 동의해 주세요.',NOT_CONFIGURED:'AI 연결 설정이 준비되지 않았어요. 마음 기록 기능은 계속 이용할 수 있어요.',SESSION_LIMIT:'한 대화를 마쳤어요. 새 대화로 이어갈 수 있어요.',REQUEST_TOO_LARGE:'한 번에 보낼 수 있는 양을 넘었어요.',QUOTA_EXCEEDED:'이용 횟수에 도달했어요. 잠시 쉬었다가 다시 이용해 주세요.',AI_RATE_LIMIT:'지금은 AI 요청을 처리할 수 없어요. 마음 기록은 계속 사용할 수 있어요.',AI_ACCOUNT_LIMIT:'AI를 지금 이용할 수 없어요. 마음 기록은 계속 사용할 수 있어요. 선생님이나 관리자에게 알려 주세요.',AI_TIMEOUT:'응답을 기다리는 시간이 길어졌어요. 잠시 후 다시 시도해 주세요.',INVALID_AI_OUTPUT:'질문을 안전하게 확인하지 못했어요. 표현을 바꾸어 다시 시도해 주세요.',AI_UNAVAILABLE:'AI에 연결하지 못했어요. 마음 기록은 계속 사용할 수 있어요. 잠시 후 다시 시도해 주세요.',SERVER_UNAVAILABLE:'인증 또는 이용 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.'};
function reply(status,data){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','Vary':'Origin','X-Content-Type-Options':'nosniff'}});}
const firebaseDiagnosticCodes=new Set(['app/invalid-credential','app/invalid-app-options','app/network-error','auth/invalid-credential','auth/insufficient-permission','auth/internal-error','auth/project-not-found','auth/configuration-not-found','auth/argument-error','auth/invalid-argument','auth/invalid-id-token','auth/id-token-expired','auth/id-token-revoked','auth/user-disabled','auth/user-not-found']);
function safeAuthDiagnostic(value){if(!value||!['bearer-header','admin-initialization','token-verification'].includes(value.stage))return null;return {stage:value.stage,firebaseCode:firebaseDiagnosticCodes.has(value.firebaseCode)?value.firebaseCode:null,projectMatchesToken:typeof value.projectMatchesToken==='boolean'?value.projectMatchesToken:null};}
export function createChatHandler({verifyToken,consumeQuota,ask=askOpenAI,env=process.env,now=Date.now}){
 return async request=>{
  let api=null;
  try{
   if(request.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST','Cache-Control':'no-store'}});
   if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')throw new ChatError(403,'FORBIDDEN');
   const bearer=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{1,5000})$/);if(!bearer){const failure=new ChatError(401,'AUTH_REQUIRED');failure.authDiagnostic={stage:'bearer-header'};throw failure;}
   let identity;try{identity=await verifyToken(bearer[1]);}catch(error){if(error instanceof ChatError)throw error;throw new ChatError(401,'AUTH_REQUIRED');}
   if(!identity?.uid||identity.role!=='student')throw new ChatError(403,'FORBIDDEN');
   if(!env.OPENAI_API_KEY?.trim()||!env.CHAT_SESSION_SECRET||Buffer.byteLength(env.CHAT_SESSION_SECRET)<32)throw new ChatError(503,'NOT_CONFIGURED');
   if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw new ChatError(400,'INVALID_REQUEST');
   const body=await bodyJson(request);
   if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(key=>!['message','continuation','consent','context'].includes(key))||typeof body.message!=='string'||!body.message.trim()||body.message.length>600||(body.continuation!==undefined&&typeof body.continuation!=='string'))throw new ChatError(400,'INVALID_REQUEST');
   if(body.consent!==true)throw new ChatError(400,'CONSENT_REQUIRED');
   if(body.context!==undefined&&body.continuation!==undefined)throw new ChatError(400,'INVALID_REQUEST');
   const selected=body.context===undefined?null:readExpressionContext(body.context);
   const {text,redacted:messageRedacted}=minimizeText(body.message);
   const redacted=messageRedacted||Boolean(selected?.redacted);if(!text)throw new ChatError(400,'INVALID_REQUEST');
   const time=now(),state=body.continuation?openSession(body.continuation,identity.uid,env.CHAT_SESSION_SECRET,time):{v:1,uid:identity.uid,startedAt:time,expiresAt:time+TTL,messages:[]};
   if(selected)state.expressionContext=selected.context;
   if(state.messages.length>=MAX_TURNS*2)throw new ChatError(409,'SESSION_LIMIT');
   if(/^(그만|그만할래요|대화\s*(끝|종료)|여기까지)[.!\s]*$/.test(text))return reply(200,{ended:true,question:null,continuation:null,acceptedMessage:text,turns:state.messages.length/2,redacted});
   await consumeQuota(identity.uid,time);
   const messages=[...state.messages,{role:'user',content:text}];
   const providerMessages=state.expressionContext?[{role:'user',content:'학생이 확인하여 선택한 참고 표현(JSON)\n'+JSON.stringify(state.expressionContext)+'\n학생의 첫 대화 입력\n'+messages[0].content},...messages.slice(1)]:messages;
   const question=validateQuestion(await ask({env,messages:providerMessages,signal:request.signal,onResult:value=>{api={...safeApiMetadata(value),contextMessageCount:messages.length,priorTurnCount:state.messages.length/2};}}));
   state.messages=[...messages,{role:'assistant',content:question}];
   const continuation=sealSession(state,identity.uid,env.CHAT_SESSION_SECRET);
   return reply(200,{question,continuation,acceptedMessage:text,redacted,turns:state.messages.length/2,remaining:MAX_TURNS-state.messages.length/2,expiresAt:state.expiresAt,...(api?{api}:{})});
  }catch(error){const known=error instanceof ChatError,status=known?error.status:503,code=known?error.code:'SERVER_UNAVAILABLE';return reply(status,{error:{code,message:notices[code]||notices.SERVER_UNAVAILABLE,...(safeAuthDiagnostic(error?.authDiagnostic)?{authDiagnostic:safeAuthDiagnostic(error.authDiagnostic)}:{})},...(api?{api}:{})});}
 };
}