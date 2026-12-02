# 3단계 로컬 검증 및 Vercel 제출 안내

현재 범위는 로컬 실행·호환 코드·자동 테스트 준비입니다. Netlify 추가 배포, GitHub 푸시, Vercel 프로젝트 생성/실제 배포, 비용이 발생하는 OpenAI 호출은 실행하지 않습니다. 각 실제 실행 직전에 사용자의 승인을 받습니다. 기존 Netlify 설정, Firebase Rules, 계정 역할과 학생 기록은 유지합니다. 이는 3단계 당시 범위입니다. 이후 사진 설명·논문 근거 검색의 로컬 구현이 추가되었으며, 현재 4-3 범위와 검증은 [RESEARCH_RAG.md](RESEARCH_RAG.md)를 따릅니다.

## 1. 실행 구조

- 기존 `netlify/functions/*.mjs`는 유지합니다. Netlify Dev는 로컬 프록시와 Functions를 실행합니다.
- `api/chat.mjs`는 Vercel Node.js Web Request/Response 진입점이며 기존 `server/chat-core.mjs`와 Firebase Admin 검증·이용 제한을 재사용합니다. 관리자 승인과 학생 시작용 API도 같은 기존 구현을 재사용합니다.
- 브라우저는 `src/api.js`의 고정된 같은 출처 경로만 사용합니다. Netlify는 `/.netlify/functions/chat`, Vercel은 `/api/chat`입니다. 임의 외부 URL을 API 주소로 받지 않습니다.
- Vercel 빌드의 `VERCEL=1`이면 Vercel 경로를 자동 선택합니다. `VITE_API_PROVIDER=vercel` 또는 `netlify`로 명시할 수도 있습니다. 로컬 Netlify 실행기는 자식 프로세스에서 netlify를 선택합니다.
- Vercel Node.js API는 표준 Request/Response를 전달하므로 기존 출처·본문 크기·Firebase ID 토큰·student 역할 검사를 그대로 거칩니다. Vercel 운영에서 Firebase 에뮬레이터 모드는 허용하지 않습니다.
- `vercel.json`은 API 함수 실행 시간 30초 설정만 둡니다. OpenAI 요청의 20초 제한에 여유를 주며, 이미 해시 라우팅을 사용하므로 SPA 전체 rewrite를 추가하지 않습니다.

## 2. 로컬 파일과 환경변수

실제 값은 채팅·소스·Git에 넣지 않습니다. 기존 파일은 덮어쓰지 않습니다. 아래 명령은 프로젝트 폴더의 **Windows PowerShell**에서 실행하며 브라우저 Console 명령이 아닙니다.

```powershell
npm ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
if (!(Test-Path .env.server.local)) { Copy-Item .env.server.example .env.server.local }
npm run local:secret
```

`local:secret`은 비어 있는 CHAT_SESSION_SECRET에만 32바이트 난수를 파일로 저장합니다. 기존 비밀은 덮어쓰지 않고 값이나 클립보드를 출력하지 않습니다. 다른 변수는 사용자가 로컬 편집기에서 직접 입력합니다.

### 공개 웹 설정: `.env.local`

| 이름 | 출처/필수 여부 |
| --- | --- |
| VITE_FIREBASE_API_KEY | Firebase Console 웹 앱 설정, 필수 공개 설정 |
| VITE_FIREBASE_AUTH_DOMAIN | 같은 웹 앱의 authDomain, 필수 |
| VITE_FIREBASE_PROJECT_ID | 같은 웹 앱의 projectId, 필수 |
| VITE_FIREBASE_APP_ID | 같은 웹 앱의 appId, 필수 |
| VITE_FIREBASE_MESSAGING_SENDER_ID | 웹 설정에 있는 경우 선택 |
| VITE_FIREBASE_STORAGE_BUCKET | 웹 설정에 있는 경우 선택; 이번 단계 사진 업로드 없음 |
| VITE_API_PROVIDER | 선택: netlify 또는 vercel. 역할/권한과 무관 |

### 서버 설정: `.env.server.local`

