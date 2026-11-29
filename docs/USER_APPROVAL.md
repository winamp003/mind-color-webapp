# Google 가입 사용자 승인

**최신 정책:** 일반 학생도 관리자 승인이 필요합니다. 학생 시작 버튼은 최신 권한 확인만 수행하며 스스로 student를 부여하지 않습니다. 기존 관리자 승인 UI/CLI는 유지합니다. [현재 학생 흐름과 개발 체험](STUDENT_START.md)을 확인합니다. 아래 자기 초기화 언급은 이전 정책 이력입니다.


**실제 배포 상태(2026-11-29 최신):** 사용자 승인으로 Firestore Rules를 배포했고 로컬과 정확히 일치합니다. 인덱스는 생성 권한 부족으로 미완료입니다. 아래 전체 거부 진단은 배포 전 이력이며 [현재 배포 결과](FIRESTORE_DEPLOYMENT.md)가 우선합니다. 실제 사용자 역할은 변경하지 않았습니다.


현재 일반 학생도 Google 로그인 후 관리자가 UID를 확인해 student 역할을 승인해야 합니다. 학생으로 시작은 최신 승인 확인만 수행합니다. 사용자 최종 승인 후 동생 UID 한 명의 실제 student 등록과 서버 검증을 완료했습니다. [현재 학생 시작·배포·승인 결과](STUDENT_START.md)가 우선합니다.

## 역할과 현재 실제 프로젝트 상태 (2026-11-29)

권한의 유일한 기준은 Firebase Authentication Custom Claims의 `role`입니다. 값은 `student`, `teacher`, `admin`이며 `admin: true`, 이메일, URL, localStorage, `users/{uid}.role`은 권한 근거가 아닙니다. 브라우저는 `src/firebase/auth.js`의 `trustedRole`/`observeSession`으로 읽습니다. `권한 다시 확인`은 ID 토큰을 강제 갱신합니다. Firestore `users/{uid}` 문서가 없어도 역할 승인과 운영자 화면에 진입할 수 있습니다.

실제 Admin SDK 읽기 결과:

- 웹/관리자 프로젝트 `mind-color-webapp` 일치.
- 기존 운영자 UID `QOQmrtObuOTaqWlx8OP1HzBdLSV2`, 마스킹 이메일 `w***@gmail.com`: `role: admin` 확인. 프로필 문서는 없음. 정상이며 새로 생성할 필요 없음.
- 사용자가 동생 계정임을 확인한 UID `f6XOnNinnBPKQnG2sr7VytXwMGo2`, `l***@gmail.com`: 변경 전 role/승인 이력 없음. 이후 UID별 최종 승인 후 **role: student 실제 등록 및 Auth/승인 이력 검증 완료**. 다른 계정·학급·학생 기록은 변경하지 않음.
- Firestore Rules는 앞선 사용자 승인으로 로컬 검증본을 이미 배포했고 서버 소스 일치를 확인함. 이번 학생 시작 수정에서는 규칙을 변경/재배포하지 않음. 복합 인덱스는 생성 권한 부족으로 미완료이며 [기록](FIRESTORE_DEPLOYMENT.md)을 따름.

## 로컬 앱에서 승인

1. 관리자 인증 JSON은 저장소 밖에 보관하고 기존 `.admin-credential-path.local`에 절대경로만 둡니다. `.admin-target.local.json`은 기존 운영자 프로젝트/UID/이메일입니다. 두 파일과 `.env.local`은 Git 제외입니다. 채팅에 인증정보를 보내지 않습니다.
2. 기존 개발 서버를 종료하고 프로젝트 루트에서 다음을 실행합니다. Vite 서버가 기존 Netlify 승인 함수를 로컬에서 직접 호출하므로 별도 Netlify CLI 설치는 필요 없습니다.

```powershell
npm.cmd run dev
```

3. `http://localhost:5173`에서 기존 운영자 계정으로 Google 로그인합니다. Firebase Authentication의 Google 공급자와 Authorized domains의 `localhost`가 활성화되어 있어야 합니다. 이 프로젝트에서 두 설정은 읽기 전용으로 확인했습니다. `127.0.0.1` 대신 `localhost`를 사용합니다.
4. 운영자 공간 → 가입 대기 사용자 목록 → 이메일과 **Firebase UID** 대조 → 승인 대상 선택 → 학생/교사 선택 → 계정 확인 체크 → 역할 승인. `admin`은 이 화면에서 부여할 수 없습니다.
5. 서버가 ID 토큰을 검증하고 현재 Auth 계정의 관리자 역할을 다시 확인합니다. 해당 UID에 대해서만 기존 claims를 보존해 role을 설정한 뒤 Auth에서 재조회합니다. 조회 결과와 감사기록 완료를 모두 확인해야 승인 성공으로 표시합니다.
6. 승인받은 계정에서 **권한 다시 확인**을 누릅니다. 또는 로그아웃 후 같은 Google 계정으로 재로그인합니다. 학생 공간에 진입하는지 확인합니다. 다른 Google 계정으로 로그인하지 않았는지 확인합니다.

