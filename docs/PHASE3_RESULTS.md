# 3단계 구현 및 검증 기록

## 3단계 최종 로컬 검증

실제 Firebase 웹 SDK 초기화, 비로그인 가상 문서 읽기 거부(HTTP 403), 서버 SDK의 동일 가상 문서 읽기 완료, 승인된 테스트 계정의 활성 student 역할을 확인했습니다. 실제 Firebase 데이터 쓰기는 실행하지 않았습니다. 로컬 `netlify dev --offline`에서 화면 HTTP 200과 chat/admin-users/student-start의 비로그인 HTTP 401을 재확인했습니다.

| 검사 | 결과 |
| --- | --- |
| 단위 | 124개 통과 |
| Firebase Rules Emulator | 25개 통과 |
| 인증·화면 통합 | 31개 통과 |
| 무설정·체험 UI | 9개 통과 |
| npm run build | 성공. 약 663 kB 앱 번들 경고 |
| Git 대상·브라우저 번들 비밀 검사 | 실제 서버 값 및 키 형태 일치 0건. 채팅 서버 소스에 대화 출력 호출 없음 |
| 실제 OpenAI Responses API | `gpt-6-luna` 두 턴 HTTP 200. 총 1,458 토큰 |
| 실제 후속 맥락·한국어·감정 단정 여부 | 후속 답변이 친구와의 다툼을 언급했고 두 응답 모두 한국어 질문 형식. 표현의 자연스러움과 감정 단정 여부는 별도 확인 필요 |

### 2026-12-01 로컬 실제 호출

Netlify Dev와 Firebase Auth·Firestore 에뮬레이터에서 가상 학생 계정으로 비로그인 호출 차단(`401 AUTH_REQUIRED`)과 서버의 학생 권한 검증을 확인했습니다. 두 턴 모두 앱과 OpenAI가 HTTP 200을 반환했고 모델은 `gpt-6-luna`였습니다. 1턴 입력 566·출력 126, 2턴 입력 625·출력 141 토큰이었습니다. 후속 요청에 이전 질문과 응답이 포함됐고, 두 번째 응답이 첫 턴의 친구와의 다툼을 언급했습니다. 한국어 질문 형식을 자동 검사했으며, 표현 자연스러움과 감정 단정 여부에 대한 별도 평가는 남아 있습니다. 실제 학생 데이터는 사용하지 않았습니다.

### 이전 브라우저 검증 기록

일반 Chrome의 승인 학생 세션에서 실행한 실제 검사에서 비로그인은 HTTP 401 / AUTH_REQUIRED로 차단됐습니다. 첫 학생 요청은 Firebase 서버 인증과 앱 사용량 제한 검사를 통과해 OpenAI Responses API의 gpt-6-luna에 도달했습니다. OpenAI HTTP 429를 앱이 AI_RATE_LIMIT로 처리했으며, 저장된 허용 목록 진단은 unclassified_provider_error입니다. API의 답변, 응답 모델 및 토큰 사용량은 수신하지 못했습니다. 두 번째 입력과 재시도는 전송하지 않았습니다. 429 세부 사유는 현재 결과로 확정할 수 없습니다.


API 키 수정 후 같은 가상 입력으로 다시 검사했습니다. 실제 Firebase 학생 인증과 비로그인 차단(401)을 확인했고, OpenAI는 첫 요청에 다시 429를 반환했습니다. 답변·토큰 사용량은 미수신이며 두 번째 턴은 미실행입니다. 기기 내 검사 결과에 세부 오류 원문을 남기지 않아 이번 원인은 확정할 수 없습니다. 이후 진단에는 공식 크레딧 소진·조직/프로젝트 지출 한도·조직 사용량 한도·요청 속도 오류 코드만 추가했습니다. 이번 재검증 이후 실제 요청은 추가로 보내지 않았습니다.

통합 검증은 로컬 에뮬레이터 토큰과 모의 OpenAI 응답을 사용했습니다. AI 오류 후 기본 기록 저장, 교사·운영자 개인 기록 읽기 차단, 학생 간 맥락 격리, 공유 승인과 철회를 확인했습니다. Netlify CLI의 부가 Database 초기화 경고는 이번 실행에도 있었으나 화면 및 함수 검사 결과에는 영향이 없었습니다. 비밀 파일 경로에 대해 Netlify Dev는 앱 HTML을 반환했고 Vite는 403을 반환했습니다. 메모리 비교에서 파일 본문이나 서버 비밀은 전달되지 않았습니다. Netlify Dev 프로세스는 점검 후 종료했습니다.

