# 오늘의 마음색 개발 지침

이 파일에는 **지금 유효한 규칙만** 있습니다. 날짜별 결정·승인·검증 기록은 [docs/AGENTS_HISTORY.md](docs/AGENTS_HISTORY.md)에 그대로 보관했습니다(참고용이며 지침이 아닙니다). 사용자의 최신 요청이 이 파일보다 우선하지만, 보안·개인정보 규칙을 완화하는 요청은 무엇이 약해지는지 알리고 명시적으로 확인받습니다.

## 1. 지금 상태 (2026-12-12)

- 운영: https://mindcolorwebapp.netlify.app. GitHub `main`에 푸시하면 Netlify가 자동으로 빌드해 운영에 배포합니다. 마지막 운영 코드는 `38dd5f3`(2026-12-12, Netlify 배포 `6b1c248dc88d32e17bbc7082`, 학급 배정 결과가 화면 밖에 나타나던 문제 수정)입니다. 그 전 `4513baf`(2026-12-11, `6b1b90d3132773502cb7ca8b`)는 휴대폰에서 Netlify 배지가 하단 탭·저장 버튼을 가리던 문제를 고쳤고, 그 직전 배포 `2788380`(`6b1b8329d12df7ba55847e06`)으로 아래 다섯 커밋이 함께 운영에 반영됐습니다. → [docs/PRODUCTION_DEPLOY_20261211.md](docs/PRODUCTION_DEPLOY_20261211.md)
- `b5e9cc7` UI v3 개편(학생 화면, 관리자 메뉴, 빈 학급 삭제)과 같은 날 기록 순서 수정, `33ec832` 동작을 바꾸지 않은 코드 가독성 정리(Prettier 서식, 긴 HTML 문자열 분할). → [docs/UI_V3_REDESIGN_20261210.md](docs/UI_V3_REDESIGN_20261210.md), [docs/CODE_READABILITY_20261210.md](docs/CODE_READABILITY_20261210.md)
- `6aa811f` `src/main.js` 나누기 0–4단계. 1,975줄이던 `main.js`는 시작 순서만 남은 28줄이 되고 나머지는 `src/app/` 13개 파일로 옮겼습니다. 동작, 실제 앱 화면 HTML, 리스너 등록 순서, 처리하는 이름 목록이 하위 단계마다 그대로임을 확인했습니다. → [docs/MAIN_JS_SPLIT_PLAN_20261210.md](docs/MAIN_JS_SPLIT_PLAN_20261210.md)
- `7158fc1` 코드 전체 검토와 정리. 쓰지 않는 처리 코드 7개 삭제, 실제 앱 버그 5개(학급 전환 시 편집기 비움, 검색창 한글 조합, 오래 남는 오류, 교사 재연결 안내, 늦은 학급 응답), 서버 정리 4개, 학습지 실제 검증의 저장 비용 확인 조건, `npm test`가 `tests/*.test.js` 전체 실행. 결정이 필요한 15개는 고치지 않고 남겼습니다. → [docs/CODE_REVIEW_20261210.md](docs/CODE_REVIEW_20261210.md)
- `6bc48f5` UI v4. 휴대폰(760px 이하) 하단 탭 메뉴, 휴대폰 학생 홈 압축, 휴대폰 활동 편집 화면의 고정 저장 바, AI 대화의 동의 → 입력 순서와 도움 연락처 위치, 교사 현황의 중립 막대·빈 날 표시·할 일 링크. 화면 배치와 스타일만 바꿨습니다. → [docs/UI_V4_DESIGN_20261211.md](docs/UI_V4_DESIGN_20261211.md)
- `38dd5f3`(2026-12-12 운영 반영): 학급 배정 결과(미리보기·확인 버튼·거절·완료 안내)가 화면 밖에 나타나 운영에서 "배정을 못 한다"는 신고가 있었습니다. 서버 배정은 정상이었습니다. 결과를 방금 쓴 양식 옆에 두고 화면 안으로 옮기게 고쳤습니다. → [docs/CLASS_ASSIGNMENT_VISIBILITY_20261212.md](docs/CLASS_ASSIGNMENT_VISIBILITY_20261212.md)
- 진행 상태와 실제 검증 수치: [docs/WORK_STATUS.json](docs/WORK_STATUS.json)의 최신 항목.
- Firestore Rules SHA-256 `88a250585b9e85fb3100e3034f79e7b11e79ce82033197ff39bb36b9e0daa323`: 로컬 파일과 2026-12-09 운영 readback이 같습니다.

## 2. 매번 새로 승인받을 작업

아래 작업은 **이번 작업에서 사용자가 명시적으로 승인한 범위 안에서만** 실행합니다. 과거 승인(운영 배포, 비용 한도, 호출 횟수 등)을 새 작업에 다시 쓰지 않습니다.

- Git Commit, GitHub Push. `main` 푸시는 곧 운영 배포입니다. 배포하지 않을 기록용 커밋은 메시지에 `[skip netlify]`를 넣습니다. Netlify는 푸시의 마지막 커밋 메시지 전체(본문 포함)를 보므로, 배포할 커밋은 본문에도 이 문자열을 쓰지 않습니다(2026-12-11에 본문에 적었다가 빌드가 건너뛰어져 Netlify 빌드 요청으로 배포함).
- Netlify 배포, 환경변수·사이트 설정 변경.
- 운영 Firebase 변경: Rules, 인덱스, Auth 설정·허용 도메인, 계정 역할·상태, 학급·기록 데이터, IAM.
- 실제 OpenAI 호출(대화, 사진, 연구 검색, 학습지 생성)과 Vector Store 생성·업로드·삭제. 호출 수·예상 비용·한도를 먼저 제시합니다. 요금이나 한도를 확인할 수 없거나 넘을 수 있으면 중단하고 보고합니다. 자동 재시도는 승인 범위에 포함될 때만 합니다.
- 실제 알림·도움 요청 전달 활성화.
- 실제 계정 역할 변경은 프로젝트·UID·마스킹 이메일을 보여 주고 대상마다 확인받습니다. 지정된 대상만 바꿉니다.

