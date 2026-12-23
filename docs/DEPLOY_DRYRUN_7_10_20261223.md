# 7~10단계 배포 사전 점검 (2026-12-23 새벽, 운영 변경 없음)

커밋·푸시·배포를 하지 않았습니다. Netlify·Firebase 설정을 바꾸지 않았고 OpenAI도 부르지 않았습니다. 포트를 쓰는 검사(개발 서버, Playwright, Emulator)도 돌리지 않았습니다.

## 1. 결론

- 작업본의 변경을 운영 `origin/main` `2f8efc4` 위에 그대로 커밋한다고 가정한 별도 폴더(이하 "실험 폴더")를 만들었습니다. 그 폴더에서 빌드와 함수 묶음이 됩니다.
- 빠진 파일은 없습니다. Git이 무시하는 파일을 서버 코드가 읽는 곳도 없습니다.
- 의존성은 바뀌지 않습니다. `package.json`, `package-lock.json`, `netlify.toml`이 `2f8efc4`와 같습니다.
- 운영에만 있던 변경(1~6단계 배포, `bfc8562` 수정)을 되돌리는 곳은 없습니다.
- 막는 문제는 없습니다. 아래 4절의 주의 사항만 있습니다.

## 2. 방법

1. 커밋될 파일 목록을 계산했습니다. 배포 계획(`2f8efc4` 위에 작업본 파일을 올림)을 따라, `2f8efc4`의 파일과 작업본의 "무시되지 않는 파일"을 합쳤습니다.
2. `git archive 2f8efc4`를 풀고 그 위에 커밋될 파일 536개를 작업본에서 복사했습니다. Netlify(Linux)처럼 텍스트 파일 줄바꿈은 LF로 바꿨습니다. 글꼴 파일 1개는 그대로 복사했습니다.
3. `node_modules`만 작업본 것을 연결(정션)했습니다. 잠금 파일이 같으므로 `npm ci` 결과와 같다고 봤습니다.
4. 실험 폴더에서 `npm test`, `npm run format:check`, `npm run build`를 돌렸습니다.
5. Netlify CLI와 esbuild가 이 PC에 없어서, Vite에 들어 있는 rolldown으로 `netlify/functions/*.mjs` 17개를 하나씩 묶었습니다. `netlify.toml`처럼 `firebase-admin`, `pdfjs-dist`는 외부로 뒀습니다. 묶은 파일을 빈 환경변수로 불러 익명 POST를 보냈습니다.
6. Git 메타데이터는 바꾸지 않았습니다(`git archive`, `git ls-files`, `git diff`만 읽음).

## 3. 결과 표

