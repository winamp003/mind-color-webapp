# Firebase 2단계 설정과 운영 경계

**학생 진입 최신 변경:** 학생 시작은 관리자 함수의 역할 생성에 의존하지 않고 최신 Firebase student claim만 확인합니다. 관리자 승인 없는 자기 student 부여는 제거했습니다. Firebase/AI를 연결하지 않는 개발 체험과 전체 학생 활동은 [학생 시작 안내](STUDENT_START.md)를 확인합니다.


**2026-11-29 최신 상태:** 승인된 Firestore 규칙의 실제 배포·서버 일치 검증이 완료됐습니다. 인덱스는 생성 권한 부족으로 미완료입니다. 현재 상태와 프로젝트 소유자 로그인 명령은 [배포 결과](FIRESTORE_DEPLOYMENT.md)를 확인합니다.


현재는 테스트 계정과 가상 데이터로 인증·권한을 검증하는 단계입니다. 실제 Firebase 설정이 없으면 앱은 개인 기록을 불러오지 않습니다. 에뮬레이터 통과를 실제 프로젝트 접속·배포 완료로 설명하지 않습니다.

## Console에서 직접 설정할 사항

1. 테스트 전용 Firebase 프로젝트를 만들고 웹 앱을 등록합니다.
2. Authentication > 로그인 방법에서 이메일/비밀번호를 활성화합니다.
3. Authentication > 사용자에서 실제 학생 정보 대신 `@example.test` 테스트 계정을 만듭니다. 브라우저 회원가입이나 역할 선택은 제공하지 않습니다.
4. Cloud Firestore를 만들고 저장소의 `firestore.rules`를 배포합니다. 전체 공개 테스트 모드 규칙은 사용하지 않습니다.
5. Authentication의 승인된 도메인에 개발/운영에 사용할 도메인을 등록합니다. localhost도 Console에 등록되어 있는지 직접 확인합니다.
6. 웹 앱 설정을 `.env.example`에서 복사한 `.env.local`에 입력하고 개발 서버를 다시 시작합니다. 실제 값이 없는 예시를 임의 값으로 채우지 않습니다.
7. 신뢰된 Admin SDK 환경에서 테스트 사용자의 `role` claim과 학급 구성원·enrollment mirror를 지정합니다. `users` 문서에 role 필드를 쓰는 것으로 권한이 생기지 않습니다.
8. 승인된 학급의 `activities/color-day` 등 활동 문서를 신뢰된 환경에서 등록합니다. 활동이 없으면 개인 기록은 쓸 수 있으나 과제 제출은 비활성화됩니다.
9. 필요한 색인을 배포하고 테스트 계정으로 다시 검증합니다. `firestore.indexes.json`에는 교사 학급 현황의 members 역할/상태 조회 색인이 포함되어 있습니다.

신뢰된 운영자가 Firebase CLI로 테스트 프로젝트를 명시하여 규칙/색인을 배포할 수 있습니다. 이 작업에서는 실제 프로젝트에 배포하지 않았습니다.

```sh
npx.cmd firebase deploy --only "firestore:rules,firestore:indexes" --project "<실제_테스트_프로젝트_ID>"
```

## 역할과 학급 권한

Firebase ID 토큰의 Custom Claim `role`만 사용하며 허용 값은 `student`, `teacher`, `admin`입니다. 브라우저의 URL, localStorage, 환경변수, 사용자 수정 가능한 Firestore 필드는 권한 근거가 아닙니다.

- 학생: 자신의 개인 원본과 자신이 만든 공유본·제출본만 접근합니다.
- 교사: teacher claim과 해당 학급의 `members/{uid}`에 `role=teacher`, `status=active`가 모두 필요합니다.
- 운영자: 프로필·학급 메타데이터를 읽는 역할이며 학생 개인 감정 기록의 우회 열람 권한이 아닙니다.
- 프로필, 구성원, enrollment mirror, 학급, 활동의 클라이언트 쓰기는 금지됩니다.

Admin SDK는 Rules를 우회하므로 운영 도구 자격 증명과 실행 환경의 IAM도 제한해야 합니다. 역할 변경 후에는 로그아웃·재로그인으로 새 토큰을 받아야 합니다. 기존 ID 토큰에는 만료 전까지 이전 claim이 남을 수 있습니다. 긴급 교사 권한 회수에는 학급 구성원 비활성화와 인증 세션 회수를 함께 적용합니다. refresh token 회수만으로 이미 발급된 모든 ID 토큰이 즉시 무효화된다고 가정하지 않습니다.

