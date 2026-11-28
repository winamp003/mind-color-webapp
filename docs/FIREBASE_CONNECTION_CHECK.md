# Firebase 연결 확인 — 2026-11-28

현재 상태는 **웹 SDK 초기화 성공, 실제 프로젝트 연결 미완료**입니다. 기존 학생·교사 UI와 인증/데이터 구현은 변경하지 않았습니다. 실제 학생 데이터, 클라우드 쓰기, 규칙 배포, 계정 생성은 수행하지 않았습니다.

## 환경변수 확인

.env.example 및 src/firebase/client.js의 변수 이름과 .env.local의 존재 여부를 비교했습니다. 값은 출력·문서화하지 않았습니다.

| 변수 | 용도 | .env.local 존재 |
| --- | --- | --- |
| VITE_FIREBASE_API_KEY | Firebase 웹 설정 | 있음 |
| VITE_FIREBASE_AUTH_DOMAIN | Firebase Auth 도메인 | 있음 |
| VITE_FIREBASE_PROJECT_ID | 대상 프로젝트 | 있음 |
| VITE_FIREBASE_APP_ID | 등록한 웹 앱 ID | 있음 |
| VITE_FIREBASE_MESSAGING_SENDER_ID | 선택 항목 | 있음 |
| VITE_FIREBASE_STORAGE_BUCKET | 선택 항목, 이번 작업에서 업로드 안 함 | 있음 |

필수 네 항목은 예시 파일·실제 소스·개발 모드 유효 설정에서 모두 확인했습니다. 존재 여부와 SDK 초기화는 값의 유효성이나 프로젝트 활성 상태를 증명하지 않습니다. .env.local은 Git 제외 대상으로 확인했습니다.

## 실제 수행한 검증

| 검사 | 결과 | 검증 범위 |
| --- | --- | --- |
| Auth/Firestore SDK 생성 | 성공 | 실제 로컬 웹 설정, Chrome의 새 격리 컨텍스트 |
| Auth 초기 상태 복원 | signed-out | 새 컨텍스트에서 비로그인 상태 확인. 클라우드 계정 로그인은 미검증 |
| Firestore SDK 익명 가상 문서 읽기 | 최종 unavailable | 이전 시도에서는 30초 timeout. 정상 연결로 처리하지 않음 |
| 같은 가상 경로 REST 익명 읽기 | HTTP 403, PERMISSION_DENIED / CONSUMER_INVALID | 정상적인 Security Rules 거부의 증거로 해석하지 않음 |
| npm run test:firebase — 보안 규칙 | 23/23 통과 | 로컬 Firebase Emulator, demo 테스트 프로젝트 |
| npm run test:firebase — 브라우저 통합 | 12/12 통과 | Auth/Firestore Emulator와 가상 계정, 기존 UI/서버 핸들러. OpenAI는 모의 응답 |
| npm run build | 성공 | 번들 크기 500 kB 경고 있음, 빌드 오류 없음 |
| 실제 배포된 규칙/실제 계정 로그인/실제 기록 저장 | 미검증 | 배포하거나 클라우드 데이터에 쓰지 않음 |

규칙 테스트에는 비로그인 거부, 학생 A→B 원본 조회/수정 거부, 학생→admin 역할 변경 및 학급 배정 위조 거부, 미승인/다른 학급 교사 거부, 승인 교사도 개인 원본 조회 거부, 본인 생성/조회/수정 성공, 공유 위조 차단, 공유/제출 철회와 제출 사본 불변성 검사가 포함됩니다. rules 파일은 기본 거부이며 firebase.json에 규칙·인덱스·에뮬레이터가 연결되어 있습니다.

## 현재 연결 문제 해결 순서

CONSUMER_INVALID는 Google API가 연결된 consumer를 유효하지 않다고 판단했다는 분류입니다. 형식 오류, 찾을 수 없는 대상, 삭제된 대상 등이 가능하며, 이번 결과만으로 원인을 하나로 확정할 수 없습니다. 단순히 Rules를 완화해서 해결할 문제가 아닙니다.

