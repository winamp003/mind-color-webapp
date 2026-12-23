// Stages 7–10 (docs/ROLES_AND_FIRST_LOGIN_20261220.md): on every teacher page the app asks its own
// staff-access server which duties the signed-in teacher holds, so the menu shows only those duty
// screens (src/staff-access.js ensure; the switch is on in demo Emulator mode). Specs that block
// every API keep blocking everything else. Only this one read is expected, only on a teacher's
// page: a same-origin POST with a bearer token and exactly {action:'mine'}. It goes unchanged to
// the loopback server, which checks the token, the latest role and the duties itself. The token and
// the body are only compared here, never stored or printed.
export const TEACHER_DUTY_READ = '/.netlify/functions/staff-access';

export function isTeacherDutyRead(request, origin = 'http://127.0.0.1:5174') {
  const url = new URL(request.url());
  if (url.origin !== origin || url.pathname !== TEACHER_DUTY_READ || url.search) return false;
  if (request.method() !== 'POST') return false;
  if (!/^Bearer \S+$/.test(request.headers().authorization || '')) return false;
  try {
    return JSON.stringify(request.postDataJSON()) === JSON.stringify({ action: 'mine' });
  } catch {
    return false;
  }
}
