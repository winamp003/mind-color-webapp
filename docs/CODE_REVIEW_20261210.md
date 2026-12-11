# 코드 전체 검토와 정리 — 2026-12-10

상태: **로컬 수정, 커밋·푸시 전.** 운영(Netlify·Firebase)에는 반영하지 않았습니다. `src/main.js` 나누기(`6aa811f`) 직후, 사용자 요청("안 쓰는 처리 코드 7개 정리, 부족한 것·중복된 것 전체 검토 후 수정")에 따라 진행했습니다.

## 검토 방법

- 네 영역을 읽기 전용으로 나눠 검토했습니다: 실제 앱 클라이언트(`src/main.js`, `src/app/`, 화면, Firebase), 체험 모드와 레거시, 서버(`server/`, `netlify/functions/`, `api/`, Vite 로컬 브리지), 스크립트·테스트·설정.
- 지적마다 코드를 직접 다시 읽어 맞는지 확인했습니다. 고친 것은 고치기 전이라면 실패했을 테스트를 함께 넣었습니다(아래 "테스트" 표시).
- 동작을 바꾸거나 운영 설정·제품 판단이 필요한 것은 고치지 않고 "고치지 않은 것"에 남겼습니다.

## 고친 것

### 쓰지 않는 처리 코드 7개 삭제

동작 `finish-without-record`, `skip-assist`, `review-edit`, `next-color`, `next-emotion`, `next-photo`와 `journal-form` 제출 처리. 실제 앱·체험 모드 어디에서도 그리지 않습니다. 자세한 내용은 [MAIN_JS_SPLIT_PLAN_20261210.md](MAIN_JS_SPLIT_PLAN_20261210.md)의 "정리 결과". 이제 `tests/app-handler-inventory.test.js`는 "처리하지만 화면에 없는 이름"이 하나라도 생기면 실패합니다.

### 실제 앱 버그

| 문제 | 수정 | 확인 |
|---|---|---|
| 학생이 기록 편집 화면(색·감정·사진·글)을 연 채 학급을 바꾸면 편집기가 비고, 떠날 때 확인창이 뜨며, 저장하면 같은 기록이 새로 하나 더 생김 | 학급을 바꿀 때 준비된 활동 표시(`activityKey`)도 지워, 다음 화면에서 열린 기록을 다시 불러옴 (`src/app/events.js`) | 테스트: `tests/firebase-e2e/app.spec.js` 학급 전환 테스트에 글쓰기 화면 확인 추가 |
| 내 기록 검색, 교사 기록 검색, 관리자 사용자 검색이 한글을 조합하는 중에도 화면을 다시 그려 글자가 끊김(지침 §3의 한글 조합 보호 규칙 위반) | 조합 중(`isComposing`)에는 값만 기억하고 다시 그리지 않으며, `compositionend`에서 반영 (`src/app/events.js`, 앱 리스너 1개 추가) | 테스트: Chrome IME 흉내(`tests/firebase-e2e/helpers/korean-ime.js`)로 학생·교사 검색(`app.spec.js`)과 관리자 검색(`admin-directory.spec.js`) |
| 공유·기록 삭제·피드백에서 난 오류가 그 자리에서는 알림으로만 보이고, 나중에 관계없는 활동 편집 화면 위에 다시 나타남 | 편집 화면 오류(`draftError`)에는 저장 폼 오류만 남김. 알림은 그대로 (`src/app/record-mutations.js`) | 코드 확인 |
| 교사가 연결이 끊겼다가 다시 연결될 때, 서버 확인이 끝났는데도 "서버 연결이 끊겨…" 안내가 남는 경우(학급이 없거나 비활성이 된 경우, 동의 버전이 바뀐 경우) | `repository.refresh()`가 이 경우에도 확인 완료(`true`)를 돌려줌 (`src/firebase/repository.js`) | 테스트: `app.spec.js` 교사 오프라인 테스트에 확인 추가 |
| 학급 전환 응답이 늦게 도착했을 때 로그아웃·계정 변경 뒤 다음 세션에 오류를 띄울 수 있음 | 다른 곳과 같은 `sessionVersion`·저장소 확인 추가 (`src/app/events.js`) | 코드 확인 |

### 서버

- 기록 삭제 요청 본문을 읽으면서 크기를 셉니다(2048바이트). 전에는 `Content-Length` 머리글만 보고 본문을 끝까지 읽었습니다. 다른 함수와 같은 방식입니다. 테스트: `tests/record-delete.test.js` 나눠 보낸 큰 본문 거부.
- 학급 관리 응답의 401·403 코드는 `AUTH_REQUIRED`·`ADMIN_REQUIRED`만 그대로 내보내고 그 밖의 코드는 상태에 맞춰 바꿉니다. 지금 나오는 코드는 이 둘뿐이라 현재 동작은 같습니다. 테스트: `tests/class-management.test.js`.
- `ChatError`와 Firebase 진단 코드 15개 목록을 `server/server-errors.mjs` 하나로 옮겼습니다. 같은 목록이 두 곳(`chat-core.mjs`, `firebase-admin.mjs`)에 있었고, `firebase-admin.mjs`가 `ChatError` 하나 때문에 대화 처리 모듈 전체를 가져왔습니다. `chat-core.mjs`는 같은 클래스를 계속 내보냅니다. 실제 대화 품질 검증 도구의 소스 해시 목록에도 새 파일을 넣었습니다.
- 가입 승인 함수 `applyPendingRole`에서 한 곳에서만 부르며 늘 같은 값이던 인자 3개를 없앴습니다(동작 같음).

