# 단일 계정 운영자 권한 초기 설정

## 확인한 원인과 현재 상태

앱의 권한 원천은 Firebase Authentication ID 토큰의 Custom Claims 중 **role**입니다. 값은 student, teacher, admin만 허용합니다.

- src/firebase/auth.js: trustedRole 및 observeSession은 getIdTokenResult(user)의 claims.role을 읽습니다.
- src/main.js: 역할이 확인되지 않으면 권한 대기 안내를 표시합니다. 토큰 조회 오류는 별도 인증 오류 화면으로 구분하며, 처음 인증을 복원하거나 권한을 재확인할 때 새 ID 토큰을 받습니다.
- src/main.js: admin이면 FirebaseRepository 연결 전에 운영자 화면으로 이동합니다. users/{uid} 문서나 학급 배정은 운영자 화면 진입의 필수 조건이 아닙니다.
- firestore.rules: request.auth.token.role == 'admin'을 사용하므로 앱과 같은 Custom Claim을 봅니다. users 문서의 role 필드는 권한을 부여하지 못하며 클라이언트 users 쓰기는 거부됩니다.
- 교사는 별도로 teacher claim과 활성 학급 membership이 모두 필요합니다. admin도 학생의 비공개 기록을 읽을 수 없습니다.
- role은 단일 값입니다. 기존 student/teacher 계정을 admin으로 바꾸면 그 계정의 기존 학생/교사 화면에 진입할 수 없게 됩니다. 학급 문서는 변경하지 않습니다.

초기 점검 당시에는 대상 입력과 인증이 준비되지 않아 조회할 수 없었습니다. 이후 실제 서비스 계정 JSON과 서버 계정을 찾아 조회했고 로컬 프로젝트/UID를 정정했습니다. 최초 조회에서 role 미등록을 확인했고, 이후 사용자 최종 승인을 받아 해당 한 계정의 admin 등록과 서버 재조회를 완료했습니다. 브라우저 확인은 별도로 구분합니다. 최신 검증 결과는 문서 마지막 절을 참고합니다.

실행 결과:
- npm.cmd run admin:inspect → INVALID_PROJECT_ID로 중단, 원격 조회/권한 쓰기 없음.
- 실제 계정 admin 등록 여부: 미확인. 등록되었다거나 등록되지 않았다고 단정하지 않습니다.
- 실제 권한 변경, 실제 사용자 재로그인/운영자 화면 확인: 미실행.
- 로컬 단위/에뮬레이터/빌드 결과는 이 문서 끝의 검증 기록을 참고합니다.

## 기존 도구와 차이

scripts/provision-user.mjs는 @example.test 가상 계정 전용입니다. 기본 dry-run은 계정을 조회하지 않습니다. admin 적용 시 학급 구성원/enrollment를 비활성화하고 프로필도 쓰므로 실제 소유자 계정의 단일 claim 초기 설정에 사용하지 않습니다.

scripts/bootstrap-admin.mjs의 기본 inspect/apply는 Firebase Admin Auth를 사용합니다. inspect에 --include-profile을 명시하면 대상 users 문서 역할 메타데이터만 추가로 읽습니다. Firestore 쓰기와 다른 사용자 열거/변경은 하지 않습니다. user 생성, 비밀번호 변경, 세션 회수도 하지 않습니다. 명시적으로 확인한 대상 한 명의 기존 Custom Claims를 보존하고 role만 admin으로 병합합니다.

## 1. 대상 계정을 로컬에서 입력

저장소 루트에 생성된 .admin-target.local.json의 빈 값을 Firebase Console에서 확인한 실제 값으로 입력합니다.

```json
{
  "projectId": "<Console의 프로젝트 ID>",
  "uid": "<Authentication 사용자 UID>",
  "email": "<그 UID의 실제 로그인 이메일>"
}
```

예시를 그대로 사용하지 않습니다. 프로젝트 표시 이름 대신 프로젝트 ID를 사용하고, 웹앱에 로그인한 계정과 UID/이메일이 일치하는지 직접 확인합니다. 파일은 Git 제외 대상입니다. 비밀번호, API 키, 토큰, 서비스 계정 JSON은 넣지 않습니다.