| 항목 | 결과 |
|---|---|
| 커밋될 파일 | 536개 (`2f8efc4` 대비 새 파일 129개, 삭제 0개) |
| 실험 폴더 = 작업본 | 536/536 같음(줄바꿈 무시). 00:12 KST에 다시 대조해도 같음 |
| `2f8efc4` 파일 중 무시되는 파일 | 0개 |
| 의존성 | `package.json`·`package-lock.json` 차이 없음 |
| `netlify.toml` | 차이 없음 (`npm run build`, `dist`, esbuild, 외부 모듈 2개, 글꼴 2개 포함) |
| 함수 수 | 13 → 17 (새로: `excellence`, `help-requests`, `staff-access`, `staff-admin`. 삭제·이름 변경 없음) |
| 함수 묶기 | 17/17 성공. 못 찾은 import 0, 경고 0 |
| 함수 불러오기 | 17/17 빈 환경에서 불러옴. 익명 POST에 모두 401 (11개 `AUTH_REQUIRED`, 6개 코드 없음). 죽은 함수 없음 |
| 실행 중 파일 읽기 | `learning-worksheets`의 글꼴(`server/assets/fonts/NanumGothic-Regular.ttf`) 하나뿐. `included_files`에 있음 |
| 묶음 크기 | `learning-worksheets` 약 2.8MB(5조각), `research-search`·`research-admin` 약 1MB, 나머지 약 100KB |
| 새 함수 설정 | `config`의 `method`·`rateLimit` 모양이 운영 함수 10개와 같음 |
| `npm test` | 1120개 중 1119 통과, 1 실패(4절 ③, 이전부터 있던 로컬 파일 의존) |
| `npm run format:check` | 통과 |
| `npm run build` | 통과, `dist` 파일 133개 |
| `dist` 비밀·서버 코드 검사 | 0건: `OPENAI_API_KEY`, `CHAT_SESSION_SECRET`, `FIREBASE_PRIVATE_KEY`, `BEGIN PRIVATE KEY`, `sk-proj`, `firebase-admin`, `verifyIdToken`, `server/`, 서버 스위치 이름 5개(`STAFF_DUTIES_ENABLED` 등), DEV 체험 진입 문자열, 운영 검사의 체험 문자열 2개 |
| Rules | 실험 폴더(LF) SHA-256 `2a76bedd…2654` = 작업본 `01a07e53…6435`(CRLF)와 같은 내용 |
| 인덱스 | `firestore.indexes.json`이 `2f8efc4`와 같음. 인덱스 배포 필요 없음 |
| 운영 변경 보존 | `1e89525..2f8efc4` 164개 파일 중 143개는 추가된 줄이 모두 있음. 21개는 7~10단계가 다시 쓴 줄이 있음 → 1~6단계 직전 백업과 대조해 의도한 차이만 남음(4절 ⑥). `bfc8562` 수정(`src/firebase/repository.js`, `tests/repository-class-wait.test.js`)은 그대로 있음 |
| `.env.local` | 작업본에 있음(값은 보지 않음). 실험 폴더에는 복사하지 않음 |

## 4. 주의 사항 (막는 문제 아님)

1. **예시 환경 파일 2개가 커밋에 들어갑니다.** `.env.example`, `.env.server.example`은 이미 추적 중인 예시 파일이라 실험 폴더에도 넣었습니다(지시의 ".env* 복사 금지"와 다른 점). 값은 출력하지 않고 확인했습니다. 키 이름·대입 줄은 `2f8efc4`와 같고 값은 비었거나 공개 값이며 주석만 바뀌었습니다. `sk-`, `PRIVATE KEY`, `AIza`, `ghp_` 검색 0건입니다.
2. **함수 묶기는 Netlify 실제 도구가 아닙니다.** rolldown으로 대신 확인했습니다. Netlify의 esbuild·zip 과정과 글꼴 포함은 실제 배포 로그에서 다시 봐야 합니다.
3. **단위 테스트 1개가 실험 폴더에서만 실패합니다.** `tests/learning-criteria-priority.test.js`가 로컬 전용 `.tools/learning-research/facet-2026-teacher-criteria.md`를 읽습니다(262행). `.tools`는 커밋하지 않는 폴더입니다. 이 테스트는 `2f8efc4`와 같아 이전부터 있던 의존입니다. Netlify는 `npm run build`만 하므로 배포에는 영향이 없습니다. 작업본에서는 1120/1120 통과합니다.
4. **Rules 해시는 줄바꿈에 따라 다릅니다.** 사용자가 작업본에서 CLI로 배포하면 CRLF 파일 `01a07e53…6435`, 커밋되는 파일은 LF `2a76bedd…2654`입니다. 내용은 같습니다. 배포 뒤 readback 비교는 배포한 파일과 같은 줄바꿈으로 해야 합니다.
5. **`dist`를 작업본 빌드와 비교하지 않았습니다.** 작업본 빌드는 `.env.local`(공개 Firebase 설정)을 읽고 실험 폴더에는 없어서 같은 결과가 나올 수 없습니다. 상위 세션 검사와 겹칠 수도 있었습니다.
6. **운영 변경 중 의도적으로 바뀐 곳(되돌림 아님):**
   - `AGENTS.md` 2줄: 1~6단계 배포본 상태 문장이 새 상태로 바뀜.
   - `docs/DEPLOY_PREP_20261219.md` 1행: "반영함"으로 갱신.
   - `src/views/app-layout.js`: "실제 학생 정보는 입력하지 마세요"를 결정 C33으로 지움. OpenAI 안내 문장은 운영 문장 뒤에 `${privacyText().openAiExtra}`를 더한 것(운영 문장 포함).