| 이름 | 용도 |
| --- | --- |
| OPENAI_API_KEY | 사용자가 직접 보관하는 OpenAI 키. 브라우저에 전달하지 않음 |
| OPENAI_MODEL | 기본 gpt-6-luna. 미지원이면 오류를 보고하고 임의 다른 모델로 바꾸지 않음 |
| CHAT_SESSION_SECRET | 32바이트 이상 난수. UID 결합 대화 암호화·이용 제한용 |
| FIREBASE_PROJECT_ID | 공개 웹 설정과 같은 실제 프로젝트 ID |
| FIREBASE_CLIENT_EMAIL | 서비스 계정 JSON의 client_email, 키 쌍 방식에서 필요 |
| FIREBASE_PRIVATE_KEY | 같은 JSON의 private_key 값, 키 쌍 방식에서 필요 |
| GOOGLE_APPLICATION_CREDENTIALS | 로컬 대안: 저장소 밖 서비스 계정 JSON의 절대경로(Windows는 C:/... 형식 권장). 이 방식을 쓰면 위 이메일/개인키 쌍은 비워 둠 |

`.env` 형식에서 멀티라인 개인키는 따옴표로 감싸거나 문자열 \n을 사용합니다. 서버에서 문자열 \n을 실제 줄바꿈으로 처리합니다. 서비스 계정 JSON 전체를 FIREBASE_PRIVATE_KEY에 넣지 않습니다. 실제 JSON은 저장소 밖에 유지하며 Vercel에 Windows 로컬 경로를 등록하지 않습니다. `VITE_OPENAI_API_KEY`, `VITE_FIREBASE_PRIVATE_KEY`, `VITE_CHAT_SESSION_SECRET`는 금지합니다.

```powershell
npm run local:check
npm run dev:netlify
```

브라우저는 `http://localhost:8888`로 접속합니다. `local:check`는 존재 여부·프로젝트 일치·키 파싱 등 상태만 출력하며 실제 인증/AI 호출 성공과 구분합니다. 설정이 부족해도 개발 서버와 기본 화면은 실행하고 AI 요청은 안전하게 실패합니다.

`dev:netlify`는 고정된 Netlify CLI를 `dev --offline --no-open --skip-gitignore`로 실행합니다. CLI는 캐시에 없으면 npm에서 설치될 수 있지만 Netlify에 배포하지 않습니다. `--offline`은 CLI의 Netlify 원격 설정 조회를 막는 옵션이며, 앱의 Firebase/OpenAI 통신은 인터넷이 필요합니다. 로컬 개발 자체는 Netlify 호스팅 크레딧을 사용하지 않습니다. 실제 OpenAI 요청 비용과 Firebase 이용량은 별도입니다.

## 3. 비용 없는 자동 검증

```powershell
npm run test:unit
npm run test:e2e
npm run test:firebase
npm run build
```

Firebase 검증은 `demo-mind-color`의 로컬 Auth/Firestore 에뮬레이터와 가상 사용자만 사용합니다. OpenAI 전송은 테스트에서 모의 처리합니다. Rules의 학생 간 기록 차단·역할 승격 차단·미승인 교사 차단, Netlify/Vercel 진입점의 인증·UID 결합·멀티턴을 구분하여 확인합니다. 테스트 성공을 실제 모델 실행 성공으로 기록하지 않습니다.

## 4. 승인 후 실제 OpenAI 두 턴 검증

먼저 `local:check`에서 설정 문제를 해결하고, 테스트에 쓸 학생 UID와 가상 데이터만 확인합니다. 학생 역할은 기존의 신뢰된 관리자 승인 절차로만 부여합니다. 학생 스스로 역할을 지정하지 않습니다.

**실제 비용이 발생하므로 사용자의 두 턴 호출 승인을 받은 다음에만 아래 명령을 실행합니다.**

```powershell
npm run test:ai:live -- --url http://localhost:8888 --student-uid 승인된_테스트_UID --firebase-project 실제_프로젝트_ID --confirm-live --review
```