항상 금지: 키·토큰·비밀번호를 채팅으로 요구하기, Netlify 접근 보호 해제·우회, 값을 보려고 secret 플래그를 끄거나 다른 환경으로 복사하기, 임의의 IAM 확대.

## 3. 기술 구성과 코드 규칙

- Vite + Vanilla JavaScript ES modules. React·Next.js·UI 프레임워크를 추가하지 않습니다. COSS는 토큰·상태 기준만 참고한 네이티브 구현이며, 공식 React 컴포넌트를 적용했다고 표시하지 않습니다.
- 스타일은 `src/ui-preview.css`와 그 위에 덮는 `src/theme.css`(토큰)입니다. 글꼴은 OFL `@fontsource` 패키지로 직접 제공하며 외부 CDN을 쓰지 않습니다.
- 휴대폰(760px 이하)은 메뉴를 하단 탭으로, 761px 이상은 위 메뉴로 보여 줍니다. 활동 편집 화면(`.activity-editor`)은 휴대폰에서 탭 대신 하단 고정 저장 바를 씁니다. 메뉴 항목 안은 `.nav-icon`·`.nav-text`이며, 예전 `src/style.css`가 휴대폰에서 숨기는 `.nav-label`은 쓰지 않습니다(`docs/UI_V4_DESIGN_20261211.md`).
- 운영 사이트에는 Netlify가 오른쪽 아래에 "Powered by Netlify" 배지(`iframe#nl-badge-frame`, 197×64px, z-index 최댓값)를 붙입니다. 로컬·테스트에는 없으므로, 화면 아래에 고정되는 요소를 만들거나 옮기면 `tests/e2e/ui-preview.spec.js`의 배지 재현 테스트로 가려지지 않는지 확인합니다(`src/theme.css` 끝 "Netlify badge" 블록). 휴대폰에서 포커스·`scrollIntoView`는 `html`의 `scroll-padding-bottom`으로 하단 탭(운영은 배지까지) 위에서 멈춥니다.
- 화면은 `app.innerHTML`로 다시 그립니다. 입력 중 재렌더로 한글 조합이 끊기지 않도록 `inputOnly` 동기화와 composition 가드를 씁니다(학급 관리 참고). 입력할 때마다 다시 그리는 검색창은 조합 중(`event.isComposing`)에는 값만 기억하고 `compositionend`에서 반영합니다(`src/app/events.js`). 단, UID·역할 변경, 권한 거부, 잠금은 즉시 반영합니다.
- 사용자 입력은 `escapeHtml`로 렌더링합니다.
- 서식은 Prettier 3.10.2(`.prettierrc.json`, `.prettierignore`)로 맞춥니다. JS를 고친 뒤 `npm run format`을 실행하고 `npm run format:check`로 확인합니다. 문서·JSON·CSS·HTML과 `server/assets`는 서식 대상이 아닙니다(승인 문서는 해시로 확인하므로 건드리지 않습니다).
- 긴 HTML을 한 줄에 몰아 쓰지 않습니다. 태그 경계에서 나눈 짧은 템플릿을 `+`로 잇고, 긴 `${}` 식은 `${` 뒤에서 줄을 바꿔 Prettier가 조건·반복 구조를 펼치게 합니다. `scripts/readability/split-long-templates.mjs`가 이 방식으로 나눕니다. 안내 문장은 검색·교정이 쉽도록 문장 중간에서 자르지 않습니다.
- 서식·분할만 바꾼 변경은 전후 결과가 같은지 `scripts/readability/meaning-snapshot.mjs`(이어 붙인 문자열을 다시 합쳐 구문 트리 비교)와 `scripts/readability/demo-dom-snapshot.mjs`(DEV 체험 화면 HTML 비교)로 확인합니다. 테스트가 소스 원문 일부를 잘라 읽어야 하면 고정 문자열 대신 표식 주석(예: `src/app/render.js`의 `// <admin-confirmation-sync>`)을 씁니다.
- 실제 앱은 `src/main.js`(시작 순서만: 컨트롤러 생성 → 앱 리스너 → 첫 렌더 → Firebase → 온라인·오프라인 리스너)와 `src/app/`로 나눕니다. 바뀌는 상태는 `src/app/state.js`의 `appState` 하나에만 둡니다(다른 모듈의 `let`은 다시 대입할 수 없음). `src/app/` 모듈은 불러오는 순간 앱 코드를 실행하지 않고, `src/main.js`를 되가져오지 않습니다(`tests/app-module-rules.test.js`). 컨트롤러는 `controllers.js`의 `createControllers()`만 만듭니다. 이벤트 검사 순서는 `events.js` 한 곳에서 정하고, 역할별 처리 함수(`events-admin·student·teacher.js`)는 원래 `return;`을 그대로 두며 끝까지 가면 `CONTINUE`를 돌려줍니다. 늦은 응답 확인(`sessionVersion`, `photoRequest`, `providerRequest`, `activityChatRequest`), 권한 확인, 한글 입력 보호 코드는 옮길 때 고쳐 쓰지 않습니다.
- 실제 앱 코드(`src/main.js`, `src/app/`)를 옮기거나 나눌 때는 처리하는 이름 목록(`tests/app-handler-inventory.test.js`), 앱 시작 리스너 등록 순서(`tests/firebase-e2e/listener-order.spec.js`), 실제 앱 화면 HTML(`tests/firebase-e2e/app-dom-snapshot.spec.js`가 `output/readability/app-dom-latest.json`에 남김 → `scripts/readability/compare-dom-snapshots.mjs`로 전후 비교)이 그대로여야 합니다. 기준 파일(`tests/fixtures/app-*.js`)은 의도한 변경인지 확인한 뒤에만 손으로 고칩니다.
- `src/firebase/client.js`·`auth.js`·`repository.js`에 설정·인증·데이터를 나눕니다. `src/domain.js`는 순수 로직입니다. 1단계 `src/store.js`는 레거시이며 다시 연결하지 않습니다. 예전 localStorage 기록을 자동으로 옮기지 않습니다.
- Firestore 디스크 캐시는 켜지 않습니다.
- Firebase 설정이나 키가 없으면 값을 만들거나 추측하지 않고 개인 기록 접근을 차단합니다. 서버 AI 설정이 없으면 안전한 안내만 보여 줍니다.
- 학생 기록 목록은 `compareRecordsNewestFirst`(날짜 → 같은 날 마지막 저장 시각, 확정 전 서버 시각은 최신)로 정렬합니다. Firestore 문서 ID 순서에 기대지 않습니다.
- 서버 진입점 `netlify/functions/*.mjs`와 Vercel용 `api/*.mjs`는 얇게 두고, 로직은 `server/*-core.mjs`(Firebase 연결은 `*-firebase.mjs`)에 둡니다. 브라우저 번들에서 서버 모듈이나 관리자 인증을 가져오지 않습니다.
- Vite 로컬 브리지는 서버 쪽에서만 외부 관리자 JSON 경로를 읽습니다. `.env*`, `.admin-*`, `.tools`, 서비스 계정 JSON은 HTTP로 제공하지 않습니다.
- 학습지 요청은 Firebase SDK의 유효 토큰(자동 갱신)을 씁니다. 요청마다 `getIdToken(true)`를 부르면 교사 공유 목록이 잠시 비어 동의 철회로 처리됩니다. 서버는 그대로 `verifyIdToken(token,true)`로 검증합니다.
- `postinstall`의 `scripts/patch-jwks-rsa-interop.mjs`는 jwks-rsa의 jose 로딩 호환 패치입니다. 정확한 버전과 해시를 확인하므로 `firebase-admin`·`jwks-rsa` 버전을 바꿀 때 함께 확인합니다.
- 빌드의 비밀 검사 예외는 공개 웹 설정·모델명·프로젝트 ID뿐입니다. 키·개인키 검사는 유지합니다.
- Node.js 22.13 이상, 에뮬레이터용 Java 21 이상(Windows는 Git 제외 `.tools/java` JRE)이 필요합니다. 잠금 파일을 유지하고 `npm ci`를 씁니다.