7. **실험 폴더는 00:12 KST 기준 사본입니다.** 그 뒤 작업본이 바뀌면 다시 맞춰야 합니다.

## 5. 남은 확인 (포트를 쓰는 검사, 상위 세션이 실행)

다른 검사가 돌지 않을 때 하나씩 차례로 실행합니다.

1. **실험 폴더에서 `npm run test:production`** (포트 5176). 빌드 결과에서 DEV 체험이 열리지 않는지 봅니다. 실험 폴더에는 `.env.local`이 없으므로 설정 없음 차단 화면 상태입니다. 설정이 필요한 실패가 나오면 환경 차이인지 먼저 구분합니다.
2. (선택) **실험 폴더에서 `npm run test:e2e`** (포트 5174). DEV 체험·무설정 차단 화면.
3. (선택) **실험 폴더에서 `npm run test:firebase`**. Emulator용 Java가 `.tools/java`에 있어서 실험 폴더에는 없습니다. 돌리려면 1~6단계 배포본처럼 `.tools`를 작업본 `.tools`로 정션 연결해야 합니다(커밋 대상 아님). 그러면 4절 ③ 테스트도 통과할 것입니다. `.env`·`.admin` 파일에 기대는 테스트는 예전 `user-approval.spec.js:259`처럼 환경 때문에만 실패할 수 있습니다.
4. **실제 커밋 직전:** 작업본과 실험 폴더를 다시 대조하고, 커밋 뒤 `git ls-tree -r --name-only HEAD`가 536개 목록(새 파일이 생겼다면 그만큼 더)과 같은지, `2f8efc4` 대비 삭제가 0개인지 확인합니다.
5. **배포 뒤:** Netlify 배포 로그에서 함수 17개와 글꼴 포함을 확인합니다.

## 6. 실험 폴더