### 학습지 실제 검증 도구

- `scripts/verify-learning-live.mjs`의 실행 조건에 `LEARNING_STORAGE_ZERO_COST_CONFIRMED=true`를 추가했습니다. 문서([LEARNING_REGISTRATION_20261207.md](LEARNING_REGISTRATION_20261207.md), [LEARNING_LIVE_VALIDATION_20261208.md](LEARNING_LIVE_VALIDATION_20261208.md))에는 "조직 전체 저장량까지 확인했을 때만 true"인 유료 호출 차단 조건으로 적혀 있었지만 코드에는 없었습니다. 그동안 `npm test`에 빠져 있던 `tests/learning-criteria-flow.test.js`가 이 조건을 기대하며 실패하고 있었습니다. **유료 호출을 더 막는 방향**이며 운영 코드가 아닙니다. 앞으로 실제 학습지 검증을 하려면 이 변수를 확인 뒤 true로 둬야 합니다.

### 테스트 실행 구성

- `npm test`가 손으로 적은 51개 파일 대신 `tests/*.test.js` 전체를 실행합니다. 빠져 있던 8개 파일(70개 테스트: 학습지 권한·기준·예산, 백업 도구, 기준 등록, 레거시 저장소)이 이제 함께 돌고, 그중 실패하던 1개는 위에서 고쳤습니다. 하위 폴더(`tests/rules`, `tests/e2e`, `tests/firebase-e2e`)는 포함되지 않습니다.
- 백업 도구 테스트가 시스템 임시 폴더에 만든 폴더를 끝날 때 지웁니다(예전 실행이 남긴 449개는 저장소 밖이라 그대로 둠).
- `npm run test:production`이 먼저 빌드합니다(`pretest:production`). 전에는 남아 있는 오래된 `dist`로도 통과할 수 있었습니다.

### 쓰지 않는 코드와 체험 모드 맞추기

- 교사 화면(`src/views/teacher.js`): 첫 줄에서 이미 반환되어 실행될 수 없던 `overview` 분기 46줄과 거기서만 쓰던 변수 2개.
- 학생 화면(`src/views/student.js`): 쓰지 않는 import 6개, 지역 변수 1개, 늘 `false`이던 `returnToReview`/`appState.returningToReview`(5개 파일).
- 대화 화면(`src/views/chat.js`): 호출하는 곳이 없던 체험 전용 분기. 운영 번들에 실행되지 않는 "개발용 체험" 문구가 실려 있었습니다.
- 체험 모드(DEV 전용)를 실제 앱과 맞춤: 기록의 "색 수정·감정 수정" 버튼이 해당 활동을 엶, "새 기록"은 활동 홈으로 감, 대화 다시 시작 때 완료 표시 해제, 관리자 학급의 "취소·담당 교사 배정·학생 배정" 버튼이 동작(테스트: `tests/e2e/role-preview.spec.js`), 쓰지 않는 `fixtureData`.
- 도구: 스냅샷 스크립트 2개가 실행 위치와 관계없이 프로젝트 폴더를 찾음(다른 폴더에서 실행해 같은 결과 확인), `.vercelignore`에 `.gitignore`의 `output/`·인증 파일 패턴 반영(해당 추적 파일 없음 확인), 다 쓴 일회성 도구 2개 머리 주석, `relink`가 다른 파일의 import 순서를 바꾸지 않음.

### 의도적으로 바뀐 기준 파일

- `tests/fixtures/app-handler-inventory.js`: 7개 이름 삭제, 검색창 3개 이름 1→2(조합 끝 처리), `journal-save-form` 3→4(저장 오류만 남기기). 처리하는 이름은 106개입니다.
- `tests/fixtures/app-listener-order.js`: 앱 `input` 리스너 바로 뒤에 `div#app compositionend` 1개 추가.

## 고치지 않은 것 (결정이 필요하거나 범위가 큼)

