# 오늘의 마음색

학생이 오늘의 마음을 **색, 감정, 사진, 글**로 표현하고 기록하는 웹앱입니다. 학생이 원할 때만 AI와 대화하거나 연구 근거를 찾아볼 수 있고, 교사는 학생이 동의해 공유한 기록만 보고 피드백합니다. 관리자는 가입 승인, 학급 구성, 연구 자료를 관리합니다.

- 운영 주소: https://mindcolorwebapp.netlify.app
- 기술: Vite + Vanilla JavaScript, Firebase Authentication·Firestore, Netlify Functions, OpenAI Responses API(File Search 포함)

## 현재 상태 (2026-12-12)

| 구분 | 상태 |
| --- | --- |
| 운영 사이트 | 2026-12-12 배포본(코드 `38dd5f3`, Netlify 배포 `6b1c248dc88d32e17bbc7082`). 학급 배정 결과 표시 수정이 반영됐습니다(배포 후 운영 CSS 일치·새 문구 포함·로그인 없는 학급 관리 요청 거부 확인, 관리자 화면 배정은 운영에서 확인하지 않음).<br>2026-12-11 배포본(코드 `4513baf`, Netlify 배포 `6b1b90d3132773502cb7ca8b`): 아래 다섯 작업과 휴대폰 Netlify 배지 겹침 수정이 반영됐습니다. 배포 후 공개 화면·서버 함수 거부·운영 CSS 일치, 가상 학생·교사 로그인 흐름(읽기 전용)을 확인했습니다. 쓰기 흐름과 관리자 화면은 운영에서 다시 확인하지 않았습니다. → [운영 배포 기록](docs/PRODUCTION_DEPLOY_20261211.md)<br>이전 배포: 2026-12-09(코드 `eafb519`), 실제 Google 로그인과 가상 교사·학생 계정으로 전체 흐름 확인 → [기록](docs/PRODUCTION_SUBMISSION_20261209.md) |
| 2026-12-11 운영 반영 | UI v3 개편(학생 화면, 관리자 메뉴, 빈 학급 삭제) → [인계 문서](docs/UI_V3_REDESIGN_20261210.md)<br>코드 가독성 정리(서식 통일, 긴 HTML 줄 분할, 동작 변화 없음) → [인계 문서](docs/CODE_READABILITY_20261210.md)<br>`src/main.js` 나누기: 1,975줄 → 시작 순서만 남은 28줄 + `src/app/` 13개 파일 → [계획과 진행](docs/MAIN_JS_SPLIT_PLAN_20261210.md)<br>코드 전체 검토와 정리: 실제 앱 버그 5개 수정 등 → [검토 기록](docs/CODE_REVIEW_20261210.md)<br>UI v4: 휴대폰 하단 탭 메뉴, 휴대폰 홈 압축과 활동 화면 고정 저장 바, AI 대화의 동의 → 입력 순서, 교사 현황의 중립 막대·할 일 링크 → [인계 문서](docs/UI_V4_DESIGN_20261211.md) |
| 2026-12-12 운영 반영 | 학급 배정: 서버 배정은 정상이었지만 미리보기·확인 버튼은 화면 아래 밖에, 거절·완료 안내는 긴 화면 맨 위에 나타나 배정이 안 되는 것처럼 보였습니다. 결과를 방금 쓴 양식 옆에 두고 화면 안으로 옮기며, 조회 결과가 없으면 가입 승인한 계정만 나온다고 안내합니다. → [기록](docs/CLASS_ASSIGNMENT_VISIBILITY_20261212.md) |
| 진행 기록 | [docs/WORK_STATUS.json](docs/WORK_STATUS.json) |

아직 확인하지 않은 것: 스마트폰 실제 카메라 촬영, 실제 학생의 학습 효과, 사람이 평가한 AI 대화 품질. 교사 알림과 도움 요청 전달은 실제 운영에서 꺼져 있습니다.

## 역할별 기능