## 데이터 모델

| 경로 | 내용 |
| --- | --- |
| `users/{uid}` | 표시 이름, 생성·수정 시각 |
| `users/{uid}/enrollments/{classId}` | 신뢰된 학급 배정 검색용 mirror |
| `classes/{classId}` | 학급 정보 |
| `classes/{classId}/members/{uid}` | 역할·승인 상태·표시 이름 |
| `privateRecords/{uid}/records/{recordId}` | 학생 개인 원본 |
| `classes/{classId}/sharedRecords/{recordId}` | 명시적으로 공유한 사본 |
| `classes/{classId}/activities/{activityId}` | 수행평가 활동 |
| `classes/{classId}/activities/{activityId}/submissions/{recordId}` | 최초 제출 당시 사본과 active 상태 |
| `classes/{classId}/feedback/{targetId}` | 공유본/제출본에 대한 교사 피드백 |

원본과 사본은 작성자 UID와 생성·수정 시각을 관리합니다. `authorUid`와 `createdAt`을 바꿀 수 없고 서버 시각을 요구합니다. 비밀번호는 Authentication에서만 처리합니다.

공유 사본은 학생의 현재 개인 원본과 내용이 일치해야 합니다. 원본 수정과 공유 사본 갱신은 배치 쓰기를 사용하고 Rules의 `getAfter`로 확인합니다. 다른 학생의 원본이나 작성자 UID로 공유를 위조할 수 없습니다.

제출 사본은 최초 제출 당시의 내용으로 보존합니다. 개인 원본을 수정해도 제출 사본은 바뀌지 않습니다. 취소는 `active=false`로 교사 접근을 차단합니다. 재동의는 최초 사본의 active 상태만 바꾸며 본문을 덮어쓰지 않습니다. 이번 단계는 개인 원본/제출본 삭제를 허용하지 않습니다. 운영 서비스의 보관 기간·삭제·동의 정책은 실제 학생 데이터 사용 전에 별도로 정해야 합니다.

공유 삭제/제출 취소 후에는 해당 대상의 피드백에도 접근할 수 없습니다. 피드백은 컬렉션 전체 조회 대신 결정된 문서 ID로만 읽고, 다른 교사가 작성한 피드백은 수정하지 않습니다.

## 로컬 에뮬레이터

Node.js 22.12+, Java 21+를 사용합니다. 이 Windows 환경에서는 공식 배포본의 체크섬을 확인한 Temurin JRE를 `.tools/java/`에 준비했으며 Git에서 제외했습니다. 시스템 Java 설정은 바꾸지 않았습니다.

```sh
npm run test:rules
npm run test:firebase
npm run emulators
```

`demo-mind-color`는 로컬 테스트 전용 식별자이며 실제 프로젝트가 아닙니다. 통합 테스트의 키/앱 ID도 명시적인 에뮬레이터 표식입니다. 실제 설정으로 사용하지 않습니다. 앱은 개발 환경·demo 프로젝트·loopback 호스트를 모두 확인하고, 운영 빌드에서 에뮬레이터 연결을 거부합니다.

통합 테스트는 규칙 검증 → 가상 계정 시드 → 실제 Auth/Firestore 에뮬레이터와 Chrome UI 검증 순서입니다. 규칙 테스트가 DB를 초기화하므로 시드는 그 뒤 실행합니다. 실행기는 임시 비밀번호를 메모리에서 생성하고 출력하지 않습니다. Firebase CLI에는 비밀번호·키를 포함한 일반 환경변수를 넘기지 않으며, 필요한 실행 경로만 전달해 CLI 디버그 로그의 환경변수 노출을 예방합니다.

수동 체험은 별도 터미널에서 `npm run emulators`를 실행한 뒤 다음 값을 로컬 프로세스 환경에 설정합니다.

- `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`
- `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`
- `MIND_COLOR_TEST_PASSWORD`: 직접 정한 12자 이상 임시 테스트 비밀번호, 로그/소스에 넣지 않음

그 뒤 `npm run seed:emulator`를 실행합니다. 가상 계정은 `student-a`, `student-b`, `teacher-approved`, `teacher-unapproved`, `admin`이고 이메일은 각각 UID에 `@example.test`를 붙인 값입니다. 학급은 `class-demo`, 활동은 `color-day`입니다.

브라우저 수동 체험용 `.env.local`에서는 로컬 연결을 명시해야 합니다. 아래 값은 에뮬레이터 표식이며 실제 Firebase 설정이 아닙니다.

