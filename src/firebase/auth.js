import {onIdTokenChanged,getIdTokenResult,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence} from 'firebase/auth';
export const trustedRole=claims=>['student','teacher','admin'].includes(claims?.role)?claims.role:null;
export function authErrorMessage(error){const messages={
'auth/invalid-credential':'이메일 또는 비밀번호를 확인해 주세요.','auth/wrong-password':'이메일 또는 비밀번호를 확인해 주세요.','auth/user-not-found':'이메일 또는 비밀번호를 확인해 주세요.','auth/invalid-email':'올바른 이메일 주소를 입력해 주세요.','auth/missing-password':'비밀번호를 입력해 주세요.','auth/too-many-requests':'로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.','auth/user-disabled':'사용이 중지된 계정입니다. 관리자에게 문의해 주세요.','auth/network-request-failed':'인증 서버에 연결하지 못했습니다. 인터넷 또는 에뮬레이터 실행 상태를 확인해 주세요.','auth/operation-not-allowed':'이메일/비밀번호 로그인을 활성화해 주세요.','auth/invalid-api-key':'Firebase 웹 앱 설정을 확인해 주세요.','auth/unauthorized-domain':'허용된 로그인 도메인을 확인해 주세요.'};return messages[error?.code]||'인증을 완료하지 못했습니다. 설정을 확인하고 다시 시도해 주세요.';}
export async function login(auth,email,password){if(!auth)throw Error('Firebase 인증 설정이 필요합니다.');await setPersistence(auth,browserSessionPersistence);return signInWithEmailAndPassword(auth,email.trim(),password);}
export const logout=auth=>signOut(auth);
export function observeSession(auth,onChange,{subscribe=onIdTokenChanged,readToken=getIdTokenResult}={}) {
  let activeUser=null, epoch=0, forced=false, stopped=false, pending=null;
  function select(user) {
    if(activeUser!==user) {activeUser=user;epoch++;forced=false;pending=null;}
  }
  const active=(user,version)=>!stopped&&version===epoch&&activeUser===user&&auth.currentUser===user;
  function read(user,force) {
    if(pending?.user===user)return pending.promise;
    const version=epoch,request={user,force,promise:null};
    pending=request;
    request.promise=(async()=>{
      try {
        const token=await readToken(user,force);
        if(!active(user,version))return;
        const role=trustedRole(token.claims);
        onChange({user,role,status:role?'authenticated':'unapproved'});
      } catch(error) {
        if(active(user,version))onChange({user,role:null,status:'error',error:authErrorMessage(error)});
      } finally {
        if(pending===request)pending=null;
      }
    })();
    return request.promise;
  }
  function changed(user) {
    if(stopped)return;
    select(user);
    if(!user) {onChange({user:null,role:null,status:'signed-out'});return;}
    // Mark before refreshing: the SDK emits another token event after refresh.
    const force=!forced;
    if(force) {forced=true;onChange({user,role:null,status:'restoring'});}
    return read(user,force);
  }
  const unsubscribe=subscribe(auth,user=>{void changed(user);});
  return {
    stop() {stopped=true;epoch++;pending=null;unsubscribe();},
    refresh() {
      if(stopped)return Promise.resolve();
      const user=auth.currentUser;
      select(user);
      if(!user)return Promise.resolve(changed(null));
      if(pending?.user===user&&pending.force)return pending.promise;
      // Invalidate an older cached read before explicitly requesting a fresh token.
      epoch++;pending=null;forced=true;
      onChange({user,role:null,status:'restoring'});
      return read(user,true);
    }
  };
}