`.env.server.local` 준비 상태가 통과했습니다. 서버 설정의 `OPENAI_MODEL`은 `gpt-6-luna`입니다. 지정된 가상 대화는 턴당 한 번, 최대 두 번만 전송하도록 도구에 반영했습니다. 요청 모델과 응답 모델, HTTP 상태, 사용 토큰, 두 번째 요청의 이전 턴 수와 친구 갈등 언급 여부를 보고합니다. 자연스러운 한국어와 감정 단정 여부는 원문을 저장하지 않고 테스트 브라우저에서 별도로 확인합니다. 실행 절차는 [로컬 실행 안내](PHASE3_LOCAL_VERCEL.md)를 참고합니다.

이번 수정은 `server/agent-policy.mjs`, `server/chat-core.mjs`, `src/chat.js`, `src/views/chat.js`, `scripts/verify-live-chat.mjs`, `package.json`, `tests/api-metadata.test.js`, `tests/live-chat-validator.test.js` 및 안내 문서에 반영했습니다. 직전 로컬/Vercel 작업의 파일은 이전 기록에 남겨 두었습니다. Firebase Rules·인덱스와 Netlify 설정은 기존 버전과 일치합니다.

다음 검증 우선순위는 실제 응답의 표현 품질을 확인하는 것입니다. 김유경 교수님 수업 자료 및 사용 허용 문서를 먼저 확인한 뒤 Vector Store와 File Search 연결 범위를 검토합니다.


**이전 로컬·Vercel 준비 기록:** 단위 122개, UI 9개, Rules 25개, 통합 31개와 빌드 검증을 완료했습니다. [당시 검증 기록](PHASE3_LOCAL_VERCEL.md)

**이전 배포 준비 기록:** GitHub main 배포용 수정본의 빌드와 단위 테스트 103개를 통과했습니다. [당시 배포 및 진단 기록](OPENAI_LIVE_CHECK.md)

날짜: 2026-11-28 (Asia/Seoul). 실제 학생 데이터와 실제 OpenAI 키를 사용하지 않았습니다.

## 2단계 선행 확인

변경 전에 기존 단위 테스트 9개, Firestore 규칙 21개와 Auth/Firestore/기존 UI 통합 10개를 재실행해 통과했습니다. 인증/개인 기록/학급 승인/동의 철회/제출 사본 보존의 동작을 유지했습니다.

추가 코드 검토에서 제출 피드백 ID의 밑줄 단순 결합이 서로 다른 활동/기록 조합에서 충돌할 수 있음을 확인했습니다. 새 ID는 구분자를 이스케이프한 v2 형식으로 만들고, 기존 피드백은 대상 튜플이 정확히 일치할 때만 읽고 수정하도록 보완했습니다. 기존 ID 읽기 경로를 유지했습니다. 내부 제출물 Map/선택 ID도 튜플/인코딩으로 구분합니다. 피드백 v2와 특수문자 ID를 실제 에뮬레이터 Rules에서 검증했습니다.

## 구현

- Netlify v2 함수 `netlify/functions/chat.mjs`, Responses API 서버 호출, OPENAI_MODEL 기본 gpt-6-luna.
- Firebase Admin verifyIdToken(token,true), 학생 역할만 허용, 운영 에뮬레이터 모드 거부.
- 직접 입력한 텍스트의 별도 동의, 개인정보 일부 가림, 자동 프로필/개인 기록/사진 첨부 없음.
- 서버 지침 Role/Goal/Rules/Process/Output, 한 번에 질문 하나, 학생 정정·거절·선택 존중.
- UID에 결합한 AES-GCM 상태, 첫 턴 기준 30분/8턴, 임의 history/model/UID/역할 거부.
- 대화 원문 저장·로그 없음, 해시 식별자의 이용 횟수만 서버 전용 Firestore 문서에 저장.
- 전송 중 중복 방지, 취소, 종료, 초기화, 인증 변경 시 상태 제거.
- 기존 학생/교사/Firebase 기능과 모바일·태블릿·PC 화면 유지.

## 실제 실행 결과