☆ 표시는 UI v3에서 추가된 기능입니다(2026-12-11 배포로 운영에도 반영).

**학생**
- 색 → 감정 → 사진 → 글 순서로 표현하고, 활동마다 따로 저장할 수 있습니다.
- 홈에서 이번 주에 고른 색을 요일별로 봅니다. ☆
- 원할 때만 AI와 대화합니다. 동의한 텍스트만 보내고, AI는 한 번에 질문 하나만 하며 대신 써 주거나 진단하지 않습니다.
- 사진 설명은 동의하고 버튼을 눌렀을 때만 요청합니다. 사진 원본은 어디에도 저장하지 않습니다.
- 감정 관련 연구 근거를 선택해서 찾아볼 수 있습니다.
- 학급별로 공유·수행평가 제출을 하고 철회합니다. 기본은 비공개입니다.
- 교사가 승인한 맞춤 학습지를 열람하고 PDF로 내려받습니다.
- 홈과 대화 화면에 도움 연락처(청소년상담 1388, 자살예방상담 109, 담임·상담 선생님)가 보입니다. ☆

**교사**
- 담당 학급의 기간별 현황(학생이 공유·제출한 기록만 집계)을 보고 학생별 상세에서 피드백합니다.
- 맞춤 학습지: 원본 등록 → 교사 기준 검색 → AI 변경안 → 교사 승인 → PDF → 학생 배포. 목표·평가·배점 등 고정 내용은 바뀌지 않습니다.

**관리자**
- 오늘 할 일: 가입 승인 대기, 담당 교사가 없는 학급 같은 처리할 일을 먼저 보여 줍니다. ☆
- 사용자: 가입 승인(학생·교사), 역할과 계정 상태 변경, 변경 이력.
- 학급: 학급 만들기, 교사·학생 배정·이동, 운영 종료, 학급 변경 이력. 아무 기록도 없는 빈 학급만 삭제할 수 있습니다. ☆(삭제)
- 연구 자료: 권리를 확인한 논문 등록과 철회.

## 지키는 원칙

- 사진이나 색으로 감정을 추론하지 않고, 감정에 점수를 매기지 않습니다. 감정은 학생이 직접 고르고 고칩니다.
- 개인 기록은 기본 비공개입니다. 공유와 제출은 각각 동의를 받고, 언제든 철회할 수 있습니다. 브라우저에서는 교사와 관리자가 학생의 비공개 원본을 읽지 못합니다. 교사 업무 기능을 켜면, 학교 종이 동의서가 있는 학생에 한해 담임이 자기 반 기록을, 우수작 심사 교사가 심사 기간에 기록을 서버를 통해서만 보고 열람 기록을 남깁니다(이번 학년도, 그 반에 들어온 뒤의 기록. 자세한 내용은 `docs/PRIVACY_CONSENT_GUIDE_20261222.md`).
- 권한은 Firebase Auth의 역할(Custom Claims)로만 정하고, 역할 변경은 검증된 서버만 합니다. 학생이 스스로 역할을 얻을 수 없습니다.
- 비밀 키는 서버에만 둡니다. 실제 학생 개인정보 대신 가상 데이터로 개발하고 검증합니다.

자세한 개발 규칙은 [AGENTS.md](AGENTS.md)에 있습니다.

## 빠르게 둘러보기 (설정 없이)

```sh
npm ci
npm run dev
```

브라우저에서 아래 주소를 열면 Firebase나 AI 연결 없이 가상 데이터로 화면을 볼 수 있습니다(개발 서버에서만 동작).

- 학생: http://127.0.0.1:5173/?demo=student
- 교사: http://127.0.0.1:5173/?demo=teacher
- 관리자: http://127.0.0.1:5173/?demo=admin
- 로그인 화면: http://127.0.0.1:5173/?demo=login

체험 모드는 브라우저 메모리만 쓰며, 새로고침하면 사라집니다.

## 실제 Firebase와 서버 함수로 실행