교사 역할만 승인해도 학급 접근은 열리지 않습니다. 신뢰할 수 있는 관리자 환경에서 별도의 `classes/{classId}/members/{uid}`와 `users/{uid}/enrollments/{classId}`를 일치하게 배정해야 합니다. 이번 승인 API는 학급/프로필/학생 기록을 수정하지 않습니다.

## 브라우저 대신 로컬 명령 사용

다음 두 명령은 읽기 전용이며 실제 프로젝트와 운영자를 확인합니다.

```powershell
npm.cmd run admin:inspect -- --include-profile
npm.cmd run users:pending
```

`users:pending` 결과의 대상 UID와 마스킹 이메일을 확인하고 그 계정의 최신 `review` 값을 사용합니다. **사용자가 역할 변경을 최종 승인한 후에만** 다음 명령을 실행합니다. `대상_목록의_최신_review`는 실제 목록에서 복사할 비밀이 아닌 상태 대조 해시입니다. 계정/claims가 바뀌면 명령이 거부되므로 목록을 다시 확인합니다.

```powershell
npm.cmd run users:approve -- --uid f6XOnNinnBPKQnG2sr7VytXwMGo2 --role student --confirm-uid f6XOnNinnBPKQnG2sr7VytXwMGo2 --review 대상_목록의_최신_review
npm.cmd run users:inspect -- --uid f6XOnNinnBPKQnG2sr7VytXwMGo2
npm.cmd run users:verify -- --uid f6XOnNinnBPKQnG2sr7VytXwMGo2
```

`users:inspect`는 읽기만 합니다. `users:verify`는 현재 Auth/기존 승인 이력을 대조하고 일치할 때 감사기록을 확정하며, Custom Claims를 새로 쓰지 않습니다. 학생/교사 승인은 `scripts/manage-users.mjs`, 단일 초기 운영자 부여는 기존 `scripts/bootstrap-admin.mjs`로 구분합니다. 실제 동생 계정에 `@example.test` 전용 `provision-user.mjs`를 사용하지 않습니다.

## Firestore 규칙 배포: 사용자가 별도로 실행

Firebase Console → Firestore Database → Rules에서 현재 배포 상태를 확인합니다. 로컬 `firestore.rules`는 기본 거부를 유지하면서 학생 본인만 개인 기록에 접근하고, 교사는 claim+승인 학급 구성원일 때 공유 사본/제출본만 조회하도록 제한합니다. 역할·학급 변경과 승인 감사문서의 브라우저 접근도 거부합니다.

아래 명령은 이전 CLI 안내입니다. 실제 규칙 배포는 앞선 사용자 승인 후 Rules REST로 이미 완료했습니다. 이번 작업에서 재배포하지 않았고, 인덱스 미완료 상태와 추가 명령은 [배포 기록](FIRESTORE_DEPLOYMENT.md)을 따릅니다.

```powershell
npx.cmd firebase login
npm.cmd run test:firebase
npx.cmd firebase deploy --only firestore:rules,firestore:indexes --project mind-color-webapp
```

`firebase.json`은 규칙과 인덱스 파일을 이미 연결합니다. CLI의 Firebase 로그인은 규칙 배포용이며 앱의 Google 로그인과 별개입니다. 배포 후 테스트 계정으로 학생 A/B 격리, 미승인 교사 거부, 프로필 역할 변경 거부를 재검증합니다. 실제 학생 데이터는 사용하지 않습니다.

## Netlify 사용 시

최신 앱과 `netlify/functions/admin-users.mjs`를 함께 배포해야 합니다. Netlify 서버 환경에 `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`를 설정하거나 지원되는 신뢰할 수 있는 ADC를 제공합니다. 웹 설정의 `VITE_FIREBASE_*` 프로젝트와 같아야 합니다. 실제 값을 채팅/코드/저장소에 넣지 않습니다. 함수 실행 범위로 설정하며 비밀에 `VITE_`를 붙이지 않습니다. 관리자 서비스 계정에는 필요한 Firebase Auth 사용자 관리와 Firestore 승인 이력 읽기/쓰기 IAM 권한이 필요합니다. 서버 설정에 OpenAI 키는 필요 없습니다.

로컬 인증경로 파일은 Netlify에 업로드하지 않으며 빌드와 기본 화면은 관리자 서버 인증이 없어도 작동합니다. 설정이 없는 승인 API는 안전한 오류를 반환합니다. 실 Netlify 배포 및 세 함수 업로드는 완료했습니다. Netlify 서버 인증 환경변수는 미설정이며 실제 Google 브라우저 세션을 이용한 운영 승인 테스트는 미검증입니다.