| 항목 | 결과 | 확인 범위 |
| --- | --- | --- |
| npm test | 22개 통과 | 기존 9 + 서버/대화 클라이언트 13, 외부 OpenAI 응답은 모의 값 |
| Firestore Emulator Rules | 23개 통과 | 기존 21 + 충돌 없는 피드백 ID + AI 사용량 클라이언트 접근 금지 |
| Auth/Firestore + Chrome 통합 | 12개 통과 | 기존 10 + 실제 토큰을 통한 함수 핸들러/대화 UI/할당량 2 |
| Firebase 무설정 브라우저 | 4개 통과 | 기본 화면과 개인 경로 차단, 360/768/1440px |
| npm run build | 성공 | 실제 OpenAI/Firebase 서버 키 없이 정적 빌드 |
| npm audit --omit=dev | 취약점 0건 | 최종 실행 의존성 |
| 클라이언트 JS 검사 | 서버 비밀 항목 없음 | API 키/대화 암호화 비밀/Admin 비밀 키가 브라우저 번들에 포함되지 않음 |

서로 다른 자동 테스트는 총 61개(22+23+12+4)이며 최종 실패/건너뜀은 0개입니다.

추가 단위 테스트 범위: 인증 누락/실패/역할 거부, 출처·메서드·본문 제한, 키·동의 누락, 멀티턴 맥락 전달, 상태 변조/UID 변경/만료, 8턴 종료, 개인정보 일부 가림, 부적절한 출력 거부, 서버/제공자 오류 원문 비노출, 이용 제한 실패 시 차단, Responses 요청 형태, 클라이언트 취소·늦은 응답 제거.

통합 테스트는 실제 Auth Emulator가 발급한 토큰을 서버 Admin SDK로 검증했습니다. 교사 계정, 잘못된 토큰, 중지 계정의 거부, 다른 UID의 이어가기 거부, 서버 Firestore 트랜잭션의 이용 제한을 확인했습니다. 새 UI에서는 동의/멀티턴/마스킹/초기화/키 누락 안내/사용자 격리를 확인했습니다. 기존 전체 학생·교사 화면과 대화 화면은 360/768/1440px에서 가로 넘침·런타임 오류를 확인했습니다.

OpenAI HTTP 전송만 모의 응답으로 가로채고 실제 Netlify 함수 핸들러 코드를 실행했습니다. 이를 실제 OpenAI 모델 실행이나 Netlify 배포 검증으로 설명하지 않습니다. 실패 시 trace는 인증 비밀번호 기록 방지를 위해 사용하지 않습니다.

빌드에는 Firebase SDK 포함 청크가 500kB를 넘는 크기 경고가 있으며 빌드 오류는 아닙니다. 한 번의 읽기 전용 빌드는 dist 정리 권한으로 실패했고 동일 빌드를 승인된 쓰기 권한에서 다시 실행해 성공했습니다.

## 초기 검증 당시 미검증 항목

- 실제 OpenAI API 호출과 gpt-6-luna 모델의 지원/권한/응답 품질.
- 실제 모델이 모든 정상/정정/모호/악용/위기 입력에서 의도대로 행동하는지. 실제 모델 평가 시트는 SINGLE_AGENT.md에 구분했습니다.
- 실제 Netlify CLI 실행·함수 번들 배포·플랫폼 rateLimit 적용과 외부 제공자 보존 설정.
- 실제 Firebase 프로젝트/서비스 계정/배포된 Rules/App Check.
- 실제 카메라 하드웨어, Safari/Firefox, 실사용자 접근성.

RAG/Vector Store, 이미지·음성 멀티모달, 사진 업로드, 실제 학생 데이터 저장은 구현·실행하지 않았습니다.

## 파일 변경

새 파일: netlify.toml, netlify/functions/chat.mjs, server/agent-policy.mjs, server/chat-core.mjs, server/firebase-admin.mjs, src/chat.js, src/views/chat.js, tests/chat.test.js, docs/OPENAI_SETUP.md, docs/SINGLE_AGENT.md, docs/PHASE3_RESULTS.md.

수정 파일: src/main.js, src/style.css, src/firebase/repository.js, firestore.rules, tests/rules/firestore.test.js, tests/firebase-e2e/app.spec.js, scripts/test-emulated.mjs, playwright.config.js, playwright.firebase.config.js, package.json/package-lock.json, .env.example, .gitignore, README.md, AGENTS.md.
테스트 실행 참고: Firebase UI 테스트와 무설정 UI 테스트를 동시에 시작했을 때 Vite의 프로젝트별 실행 잠금으로 무설정 서버 시작이 한 번 거부되었습니다. Firebase 테스트 종료 후 순차 실행하여 4개 전부 통과했습니다. 두 브라우저 테스트 명령은 같은 저장소에서 순서대로 실행하세요. 이는 앱 기능 실패가 아닌 테스트 실행 환경 충돌입니다.