| # | 내용 | 고치지 않은 이유 |
|---|---|---|
| 1 | Netlify `class-management`, `learning-worksheets` 함수에 다른 9개와 달리 요청 제한(`rateLimit`)·POST 설정이 없음 | 운영 설정이고 숫자를 정해야 함. 학교는 학생들이 같은 IP를 쓰므로 학습지 쪽 한도는 수업 규모를 보고 정해야 함 |
| 2 | 학생 AI(대화·사진·연구 검색)와 기록 삭제가 토큰 역할만 보고 최신 Auth 역할은 다시 읽지 않음(관리자·교사 경로는 읽음) | 호출마다 Auth 읽기 1회가 늘고 동작이 바뀜. 역할 변경은 계정 관리에서 토큰을 철회하므로 위험은 낮음 |
| 3 | 연구 검색은 응답 전에 토큰을 다시 확인하지 않음(대화·사진은 확인) | 동작 변경. 결과에 개인 정보는 없음 |
| 4 | 서버 `student-start` 경로가 배포되지만 클라이언트가 부르지 않음 | 유지·삭제 결정 필요(지침 §4에 설명이 있음) |
| 5 | 서버 10곳의 같은 HTTP 처리(출처 확인, 토큰 꺼내기, 본문 읽기, 응답)와 관리자 역할 확인 3곳, 로컬 에뮬레이터 판정 5곳 중복 | 보안 경로 전체를 건드리는 큰 정리라 따로 진행하는 것이 안전함 |
| 6 | 레거시 `src/store.js`와 `tests/store.test.js`, 그것만 쓰는 `src/data.js` 내보내기 | 테스트 삭제는 승인이 필요함(지침 §12) |
| 7 | 학생 `assist`·`review` 화면은 주소를 직접 입력해야만 열림. 대화에 표현 맥락을 넣는 기능이 일반 흐름에서는 쓰이지 않음 | 제품 결정(연결하거나 경로를 없애기). 지침 §7 설명과도 맞춰야 함 |
| 8 | 지침 §4는 체험 모드가 HTTP API를 쓰지 않는다고 하지만, 학습지 체험은 로컬 모의 경로 `/__dev/learning-worksheets`를 부름(OpenAI·Firebase 없음) | 지침 문구를 고치는 일이라 확인 필요 |
| 9 | 같은 세션의 토큰 갱신 때 다시 그리기가 글쓰기·피드백 칸(textarea)의 커서와 한글 조합을 잃을 수 있음 | 실제 재현 확인이 먼저 필요함 |
| 10 | 기존 기록에서 마지막 저장 항목을 지우고 탭 메모리 사진만 남기면 "저장하고 홈으로"가 아무 안내 없이 멈춤 | 안내 문구를 정해야 함 |
| 11 | 실제 앱 클라이언트의 작은 중복(세션 정리와 `finishDraft`, 대화 초기화 4곳, 토큰 함수 2개, 같은 안내 문구), 저장소의 반복 쿼리, 테스트 도우미(로그인 13곳 등)·스크립트(`parseAst` 7곳)·에뮬레이터 환경 목록 중복 | 동작은 같지만 범위가 넓어 따로 정리 |
| 12 | `scripts/verify-chat-quality-live.mjs`에 실행 명령이 없고, `scripts/verify-worksheet-pdf.mjs`가 쓰는 `@napi-rs/canvas`가 선택 의존성임 | 실제 유료 호출 도구·의존성 변경이라 따로 결정 |
| 13 | CSS에서 같아 보이는 규칙 9개 | 대부분 화면 너비 조건별 규칙이고, 바꾸면 세 너비 화면 점검이 필요함 |
| 14 | 학습지 미설정 코드 `LEARNING_NOT_CONFIGURED`는 실제로 학생·교사에게 전달되지 않음(늘 "학습지 서버를 확인할 수 없어요") | 사용자에게 영향 없음 |
| 15 | 색 값이 `style` 속성에 `esc()` 없이 들어가는 곳 | Rules와 입력 검사가 색 형식을 강제해 지금은 안전함. 일관성 정리 |

## 검증 결과 (2026-12-10 실제 실행, 최종 코드)

| 명령 | 결과 |
|---|---|
| `npm test` | 697 통과 / 0 실패 |
| `npm run test:e2e` | 45 통과 |
| `npm run test:firebase` 1회차 | Rules 41 통과, Emulator+Chrome 170 통과 / 2 실패 |
| `npm run test:firebase` 2회차 | Rules 41 통과, Emulator+Chrome 172 통과 / 0 실패 |
| 실제 앱 화면 HTML 비교(검토 전 대비) | 19 동일, 0 변경 |
| `npm run test:production`(먼저 빌드) | 1 통과 |
| `npm run format:check` | 통과 |
| `firestore.rules` SHA-256 | `88a25058…` 변경 없음 |

1회차 실패 2개(숨기지 않음):
- `app.spec.js` 학급 전환 테스트: 새로 넣은 확인이 틀렸습니다. 떠날 때 확인창(`#activity-leave-dialog`)은 늘 DOM에 있으므로 "개수 0"이 아니라 "보이지 않음"과 홈 주소로 확인하도록 테스트를 고쳤습니다. 앱 코드는 고치지 않았습니다.
- `learning-worksheets.spec.js:291`: 한 테스트가 59.5분 멈춘 뒤 배포 요청이 403을 받았습니다. 학습지 서버와 이 테스트는 이번에 바꾸지 않았고 2회차에서는 5.3초에 통과했습니다. 실행 환경이 멈춘 것으로 보이지만 원인은 확인하지 못했습니다.

자세한 기록은 `docs/WORK_STATUS.json`의 `reviewCleanup20261210` 항목에 있습니다.

확인하지 않은 것: 운영 배포·운영 Firebase, 실제 OpenAI 호출, 실제 키보드·휴대폰의 한글 입력기(Chrome 조합 흉내로만 확인).
