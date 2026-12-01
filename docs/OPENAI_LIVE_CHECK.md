# 3단계 실제 OpenAI 연결·검증

**최신 경로는 로컬 Netlify Dev + Vercel 호환 준비입니다.** 추가 Netlify 배포를 중지하며 실제 비용 호출·새 푸시·Vercel 배포는 별도 승인을 받습니다. 아래는 과거 Netlify 검증 이력입니다. 현재 명령·환경변수·실행 결과는 [PHASE3_LOCAL_VERCEL.md](PHASE3_LOCAL_VERCEL.md)를 우선합니다. 이전 Netlify 운영 Console 코드는 이번 로컬 검증에 사용하지 않습니다.

## GitHub 배포 브랜치 반영 준비

Netlify의 연결 저장소가 winamp003/mind-color-webapp이고 운영 배포 브랜치가 main임을 읽기로 확인했습니다. git fetch origin 재시도 성공 후 로컬 main과 origin/main의 기존 커밋 차이는 0/0이었으며, 미커밋 파일 16개가 이번 반영 대상입니다. 사용자가 비밀정보 검사와 빌드 통과 후 커밋·푸시를 명시적으로 승인했습니다.

npm run build와 단위 테스트 103개가 통과했습니다. 실제 키처럼 보이는 두 테스트 입력은 실행 중 생성하는 가상 fixture로 바꿨고 외부 API를 호출하지 않습니다. .env.local, 관리자 로컬 JSON/인증 경로, 서비스 계정 JSON, .tools, dist, 테스트 결과는 기존 .gitignore로 제외합니다. git check-ignore와 git ls-files를 대조하고 커밋 직전 인덱스 내용도 검사합니다. 기존 파일이나 Netlify/Firebase 설정을 삭제하지 않습니다.

사용자가 VITE_FIREBASE_PROJECT_ID 등록을 알렸으나 현재 사이트·팀 공유 변수 조회에서는 새 등록을 확인하지 못했습니다. 이 항목은 미확인 상태로 남기고 설정을 임의로 수정하지 않습니다. 소스 반영과 Netlify 배포·서버 자격증명 유효성·실제 OpenAI 두 턴 성공은 별도로 검증합니다. 3단계 실제 연결은 아직 미완료이며 RAG/멀티모달은 범위 밖입니다.


## CLI 재인증 후 검증: 배포 POST 403 유지 (2026-11-29)

이 항목이 이전 재인증 안내보다 최신입니다. 재인증 후 CLI 로그인, 연결된 mindcolorwebapp 사이트, 현재 사용자와 사이트/팀 소유자 일치를 읽기로 재확인했습니다. 서버 여섯 변수도 Production/Functions 등록 상태입니다. 기존 환경변수와 Netlify 배포 설정은 변경하지 않았습니다.

같은 승인 범위의 재배포에서 CREATE_DEPLOY POST가 다시 HTTP 403 Forbidden을 반환했습니다. 비밀값·헤더·본문 없이 작업명/메서드/상태만 수집했습니다. 배포 잠금 및 Git 외 운영 배포 차단은 false이며 별도 NETLIFY_AUTH_TOKEN 환경변수의 덮어쓰기도 없습니다. 설치된 캐시 CLI는 27.20.1 하나라서 다른 이전 CLI를 잘못 선택한 문제도 확인되지 않았습니다. 재인증이 쓰기 권한 문제를 해결했다고 보고하지 않습니다.

기존 활성 배포 6b0c21758eff14d6035bbcfe와 현재 검증한 로컬 빌드는 유지됩니다. 사용자의 일반 Windows PowerShell에서 아래 안전한 기존 도구를 실행하도록 요청했으며, 수동 실행 결과와 실제 활성 배포를 확인한 후 가상 두 턴을 진행합니다.

```powershell
node .tools/deploy-approved-phase3.mjs --approved
```

이 도구는 기존 사이트의 현재 dist/Functions 배포만 수행하며 환경변수/Netlify 설정/계정 역할/학급/개인 기록/Rules를 수정하지 않습니다. 결과에는 허용된 상태만 출력하고 원문 CLI 오류는 숨깁니다. 실제 AI 요청, 정정한 키의 운영 유효성, 응답 모델/사용 토큰, 두 턴 맥락은 이번 재시도에서도 미검증입니다. 3단계는 미완료입니다. 새로운 RAG/멀티모달 기능은 구현하지 않습니다.


## Firebase 키 정정 후 재검증: 배포 생성 403 (2026-11-29)