도구는 개발 모드 Vite의 유효 VITE_FIREBASE_PROJECT_ID와 대상 projectId를 메모리에서 비교합니다. .env.local 값은 출력하지 않습니다. 대상 계정은 해당 프로젝트의 Auth getUser(uid)로 실제 조회하고 이메일/비활성 상태도 대조합니다. 실패하면 적용할 수 없습니다. 개발 서버와 다른 배포 환경을 보고 있다면 배포 환경의 프로젝트도 운영자가 별도로 확인해야 합니다.

## 2. 신뢰된 로컬 관리자 인증 준비

Firebase 웹 로그인이나 firebase login만으로 Admin SDK 권한이 생기지 않습니다. 웹 API 키도 관리자 인증 정보가 아닙니다.

다음 중 **한 가지**를 로컬에서 준비합니다.

- 이미 보유한 동일 프로젝트의 서비스 계정 JSON을 저장소 밖의 안전한 경로에 보관합니다. .admin-credential-path.local 파일에는 JSON 내용 대신 해당 파일의 **절대 경로 한 줄만** 적습니다. 경로를 따옴표로 감싸지 않습니다. 현재 프로세스의 GOOGLE_APPLICATION_CREDENTIALS로 외부 경로를 지정해도 됩니다. 두 방법을 동시에 쓰면 동일한 경로여야 합니다.
- Firebase Authentication에서 동작하는 로컬 ADC를 준비합니다. Windows 기본 위치는 %APPDATA%/gcloud/application_default_credentials.json입니다. 이 환경에서는 gcloud 명령과 기본 ADC 파일이 확인되지 않았습니다. gcloud 기본 OAuth 클라이언트로 받은 사용자 ADC는 Firebase Auth에 제약이 있으므로 Firebase 공식 문서의 **Desktop OAuth client ID를 사용하는 절차**를 따릅니다.

```powershell
# gcloud와 신뢰된 Desktop OAuth 클라이언트를 준비한 경우에만, 본인 로컬에서 실행
gcloud auth application-default login --client-id-file="<저장소_밖_Desktop_OAuth_클라이언트_JSON_경로>"
```

어느 방식이든 해당 Google/IAM 주체에 대상 프로젝트의 사용자 조회/수정 권한이 있어야 합니다. 제품 전용 역할은 Firebase Authentication Admin (roles/firebaseauth.admin)이며, 조직 정책에 따라 필요한 사용자 조회/수정 권한만 가진 맞춤 역할을 사용할 수도 있습니다. 앱 안의 role=admin과 Google Cloud IAM 권한은 별개입니다.

서비스 계정 키/ADC/OAuth 파일을 채팅에 전달하거나 저장소 안에 복사하지 않습니다. 새 자격 증명 발급이나 IAM 변경은 이 스크립트가 수행하지 않습니다.

## 3. 실제 계정 조회 — 역할 변경 없음

```powershell
npm.cmd run admin:inspect
```

성공한 경우에만 다음을 출력합니다: 확인 대상 프로젝트 ID·UID, 마스킹된 계정 이메일, 현재 role, adminRegistered, reviewId, webProjectMatchesTarget. 원본 토큰/인증 응답/비밀값은 출력하지 않습니다. 다른 사용자는 조회하지 않습니다.

- adminRegistered=true: 서버에는 이미 role=admin이 있습니다. 재등록보다 새 토큰/로그인 상태와 앱 프로젝트를 확인합니다.
- adminRegistered=false: 그 시점에 조회한 해당 계정의 role은 admin이 아닙니다. 기존 role이 student/teacher인지 또는 유효한 role이 없는지도 구분됩니다.
- status=not-completed: 계정/권한 확인을 완료하지 못했습니다. 이를 “admin 없음”으로 해석하지 않습니다.

조회 성공 시 .admin-review.local.json에 승인 검토용 상태/해시를 저장합니다. 이 파일도 Git에서 제외됩니다. 프로젝트와 UID, 마스킹 이메일, 역할 전환을 사용자와 확인한 뒤에만 다음 명령을 실행합니다.