1. Firebase Console에서 **실제로 존재하는 테스트 프로젝트**를 선택합니다.
2. 프로젝트 설정 → 일반 → 내 앱 → 해당 웹 앱의 SDK 설정을 직접 확인합니다. 네 필수 값이 모두 그 앱/프로젝트에서 나온 설정인지 로컬 편집기에서 확인합니다. 프로젝트 표시 이름과 프로젝트 ID를 혼동하지 않습니다. 값을 대화나 로그에 붙여 넣지 않습니다.
3. Google Cloud Console에서 연결된 프로젝트가 삭제/중지 상태가 아닌지, API 키가 해당 프로젝트에 속하는지 확인합니다. Firestore API 활성화 및 웹 키의 API/HTTP referrer 제한도 확인하며, 제한을 무조건 해제하지 않습니다.
4. Firestore Database에 (default) 데이터베이스를 준비하고 Authentication의 이메일/비밀번호 로그인과 허용 도메인을 확인합니다. 이 앱은 (default) 데이터베이스를 사용합니다.
5. 로컬 설정을 수정했다면 개발 서버를 재시작한 뒤 아래 읽기 전용 진단을 실행합니다.

```powershell
npm.cmd run firebase:check
```

이 진단은 필요한 변수 이름/존재 여부와 제한된 상태만 출력합니다. Chrome 설치와 127.0.0.1:5186 빈 포트가 필요합니다. 새 브라우저에서 고정 가상 경로를 익명 조회하며 실제 계정 로그인·쓰기·배포를 하지 않습니다. 설정값, URL, 응답/오류 원문, 토큰, 비밀번호, 스크린샷, trace는 출력/저장하지 않습니다. SDK 통신은 내부 재시도를 할 수 있습니다. REST 보조 요청은 HTTPS 호스트를 고정하고 리디렉션을 거부합니다.

스크립트 종료 코드: 0은 SDK 초기화와 이 가상 경로의 SDK permission-denied 확인, 1은 초기화/진단 실행 실패, 2는 그 외의 미검증 상태입니다. npm은 비정상 종료를 실패로 표시합니다. **0이어도 전체 배포 Rules, 학생 격리, 로그인/저장까지 검증한 것은 아닙니다.** 마지막 실제 실행은 미검증으로 비정상 종료했습니다.

## 배포 명령 — 이번에는 실행하지 않음

운영자가 대상 프로젝트와 아래 규칙을 검토하고 명시적으로 배포를 승인한 후에만 실행합니다. 로컬 firebase-tools 패키지를 사용합니다.

```powershell
npx.cmd firebase login
npx.cmd firebase deploy --only "firestore:rules,firestore:indexes" --project "<실제_테스트_프로젝트_ID>"
```

대상 ID 자리표시자를 실제 테스트 프로젝트로 바꿉니다. Firebase 연결이나 npm run build는 이 명령을 자동 실행하지 않습니다. 배포 뒤에는 인덱스가 준비되었는지도 확인합니다.

## 테스트 계정 생성부터 기록 저장까지

