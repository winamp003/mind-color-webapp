// Removes personal data patterns and secrets from text before it reaches a provider or a
// stored summary. Shared by the chat, photo and summary checks.
export function minimizeText(value) {
  const text = value
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[비밀키 가림]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[이메일 가림]')
    .replace(/(?:\+82[- .]?)?0?1[016789][- .]?\d{3,4}[- .]?\d{4}/g, '[전화번호 가림]')
    .replace(/\b\d{6}[- ]?[1-4]\d{6}\b/g, '[식별번호 가림]')
    .replace(/https?:\/\/\S+/gi, '[링크 가림]')
    .replace(/(?:제|내)\s*이름은\s*[가-힣]{2,5}/g, '이름은 [이름 가림]')
    .replace(/[가-힣A-Za-z]{2,20}(?:초등학교|중학교|고등학교|대학교)/g, '[학교 가림]')
    .replace(/\d{1,2}\s*학년\s*\d{1,2}\s*반/g, '[학급 가림]')
    .trim();
  return { text, redacted: text !== value.trim() };
}