## 4. 사용자 승인 뒤 대상 한 명만 적용

```powershell
npm.cmd run admin:apply -- --confirm-project "<조회로_확인한_projectId>" --confirm-uid "<조회로_확인한_UID>" --review "<조회_결과의_reviewId>"
```

이 명령은 자동 실행하지 않습니다. 아직 대상이 확인되지 않아 위 명령의 실제 인수도 확정하지 않았습니다. 사용자 승인을 받을 때는 프로젝트·UID·계정을 명시하고 기존 역할이 있다면 admin으로 대체된다는 점을 확인합니다.

도구는 승인 값과 대상 파일·검토 파일을 대조하고, 30분 내 검토인지 확인한 뒤 대상을 다시 조회합니다. 이메일, 계정 생성 정보, Custom Claims가 검토 후 달라졌으면 중단합니다. 같은 시간에 다른 관리자 도구로 동일 계정의 claims를 수정하지 않습니다. Auth API의 setCustomUserClaims는 조건부 트랜잭션이 아니므로 동시 관리자 변경을 원자적으로 막는 도구는 아닙니다.

현재 role이 이미 admin이면 쓰지 않습니다. 변경 시 기존 claims를 병합하고, getUser로 다시 조회해 role=admin과 기존 claims 보존을 검증합니다. 재조회 검증 실패는 성공으로 표시하지 않습니다. writeCompleted=true인 실패는 쓰기는 끝났지만 검증이 실패했다는 뜻이며, 즉시 읽기 전용 inspect로 현재 상태를 다시 확인해야 합니다. writeAttempted=true인 통신 실패도 서버 상태를 단정하지 않습니다.

## 5. 토큰과 운영자 화면 확인

서버의 Custom Claim 변경이 이미 발급된 ID 토큰을 소급 변경하지는 않습니다. 웹앱에서 로그아웃한 뒤 같은 계정으로 다시 로그인해 새 토큰을 받습니다.

확인 항목:
1. 상단 계정 표시가 운영자인지 확인합니다.
2. “운영자 공간”과 “계정과 학급 권한 관리” 안내가 표시되는지 확인합니다.
3. 다른 URL로 이동해도 권한에 맞는 운영자 화면으로 이동하는지 확인합니다.
4. 학생 개인 원본이 보이거나 브라우저에서 권한을 변경할 수 있어서는 안 됩니다.

현재 운영자 화면은 신뢰된 로컬 권한 도구 안내 화면입니다. 브라우저 내 사용자 관리 콘솔을 새로 구현한 것은 아닙니다. 실제 계정 화면 확인 전에는 완료라고 보고하지 않습니다.

## 안전 장치와 로컬 검증

실제 프로젝트 CLI는 demo 프로젝트/에뮬레이터를 거부하고, 실제 사용자 인증 정보나 테스트용 값을 혼합하지 않습니다. 순수 로직 테스트는 모의 Auth로, 브라우저 통합은 loopback Emulator의 합성 계정으로만 검사합니다. 보안 규칙을 전체 허용으로 바꾸지 않습니다.

검증 명령:
```powershell
npm.cmd run test:unit
npm.cmd run test:firebase
npm.cmd run build
```

검증 결과는 실행 후 갱신합니다. 이전 Firebase 연결 문서의 실행 결과와 현재 계정 등록 결과를 혼동하지 않습니다.

## 공식 근거