## 실패와 복구

`roleApprovals/{SHA256(uid)}` 예약을 Firestore create로 원자 생성해 같은 UID의 동시 승인과 중복 Auth 변경을 차단합니다. 브라우저는 운영자라도 이 컬렉션을 직접 읽거나 쓸 수 없습니다. UID/이메일/계정 생성시각/claims가 미리보기 이후 바뀌면 승인을 중단합니다. 다른 관리자 도구도 같은 예약 절차를 사용해야 합니다. Firebase Auth에는 claims에 대한 compare-and-swap 트랜잭션이 없어 외부 도구의 동시 변경까지 원자적으로 막을 수는 없습니다.

- Auth 변경 후 응답/감사기록 실패는 완료로 표시하지 않고 결과 재확인을 안내합니다. 새로고침해도 미확정 승인 이력을 가진 학생/교사는 재확인 전용 목록에 표시합니다.
- `승인 결과 재확인` 또는 `users:verify`는 기존 예상 claims와 계정이 일치할 때만 이력을 확정합니다. 실패한 요청을 무조건 재승인하지 않습니다.
- 예약 뒤 Auth 변경 전 재검사에서 실패하면 `BEFORE_WRITE_CHECK_FAILED`, `writeAttempted: false`를 감사기록에 남깁니다. 자동 삭제/재시도는 제공하지 않습니다. 신뢰할 수 있는 로컬 관리자가 해당 UID의 Auth와 감사기록, 계정 변경 원인, 진행 중 요청이 없음을 확인하고 기존 감사기록을 별도로 보존한 뒤 개별 복구해야 합니다.
- 쓰기 결과가 불명확하면 `AUTH_WRITE_UNCONFIRMED`, `writeAttempted: true`이며 예약을 삭제하거나 재쓰기하지 않습니다. 현재 서버 상태를 먼저 확인합니다. Auth와 Firestore는 하나의 트랜잭션이 아니므로 부분 성공을 구분합니다.

인증 JSON/비밀번호/ID 토큰/전체 claims/오류 원문을 기록하지 않습니다. 감사기록에는 승인자/대상 UID, 역할, 상태, 상태 대조 해시와 시각만 저장하며 학생 개인 기록/대화는 읽지 않습니다.

## 검증 범위

단위 테스트는 위조·미인증·학생·강등 운영자 차단, 기존 claims 보존, 대상 변경/동시 승인/부분 실패, 로그아웃 후 응답 폐기를 검사합니다. Emulator/Chrome은 실제 SDK 토큰과 로컬 Netlify 핸들러를 통한 승인·강제 갱신, 교사 학급 제한, 실제 Firestore 예약 경쟁과 비밀파일 HTTP 차단을 검사합니다. Google IdP는 Auth Emulator의 가상 Google 공급자입니다. 실제 Google/Netlify/클라우드 승인 성공으로 보고하지 않습니다.

참고: [Firebase Custom Claims](https://firebase.google.com/docs/auth/admin/custom-claims), [Firestore 보안 조건과 서버 IAM](https://firebase.google.com/docs/firestore/security/rules-conditions).

### 이번 작업의 실제 실행 결과 (2026-11-29)

- `npm.cmd run admin:inspect -- --include-profile`: 실제 웹 프로젝트/운영자 UID·이메일 일치, adminRegistered=true, 프로필 없음, Auth/Firestore 쓰기 없음.
- `npm.cmd run users:pending`: 실제 동생 Google UID role 미등록 및 승인 이력 없음 확인. 쓰기 없음.
- Firebase Rules API 읽기: 배포 규칙은 전체 거부 한 문장, 로컬 규칙과 불일치. 배포하지 않음.
- `npm.cmd run test:unit`: 72개 통과.
- `npm.cmd run test:firebase`: Rules 24개와 Emulator/Chrome 통합 25개 통과. 가상 Google 신규 가입 → 운영자 승인 → 강제 갱신 → 학생 공간 진입 포함.
- `npm.cmd run test:e2e`: Firebase 설정 없는 기본 화면/반응형 테스트 4개 통과.
- `npm.cmd run build`: 성공. Firebase 포함 번들 500 kB 초과 경고는 남아 있음.
- `git check-ignore`: 관리자 대상/review/인증경로/환경파일과 서비스 계정 JSON 제외 확인. `git ls-files`: 검사한 비밀 파일 추적 없음. `git diff --check`: 오류 없음.
- 실제 동생 계정 권한 부여, 실제 브라우저 Google 세션에서 학생 화면 진입/클라우드 기록 저장, Rules 배포, 실 Netlify 배포는 수행하지 않음. 테스트 계정과 가상 데이터만 사용함.