자동으로 열린 Chrome에서 사용자가 승인된 테스트 계정으로 직접 로그인합니다. 비밀번호·토큰은 채팅에 보내지 않습니다. 도구는 “오늘 친구와 다퉈서 기분이 좋지 않아.”와 “아까 내가 왜 기분이 안 좋다고 했는지 기억해?”를 각 한 번 전송하고, 예상 UID·student·프로젝트가 다르면 전송 전에 중단합니다. 현재 탭의 AI 대화는 초기화하며 저장된 개인/공유/제출 기록은 변경하지 않습니다. AI 이용 횟수와 실제 API 사용량은 증가할 수 있습니다.

검증 항목은 앱 JSON 401 비로그인 차단, 두 실제 응답, 실제 모델과 토큰 수, 두 번째 요청의 priorTurnCount=1/contextMessageCount=3 및 친구와 다퉜다는 상황을 되짚는지입니다. `--review` 옵션은 테스트 탭을 최대 90초 동안 유지합니다. 학생이 직접 말한 상황을 정확히 반영했는지, 한국어가 자연스러운지, 없던 감정이나 진단을 붙이지 않았는지를 화면에서 확인합니다. 응답 원문 없이 항목별 판정만 기록합니다. 결과는 `test-results/live-ai-summary.json`의 상태·허용된 오류 코드·사용량·맥락 여부만 남깁니다. 키·ID 토큰·continuation·대화 원문·스크린샷·trace를 저장하지 않습니다. 서버와 호스팅의 전체 로그 검증은 별도로 수행합니다.

이미 명시적으로 구성한 로컬 demo 에뮬레이터를 사용하는 경우에만 `--firebase-project demo-mind-color --allow-local-emulators`를 사용합니다. 에뮬레이터에서 승인된 가상 UID를 지정해야 하며 이 옵션 자체가 역할을 부여하거나 서버의 검증을 우회하지 않습니다. 실제 프로젝트 설정과 섞지 않습니다. Vercel Dev 로컬 진입점을 별도로 실행할 때는 `--url http://localhost:3000 --provider vercel`을 사용합니다. 이 검증 도구는 외부 호스팅 주소와 이전 Netlify 운영 주소를 허용하지 않습니다.

### 실패를 해석하는 방법

| 결과 | 확인/해결 |
| --- | --- |
| NOT_CONFIGURED | 로컬 서버 변수·32바이트 세션 비밀·Firebase 키 파싱을 확인하고 서버 재시작 |
| AUTH_REQUIRED / 401 | Firebase 로그인 상태, 프로젝트 일치, 토큰 만료/회수·중지 여부 확인 |
| FORBIDDEN / 403 | student Custom Claim과 승인된 UID 확인. 브라우저에서 역할을 부여하지 않음 |
| app/invalid-credential | 개인키 값·줄바꿈·같은 JSON의 이메일/프로젝트 확인. 비밀 원문 출력 금지 |
| model_not_found / model_not_available | 지정한 모델의 실제 지원·프로젝트 권한을 확인. 승인 없이 모델 대체 금지 |
| invalid_api_key / insufficient_quota | 사용자가 OpenAI Console에서 키·결제·한도를 직접 확인 |
| AI_TIMEOUT / 504 | 서버에서 OpenAI 응답 대기 시간을 초과했습니다. |
| AI_UNAVAILABLE / HTTP 상태 미수신 | DNS·네트워크·프록시·TLS 연결을 확인합니다. |
| INVALID_AI_OUTPUT | 제공자 응답/사용량 메타데이터를 확인하되 원문을 로그에 남기지 않음 |

## 5. 승인 후 Vercel Hobby 프로젝트 만들기

현재는 프로젝트 생성·GitHub 푸시·배포를 실행하지 않습니다. 개인 비상업 기말과제 시연 범위에서 Hobby를 사용하며 무료 한도와 OpenAI 별도 과금을 구분합니다.