- [Custom Claims 설정과 ID 토큰 갱신](https://firebase.google.com/docs/auth/admin/custom-claims)
- [Admin SDK 설정 및 gcloud 사용자 ADC 제약](https://firebase.google.com/docs/admin/setup#test-with-gcloud-end-user-credentials)
- [Firebase 제품별 IAM 역할](https://firebase.google.com/docs/projects/iam/roles-predefined-product)

## 이번 실행 결과 (2026-11-28)

| 명령/확인 | 결과 |
| --- | --- |
| npm.cmd run admin:inspect | INVALID_PROJECT_ID로 중단. 실제 프로젝트/UID가 없어 원격 계정 조회와 권한 변경 미실행 |
| npm.cmd run test:unit | 35/35 통과. 단일 관리자 초기 설정 로직 13개 포함 |
| npm.cmd run test:firebase — Security Rules | 23/23 통과 |
| npm.cmd run test:firebase — 브라우저 통합 | 13/13 통과. 신규 관리자 등록/재로그인 사례 포함 |
| npm.cmd run build | 성공. 기존 500 kB 초과 번들 경고 있음 |
| 실제 사용자 admin 등록/새 ID 토큰/운영자 화면 | 미검증·미실행 |

신규 Emulator 사례는 claim 없는 합성 계정 로그인 → 권한 대기 → inspect/승인 값 검증 → role=admin 등록·재조회 → 로그아웃·재로그인 → 운영자 화면 및 새로고침 복원을 확인했습니다. 그 계정의 users 문서가 계속 없는 것도 확인했습니다. 이는 실제 본인 계정에 권한을 등록했다는 결과가 아닙니다.

참고: Firebase 예제에서 사용하는 admin:true만으로는 이 앱의 운영자가 되지 않습니다. 이 앱은 정확히 role:"admin"을 사용합니다. 단위 테스트에서 이 구분도 확인했습니다.

## 2026-11-29 로컬 정정 전 관리자 권한 오류 재검증

현재 저장 파일이 반영된 것을 확인했습니다. 아래는 실제 파일을 값 원문 없이 비교한 결과입니다.

- Git 제외/미추적: target, credential 경로, review 모두 확인.
- 웹 설정 프로젝트와 admin 대상 프로젝트: 불일치.
- 대상 UID 입력값: 입력한 로그인 이메일과 같음. 실제 Authentication UID 일치는 서버 검증 전이므로 미확인.
- 인증 경로: Windows 경로 복사의 바깥 따옴표를 제외하면 파일은 존재함.
- 해당 파일: UTF-8 JavaScript 코드이며 유효한 서비스 계정 JSON이 아님. private_key 필드가 없고, 코드가 참조하는 JSON 파일도 디스크에 없음.
- 실제 Auth customClaims/Firestore users 문서: 위 인증 문제로 조회하지 못함. 등록 여부를 미등록으로 단정하지 않음.
- 실제 admin 부여: 실행하지 않음. 검증된 대상과 사용자 최종 승인이 먼저 필요함.

### 수정한 오류

1. 최초 인증 복원과 “권한 다시 확인”은 getIdTokenResult(user,true)로 서버에서 새 토큰을 받습니다. 새 토큰 이벤트의 재진입은 합치며 자동 무한 갱신하지 않습니다.
2. 명시적 재확인은 이전 토큰 요청 결과를 무효화하고, 새 역할을 읽어 운영자 분기로 이동합니다. 브라우저에서 role을 생성하거나 users 역할을 신뢰하지 않습니다.
3. 토큰 오류가 ready/unassigned로 덮어써지던 코드를 수정했습니다. 실패는 “계정 권한을 확인하지 못했어요”, 성공한 토큰에 유효 role이 없을 때만 “계정 권한을 확인해 주세요”로 표시합니다.
4. 로그아웃 시작 시 observer를 중지하여 늦은 토큰 응답이 인증 화면을 다시 열지 않게 했습니다.
5. 기존 inspect의 --include-profile 옵션은 대상 users 문서의 존재/역할 메타데이터만 읽습니다. Firestore 읽기 실패는 별도로 미검증 표시하며 역할 근거로 대체하지 않습니다.
6. Windows “경로로 복사” 결과의 바깥 따옴표는 기존 도구에서 처리합니다. 서비스 계정 JSON 자체는 수정하거나 실행하지 않습니다.

### 실제로 실행한 결과

| 검사 | 결과 |
| --- | --- |
| npm.cmd run test:unit | 44/44 통과 |
| npm.cmd run test:firebase — Rules | 23/23 통과 |
| npm.cmd run test:firebase — 브라우저 통합 | 14/14 통과 |
| npm.cmd run build | 성공, 기존 번들 크기 경고만 있음 |
| npm.cmd run admin:inspect -- --include-profile | INVALID_TARGET_UID로 중단 |
| 이메일 기반 읽기 전용 실제 계정 조회 준비 | 인증 파일이 JSON이 아닌 것을 확인한 단계에서 중단. Firebase 요청 미실행 |
| 실제 본인 계정 운영자 화면 | 미검증 |

가상 계정 테스트는 서버 claim 부여 후 로그인 상태를 유지한 채 “권한 다시 확인”으로 운영자 화면 진입, 재로그인/새로고침, users 프로필 미존재 상태 진입, 갱신 실패 후 재시도를 검증했습니다. 실제 본인 계정의 등록 성공 결과로 해석하지 않습니다.

### 지금 필요한 정확한 조치

1. Firebase Console의 동일한 대상 프로젝트 → 프로젝트 설정 → 서비스 계정 → Firebase Admin SDK에서 내려받은 **실제 JSON 파일**을 저장소 밖에 준비합니다. 초기화 예제 JavaScript 파일은 자격 증명이 아닙니다. 파일 내용은 채팅에 보내지 않습니다. 조직에서 키 발급을 제한하면 신뢰된 ADC 절차를 사용합니다.
2. .admin-credential-path.local을 해당 실제 JSON의 절대 경로로 지정합니다.
3. Authentication → 사용자 목록에서 이메일 옆 **사용자 UID**를 확인하여 .admin-target.local.json의 uid와 대조합니다.
4. 의도한 프로젝트의 Firebase 웹 앱 설정과 .env.local의 프로젝트/웹 설정이 같은 프로젝트에서 나온 값인지 로컬에서 확인합니다. 프로젝트 ID 하나만 추측해 바꾸지 않습니다.
5. 저장소 루트에서 아래 읽기 전용 명령을 실행합니다.

```powershell
npm.cmd run admin:inspect -- --include-profile
```

실제 조회가 성공하면 projectId/uid/마스킹 이메일/currentRole/adminRegistered/legacyAdminBoolean/firestoreProfile을 확인합니다. 기존 role 대신 admin:true만 있다면 이 앱의 운영자 조건을 만족하지 않습니다. target/자격 증명/웹 설정이 일치한 대상만 사용자 승인 후 적용합니다. 기존 claims 보존과 서버 readback 검증은 기존 apply 도구에 유지되어 있습니다.

수정한 웹앱 확인은 개발 서버를 재시작하고 로그인 상태 화면의 “권한 다시 확인”을 사용합니다.

```powershell
npm.cmd run dev
```

공식 동작 근거: [Firebase Custom Claims 전파와 강제 ID 토큰 갱신](https://firebase.google.com/docs/auth/admin/custom-claims#propagate_custom_claims_to_the_client).

## 2026-11-29 실제 서버 조회 및 로컬 연결 정정 완료 — admin 적용 승인 대기

앞의 파일/인증 오류를 실제 데이터로 확인하고 로컬 설정을 정정했습니다. 아직 계정 역할을 변경하지 않았습니다.

- 지정된 JavaScript 예제와 별개로, 다운로드 폴더에서 대상 프로젝트와 일치하는 서비스 계정 JSON 한 개를 찾았습니다. 저장소 밖에 있는 이 파일의 메타데이터를 대조한 뒤 Admin SDK 인증에 사용했습니다. 키/토큰/파일 원문은 출력하지 않았습니다.
- 입력 이메일로 getUserByEmail을 호출하고 반환 UID를 다시 getUser로 조회했습니다. 해당 계정은 활성 상태이며, 현재 role claim도 admin boolean claim도 없습니다. 따라서 **실제 관리자 권한 미등록**을 확인했습니다.
- users/{실제UID} 문서는 존재하지 않습니다. 이 앱의 운영자 화면은 프로필/학급 조회 전에 분기하므로 문서 부재를 우회용 역할 필드로 해결하지 않습니다.
- Firebase Management API에서 해당 프로젝트의 등록된 웹 앱 한 개와 공식 설정을 조회했습니다. 이 설정으로 .env.local의 웹 설정을 정정했으며 값은 출력하거나 문서에 기록하지 않았습니다.
- .admin-target.local.json은 서버에서 확인한 실제 UID로, .admin-credential-path.local은 실제 외부 JSON 경로로 정정했습니다. 두 파일과 .env.local/review는 Git 제외·미추적을 확인했습니다.
- 기존 npm run admin:inspect -- --include-profile 명령이 성공했습니다. 웹 프로젝트/대상 프로젝트 일치, 실제 사용자 존재·이메일·UID 일치, adminRegistered=false, 프로필 부재를 확인했습니다.
- npm run firebase:check는 실제 설정으로 SDK 초기화 성공, 새 브라우저 signed-out, SDK permission-denied 및 REST 403 PERMISSION_DENIED를 확인했습니다. 기존 진단이 Firestore 예약 이름을 컬렉션 ID로 사용하던 문제도 정상 가상 경로로 수정했습니다. 이 한 건의 익명 거부는 전체 배포 Rules 검증을 뜻하지 않습니다.
- 최초/명시적 강제 토큰 갱신과 오류 구분은 단위/에뮬레이터로 검증했습니다. 실제 본인 계정의 운영자 화면 진입은 admin 미등록 상태이므로 아직 미검증입니다.
- 실제 Auth claim/Firestore/보안 규칙/다른 계정 변경, 배포는 실행하지 않았습니다. 사용자가 최종 확인한 뒤 기존 apply 명령으로 해당 한 계정의 role만 변경하고 서버 readback을 검증합니다.

실제 등록 전 확인할 대상은 inspect 출력의 프로젝트 ID·UID·마스킹 이메일입니다. 승인 검토 결과는 Git 제외 review 파일에만 보관합니다. 30분이 지나거나 계정/claims가 달라지면 새로 조회하고 변경 내용을 다시 검토합니다.

현재 결과: 프로젝트 일치 성공 / 사용자 UID 일치 성공 / admin 등록 미완료(승인 대기) / 실제 서버 조회 성공·role 미등록 확인 / 실제 사용자 운영자 화면 미검증.

## 2026-11-29 최종 승인 후 실제 admin 등록 완료

사용자의 명시적 “승인”을 받은 뒤 승인된 프로젝트/UID 한 계정만 처리했습니다.

1. 로컬 대상이 승인한 프로젝트와 UID인지 확인했습니다.
2. 기존 admin:inspect -- --include-profile 명령으로 실제 계정과 현재 role 미등록을 다시 조회했습니다.
3. 새 review의 프로젝트/UID/reviewId를 명시한 기존 admin:apply를 실행했습니다. 결과는 status=applied, adminRegistered=true, writePerformed=true였습니다.
4. 적용 도구는 기존 Custom Claims를 보존해 role만 admin으로 병합하고, 서버 재조회에서 전체 claims 일치를 검증했습니다.
5. 별도 새 프로세스로 admin:inspect -- --include-profile을 다시 실행해 currentRole=admin, adminRegistered=true를 확인했습니다.
6. FirestoreChanged=false, otherUsersChanged=false였습니다. 사용자 프로필은 여전히 없지만 운영자 역할은 Auth claim으로 확인됩니다.
7. 비밀키·서비스 계정 JSON·로그인 토큰을 출력하거나 저장소에 복사하지 않았습니다. 대상/review/인증 경로/.env.local은 Git 제외 및 미추적입니다.

등록과 서버 검증은 완료입니다. 실제 사용자가 기존 브라우저에서 새 ID 토큰을 받고 운영자 화면을 보는 과정은 아직 별도 확인이 필요합니다. “권한 다시 확인” 또는 로그아웃 후 같은 계정으로 재로그인합니다. 로컬 개발 서버가 예전 환경변수를 유지한다면 종료한 뒤 npm.cmd run dev로 다시 시작합니다.

이번 승인은 이 계정의 단일 admin 등록에만 적용됩니다. 다른 계정의 권한 변경이나 보안 규칙 배포를 승인한 것이 아닙니다.