## 4. 인증과 권한

- 역할은 검증된 Firebase Auth 토큰의 Custom Claims `role`만 씁니다(student, teacher, admin). URL·환경변수·localStorage·수정 가능한 Firestore 프로필(`users.role` 포함)은 권한 근거가 아닙니다.
- 서버는 `verifyIdToken(token,true)`와 최신 Auth 계정의 역할을 함께 확인합니다. 운영에서 에뮬레이터 토큰을 받지 않습니다. `CHAT_ALLOW_EMULATORS`는 demo loopback 테스트 전용이며 운영·Vercel에서 켜지 않습니다.
- 역할, 학급 구성원·배정, enrollment mirror는 신뢰된 Admin SDK 서버나 CLI만 바꿉니다. 브라우저에 회원가입·역할 선택·직접 권한 변경 UI를 만들지 않습니다. 관리자 화면은 확인만 받고 변경은 서버가 합니다.
- 학생은 스스로 student 역할을 얻지 못합니다. `src/student-start.js`는 세션 갱신만 하고, 서버 `startStudent`는 확인만 하며 쓰지 않습니다. Google 신규 로그인만으로 역할·학급·users 문서를 만들지 않습니다.
- 인증 복원 전이나 로그아웃 상태에서 개인 기록을 불러오지 않습니다. 로그아웃·사용자 변경 때 구독, 초안, 사진, 피드백 입력, 대화 요청을 정리하고 늦은 응답을 버립니다.
- `observeSession`은 `stop()`·`refresh()`를 제공합니다. 최초·명시 갱신은 `force=true`, 겹친 이벤트는 합치고 이전 epoch 응답은 버립니다. 로그아웃을 시작할 때 `stop()`을 부릅니다.
- 인증 실패와 unapproved를 구분하고, `acceptSession`에서 상태나 안전한 오류를 덮어쓰지 않습니다. 실패하면 개인 데이터 차단을 유지합니다.
- `refresh({preserveData:true})`는 같은 UID·역할일 때만 초안을 보존합니다. 오류나 다른 역할이면 정리하고 차단합니다. 같은 UID의 unapproved 토큰 이벤트는 진행 중 요청을 지우지 않고, 계정·역할 변경, 오류, 로그아웃은 요청을 버립니다.
- 학생은 자기 `privateRecords`만 접근합니다. 교사·운영자는 개인 원본을 읽지 못합니다. 교사는 claim과 그 학급의 활성 교사 membership이 둘 다 있어야 합니다.
- Google 로그인은 `GoogleAuthProvider`와 `signInWithPopup`·`linkWithPopup`을 쓰고 `initializeAuth`의 `browserPopupRedirectResolver`를 유지합니다. 계정 연결 때 현재·완료·세션 UID를 대조합니다. 이메일이나 표시 이름으로 역할을 주거나 계정을 합치거나 지우지 않습니다. 실제 연결은 사용자의 팝업 인증으로만 합니다. 테스트는 demo loopback Emulator와 가상 Google IdP만 쓰며, 실제 사용자 Google 연결이나 클라우드 Auth 설정 변경을 테스트 통과로 보고하지 않습니다. 로컬 Google 로그인은 승인된 `localhost` 주소에서만 됩니다(127.0.0.1은 미승인).
- 사용자 프로필에 비밀번호를 저장하지 않습니다.
- App Check는 인증·Rules를 대체하지 않습니다. 실제 등록과 모니터링 뒤에만 강제하고, debug token을 소스에 넣지 않습니다.
- DEV 체험(`?demo=student|teacher|admin|login`)은 `src/entry.js`의 DEV 분기에서만 열립니다. 메모리 전용이며 Firebase·AI 모듈, HTTP API, localStorage를 쓰지 않습니다. 운영에서는 URL·환경·저장값으로 체험이나 역할을 켤 수 없습니다. 체험의 역할 선택은 실제 권한이 아닙니다.