1. 연결 문제를 해결하고 검토된 Rules가 테스트 프로젝트에 적용되었는지 확인합니다. 실제 학생 정보는 사용하지 않습니다.
2. Console → Authentication → 로그인 방법에서 이메일/비밀번호를 활성화합니다. 사용자 탭에서 학생 A/B 및 교사 용도의 @example.test 가상 계정을 만들고 비밀번호는 Console/로컬 로그인 입력에만 사용합니다.
3. 신뢰된 운영자가 scripts/provision-user.mjs로 역할을 부여합니다. Console의 사용자 생성만으로는 앱 역할이 생기지 않아 권한 대기가 정상입니다. Custom Claim role=student 또는 teacher를 사용하며 클라이언트나 users 문서의 수정 가능한 필드로 역할을 부여하지 않습니다.
4. 권한 도구의 환경변수와 ADC 준비 방법은 [FIREBASE_SETUP.md](FIREBASE_SETUP.md)의 “신뢰된 테스트 계정 권한 배정”을 따릅니다. 먼저 node scripts/provision-user.mjs로 계획만 확인합니다. 운영자가 승인한 뒤에만 --apply를 실행합니다. 이 작업에서 해당 명령은 실행하지 않았습니다.
5. 학생의 개인 기록에는 student claim이 필요합니다. 공유/교사 열람에는 같은 테스트 학급의 members 및 users/{uid}/enrollments 배정이 추가로 필요합니다. 제출 검증에는 운영자가 만든 activities 문서도 필요합니다. 미승인 교사는 teacher claim만 부여하고 해당 학급 membership을 주지 않은 별도 가상 계정으로 확인할 수 있습니다.
6. 역할 변경 후 로그아웃·재로그인합니다. npm.cmd run dev로 앱을 열고 A로 로그인합니다. 사진/색/감정/글 흐름을 진행해 “테스트 기록 A”를 **공유와 제출 모두 해제**한 채 저장합니다.
7. 기록 목록과 상세에서 가상 내용이 보이는지, 새로고침 후 로그인과 기록이 복원되는지 확인합니다. 사진은 브라우저 메모리의 미리보기이므로 새로고침하면 사라지는 것이 정상입니다.
8. 로그아웃 후 B로 로그인해 A의 기록이 목록에 없고 A의 상세 URL에도 접근할 수 없는지 확인합니다. 승인/미승인 교사에게도 비공개 원본이 보이지 않아야 합니다.
9. A가 명시적으로 공유한 뒤 승인된 같은 학급 교사에게 사본만 보이는지 확인합니다. 미승인 교사는 접근할 수 없어야 합니다. 공유/제출을 철회하면 이미 열린 교사 상세와 피드백도 숨겨져야 합니다. 원본 수정 후 제출 당시 사본이 그대로 보존되는지도 확인합니다.

Console의 관리자 화면은 웹 Security Rules를 우회할 수 있으므로, Console에서 문서가 보인다는 사실은 학생 권한 테스트가 아닙니다. 격리 시나리오는 각 테스트 계정의 웹 로그인 및 Emulator 테스트로 검증합니다.

## 별도 서버 설정

아래 항목은 .env.local 및 현재 프로세스 환경에서 존재하지 않았습니다. 원격 Netlify 설정이나 ADC의 전체 존재 여부는 검사하지 않았으므로 “서버 인증이 전혀 없다”고 단정하지 않습니다.

- Firebase Admin: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, GOOGLE_APPLICATION_CREDENTIALS. 명시적 서비스 계정 email/private key 쌍 또는 신뢰된 실행 환경의 ADC가 필요합니다. 권한 부여 도구의 프로젝트 변수 이름은 GOOGLE_CLOUD_PROJECT입니다. 서비스 계정 파일은 저장소 밖에 둡니다.
- OpenAI 서버: OPENAI_API_KEY, CHAT_SESSION_SECRET. OPENAI_MODEL도 로컬에 없으며 기존 서버 기본값 gpt-6-luna가 적용됩니다. 이들은 Firebase 웹 SDK 연결과 별개입니다. 이번 작업에서 설정하거나 호출하지 않았습니다.
- Admin SDK 패키지와 신뢰된 계정 권한 도구 자체는 구현되어 있습니다. 기존 승인 사용자의 웹 로그인/개인 기록에는 Admin 자격 증명이 브라우저에 필요하지 않습니다. 최초 역할·학급 배정과 AI 서버의 토큰 검증에는 신뢰된 서버 자격 증명이 필요합니다.
- 비밀값을 VITE_ 변수나 브라우저 코드에 넣지 않습니다. App Check 활성화 계획은 [FIREBASE_SETUP.md](FIREBASE_SETUP.md)를 참고합니다.

## 공식 근거

- [Firebase 웹 설정](https://firebase.google.com/docs/web/setup)
- [이메일/비밀번호 인증](https://firebase.google.com/docs/auth/web/password-auth)
- [신뢰된 Custom Claims](https://firebase.google.com/docs/auth/admin/custom-claims)
- [Security Rules 배포](https://firebase.google.com/docs/firestore/security/get-started)
- [Google API 오류 분류: CONSUMER_INVALID](https://docs.cloud.google.com/dotnet/docs/reference/Google.Api.CommonProtos/latest/Google.Api.ErrorReason)
