const APPROVAL_MESSAGE =
  '학생 이용 승인이 필요합니다. 관리자에게 현재 계정의 Firebase UID를 확인해 학생 역할 승인을 요청해 주세요.';
export function createStudentStartController({
  getIdentity,
  refreshSession,
  onApproved = () => {},
  onChange = () => {},
  timeoutMs = 15000,
}) {
  let version = 0;
  const state = { busy: false, error: '' };
  const active = (stamp, uid) => stamp === version && getIdentity()?.uid === uid;
  return {
    state,
    reset() {
      version++;
      state.busy = false;
      state.error = '';
    },
    async start() {
      if (state.busy) return;
      const current = getIdentity();
      if (!current?.uid) {
        state.error = 'Google 또는 이메일 계정으로 먼저 로그인해 주세요.';
        onChange(state);
        return;
      }
      const uid = current.uid,
        stamp = version;
      let timer;
      state.busy = true;
      state.error = '';
      onChange(state);
      try {
        await Promise.race([
          refreshSession(),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(Object.assign(Error('timeout'), { code: 'START_TIMEOUT' })),
              timeoutMs,
            );
          }),
        ]);
        if (!active(stamp, uid)) return;
        const refreshed = getIdentity();
        if (refreshed.role === 'student' && refreshed.status === 'authenticated') {
          onApproved();
          return;
        }
        state.error =
          refreshed.status === 'error'
            ? '인증 상태를 확인하지 못했어요. 연결을 확인하고 권한 다시 확인을 눌러 주세요.'
            : refreshed.role
              ? '이 계정은 학생 역할로 승인되지 않았습니다. 승인된 역할의 화면을 이용해 주세요.'
              : APPROVAL_MESSAGE;
      } catch (error) {
        if (active(stamp, uid))
          state.error =
            error.code === 'START_TIMEOUT'
              ? '권한 확인 시간이 길어지고 있어요. 연결을 확인하고 다시 시도해 주세요.'
              : '인증 상태를 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.';
      } finally {
        clearTimeout(timer);
        if (active(stamp, uid)) {
          state.busy = false;
          onChange(state);
        }
      }
    },
  };
}