- 경로: `C:\Dev\mind-color-deploy-dryrun-7to10-20261223-000306`
- 내용: 커밋될 파일 536개, `node_modules` 정션(작업본 연결), 빌드 결과 `dist/`(무시되는 산출물). 함수 묶음 시험 출력은 지웠습니다.
- Git 저장소가 아닙니다. 비밀 파일(`.env.local`, `.env.server.local`, `.admin-*`, 서비스 계정 JSON)과 `.tools`, `test-results`, `output`은 넣지 않았습니다.
- 작업 메모와 로그: `C:\Users\winam\AppData\Local\Temp\claude\s\632782840764\scratchpad\dryrun\` (일회용, 재부팅 때 지워질 수 있음)

## 7. 다시 맞춤 (2026-12-23 05:41 KST, 운영 변경 없음)

밤사이 작업본이 바뀌어 새 실험 폴더 `C:\Dev\mind-color-deploy-dryrun-7to10-20261223-054149`를 2절과 같은 방법으로 만들었습니다. 00:03 실험 폴더는 그대로 둡니다. 커밋·푸시·배포, Netlify·Firebase·OpenAI 호출은 하지 않았고, 포트를 쓰는 검사는 `test:production`(5176)만 돌렸습니다.

**결론: 막는 문제 없음.** 4절 주의 사항은 그대로입니다.

이번에는 줄바꿈 처리를 Git으로 확인했습니다. 작업본에서 `git hash-object`(core.autocrlf=true 변환 적용)로 계산한 값과 실험 폴더 파일 값이 538/538 같습니다. 즉 실험 폴더 내용이 곧 커밋될 내용입니다.

| 항목 | 00:03 점검 | 이번 (05:41) |
|---|---|---|
| 커밋될 파일 | 536 | 538 |
| `2f8efc4` 대비 새 / 바뀜 / 삭제 | 129 / 67 / 0 | 131 / 69 / 0 |
| 실험 폴더 = 작업본 | 536/536 | 538/538 (05:45에 다시 대조해도 같음) |
| `package.json`·`package-lock.json`·`netlify.toml` | `2f8efc4`와 같음 | 같음 |
| `firestore.rules` | 작업본 `01a07e53…6435`, 실험 폴더(LF) `2a76bedd…2654` | 같음 |
| `firestore.indexes.json` | `2f8efc4`와 같음 | 같음 |
| `npm test` | 1120 중 1119 통과 | 1121 중 1120 통과. 실패 1개는 4절 ③ 그대로, 유일한 실패 |
| `npm run format:check` | 통과 | 통과 |
| `npm run build` | 통과, `dist` 133개 | 통과, `dist` 133개. 500kB 넘는 청크 경고는 그때도 있었음 |
| `dist` 비밀·서버 코드 검사 | 0건 | 0건 (같은 검색어 + 서버 스위치 이름 8개) |
| 함수 17개 묶기·불러오기 | 17/17, 익명 POST 모두 401 | 17/17, 401 17개(`AUTH_REQUIRED` 11, 코드 없음 6). 함수별 결과가 00:03과 같음 |
| `npm run test:production` | (하지 않음, 5절 ①) | 1/1 통과. 끝난 뒤 5176 비어 있음 |
| 운영 변경 보존 | 3절 | 00:03 폴더와 파일별로 같은 결과 |

- 새로 커밋될 파일 2개: `docs/DEPLOY_DRYRUN_7_10_20261223.md`(이 문서), `docs/UI_SWEEP_20261223.md`.
- 00:03 실험 폴더 뒤 내용이 바뀐 파일 14개: `AGENTS.md`, `docs/FLAKY_NAV_FOCUS_20261222.md`, `docs/PENDING_USER_DECISIONS_20261220.md`, `docs/WORK_STATUS.json`, `src/app/controllers.js`, `src/app/render.js`, `src/theme.css`, `src/ui-preview.css`, `src/views/expression-charts.js`, `src/views/homeroom-duty.js`, `tests/e2e/teacher-dashboard.spec.js`, `tests/e2e/ui-preview.spec.js`, `tests/firebase-e2e/homeroom-comments.spec.js`, `tests/teacher-dashboard-stage7.test.js`. `server/`, `netlify/`, `api/`, Rules·인덱스, 의존성 파일은 바뀌지 않았습니다. `src/demo-activities-main.js`, `scripts/human-review-worksheet.mjs`는 00:03 폴더와 내용이 같습니다.
- 운영 변경 보존은 이번에 앞뒤 공백을 무시하고 셌습니다. 그래서 숫자가 3절(143/21)과 다르게 145/19로 나오지만, 00:03 폴더도 같은 방식으로 145/19이고 파일별 결과도 같습니다.
- 비밀 파일: 실험 폴더에는 추적 중인 예시 파일 `.env.example`·`.env.server.example`만 있습니다(`2f8efc4`와 같은 내용). 작업본의 `.env.local`·`.env.server.local`·`.admin-*` 3개는 Git 무시 대상이며 복사하지 않았습니다. 서비스 계정 JSON 0개. 커밋될 파일에서 키 모양 문자열 0건(이 문서에 적힌 검색어 "BEGIN PRIVATE KEY" 1건은 제외). 커밋 목록에 `.tools`, `test-results`, `output`, `dist`는 없습니다. 실험 폴더의 `dist/`, `test-results/`, 검사 중 생긴 빈 `.tools/`(00:03 폴더도 같음)는 무시되는 산출물입니다.
- 함수 묶음 시험 출력(`.dryrun-functions`)은 지웠습니다. 작업 메모와 로그: `C:\Users\winam\AppData\Local\Temp\claude\s\632782840764\scratchpad\dryrun2\` (일회용).
- 실험 폴더는 05:45 KST 기준 사본입니다. 실제 커밋 직전에는 5절 ④대로 다시 대조합니다.