이 항목이 이전 개인키 파싱 실패 기록보다 최신입니다. 사용자가 Netlify의 FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY 정정을 알렸으며 비밀값 자체는 조회·출력하지 않았습니다.

- OPENAI_API_KEY / OPENAI_MODEL / CHAT_SESSION_SECRET / FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY 여섯 변수 모두 Production 엔트리와 Functions 범위, 비밀 보호 설정을 확인했습니다. 등록 확인은 원본의 유효성 검증이 아닙니다.
- npm run build 성공. 서버 소스 변경은 없으며 기존 JWKS 런타임 호환 패치 확인도 통과했습니다.
- 기존 승인 범위에서 운영 재배포를 시도했으나 배포 생성 API POST가 HTTP 403 Forbidden으로 거부됐습니다. 안전한 HTTP 추적에서 사이트·환경변수 GET은 200, CREATE_DEPLOY POST는 403임을 확인했습니다. 헤더·본문·비밀값·오류 원문은 추적/저장하지 않았습니다.
- 현재 CLI 사용자와 사이트 소유자·팀 소유자 일치, 운영 배포 잠금 false, prevent_non_git_prod_deploys false, 사이트 정상 상태를 읽기로 확인했습니다. NETLIFY_AUTH_TOKEN 환경변수의 로그인 덮어쓰기도 없습니다. 거부 원인을 토큰 범위·SSO·계정 정책 중 하나로 확정하지 않습니다.
- 기존 활성 배포 6b0c21758eff14d6035bbcfe는 계속 ready입니다. 새 배포 완료 또는 정정한 키의 런타임 반영을 성공으로 보고하지 않습니다. Netlify CLI 재인증 후 재시도해야 합니다.
- 승인된 테스트 계정 한 명의 Auth 서버 조회에서 student 역할·disabled=false를 확인했습니다. 읽기만 수행했고 역할·학급·학생 기록·Rules는 변경하지 않았습니다.
- 이번 실제 AI 요청은 실행하지 않았습니다. 정정한 키의 운영 인증 성공, OpenAI 오류/응답 모델/토큰 수, 두 턴 맥락은 미검증이며 3단계 미완료입니다. 이전 개인키 파싱 실패를 정정 후에도 재현했다고 주장하지 않습니다.
- 사용자가 Windows PowerShell에서 npx.cmd netlify-cli login --new로 사이트 배포 권한이 있는 계정의 CLI 접근을 다시 승인한 뒤 알리면, 기존 승인 범위에서 재배포와 브라우저의 가상 두 턴 검증을 재개합니다. 토큰·비밀번호를 채팅에 요구하지 않습니다.


## 최신 운영 검증: Firebase Admin 자격증명 파싱 실패 (2026-11-29)

이 항목이 아래 과거 준비·배포 이력보다 최신입니다. **3단계 실제 API 연결은 미완료**입니다.

