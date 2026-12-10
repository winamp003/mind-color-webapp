import { doc, onSnapshot } from 'firebase/firestore';
import { accountGateAllows } from './access-policy.js';

const deniedMessage = '계정 접근 권한을 확인할 수 없어요. 로그아웃한 뒤 다시 로그인해 주세요.';

export function observeAccountSession(db, accept) {
  let uid = null;
  let latest = null;
  let unsubscribe = null;
  let confirmed = false;
  let denied = false;
  let gate;

  function evaluate() {
    if (!latest || !confirmed) return;
    if (denied || !accountGateAllows(latest.access, gate)) {
      accept({ user: latest.user, role: null, status: 'error', error: deniedMessage });
      return;
    }
    const { access, ...session } = latest;
    accept(session);
  }

  function stop() {
    unsubscribe?.();
    unsubscribe = null;
    uid = null;
    latest = null;
    confirmed = false;
    denied = false;
    gate = undefined;
  }

  return {
    stop,
    accept(next) {
      if (!next.access) {
        stop();
        accept(next);
        return;
      }
      latest = next;
      if (uid === next.user.uid) {
        evaluate();
        return;
      }
      stop();
      latest = next;
      const watched = next.user;
      uid = watched.uid;
      accept({ user: watched, role: null, status: 'restoring' });
      unsubscribe = onSnapshot(
        doc(db, 'accountAccess', uid),
        { includeMetadataChanges: true },
        snapshot => {
          if (latest?.user !== watched || snapshot.metadata.fromCache) return;
          confirmed = true;
          gate = snapshot.exists() ? snapshot.data() : undefined;
          evaluate();
        },
        () => {
          if (latest?.user !== watched) return;
          denied = true;
          confirmed = true;
          evaluate();
        },
      );
    },
  };
}