1. `.env.example`을 `.env.local`로 복사하고 Firebase 웹 앱 설정(`VITE_FIREBASE_*`)을 넣습니다. 이 값은 브라우저에 공개되는 값이며, 비밀이나 역할을 넣지 않습니다.
2. 서버 함수(AI 대화, 승인, 학급 관리 등)까지 쓰려면 `.env.server.example`을 `.env.server.local`로 복사해 서버 변수를 넣습니다. 이 파일은 Git에 올리지 않습니다.
   - `OPENAI_API_KEY`, `OPENAI_MODEL`(기본 `gpt-6-luna`), `CHAT_SESSION_SECRET`(`npm run local:secret`으로 생성)
   - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`(서비스 계정 JSON의 `private_key` 값만)
3. 확인하고 실행합니다.

```sh
npm run local:check    # 필요한 변수가 있는지만 확인(값은 출력하지 않음)
npm run dev:netlify    # Netlify Dev(오프라인)로 함수까지 실행 → http://localhost:8888
```

Google 로그인은 Firebase에 승인된 `localhost` 주소에서만 됩니다. 자세한 설정은 [로컬·Vercel 실행 안내](docs/PHASE3_LOCAL_VERCEL.md), [Firebase 설정](docs/FIREBASE_SETUP.md), [Google 로그인](docs/GOOGLE_LOGIN.md)을 참고하세요.

처음 관리자 계정을 만들거나 가입자를 명령어로 승인하는 방법은 [관리자 초기 설정](docs/ADMIN_BOOTSTRAP.md)과 [가입 승인](docs/USER_APPROVAL.md)에 있습니다.

## 테스트

```sh
npm test               # 단위 테스트(tests/*.test.js 전체, 서버·클라이언트, OpenAI는 모의 응답)
npm run test:e2e       # 체험 모드와 설정 없는 화면의 브라우저 테스트(360/768/1440px)
npm run test:rules     # Firestore 보안 규칙(에뮬레이터)
npm run test:firebase  # 보안 규칙 + Auth·Firestore 에뮬레이터 + Chrome 통합 테스트
npm run test:production # 먼저 빌드한 뒤, 빌드 결과에서 개발 체험이 열리지 않는지
npm run format:check   # 코드 서식(Prettier) 확인. 고칠 때는 npm run format
npm run build
```

- Node.js 22.13 이상이 필요합니다. 에뮬레이터 테스트에는 Java 21 이상이 필요합니다(Windows에서는 Git에서 제외된 `.tools/java/`의 JRE를 사용).
- 테스트는 로컬 `demo-mind-color` 에뮬레이터와 가상 계정만 쓰고, 실제 OpenAI를 호출하지 않습니다.
- Vite는 한 프로젝트에 개발 서버를 하나만 띄우므로 `test:e2e`와 `test:firebase`는 차례로 실행합니다.
- 서식만 바꾼 변경이 동작을 바꾸지 않았는지는 `scripts/readability/`의 두 도구로 전후를 비교합니다(사용법은 [가독성 정리 기록](docs/CODE_READABILITY_20261210.md)). 실제 앱 코드(`src/main.js`, `src/app/`)를 옮길 때는 처리하는 이름 목록, 리스너 등록 순서, 실제 앱 화면 HTML도 비교합니다([계획 문서](docs/MAIN_JS_SPLIT_PLAN_20261210.md)의 "0단계 결과"·"3단계 결과").
- 2026-12-10 결과(가독성 정리 후 다시 실행): 단위 614, 체험 브라우저 44, 보안 규칙 41, 에뮬레이터 통합 162, 운영 빌드 체험 차단 1개 모두 통과, 서식 검사 통과, 빌드 성공.
- 2026-12-12 결과(학급 배정 결과 표시 수정 후): 단위 702, 체험 브라우저 52, 보안 규칙 41, 에뮬레이터 통합 174, 운영 빌드 체험 차단 1개 모두 통과, 서식 검사 통과, 빌드 성공. 에뮬레이터 1회차 실패 1개와 원인은 [기록](docs/CLASS_ASSIGNMENT_VISIBILITY_20261212.md)에 있습니다.
- 2026-12-11 결과(UI v4 후 다시 실행): 단위 697, 체험 브라우저 50, 보안 규칙 41, 에뮬레이터 통합 172, 운영 빌드 체험 차단 1개 모두 통과, 서식 검사 통과, 빌드 성공. 실패 이력은 [UI v4 문서](docs/UI_V4_DESIGN_20261211.md)에 있습니다.

## 배포

- GitHub `main`에 푸시하면 Netlify가 자동으로 빌드해 운영에 배포합니다. 배포하지 않을 기록용 커밋은 메시지에 `[skip netlify]`를 넣습니다.
- 서버 변수는 Netlify의 Production·Functions 범위에 비밀로 등록합니다. 환경변수를 바꾼 뒤에는 다시 배포해야 반영됩니다.
- Firestore 보안 규칙·인덱스 배포는 [Firestore 배포 기록](docs/FIRESTORE_DEPLOYMENT.md)을 참고합니다.
- `api/` 폴더는 같은 서버 로직을 쓰는 Vercel용 진입점입니다. 아직 Vercel에 배포하지 않았습니다.

## 폴더 구조

```text
src/
  entry.js                 개발 체험 모드와 실제 앱 분기
  main.js                  실제 앱 진입점(시작 순서만)
  app/                     실제 앱: 상태(state), 컨트롤러 생성(controllers), 화면 그리기(render),
                           로그인·세션(session), 학생 활동(student-activity), 기록 저장(record-mutations),
                           이벤트 분배(events)와 역할별 처리(events-admin·student·teacher), 경로(routes)
  views/                   화면별 HTML 렌더링(학생, 교사, 관리자)
  firebase/                Firebase 설정·인증·데이터 접근
  domain.js                기록 입력 검증 같은 순수 로직
  theme.css, ui-preview.css 디자인 토큰과 스타일