- 승인된 운영 배포 `6b0c21758eff14d6035bbcfe`: 활성 ready, 정적 파일 해시, chat/admin-users/student-start 함수 업로드 확인.
- 기존 `ERR_REQUIRE_ESM` 시작 실패는 jwks-rsa의 jose 로딩을 동적 import로 보완해 해결했습니다. 정확한 의존성 버전/파일 해시를 검사하는 postinstall 스크립트를 사용하며 의존성 버전은 변경하지 않았습니다. require(ESM)을 비활성화한 런타임 및 실제 RSA/JWKS 검증을 통과했습니다.
- 이미 생성한 대화 컨트롤러도 현재 fetch를 사용하게 수정했습니다. 정상 앱 경로의 요청을 검증 도구가 관찰하며 테스트 UID·가상 문구를 전송 전에 검사합니다.
- 사용자 로그인 브라우저의 최신 다운로드 결과: 비로그인 요청은 앱 JSON `401 / AUTH_REQUIRED`로 차단 성공. 학생 요청은 `503 / NOT_CONFIGURED`, `stage: admin-initialization`, `firebaseCode: app/invalid-credential`로 실패했습니다. OpenAI 응답/모델/사용량 메타데이터는 없으며 실제 API 성공으로 보고하지 않습니다.
- 환경변수의 존재와 이 초기화 경로를 SDK 소스에 대조하면 운영 FIREBASE_PRIVATE_KEY의 개인키 파싱 실패입니다. 로컬 서비스 계정 JSON은 스키마/키 파싱/웹 프로젝트 일치 검사를 통과했습니다. 로컬 키를 운영에 올리거나 값을 출력하지 않았습니다.
- Netlify Production / Functions의 FIREBASE_PRIVATE_KEY에는 서비스 계정 JSON의 private_key 값만 등록합니다. 바깥 따옴표·쉼표·JSON 전체·Windows 경로는 제외합니다. 실제 줄바꿈과 문자열 \n을 지원합니다. FIREBASE_CLIENT_EMAIL은 같은 JSON의 client_email을 사용합니다. 키/JSON을 채팅으로 보내지 않습니다.
- 현재 Netlify 환경변수 수정 API는 권한 거부 상태입니다. 소유자가 관리 화면에서 해당 값을 정정하고 저장 완료를 알린 뒤 기존 승인 범위에서 재배포하고 가상 두 턴 검증을 재개합니다. 공개 VITE_FIREBASE_* 자동 빌드 설정 문제도 별도로 남아 있으며 현재는 검증한 로컬 dist를 배포했습니다.
- 이번 재검증: 단위 103개, 보안 규칙 25개, Auth/Firestore Emulator + Chrome 통합 29개 통과. npm run build 성공(약 663 kB 번들 경고). 에뮬레이터/모의 OpenAI 통과를 실제 API 성공으로 취급하지 않습니다.
- 사용자 역할·학생 기록·학급·Firestore Rules는 이번 수정/배포로 변경하지 않았습니다. Rules SHA-256: 50c30334b4ce2db0da91df30f1a9c18ad9e0358c82667f79b73fc7b0b6ba9476.
- 인증 진단은 단계·허용된 SDK 오류 코드·프로젝트 일치 여부만 반환합니다. 키·토큰·오류 원문은 응답과 로그에 포함하지 않습니다. 운영 전체 관측 로그의 개인정보 부재와 실제 두 턴 맥락 유지/토큰 수는 아직 미검증입니다.


## 현재 상태 (2026-11-29, Asia/Seoul)

서버 환경변수 여섯 개는 모두 Production/Functions에 등록돼 있습니다. 모두 비밀 변수로 표시돼 원본/길이/모델/프로젝트 값은 외부 CLI/API에서 판정하지 않습니다. 필수 웹 변수 중 VITE_FIREBASE_PROJECT_ID는 없고 나머지 세 개도 비밀 표시입니다. 공개 설정 정상화를 사용자에게 최종 승인받아 시도했지만 Netlify API가 403을 반환했고 삭제/변경은 발생하지 않았습니다.

같은 승인 범위에서 로컬 검증된 dist와 Functions를 기존 운영 사이트에 실제 배포했습니다. 배포 ID는 6b0bcb8be03158e5203e0d94이며 활성 버전 ready·정적 파일 SHA-1·세 함수 업로드를 서버에서 확인했습니다. 자동/원격 빌드용 공개 환경변수 정상화는 미완료로 남습니다. Firebase 역할·규칙·학생 화면은 변경하지 않았습니다.

실제 비밀키의 적합성은 배포 후 인증된 호출로 확인해야 합니다. 줄바꿈 처리 코드는 테스트 전용 RSA 키로 LF/리터럴 \n/CRLF 파싱과 SDK 초기화 성공을 확인했습니다. 비밀키는 출력하지 않았고 실제 서버 자격증명 테스트와 구분합니다.

독립 자동 브라우저는 로그인 세션을 확인하지 못해 종료됐으며 AI 함수 요청을 보내지 않았습니다. 인증 없는 직접 요청은 Netlify의 HTML 401로 차단돼 Firebase의 JSON AUTH_REQUIRED 성공으로 세지 않습니다. 현재 사용자가 이미 로그인한 Chrome에서 가상 두 턴을 실행하는 안전한 검증 코드와 결과 다운로드를 준비했고 결과를 기다립니다. 실제 OpenAI 성공·오류 코드·응답 모델·토큰 사용량은 아직 미검증이며 3단계를 완료로 표시하지 않습니다.

## 사용자가 직접 설정하는 순서

1. OpenAI 프로젝트에서 gpt-6-luna 사용 권한과 결제/사용 한도를 확인하고, 새 API 키를 발급해 Netlify 콘솔에 직접 입력합니다. 이전에 채팅에 노출된 키는 재사용하지 않습니다. 키·인증 파일·ID 토큰은 채팅에 보내지 않습니다.
2. Netlify에서 기존 mindcolorwebapp 사이트 → Project configuration → Environment variables를 엽니다. Production 컨텍스트에 다음 서버 항목을 설정합니다. 범위 선택이 가능하면 Functions를 포함합니다. 범위 선택이 없는 요금제는 기본 범위를 사용하되 비밀에 VITE_를 붙이지 않습니다. netlify.toml에 비밀을 쓰지 않습니다.

