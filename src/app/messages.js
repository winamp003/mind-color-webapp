// Korean messages for data errors of the real app, chosen by the Firestore error code. An error
// without a code shows its own message, as before. Moved unchanged out of src/main.js.
export function dataErrorMessage(error) {
  if (error?.code?.includes('permission-denied'))
    return '이 기록이나 학급에 접근할 권한이 없어요. 관리자에게 배정을 확인해 주세요.';
  if (error?.code?.includes('unavailable') || error?.code?.includes('network'))
    return '서버에 연결할 수 없어요. 연결을 확인한 뒤 다시 시도해 주세요.';
  if (error?.code?.includes('failed-precondition'))
    return '데이터 설정이나 색인을 확인해 주세요. 관리자에게 문의해 주세요.';
  return error?.code
    ? '요청을 완료하지 못했어요. 연결과 접근 권한을 확인해 주세요.'
    : error?.message || '요청을 완료하지 못했어요.';
}