server/                    서버 로직(*-core.mjs)과 Firebase 연결(*-firebase.mjs)
netlify/functions/         Netlify 함수 진입점(api/ 는 Vercel용)
firestore.rules            Firestore 보안 규칙(기본 거부)
scripts/                   관리자 CLI, 에뮬레이터 실행, 백업 도구
  readability/             긴 HTML 줄 분할, 서식 변경 전후 비교, main.js 나누기 도구
tests/                     단위, 브라우저(e2e), 에뮬레이터 통합(firebase-e2e), 보안 규칙(rules)
docs/                      설정 안내, 단계별 인계·검증 기록
```

## 문서 안내

- 개발 규칙: [AGENTS.md](AGENTS.md) (이전 기록은 [docs/AGENTS_HISTORY.md](docs/AGENTS_HISTORY.md))
- 코드 검토와 남은 결정 사항: [docs/CODE_REVIEW_20261210.md](docs/CODE_REVIEW_20261210.md)
- 계정과 권한: [학생 시작](docs/STUDENT_START.md), [가입 승인](docs/USER_APPROVAL.md), [관리자 초기 설정](docs/ADMIN_BOOTSTRAP.md), [Google 로그인](docs/GOOGLE_LOGIN.md)
- AI: [OpenAI 서버 설정](docs/OPENAI_SETUP.md), [대화 원칙(5주차)](docs/SINGLE_AGENT.md), [API 사용량 관측](docs/API_OBSERVABILITY_20261205.md)
- 연구 근거와 학습지: [연구 근거 검색](docs/RESEARCH_RAG.md), [맞춤 학습지](docs/LEARNING_WORKSHEETS_20261206.md), [교사 기준](docs/LEARNING_TEACHER_CRITERIA_REVIEW_20261208.md)
- 백업: [백업 절차](docs/BACKUP_WORKFLOW.md)