| 서버 변수 | 입력/조건 |
| --- | --- |
| OPENAI_API_KEY | 새 OpenAI 키를 콘솔에 직접 입력 |
| OPENAI_MODEL | gpt-6-luna |
| CHAT_SESSION_SECRET | 아래 방법으로 생성한 48바이트 난수의 base64url 문자열 |
| FIREBASE_PROJECT_ID | mind-color-webapp |
| FIREBASE_CLIENT_EMAIL | 검증된 서비스 계정 JSON의 client_email 값 |
| FIREBASE_PRIVATE_KEY | 같은 JSON의 private_key 값. JSON 전체나 경로를 넣지 않음 |

Firebase Admin SDK는 현재 코드에서 이메일/비밀키 쌍을 cert()로 초기화합니다. 비밀키의 실제 줄바꿈과 문자열 \n 모두 지원합니다. JSON 문자열의 바깥 따옴표는 제외합니다. 두 항목이 모두 없는 경우 applicationDefault()로 넘어가지만 Netlify CLI 로그인은 Google ADC를 제공하지 않습니다. 별도의 ADC 체인이 실제 구성되지 않았다면 이메일/비밀키 쌍이 필요합니다. 로컬 Windows JSON 경로를 Netlify 환경변수에 등록하는 방식은 사용할 수 없습니다.

서비스 계정은 서버 Auth 사용자 조회/회수 확인과 Firestore aiUsage 트랜잭션에 필요한 권한이 있어야 합니다. 이미 검증한 로컬 인증을 사용할 수 있으며, 실패 원인을 확인하기 전에 Owner 등 광범위한 IAM 권한을 부여하지 않습니다. 서버 SDK는 Rules 대신 IAM을 사용하므로 Firestore 규칙을 완화할 이유가 없습니다.