```dotenv
VITE_FIREBASE_API_KEY=emulator-only-not-a-real-key
VITE_FIREBASE_AUTH_DOMAIN=demo-mind-color.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=demo-mind-color
VITE_FIREBASE_APP_ID=emulator-only-not-a-real-app
VITE_FIREBASE_USE_EMULATORS=true
VITE_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1
VITE_FIREBASE_AUTH_EMULATOR_PORT=9099
VITE_FIREBASE_FIRESTORE_EMULATOR_HOST=127.0.0.1
VITE_FIREBASE_FIRESTORE_EMULATOR_PORT=8080
```

실제 프로젝트용 `.env.local`과 섞지 마세요. 에뮬레이터 데이터는 기본적으로 종료 시 사라집니다. 실제 학생 데이터를 시드에 추가하지 않습니다.

## 신뢰된 테스트 계정 권한 배정

`scripts/provision-user.mjs`는 브라우저 코드가 아닌 운영자 전용 도구입니다. `@example.test` 테스트 계정만 처리하고 기본 실행은 dry run입니다.

필요한 운영자 환경변수:

| 변수 | 용도 |
| --- | --- |
| `GOOGLE_CLOUD_PROJECT` | 실제 테스트 프로젝트 ID |
| `MIND_COLOR_PROVISION_UID` | Console에서 만든 테스트 계정 UID |
| `MIND_COLOR_PROVISION_ROLE` | student / teacher / admin 중 명시적 역할 |
| `MIND_COLOR_PROVISION_DISPLAY_NAME` | 가상 표시 이름 |
| `MIND_COLOR_PROVISION_CLASS_ID` | 배정할 학급 ID, 운영자는 배정하지 않음 |
| `MIND_COLOR_PROVISION_CLASS_NAME` | 학급 이름 |
| `GOOGLE_APPLICATION_CREDENTIALS` | 필요 시 저장소 밖의 자격 증명 파일 경로, 또는 실행 환경의 ADC 사용 |

```sh
node scripts/provision-user.mjs
# 출력된 대상 계획을 검토한 신뢰된 운영자가 직접 실행
node scripts/provision-user.mjs --apply
```

브라우저에서 도구를 호출하거나 자격 증명을 전달하지 않습니다. 서비스 계정 JSON은 저장소 안에 두지 않습니다. Auth claims와 Firestore 배정은 서로 다른 서비스이므로 중간 실패 시 두 상태를 점검·복구해야 합니다. 실제 클라우드의 `--apply`는 이번 작업에서 실행하지 않았습니다.

## 사진·캐시·기존 데이터

사진과 파일명은 Firestore나 Firebase Storage로 전송하지 않습니다. 선택·기기 내 압축·미리보기만 유지합니다. 미리보기는 현재 탭 메모리에만 있어 새로고침이나 로그아웃 후 사라집니다.

Firestore는 메모리 캐시를 사용하며 디스크 오프라인 캐시를 켜지 않습니다. 인증/계정 변경 때 화면 데이터와 구독을 지우고 로그아웃 후 페이지를 다시 로드합니다. 1단계 localStorage 기록을 읽거나 새 계정으로 자동 업로드하지 않습니다.

## App Check 도입 지점

현재 App Check가 실제 프로젝트에 등록·강제되었다고 가정하지 않습니다.

1. Console에서 웹 앱의 App Check와 reCAPTCHA Enterprise 제공자를 등록합니다.
2. `src/firebase/client.js`의 `initializeApp` 직후, Auth/Firestore 접근 전에 `initializeAppCheck`를 실행합니다. 코드에 해당 지점을 표시했습니다.
3. 공개 사이트 키는 다음 단계의 `VITE_FIREBASE_APPCHECK_SITE_KEY`로 관리합니다. 비밀 키를 브라우저에 넣지 않습니다.
4. 정상 클라이언트 지표를 확인한 뒤 필요한 Firebase 서비스의 enforcement를 켭니다.
5. 개발용 debug token은 로컬/CI 비밀 저장소로만 관리하고 Git에 넣지 않습니다.

App Check는 Authentication과 Security Rules를 대체하지 않습니다.

## 다음 단계 환경변수

현재 필수 공개 설정은 `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`입니다. 선택 항목과 로컬 스위치는 `.env.example`을 따릅니다.