## 5. 기록, 동의, 학급

- 개인 기록, 공유 사본, 제출 사본, 피드백은 서로 다른 문서입니다. 기본은 비공개이며 공유와 제출 동의를 각각 명시적으로 받습니다.
- 공유 사본은 그 학생의 개인 원본과 내용이 같아야 합니다. 다른 학생 원본을 참조하거나 작성자를 바꿀 수 없습니다.
- 제출 사본의 최초 내용과 생성 시각은 바뀌지 않습니다. 제출 취소는 `active=false`로 교사 열람만 막고 사본은 보존합니다. 재제출로 최초 사본을 덮어쓰지 않습니다.
- 동의를 철회하면 교사 목록, 이미 선택된 상세, 피드백 대상에서도 숨깁니다. 학급을 바꿀 때 이전 학급 상태가 섞이지 않게 합니다. 학급별 공유 상태를 전체 비공개 상태로 오해하게 만들지 않습니다.
- 이전 학급의 enrollment는 inactive로 남깁니다. 기존 동의 철회는 가능하고 새 공유·재활성화는 막습니다.
- 교사 화면에 오프라인·서버 미확인 캐시 기록을 표시하지 않습니다.
- 학급에 배정되지 않은 학생은 자기 개인 기록만 씁니다. 공유·제출에는 학급 배정과 학생 동의가 모두 필요합니다. 학생 시작 요청은 UID·이메일·역할·학급·반·번호를 클라이언트에서 받지 않습니다.
- 기록 삭제(`record-delete`)는 학생 본인만, 모든 학급의 공유·제출을 철회한 뒤에 할 수 있습니다.
- `firestore.rules`의 기본 거부, 허용 키, UID 불변, 서버 시각, 학급 승인, 동의·사본 규칙, 제출·피드백 삭제 금지를 유지합니다.
- 사진이나 색으로 감정을 추론하지 않습니다. 감정과 표현은 학생이 직접 고르고 고칩니다. 긍정성·감정 종류·색에 점수를 매기지 않고, 감정을 능력·위험 점수로 바꾸지 않습니다.

## 6. 학생 화면

- 활동은 색 → 감정 → 사진 선택 → 글 → 선택 AI → 확인·수정 → 최종 저장입니다. 활동마다 따로 저장하고 홈으로 돌아올 수 있습니다. 실제 저장은 `journal-save-form`만 합니다. 저장 스냅샷, 편집·이동 잠금, 떠날 때 머무르기·버리기·저장 확인을 유지합니다.
- AI에 초안이나 사진을 자동 첨부하지 않습니다. AI 오류나 미설정 상태에서도 건너뛸 수 있습니다.
- 홈 카드는 같은 날 가장 최근 기록을 엽니다. "이번 주 나의 마음색"에는 본인이 저장한 기록의 학생 선택 색만 보입니다.
- 도움 연락처(청소년상담 1388, 자살예방상담 109, 담임·상담 선생님)는 홈과 대화 화면에 표시만 합니다. 감지·알림·전달은 하지 않습니다.

## 7. AI 대화, 사진, 연구 근거 검색

대화
- OpenAI 키는 서버의 `OPENAI_API_KEY`만 씁니다(Netlify Functions, Vercel, 로컬 `.env.server.local`). `VITE_OPENAI_API_KEY`는 금지입니다. `OPENAI_MODEL` 기본값은 사용자가 지정한 `gpt-6-luna`이며 임의로 바꾸지 않습니다.
- student claim만 AI를 호출합니다. 역할·모델·UID·임의 history를 클라이언트에서 받지 않습니다. 대화 상태는 UID에 묶인 AES-GCM continuation, 30분·8턴, 탭 메모리만 씁니다. Firestore에는 익명화된 이용 횟수만 둡니다.
- 학생이 입력한 텍스트는 명시적 동의 뒤에만 보냅니다. 확인한 사진 설명과 자기표현은 학생이 대화에 넣을 항목을 따로 골랐을 때만 씁니다. AI 전송과 교사 공유는 별개입니다.
- [docs/SINGLE_AGENT.md](docs/SINGLE_AGENT.md) 원칙: 학생 생각을 먼저 확인하고, 최종 선택과 수정은 학생이 하며, 대필·단정·진단을 하지 않고, 한 번에 질문 하나만 합니다. 학생의 최신 정정, 주제 전환, 거절, 종료를 우선합니다.
- 종료·로그아웃·계정 변경 때 미완료 요청을 취소하고 늦은 응답을 버립니다.
- 맥락 전송 성공, 단어 반복 관찰, 실제 의미 품질을 구분해 보고합니다. 모의 응답으로 자연스러움·적절성을 통과 처리하지 않습니다. 사람이 평가해야 할 항목(의미 연결, 자연스러움, 가독성)은 자동 검사 뒤 "사람 검토 필요"로 남기고, 실행하지 않은 사례(위기·색·사진 등)는 NOT_EXERCISED로 둡니다.
- 실제 대화 확인 도구 `scripts/verify-live-chat.mjs`(`npm run test:ai:live`)는 명시적 `--confirm-live`와 학생 UID가 있어야 가상 입력 두 턴을 보냅니다. 키, 토큰, 대화 원문, continuation, 스크린샷, trace는 출력·저장하지 않고, 서버가 돌려준 모델·사용량·오류와 맥락 개수만 모읍니다.

