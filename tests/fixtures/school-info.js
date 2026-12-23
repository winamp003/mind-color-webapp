// Synthetic approved accounts that already confirmed this school year's school details (가입·승인
// 개편 v2 1단계). The server marks users/{uid}.schoolInfoYear when it records the check, and the app
// then sends no profile-status request at sign-in. Never imported by the app.
import { schoolYearOf } from '../../src/school-roster.js';
export const schoolInfoDone = (nowMs = Date.now()) => ({ schoolInfoYear: schoolYearOf(nowMs) });