1. 먼저 Netlify 대시보드에서 기존 프로젝트의 자동 빌드를 중지하는 방법을 확인합니다. GitHub 연동이 남아 있으면 추후 푸시가 Netlify도 실행할 수 있습니다. 설정 파일이나 사이트를 삭제할 필요는 없습니다. 이 작업에서 외부 설정은 변경하지 않습니다.
2. 수정본을 검토하고 GitHub 푸시 승인을 받은 뒤 반영합니다. Netlify 설정을 유지하면서 이번 Git 커밋의 Netlify 배포를 건너뛰려면 최신 커밋 메시지에 `[skip netlify]`를 포함합니다. 다음 푸시에서도 Netlify를 실행하지 않으려면 그 푸시의 최신 커밋에도 표시하거나 대시보드에서 자동 빌드를 중지합니다. 현재 미커밋 수정본은 아직 GitHub에 없습니다.
3. Vercel의 개인 Hobby 계정에서 Add New → Project로 GitHub 저장소를 선택합니다. Framework Preset은 Vite, Root Directory는 저장소 루트, Build Command는 npm run build, Output Directory는 dist, Node.js는 22.x 또는 24.x를 선택합니다. React/Next.js로 전환하지 않습니다.
4. Deploy 전에 아래 환경변수를 등록합니다. Preview에도 테스트할 경우 해당 환경을 명시적으로 함께 선택합니다. 저장된 비밀을 빌드 로그·스크린샷·채팅에 노출하지 않습니다.
5. 배포 실행 직전에 사용자 최종 승인을 받습니다. 배포 후 API/로그/로그인·학생 화면을 다시 검증하며 로컬 성공을 Vercel 실제 성공으로 대체하지 않습니다.

### Vercel 환경변수

| 구분 | 이름 |
| --- | --- |
| 공개 빌드 필수 | VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID |
| 공개 빌드 선택 | VITE_FIREBASE_MESSAGING_SENDER_ID, VITE_FIREBASE_STORAGE_BUCKET, VITE_API_PROVIDER=vercel |
| 서버 | OPENAI_API_KEY, OPENAI_MODEL=gpt-6-luna, CHAT_SESSION_SECRET, FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY |

Vercel의 이메일/개인키는 같은 서비스 계정 JSON의 해당 값만 등록하며 JSON 파일을 업로드하지 않습니다. Firebase 웹 API 키는 공개 프로젝트 설정이지만 OpenAI 키·Admin 개인키·대화 비밀은 브라우저에 넣지 않습니다. Node.js 서버만 process.env로 읽습니다. Vercel 설정 변경은 새 배포에 적용되는지 확인해야 합니다.

## 6. Firebase Authorized domains

Vercel 배포 후 실제로 할당된 **프로덕션 호스트 이름**을 Firebase Console → Authentication → Settings → Authorized domains에 추가합니다. 예시는 `<실제-프로젝트>.vercel.app`이며 아직 실제 배포 주소는 없습니다. https://와 경로는 제외합니다. 실제로 사용하는 커스텀 도메인도 별도로 추가합니다. 기존 localhost/Netlify 도메인은 삭제하지 않습니다. Firebase authDomain 웹 설정은 원래 Firebase Console 값으로 유지합니다. 도메인 추가도 실제 배포 후 사용자 확인을 받아 진행합니다.

## 7. 검증 기록

자동 검사 결과(실제 실행):

| 항목 | 결과 | 범위 |
| --- | --- | --- |
| npm run test:unit | 122개 통과 | 기존 로직 + 고정 경로/키 보호/로컬 설정/두 플랫폼 진입점 |
| npm run test:e2e | 9개 통과 | 무설정 차단·개발 체험·360/768/1440px |
| Firestore Rules Emulator | 25개 통과 | 학생 격리·역할/공유 위조·교사 제한·동의 철회 |
| Auth/Firestore Emulator + Chrome | 31개 통과 | 기존29 + Vercel 실제 에뮬레이터 토큰/두 턴·거부2. OpenAI는 모의 응답 |
| npm run build | 성공 | 약663 kB 청크 경고만 있음 |
| Vercel API 경로 메모리 빌드 | 성공 | 실제 컴파일 기본 경로 /api/chat, /api/admin-users 확인 |
| 브라우저 번들 비밀 검사 | 통과 | 가상 서버 비밀3개 유출0, OpenAI 키/개인키 패턴0 |
| Git 대상 소스 검사 | 통과 | 104개 파일에서 금지 파일/키 패턴 미발견. 실제 비밀 파일 미추적 |
| netlify dev --offline 실제 로컬 실행 | 통과 | 화면200, 세 API 비로그인401, 교차 출처403. Bearer/실제 AI 요청 없음 |
| npm run local:check | NOT_READY | .env.server.local과 서버 변수 미설정. 실제 연결 실패/성공으로 단정하지 않음 |
| 실제 OpenAI 두 턴·모델/토큰·맥락 | 성공 | `gpt-6-luna` 로컬 실제 호출 두 턴 HTTP 200. 총 1,458 토큰, 후속 응답 맥락 반영. [검증 기록](PHASE3_RESULTS.md) |
| Vercel 실제 배포·Firebase 승인 도메인 | 미검증 | 프로젝트 생성/배포/푸시를 실행하지 않음 |