사진
- 형식·용량·회전·미리보기·교체·취소를 지원합니다. 미리보기는 탭 메모리에만 둡니다. 명시적으로 동의한 학생이 분석 버튼을 눌렀을 때만 변환한 사진을 보냅니다.
- 사진 원본, 파일명, EXIF·GPS, 확인 전 설명을 Firestore·외부 저장소·로그에 남기지 않습니다. 채팅은 사진 바이트와 파일명을 받지 않습니다.
- 브라우저 업로드·`capture` 속성 테스트를 스마트폰 실제 촬영, 권한, 카메라 전환 성공으로 보고하지 않습니다.

연구 근거 검색(감정 RAG)
- 학생이 선택해서 쓰는 기능입니다. 학생 입력이나 사진을 검색에 보내지 않습니다.
- 운영자가 권리·판본·해시를 승인한 논문(`RESEARCH_APPROVED_DOCUMENTS`)만 씁니다. 기존 감정 Vector Store를 유지합니다.

관측과 로그
- 응답·관측에는 허용 목록의 모델·오류 코드·수치만 넣습니다. 원문, 식별정보, 사진, 프롬프트, 키, 토큰, 헤더, 원본 오류는 넣지 않습니다. 영구 로그나 관리자 관측 화면을 추가하지 않습니다.
- 사용량이 없으면 null(미확인)로 둡니다. 캐시 응답의 현재 API 호출 0회와 이전 호출의 사용량을 나눕니다. 보고 토큰 기반 계산, 추정, 실제 청구액을 구분하고 적용 요금과 기준일을 적습니다.
- 서버와 클라이언트 로그에 토큰·키·대화·업스트림 오류 원문을 남기지 않습니다. 소스에 logger가 없다는 확인과 운영 플랫폼 로그 점검은 별개입니다.
- 서버 인증 진단은 단계, 허용된 SDK 오류 코드, 프로젝트 일치 여부만 돌려줍니다.

## 8. 교사 화면

- 담당 학급의 기간별 집계, 학생 상세, 피드백을 제공합니다. 실제로 조회할 수 있는 공유·제출 사본만 집계하고, 비공개 원본·AI 원문·사진 원본은 읽지 않습니다.
- 색과 감정을 점수나 위험 순위로 바꾸지 않습니다. 공유 기록이 없다고 미참여나 위험으로 판단하지 않습니다.
- 확인 알림과 학생 도움 요청은 DEV 가상 계정, 모의 판정, 탭 메모리에서만 동작합니다. 실제 비공개 감시, 외부 전송, 운영 알림 저장은 꺼져 있습니다. 전달 범위·학생 안내·학교 절차·담당자·보존 기간을 정한 뒤 따로 승인받아야 켭니다.

## 9. 맞춤 학습지와 교수·학습 RAG

- 흐름: 교사 원본 등록 → 고정 내용 보존 → 연구 근거·적용 기준 검토 → 변경 계획 → 생성 → 교사 개별·최종 승인 → 실제 PDF → 학생별 배포·열람.
- 목표, 성취기준, 핵심 내용, 필수 과제, 평가·배점, 안전수칙은 고정이며 서버가 검증합니다. 수정이나 재생성은 승인을 해제하고, 최신 담당 권한과 별도의 감정 활용 동의를 다시 확인합니다.
- 학생 공개본·PDF와 교사용 민감 검토 자료를 분리합니다.
- PDF는 실제 파일, 한글 글꼴 내장, A4 인쇄 배치입니다. 원본 추출 실패나 복잡한 수식·표·이미지 누락은 교사가 대조하기 전에 자동으로 복원하지 않습니다. 사용 허락된 그림은 유지하고, 실제 이미지 생성 API는 쓰지 않습니다.
- 우선순위: ① 개인정보·동의·안전 ② 원본 고정 ③ 교사가 허용한 범위 ④ 확인된 지원 요구 기준 ⑤ 해결되지 않은 충돌은 교사 검토. 정답을 드러내거나 평가 타당성·안전이 불확실한 힌트·예시는 보류하고 원본을 유지합니다.
- 생성 요청에는 서버가 검증한 변경 권한·지원 전제·근거 승인 상태를 프로그램 메타데이터로 넣습니다. 클라이언트 플래그나 사용자 문장으로 대신하지 않습니다.
- 외부 등록은 승인된 교사 기준 문서 `teacher-criteria-20261208-v2` 3개(승인 해시)뿐입니다. 논문 원문 3편은 권리가 불명확해 외부 업로드를 금지하고 로컬에만 둡니다. 교사 기준 검색을 원문 검색이나 원문 인용으로 표시하지 않습니다. 실제 논문, 합성 근거, 모의 결과를 구분합니다.
- learning Vector Store는 등록일부터 30일 기준이며, 보관 검토일은 2027-01-07 23:13:59 KST, 삭제 담당은 프로젝트 소유자입니다. Store의 `last_active_at` 만료와 공급자의 물리 삭제는 다른 일입니다.
- 학생 식별정보, 상담·대화 원문, 사진·파일명을 API에 보내지 않습니다.
- AI 문구와 교사 직접 수정을 구분합니다(`teacher-edited` 출처 표시 유지). 교사 문구를 AI가 쓴 것으로 표시하지 않고, 보류되거나 실패한 AI 생성을 교사 문구나 모의 결과로 메워 성공이라 보고하지 않습니다. 생성물의 교육적 최종 승인은 교사(사용자)가 내용을 본 뒤에 하며 대신 승인하지 않습니다.
- 고교 1–3학년 전기전자·신재생에너지 적용은 확장 적용이며 학습 효과를 입증한 결과가 아닙니다. 가상 검증에서 쓴 고1·2·3 = grade10·11·12 대응은 테스트용 약속일 뿐, 서버의 학교급 의미가 확인된 것은 아닙니다.