3. PowerShell에서 다음 명령을 직접 실행합니다. 난수는 터미널 출력 대신 클립보드로 복사됩니다. CHAT_SESSION_SECRET에 붙여넣은 뒤 클립보드를 지웁니다. 값을 채팅이나 파일에 남기지 않습니다.

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64url'))" | Set-Clipboard
# Netlify CHAT_SESSION_SECRET 입력란에 붙여넣기
Set-Clipboard -Value ''
```

시크릿 교체 시 기존 대화 continuation은 무효가 되므로 새 대화를 시작합니다.

4. 새 웹 빌드 전에는 Production / Builds에 Firebase 공개 웹 설정도 등록합니다. 필수는 VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID이며, 선택은 VITE_FIREBASE_MESSAGING_SENDER_ID와 VITE_FIREBASE_STORAGE_BUCKET입니다. 로컬 .env.local은 Netlify에 자동 전송되지 않습니다. 브라우저용 Firebase 프로젝트와 서버 FIREBASE_PROJECT_ID가 같아야 합니다. 운영에 에뮬레이터 변수나 CHAT_ALLOW_EMULATORS를 설정하지 않습니다.

5. 설정을 완료하면 값 없이 ‘설정 완료’라고 알려줍니다. 도구는 값 자체 대신 이름·Functions 범위·Production 존재 여부와 모델 일치 여부만 확인합니다.
6. 함수 환경변수는 배포 당시 값이 반영되므로 설정 후 새 배포가 필요합니다. 이전 요청의 운영 배포 금지를 지켜 이번 준비 작업에서는 배포하지 않습니다. 현재 수정본의 테스트/리뷰를 마치고 반영할 대상과 내용을 확인한 다음 배포합니다. 사용자 본인이 배포하는 경우의 명령은 아래와 같습니다. 실행 전에 여섯 서버 변수와 공개 웹 변수를 확인합니다.

```powershell
npm.cmd run test:unit
npm.cmd run test:firebase
npm.cmd run build
npx.cmd netlify-cli deploy --build --prod --site a8376510-f35c-4365-913d-298a86660213
```

위 deploy 명령은 이 문서를 작성할 때 실행하지 않았습니다. 서버 변경은 모델/HTTP 상태/허용된 오류 코드/사용량/맥락 개수만 반환하는 진단 정보이며 UI와 Firestore Rules는 변경하지 않습니다.

## 승인된 학생의 실제 두 턴 검사

배포가 완료되고 Netlify 비공개 사이트 접근이 가능한 뒤 다음 명령을 실행합니다. placeholder는 승인된 학생 테스트 계정 UID로 바꿉니다. 기존 승인 여부만 확인하며 역할을 부여하지 않습니다. 두 번의 실제 OpenAI 호출 비용이 발생할 수 있고 실패한 시도도 이용 제한에 포함됩니다.

```powershell
npm.cmd run test:ai:live -- --student-uid 승인된_학생_테스트_UID --confirm-live
```

열린 Chrome에서 Netlify 접근 보호와 Google 로그인을 사용자 본인이 진행합니다. 비밀번호/토큰을 도구나 채팅에 입력하지 않습니다. 기존 보호를 해제하거나 우회 토큰을 만들지 않습니다. 로그인 대기는 최대 10분입니다. 도구는 DEBUG/PWDEBUG/NODE_DEBUG가 활성화돼 있으면 실행하지 않습니다.

검증 도구 scripts/verify-live-chat.mjs는 다음을 수행합니다.

- 같은 출처에서 Firebase Authorization 헤더를 생략한 합성 요청이 앱 JSON 401 AUTH_REQUIRED인지 확인합니다. Netlify 엣지의 HTML 401은 통과로 처리하지 않습니다.
- 기존 학생 화면에 가상 ‘종이별 접기’ 이야기와 이전 활동명을 참조하는 후속 질문 두 개만 입력합니다. UID/프로젝트/role이 예상과 다르거나 입력이 가상 문구와 다르면 서버 전송 전에 중단합니다. JWT 내용을 비교하는 것은 테스트 계정 결합 검사일 뿐이며 실제 인증은 기존 서버가 검증합니다.
- 실제 응답 모델, HTTP 상태, 오류 코드, input/output/total 토큰 수, 이전 메시지 수·턴 수만 보고합니다. 수신되지 않은 토큰 수는 0이 아닌 null로 남깁니다.
- 두 응답 성공, continuation 수용, 두 번째 요청의 priorTurnCount=1/contextMessageCount=3, 두 번째 질문에서 앞선 가상 활동 참조를 확인합니다. 단순히 두 응답이 왔다는 이유만으로 맥락 유지 성공이라고 하지 않습니다.
- 사진·기록·프로필을 요청에 추가하지 않습니다. 도구는 학생 기록 저장·공유 동작을 실행하지 않습니다. 다만 기존 앱은 로그인 시 본인 기록을 조회할 수 있고 수동 조작의 기록 접근/쓰기는 이 도구가 계측하지 않으므로 studentRecordAccessObservation은 UNVERIFIED입니다. 검증 중에는 로그인 외 다른 화면을 조작하지 않습니다. 대화/키/ID 토큰/continuation/응답 원문/스크린샷/trace를 보고서에 넣지 않습니다.
- test-results/live-ai-summary.json에 안전한 결과만 남깁니다. 이 경로는 Git 제외입니다. 과거 모의 테스트 결과를 실제 성공으로 바꾸지 않습니다.

배포된 함수에 새 api 메타데이터가 없으면 도구는 DEPLOYED_FUNCTION_LACKS_USAGE_METADATA로 멈춥니다. 임의로 토큰 수를 계산하지 않습니다.

## 로그와 완료 판정

서버 소스에는 대화·헤더·토큰·개인 기록 logger를 추가하지 않습니다. Netlify 함수 로그/연결된 관측 도구의 request body와 Authorization 수집을 비활성으로 확인해야 합니다. 실제 테스트 직후 Netlify의 해당 chat 함수 로그에서 가상 문구/키/Authorization가 기록되지 않았는지 직접 확인하되 로그 원문을 채팅으로 보내지 않습니다. 소스에 console이 없다는 사실만으로 호스팅 로그 검증까지 통과라고 하지 않습니다. 도구의 serverLogInspection은 별도 확인 전까지 UNVERIFIED입니다.

모델명·토큰 사용량은 서버가 OpenAI 응답에서 받는 실제 메타데이터입니다. store:false를 유지하지만 이는 제공자 측 모든 보존이 없다는 뜻이 아닙니다. 실 학생 데이터 대신 가상 내용만 사용합니다.

두 실제 API 호출·후속 맥락·인증 차단을 통과하면 실행 결과를 근거로 3단계 실제 API 연결을 완료로 갱신하고, 로그 등 미검증 범위는 별도로 명시합니다. 지금은 실제 호출 미실행이므로 미완료입니다. 4단계 RAG/Vector Store/멀티모달 코드를 추가하지 않습니다.

공식 참고: [Netlify 함수 환경변수](https://docs.netlify.com/build/functions/environment-variables/), [Firebase 서버 인증](https://firebase.google.com/docs/admin/setup), [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create), [gpt-6-luna](https://developers.openai.com/api/docs/models/gpt-6-luna).

## 이번 준비 작업의 실제 실행 결과

- npm.cmd run test:unit: 95개 통과(기존 85 + 안전한 API 메타데이터 6 + 라이브 검증 도구 4). 외부 OpenAI 전송은 모의 응답입니다.
- npm.cmd run test:firebase: Rules 25개와 Auth/Firestore Emulator + Chrome 통합 29개 통과. 실제 OpenAI 모델 실행 결과가 아닙니다.
- npm.cmd run build: 성공. 약 663 kB main 번들의 크기 경고만 남습니다.
- git diff --check: 통과. 학생 화면 및 firestore.rules 변경 없음. Rules SHA-256은 50c30334b4ce2db0da91df30f1a9c18ad9e0358c82667f79b73fc7b0b6ba9476입니다.
- 서버 감사 대상 모듈의 console/logger/stdout/stderr 호출 없음 확인. 실제 Netlify/연결된 관측 서비스 로그 검사는 미검증입니다.
- 실제 API 호출: 미실행. 실제 오류 코드/응답 모델/토큰 수: 미수신·미측정. 요청 모델은 gpt-6-luna입니다.
- 운영 배포/원격 환경변수 변경/권한 변경은 수행하지 않았습니다. 사용자가 설정 중이므로 다음 작업은 Netlify 설정 완료 확인입니다.

## 설정 완료 알림 뒤 재조회

Netlify 로그인 및 대상 사이트 일치 확인. OPENAI_API_KEY/CHAT_SESSION_SECRET만 Production/Functions 비밀 변수로 등록 확인. 모델/서버 Firebase 세 항목 및 필수 웹 Firebase 네 항목은 미등록입니다. 비밀 변수의 마스킹된 문자열로 최소 길이를 판정하지 않습니다. 실제 API·운영 배포·원격 설정 변경은 수행하지 않았습니다. 남은 항목을 같은 Netlify 프로젝트에 등록한 뒤 재검증합니다.

[Netlify Secrets Controller의 외부 조회 마스킹 정책](https://docs.netlify.com/build/environment-variables/secrets-controller/)을 따르며 비밀 표시를 해제하거나 dev 컨텍스트로 복사해 원본을 읽으려 하지 않습니다.

## 이미 로그인한 Chrome을 이용하는 검증

별도 자동 브라우저와 기존 Chrome의 로그인 세션이 분리돼 실제 연결 검증이 진행되지 않았습니다. 사용자에게 같은 원래 Chrome의 F12 Console에서 .tools/browser-live-chat-check.local.js를 실행하도록 안내했습니다. 코드만 클립보드에 준비했으며 API 키·ID 토큰·서비스 계정 값은 복사하지 않았습니다. 대상 UID는 코드 안에서도 SHA-256 해시로 대조합니다.

코드는 기존 승인 학생 화면에서 정상 앱 전송 경로로 가상 두 턴만 보냅니다. 요청 토큰/본문/원문 응답을 출력·저장하지 않고 허용된 모델·HTTP 상태·오류 코드·토큰 수·맥락 전달/참조 여부만 nonce가 포함된 JSON으로 다운로드합니다. 이 파일을 읽어 test-results/live-ai-summary.json에 안전한 결과를 옮깁니다. 결과 파일을 확인하기 전 실제 성공으로 보고하지 않습니다. 서버 로그는 별도의 원문 비출력 검사로 확인하며 외부 관측 서비스 전체를 검증했다고 주장하지 않습니다.

### 제한된 운영 로그 검사

최신 배포 chat 함수의 최근 10분 로그 조회에 성공했습니다. 수신된 2개 항목에서 가상 입력 문구·테스트 UID·자격증명 패턴은 발견되지 않았고 로그 원문은 출력하거나 저장하지 않았습니다. 이 결과는 조회된 범위에 한하며 외부 관측 서비스 전체·보존 정책 검증을 의미하지 않습니다. 실제 OpenAI 호출이 성공하면 해당 호출 직후 다시 확인해야 합니다.
