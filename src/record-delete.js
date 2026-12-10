import { apiEndpoint } from './api.js';

const messages = {
  AUTH_REQUIRED: '로그인 상태를 다시 확인해 주세요.',
  FORBIDDEN: '학생 본인의 개인 기록만 삭제할 수 있어요.',
  INVALID_REQUEST: '삭제할 기록을 확인해 주세요.',
  WITHDRAW_REQUIRED: '다른 학급을 포함한 모든 공유와 제출을 먼저 철회해 주세요.',
  NOT_CONFIGURED: '기록 삭제 서버 설정을 확인해 주세요.',
  DELETE_UNAVAILABLE: '기록을 삭제하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
};

export async function deletePrivateRecord({
  recordId,
  getToken,
  fetchImpl = globalThis.fetch,
  provider,
} = {}) {
  if (
    typeof recordId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(recordId) ||
    typeof getToken !== 'function' ||
    typeof fetchImpl !== 'function'
  )
    throw Error(messages.INVALID_REQUEST);
  let token;
  try {
    token = await getToken();
  } catch {
    throw Error(messages.AUTH_REQUIRED);
  }
  let response;
  try {
    response = await fetchImpl(apiEndpoint('record-delete', provider), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ recordId }),
    });
  } catch {
    throw Error(messages.DELETE_UNAVAILABLE);
  }
  let body = {};
  try {
    body = await response.json();
  } catch {}
  if (!response.ok) throw Error(messages[body?.error?.code] || messages.DELETE_UNAVAILABLE);
  if (body?.deleted !== true) throw Error(messages.DELETE_UNAVAILABLE);
  return { deleted: true, alreadyDeleted: Boolean(body.alreadyDeleted) };
}