## 10. 관리자 기능

- 메뉴는 `src/views/admin-overview.js`의 `adminNav()` 한 곳에서 정의합니다(오늘 할 일, 사용자, 학급, 연구 자료). 메뉴는 표시 위치만 나눕니다. 집계 숫자는 완전한 총계가 있을 때만 보여 줍니다. 권한 거부 화면은 모든 관리자 페이지에 적용됩니다.
- 가입 승인: `netlify/functions/admin-users.mjs` → `server/user-approval-core.mjs` → Admin SDK 경로로만 student·teacher를 부여합니다. admin 부여, 자동 승인, 클라이언트의 `users.role` 쓰기, 학급 자동 배정은 금지입니다. 토큰 검증과 최신 Auth admin 역할, UID별 원자 예약, 기존 claims 보존, 전후 상태 해시, 서버 readback을 유지합니다. Auth·Firestore 부분 실패를 완료로 보고하거나 무조건 재시도하지 않습니다.
- 역할·계정 상태 변경(`account-management`): 학생·교사·관리자·승인 대기 전환은 최신 관리자 인증과 명시적 확인을 거칩니다. 자기 자신을 대상으로 한 변경과 마지막 활성 관리자를 잃는 변경을 막습니다. 역할과 계정 상태를 한 번에 바꾸지 않습니다. 계정 차단은 차단 → Auth 변경 → 세션 취소 → 최종 읽기 확인을 거쳐 접근 상태와 감사 결과를 함께 확정합니다. 확인되지 않은 RPC를 자동 재시도하지 않고, 대상의 기록·피드백·학급은 바꾸지 않습니다.
- 학급 관리(`class-management`, `VITE_CLASS_MANAGEMENT_ENABLED`·`CLASS_MANAGEMENT_ENABLED`):
  - 미리보기 → 검토 해시 → 확인창 → 적용 순서, 요청 ID 재실행, 계정 변경과 같은 전역 잠금을 씁니다.
  - 학급 화면은 깁니다. 미리보기·오류·완료 안내는 방금 쓴 양식 바로 아래에 그리고, `syncClassManagementDialog`가 새 결과를 한 번 화면 안으로 옮겨 포커스를 줍니다(상태 `reveal`). 화면 맨 위에 두면 보이지 않아 배정이 안 되는 것처럼 보입니다(2026-12-12). `tests/firebase-e2e/class-management.spec.js`의 390·1440px 회귀 테스트가 확인합니다.
  - 학급 이동·배정 해제 전에 활성 공유·제출 동의를 철회해야 합니다. membership과 enrollment를 함께 바꾸고 원본·피드백·제출 사본을 보존합니다.
  - 담당 교사 변경과 학급 재활성화는 동의 버전(`consentEpoch`)을 올려, 기존 사본이 새 담당자에게 자동으로 보이지 않게 합니다.
  - enrollment에 `classId`를 기록합니다. 그 필드가 없는 예전 자료만 문서 경로로 읽고, member·class 대조는 유지합니다.
  - 그 외 학급은 운영 종료(inactive)만 씁니다. 삭제는 과거 구성원, 공유 사본, 활동·제출, 피드백, 학습지가 하나도 없을 때만 됩니다. 전용 사유와 학급 이름 재입력이 필요하고, 커밋 트랜잭션 안에서 다시 확인하며, 변경 이력은 남깁니다.
- 연구 자료(`research-admin`): 운영자만 논문을 등록·철회합니다. 권리 승인 확인과 승인 문서·`RESEARCH_UPLOADS_ENABLED`가 있어야 업로드합니다.
- 신뢰된 로컬 CLI:
  - `scripts/bootstrap-admin.mjs`(`admin:inspect`, `admin:apply`): inspect는 실제 `getUser` 읽기입니다. `--include-profile`만 `users/{uid}`의 제한된 역할 메타데이터를 읽으며 `--apply`와 함께 쓰지 않습니다. apply는 읽기 전용 조회로 프로젝트·UID·이메일·현재 역할을 확인하고 사용자가 승인한 대상에만 실행합니다.
  - `scripts/manage-users.mjs`(`users:pending|approve|inspect|verify`). `provision-user.mjs`는 가상 계정용이며 실제 계정 초기 설정에 쓰지 않습니다.
  - `.admin-target.local.json`, `.admin-review.local.json`, `.admin-credential-path.local`과 외부 인증 파일은 커밋하거나 원문으로 출력하지 않습니다. 인증 파일이 JavaScript 예제인지 서비스 계정 JSON인지 구분하고, 예제의 `require`를 실행하지 않습니다.
  - 서버 `getUser` readback, 새 ID 토큰, 실제 운영자 화면 확인은 각각 다른 검증입니다. 검사 실패나 입력 부재를 등록 완료·미등록으로 단정하지 않습니다. 테스트는 합성 계정과 Emulator만 씁니다(본인 운영자 계정은 `@example.test` 제한의 예외).

## 11. 개인정보, 비밀, 설정

