# 단일 계정 운영자 권한 초기 설정

## 확인한 원인과 현재 상태

앱의 권한 원천은 Firebase Authentication ID 토큰의 Custom Claims 중 **role**입니다. 값은 student, teacher, admin만 허용합니다.

- src/firebase/auth.js: trustedRole 및 observeSession은 getIdTokenResult(user)의 claims.role을 읽습니다.
- src/main.js: 역할이 확인되지 않으면 권한 대기 안내를 표시합니다. 역할 조회 오류도 현재 이 안내로 표시될 수 있으므로 화면만으로 서버에 admin이 없다고 단정하지 않습니다.
- src/main.js: admin이면 FirebaseRepository 연결 전에 운영자 화면으로 이동합니다. users/{uid} 문서나 학급 배정은 운영자 화면 진입의 필수 조건이 아닙니다.
- firestore.rules: request.auth.token.role == 'admin'을 사용하므로 앱과 같은 Custom Claim을 봅니다. users 문서의 role 필드는 권한을 부여하지 못하며 클라이언트 users 쓰기는 거부됩니다.
- 교사는 별도로 teacher claim과 활성 학급 membership이 모두 필요합니다. admin도 학생의 비공개 기록을 읽을 수 없습니다.
- role은 단일 값입니다. 기존 student/teacher 계정을 admin으로 바꾸면 그 계정의 기존 학생/교사 화면에 진입할 수 없게 됩니다. 학급 문서는 변경하지 않습니다.

이 작업에서 실제 계정의 Custom Claims는 아직 조회하지 못했습니다. 현재 대상 파일에는 실제 식별자가 없으며, 관리자용 명시적 인증 파일/표준 로컬 ADC도 발견되지 않았습니다. 사용자에게 받은 JSON은 설명용 자리표시자였으므로 실제 프로젝트/UID로 사용하지 않았습니다.

실행 결과:
- npm.cmd run admin:inspect → INVALID_PROJECT_ID로 중단, 원격 조회/권한 쓰기 없음.
- 실제 계정 admin 등록 여부: 미확인. 등록되었다거나 등록되지 않았다고 단정하지 않습니다.
- 실제 권한 변경, 실제 사용자 재로그인/운영자 화면 확인: 미실행.
- 로컬 단위/에뮬레이터/빌드 결과는 이 문서 끝의 검증 기록을 참고합니다.

## 기존 도구와 차이

scripts/provision-user.mjs는 @example.test 가상 계정 전용입니다. 기본 dry-run은 계정을 조회하지 않습니다. admin 적용 시 학급 구성원/enrollment를 비활성화하고 프로필도 쓰므로 실제 소유자 계정의 단일 claim 초기 설정에 사용하지 않습니다.

새 scripts/bootstrap-admin.mjs는 Firebase Admin **Auth만** 사용합니다. Firestore를 조회하거나 쓰지 않으며, 다른 사용자를 열거하거나 변경하지 않습니다. user 생성, 비밀번호 변경, 세션 회수도 하지 않습니다. 명시적으로 확인한 대상 한 명의 기존 Custom Claims를 보존하고 role만 admin으로 병합합니다.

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