테스트는 총187개(단위122 + 기본UI9 + Rules25 + 인증통합31)이며 실패·건너뜀은0개입니다. 이 수치는 모의 AI 테스트이며 실제 모델 성공 건수가 아닙니다. netlify.toml, firestore.rules, firestore.indexes.json과 기존 계정 역할·학생 기록은 변경하지 않았습니다. 검사 후 로컬 개발 서버도 종료했습니다.

로컬 실행에서 기존 Vite 프로세스의 프로젝트 잠금과 충돌한 시도가 한 번 있었습니다. 해당 저장소의 Vite PID를 확인해 종료한 뒤 재실행해 해결했습니다. 사용자는 다른 npm run dev 또는 UI 테스트 서버를 종료한 뒤 Netlify Dev를 시작합니다. --bypass-lock으로 우회하지 않습니다.

로컬 CLI는 부가 Netlify Database 초기화에서 RuntimeError: unreachable 경고를 출력했습니다. 현재 프로젝트는 Firebase를 사용하며 화면과 세 Functions의 실제 HTTP 검사는 통과했습니다. 이 부가 경고의 하위 런타임 원인·제거 방법은 미확인으로 남깁니다. 실제 OpenAI 네트워크/모델 오류가 관측된 것으로 보고하지 않습니다. 일반 사용 시 오류 원문·환경변수 값을 공유하지 말고 기능별 상태와 안전한 오류 코드만 확인합니다.

수정/추가 파일:

- Vercel: api/chat.mjs, api/admin-users.mjs, api/student-start.mjs, vercel.json, .vercelignore
- API 선택/보호: src/api.js, src/chat.js, src/admin.js, vite.config.js, server/firebase-admin.mjs
- 로컬/검증: scripts/dev-netlify.mjs, scripts/check-local-env.mjs, scripts/create-session-secret.mjs, scripts/verify-live-chat.mjs, .env.server.example, .env.example, .gitignore, package.json
- 테스트: tests/api-routing.test.js, tests/local-env.test.js, tests/vercel-api.test.js, tests/live-chat-validator.test.js, tests/firebase-e2e/vercel-api.spec.js
- 문서: README.md, AGENTS.md, docs/OPENAI_LIVE_CHECK.md, docs/PHASE3_RESULTS.md, docs/PHASE3_LOCAL_VERCEL.md, docs/FINAL_SUBMISSION.md

제출용 요약은 FINAL_SUBMISSION.md를 참고합니다.

## 공식 근거

- [Netlify Dev 및 offline 옵션](https://cli.netlify.com/commands/dev/)
- [Vercel Node.js Web Request/Response](https://vercel.com/docs/functions/runtimes/node-js)
- [Vite의 api 디렉터리 지원](https://vercel.com/docs/frameworks/frontend/vite)
- [Vercel 함수 실행 시간 설정](https://vercel.com/docs/functions/configuring-functions/duration)
- [Vercel Hobby의 개인 비상업 사용 범위](https://vercel.com/docs/plans/hobby)
- [Netlify 자동 빌드 중지 방법](https://docs.netlify.com/build/configure-builds/stop-or-activate-builds/)
- [Git 커밋의 Netlify 배포만 건너뛰기](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/)