향후 App Check를 실제 도입할 때 `VITE_FIREBASE_APPCHECK_SITE_KEY`가 필요합니다. OpenAI는 이번 단계에서 사용하지 않으며, 향후 `OPENAI_API_KEY`는 Netlify Functions의 서버 환경변수로만 관리합니다. OpenAI 키에 `VITE_` 접두사를 붙이지 않습니다. RAG/Vector Store 환경변수는 다음 단계 설계가 정해지기 전 만들지 않습니다.

## 공식 참고 자료

- [Custom Claims](https://firebase.google.com/docs/auth/admin/custom-claims)
- [보안 규칙 에뮬레이터 테스트](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
- [메모리·오프라인 캐시](https://firebase.google.com/docs/firestore/manage-data/enable-offline)
- [웹 App Check](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)
## 학급 이동 후 동의 철회

공유 상태는 현재 선택한 학급의 범위로 표시합니다. 다른 학급에 남아 있는 동의는 상단 학급 선택으로 각각 확인합니다. 이전 학급의 학생 enrollment mirror는 삭제하지 않고 `status=inactive`로 남겨 학생의 철회 경로를 유지합니다. 신뢰된 배정 도구도 이를 유지합니다.

이전 학급의 학생은 자기 공유본·제출본과 철회에 필요한 학급/활동 메타데이터만 읽습니다. 다른 학생의 기록·학급 명단을 읽거나 새 공유·제출을 하거나 취소한 제출을 다시 활성화할 수 없습니다. 기존 공유를 유지하면서 개인 원본을 수정하면 이전 학급의 사본은 갱신하지 않습니다.

관리자가 Console/다른 도구에서 과거 enrollment mirror를 삭제하면 클라이언트의 이전 학급 탐색 경로가 사라집니다. 관리자는 mirror를 유지하거나 해당 학급의 모든 공유본/활성 제출 동의를 신뢰된 환경에서 정리해야 합니다. 운영 서비스의 탈퇴·보관·삭제 정책은 실제 학생 데이터 도입 전에 확정합니다.

교사 화면은 서버 확인이 되지 않는 캐시 스냅샷을 표시하지 않으며, 브라우저 오프라인 이벤트 때 기록/피드백/명단을 비웁니다. 재연결 후에는 서버 권한과 동의를 다시 확인합니다. 로그인 통합 테스트의 trace는 임시 비밀번호가 추적 파일에 기록되지 않도록 비활성화했습니다.
## 실제 연결 재확인

2026-11-28 재점검 결과와 Console 점검 순서, 배포 전 확인, 테스트 계정 생성부터 비공개 저장·새로고침·격리·동의 철회까지의 수동 확인은 [FIREBASE_CONNECTION_CHECK.md](FIREBASE_CONNECTION_CHECK.md)를 따릅니다. 이번 재점검에서 실제 프로젝트 배포나 계정/기록 생성은 하지 않았습니다.

## Google 로그인

Google 계정 로그인과 기존 UID에 연결하는 기능은 [GOOGLE_LOGIN.md](GOOGLE_LOGIN.md)를 따릅니다. 현재 프로젝트의 Google 제공자는 활성화되어 있고 localhost가 승인되어 있습니다. 기존 관리자/학생/교사 계정은 먼저 기존 방식으로 로그인한 뒤 “Google 계정 연결”을 사용합니다. Google 로그인에도 동일한 Custom Claims/학급 권한 규칙이 적용됩니다.

## 가입 대기 승인 설정

신규 Google 사용자는 역할 없이 가입 대기로 남습니다. 운영자가 UID와 이메일을 확인한 후 서버에서만 학생/교사 Custom Claim을 부여합니다. 실제 프로젝트의 현재 규칙은 전체 거부 상태여서 역할 승인과 별도로 검증된 로컬 Rules 배포가 필요합니다. 자동 배포는 수행하지 않았습니다. 로컬·Netlify 설정, 사용자 승인, 정확한 CLI 명령, 재로그인과 부분 실패 복구는 [가입 승인 절차](USER_APPROVAL.md)를 확인하세요.

## Google 학생 시작

일반 학생은 Google 로그인 후 **학생으로 시작**으로 본인의 student 역할을 서버에서 초기화할 수 있습니다. 학급·반·번호는 나중에 관리자가 배정하며 미배정 상태에서도 개인 기록을 사용할 수 있습니다. 교사·운영자 권한은 자동 부여하지 않습니다. 실제 프로젝트의 전체 거부 Rules는 별도 승인 후 로컬 규칙으로 배포해야 클라우드 기록 저장이 가능합니다. [현재 설정·배포·검증 절차](STUDENT_START.md)를 확인하세요.