- 실제 학생 개인정보는 쓰지 않습니다. 가상 데이터만 씁니다. 실제 계정 화면, 키, 암호를 제출물·로그·스크린샷에 넣지 않습니다. 사용자의 이메일 같은 개인 정보를 외부 서비스에 보내지 않습니다.
- 비밀번호, 토큰, 서비스 계정, 키, 전체 claims, 전체 환경변수 응답, 오류 원문을 코드·로그·채팅에 출력하지 않습니다. `.env.local`은 필요한 변수가 있는지만 보고합니다(값·길이·일부 문자열 금지).
- 커밋하지 않을 것: `.env.local`, `.env.server.local`(예시 파일만 공유), `.admin-*`, 서비스 계정 JSON, `.tools`, `dist`, 에뮬레이터 로그·데이터, `test-results`, `output`. `.gitignore`를 유지합니다.
- `VITE_FIREBASE_*`는 브라우저에 공개되는 웹 설정입니다. 관리자 역할이나 비밀을 넣지 않습니다.
- 서버 변수: `OPENAI_API_KEY`, `OPENAI_MODEL`, `CHAT_SESSION_SECRET`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`. `FIREBASE_PRIVATE_KEY`에는 서비스 계정 JSON의 `private_key` 값만 넣습니다(실제 줄바꿈이나 `\n` 모두 지원). 바깥 따옴표, JSON 전체, 파일 경로는 넣지 않습니다.
- Netlify 환경변수를 바꾸면 새 배포 뒤에야 함수에 반영됩니다. 비밀(`is_secret`) 값은 CLI·API에서 가려져 보이므로 그 문자열로 길이·형식·유효성을 판단하지 않습니다. 변수가 등록됐다는 사실은 값이 맞다는 검증이 아닙니다. Netlify 환경변수 API가 거부(403)하면 소유자가 관리 화면에서 설정하도록 안내합니다.
- 실제 계정 세션의 브라우저 진단에서 URL·응답·오류 원문, console, trace, 스크린샷을 남기지 않습니다. 인증 브라우저 테스트는 trace·video를 끄고 provider credential을 저장하지 않습니다.
- `npm run firebase:check`는 고정 가상 경로의 익명 읽기만 합니다. SDK 준비, 통신 완료, 배포된 Rules 검증, 로그인·쓰기 성공을 구분합니다. timeout, unavailable, CONSUMER_INVALID를 보안 검증 통과로 보고하지 않습니다.

## 12. 검증과 보고

- `npm test`(단위, `tests/*.test.js` 전체. 새 단위 테스트 파일은 목록에 따로 넣지 않아도 실행됨), `npm run test:e2e`(DEV 체험·무설정 차단 화면), `npm run test:rules`(Firestore Emulator 보안 규칙), `npm run test:firebase`(Rules + Auth/Firestore Emulator + Chrome 통합), `npm run test:production`(먼저 빌드한 뒤, 빌드 결과에서 DEV 체험이 열리지 않는지), `npm run format:check`, `npm run build`.
- Vite는 한 프로젝트에 개발 서버를 하나만 띄웁니다. `test:e2e`·`test:firebase`·`demo-dom-snapshot`은 동시에 실행하지 말고 차례로 실행합니다.
- Rules를 바꾸면 Emulator에서 허용과 거부를 모두 검사합니다. 모킹만으로 Rules 통과라고 보고하지 않습니다.
- 최소 검증: 비로그인 거부, 학생 간 개인 기록 격리, 역할 승격·학급 위조 차단, 미승인 교사 거부, 허용한 학생 본인 CRUD, 공유 위조 차단, 제출 사본 불변, 동의 철회, 피드백 권한.
- UI를 바꾸면 360·768·1440px와 키보드를 확인합니다.
- 마지막에 `npm run build`를 실행합니다.
- 실제로 실행한 결과와 미검증 항목을 나눠 보고하고 실패를 숨기지 않습니다. 과거 테스트 수와 이번 결과를 섞지 않습니다. 모의 OpenAI 통과는 실제 모델 품질이 아니고, Netlify 핸들러 직접 검증은 실제 배포 검증이 아니며, Emulator 결과는 운영 결과가 아닙니다. 환경변수나 어댑터 코드가 있다는 것만으로 실제 연결이 준비됐다고 보고하지 않습니다.
- 테스트를 삭제하거나 검증 조건을 완화하지 않습니다. 화면 구조가 바뀌어 테스트를 고칠 때도 권한, 사본 불변, 동의 철회, 개인정보, 고정 내용 검사는 유지합니다.

## 13. 백업과 중단 복구 (모든 작업에 적용)

작업 시작 전
- Git HEAD·status와 수정·신규·삭제 파일을 확인합니다. 현재 작업본을 Git 버전으로 덮어쓰지 않습니다.
- `docs/WORK_STATUS.json`의 최신 항목과 그 인계 문서, 해당 단계 문서를 읽고 완료·진행 중·미완료·실패를 구분합니다. 2026-12-02 기준 전체 인계는 [docs/DEMO_HANDOFF_20261202.md](docs/DEMO_HANDOFF_20261202.md)입니다.
- 수정 전에 시작 전 백업을 만들고 SHA-256 검증까지 마칩니다.

작업 중
- 수정 파일은 바로 디스크에 저장합니다. 저장하지 않은 편집기 버퍼나 대화 기록을 복구 수단으로 삼지 않습니다.
- 주요 기능 구현 직후와 긴 테스트 시작 전, 그리고 작업이 길면 약 15분마다 작업 경계에서 `in-progress` 백업을 만듭니다. 이는 작업 경계에서 하는 절차이며, 자동 저장 서비스나 타이머를 설치한 것이 아닙니다.
- 완료·진행 중·미완료·실패, 최근 변경 파일, 실행·중단된 명령, 실제 테스트 결과, 다음 재개 지점을 `docs/WORK_STATUS.json`과 인계 문서에 기록합니다.
- 테스트가 실패하면 당시 코드, 재현 조건, 안전한 오류 코드, 원인을 보존하고 `failed` 백업을 만듭니다. 비밀값·토큰·학생 입력을 복사하지 않고, 실패를 성공으로 덮지 않습니다.

백업 도구 `scripts/backup-workspace.mjs`(기본 위치 `C:/Dev/mind-color-backups/`)
- `node scripts/backup-workspace.mjs --stage <단계> --status <before|in-progress|failed|completed>`, 재검증은 `--verify <백업폴더>`. 절차는 [docs/BACKUP_WORKFLOW.md](docs/BACKUP_WORKFLOW.md)를 따릅니다.
- 기존 백업을 덮어쓰거나 지우지 않습니다. 같은 이름이 있으면 중단하고 새로 만듭니다.
- 허용된 추적 소스·테스트·문서와 새 미추적 소스를 담습니다. `.env*`(예시 포함), 키·토큰·인증 정보·서비스 계정·개인키, 학생 개인정보·대화 원문·사진·개인 기록·데이터 내보내기, `.git`, `.tools`, `node_modules`, `dist`, 원문 로그, Emulator 데이터, 테스트 산출물은 뺍니다.
- 문서 속 계정 식별자·비합성 이메일은 원본을 바꾸지 않고 사본에서만 가립니다. 가린 사본을 원본과 같은 복사본이라고 보고하지 않습니다.
- 백업마다 Git HEAD, 변경 목록, 제외 정책, 단계·상태·시각, 파일별 SHA-256을 기록합니다. 매니페스트의 원본 해시(`sourceSha256`)와 사본 해시, 가린 건수를 구분하고, 사본과 매니페스트를 다시 검증합니다. 실패한 백업 폴더는 지우지 않고 완료 매니페스트 없는 미완료본으로 남깁니다.
- 민감 패턴, 허용되지 않은 파일, 링크·경로 이탈, 원본 변경이 확인되면 완료로 처리하지 않습니다. 자동 패턴 검사만으로 학생 개인정보가 없다고 증명됐다고 주장하지 않습니다. 성격이 불분명한 자료는 소스나 백업 대상에 넣기 전에 확인합니다.
- 백업이 실패하면 새 수정이나 긴 테스트를 멈추고 백업 문제부터 해결합니다.

작업 완료 후
- 최신 소스·테스트·규칙·인계 문서를 저장하고 Git 상태, 변경 파일, 실제 테스트와 미검증·실패, 다음 작업을 기록합니다.
- 모든 변경을 담은 `completed` 백업과 SHA-256 재검증을 마친 뒤 경로·파일 수·검증 결과를 보고합니다. 그 뒤 파일이 바뀌면 새 최종 백업을 만듭니다. 사용자가 그 작업에서 백업 횟수를 따로 정하면 그 지시를 따릅니다.

중단 후 복구
- ① 현재 소스와 Git HEAD·status 확인 → ② 최신 인계·진행 기록·백업 매니페스트 확인 → ③ 마지막 테스트 결과와 파일 시각·소스 해시 대조 → ④ 백업 무결성 확인 → ⑤ 미완료 작업부터 재개.
- 현재 수정 내용을 지우거나 이전 백업으로 덮어쓰지 않습니다. `git reset`·`restore`·`clean`·강제 pull을 복구 수단으로 쓰지 않습니다. 비교가 필요하면 별도 경로에서 원본과 백업을 모두 보존합니다.

## 14. 문서 안내

- 시작과 실행: [README.md](README.md)
- 현재 상태: [docs/WORK_STATUS.json](docs/WORK_STATUS.json), 화면 개편 v4 [docs/UI_V4_DESIGN_20261211.md](docs/UI_V4_DESIGN_20261211.md), 코드 검토 [docs/CODE_REVIEW_20261210.md](docs/CODE_REVIEW_20261210.md), main.js 나누기 [docs/MAIN_JS_SPLIT_PLAN_20261210.md](docs/MAIN_JS_SPLIT_PLAN_20261210.md), 가독성 정리 [docs/CODE_READABILITY_20261210.md](docs/CODE_READABILITY_20261210.md), 화면 개편 [docs/UI_V3_REDESIGN_20261210.md](docs/UI_V3_REDESIGN_20261210.md)
- 운영 배포 기록: [docs/PRODUCTION_DEPLOY_20261211.md](docs/PRODUCTION_DEPLOY_20261211.md), [docs/PRODUCTION_SUBMISSION_20261209.md](docs/PRODUCTION_SUBMISSION_20261209.md), [docs/CLASS_MANAGEMENT_PRODUCTION_20261209.md](docs/CLASS_MANAGEMENT_PRODUCTION_20261209.md), [docs/CLASS_MANAGEMENT_UX_20261209.md](docs/CLASS_MANAGEMENT_UX_20261209.md)
- 계정과 권한: [docs/STUDENT_START.md](docs/STUDENT_START.md), [docs/USER_APPROVAL.md](docs/USER_APPROVAL.md), [docs/ADMIN_BOOTSTRAP.md](docs/ADMIN_BOOTSTRAP.md), [docs/GOOGLE_LOGIN.md](docs/GOOGLE_LOGIN.md)
- Firebase: [docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md), [docs/FIRESTORE_DEPLOYMENT.md](docs/FIRESTORE_DEPLOYMENT.md), [docs/FIREBASE_CONNECTION_CHECK.md](docs/FIREBASE_CONNECTION_CHECK.md)
- AI 서버와 로컬 실행: [docs/OPENAI_SETUP.md](docs/OPENAI_SETUP.md), [docs/PHASE3_LOCAL_VERCEL.md](docs/PHASE3_LOCAL_VERCEL.md), [docs/SINGLE_AGENT.md](docs/SINGLE_AGENT.md), [docs/API_OBSERVABILITY_20261205.md](docs/API_OBSERVABILITY_20261205.md)
- 연구 근거와 학습지: [docs/RESEARCH_RAG.md](docs/RESEARCH_RAG.md), [docs/LEARNING_WORKSHEETS_20261206.md](docs/LEARNING_WORKSHEETS_20261206.md), [docs/LEARNING_TEACHER_CRITERIA_REVIEW_20261208.md](docs/LEARNING_TEACHER_CRITERIA_REVIEW_20261208.md), [docs/LEARNING_GENERATION_FIX_20261209.md](docs/LEARNING_GENERATION_FIX_20261209.md)
- 이전 지침 전체: [docs/AGENTS_HISTORY.md](docs/AGENTS_HISTORY.md)
