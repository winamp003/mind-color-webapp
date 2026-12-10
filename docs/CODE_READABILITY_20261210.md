# 코드 가독성 정리: 서식 통일과 긴 HTML 줄 나누기 (2026-12-10)

사용자 요청("코드 가독성 개선도 진행해줘")에 따라 로컬에서 진행했습니다. 원칙은 **동작을 바꾸지 않는 것**입니다. 화면에 나오는 HTML, 서버 응답, 검증 조건은 그대로이고 코드 모양만 바꿨습니다. 운영 배포, Firebase 변경, Commit, Push는 하지 않았습니다.

## 한 일

### 1단계: Prettier로 서식 통일

- Prettier 3.10.2를 정확한 버전으로 고정해 개발 의존성에 추가했습니다.
- 설정 `.prettierrc.json`: 작은따옴표, 줄 폭 100, 끝 쉼표, 인자가 하나인 화살표 함수의 괄호 생략, 객체 키 따옴표 유지. 줄바꿈 방식(LF/CRLF)은 파일마다 유지합니다(`endOfLine: auto`).
- 대상: `src`, `server`, `netlify`, `api`, `scripts`, `tests`의 JS·MJS와 루트의 `*.config.js`(231개 파일).
- 제외(`.prettierignore`): `docs/`, `*.md`, JSON, CSS, HTML, `public/`, `server/assets/`(승인 문서·글꼴), 빌드·테스트 산출물. 승인 문서는 해시로 확인하므로 건드리지 않았습니다.
- `npm run format`(고치기)과 `npm run format:check`(확인)를 추가했습니다.
- 테스트 한 곳을 조정했습니다. `tests/class-management-client.test.js`는 `src/main.js` 원문에서 특정 코드 묶음을 고정 문자열로 잘라 실행하는데, 서식이 바뀌면 잘라낼 위치를 찾지 못합니다. 그래서 `src/main.js`에 표식 주석 `// <admin-confirmation-sync>` … `// </admin-confirmation-sync>`를 넣고 그 사이를 읽게 했습니다. 검사 내용(두 확인창 동기화 실행)은 그대로입니다. 표식이 정확히 한 쌍인지, 두 동기화 함수가 묶음 안에 있는지도 함께 확인합니다.

### 2단계: 긴 HTML 줄 나누기(`src`만)

화면 HTML이 템플릿 한 줄에 몰려 있어서 1단계 뒤에도 3,597자짜리 줄이 남았습니다. `scripts/readability/split-long-templates.mjs`로 21개 파일 282곳을 기계적으로 나눈 뒤 Prettier를 다시 적용했습니다.

- 태그 경계(`><`), 태그와 `${}`가 맞닿은 곳, 원래 줄이 바뀌던 곳에서 나눠 짧은 템플릿을 `+`로 잇습니다. 나눈 조각도 모두 템플릿이므로 `${}`의 문자열 변환 방식과 실행 순서가 같습니다.
- 여러 줄 템플릿 안의 실제 줄바꿈은 값이 같은 `\n` 표기로 바꿨습니다.
- 60자가 넘는 `${}` 식은 `${` 바로 뒤에 줄바꿈을 넣었습니다. Prettier는 원래 한 줄이던 `${}` 안쪽을 펼치지 않기 때문입니다. 이 공백은 문자열 값 밖에 있어 결과에 영향이 없고, 덕분에 조건(`? :`)과 `map` 구조가 들여쓰기로 보입니다.
- 따옴표 문자열 안의 긴 HTML도 같은 규칙으로 `'a' + 'b'` 형태로 나눴습니다.
- 나누지 않은 것: 태그 템플릿, 객체 키, import 경로, 안내 문장 중간(검색·교정을 위해 문장은 통째로 둠), 그리고 `src` 밖의 서버 AI 지침, 승인된 교사 기준 문서 원문, 정규식, 테스트·스크립트가 다른 프로세스에 넘기는 코드 문자열.
- 분할 뒤 Prettier까지 적용한 결과에 도구를 다시 돌리고 서식을 맞추면 결과가 바뀌지 않습니다(안정적).

바뀐 모양의 예(`src/views/class-management.js` 일부):

```js
`  ${
  editor
    ? `<form id="class-editor-form" class="class-editor"><h3>` +
      `${editor.kind === 'create' ? '새 학급 만들기' : '학급 정보 수정'}</h3>` +
      `<div class="class-editor-fields"><label class="field" for="class-editor-name">` +
      ...
    : ''
}\n` +
```

## 줄 길이 변화(문자 수 기준)

| `src` | 작업 전 | 1단계 후 | 2단계 후 |
| --- | ---: | ---: | ---: |
| 전체 줄 수 | 4,317 | 11,965 | 14,654 |
| 100자 초과 줄 | 1,158 | 265 | 253 |
| 200자 초과 줄 | 346 | 143 | 8 |
| 500자 초과 줄 | 80 | 64 | 0 |
| 가장 긴 줄 | 4,286자 | 3,597자 | 284자 |

| `server`·`netlify`·`api`·`scripts`·`tests` | 작업 전 | 1단계 후(2단계 대상 아님) |
| --- | ---: | ---: |
| 전체 줄 수 | 15,613 | 47,404 |
| 100자 초과 줄 | 5,109 | 558 |
| 200자 초과 줄 | 1,524 | 26 |
| 500자 초과 줄 | 171 | 7 |
| 가장 긴 줄 | 3,038자 | 2,766자 |

- 줄 수가 늘어난 것은 한 줄에 몰려 있던 코드를 나눴기 때문이며, 코드 양이 늘어난 것은 아닙니다.
- `src`에 남은 100자 초과 줄은 대부분 속성이 많은 태그 하나(버튼·입력창)이거나 한국어 안내 문장입니다.

## 동작이 그대로인지 확인한 방법(실제 실행)

1. **구문 트리 비교.** Prettier가 쓰는 Babel 파서가 아니라 Vite의 oxc 파서로 따로 읽습니다.
   - 1단계: 위치·따옴표·주석을 뺀 구문 트리 해시를 표식 주석·테스트 조정 직후의 기준과 비교했고, 231개 파일 모두 같았습니다.
   - 2단계: `scripts/readability/meaning-snapshot.mjs`로 `+`로 이은 템플릿과 문자열을 다시 하나로 합친 뒤 비교했습니다. 1,545곳을 합쳤고 231개 파일 모두 같았습니다.
   - 작업 전 백업과 현재를 바로 비교하면, 다른 파일은 의도적으로 고친 `tests/class-management-client.test.js` 1개뿐입니다.
   - 검사기 자체 확인: 같은 의미로 바꾼 예는 같다고 판정했습니다. 글자를 바꾼 예, `${x}`를 `+ x`로 바꾼 예(문자열 변환 방식이 달라짐), 태그 템플릿 원문을 바꾼 예는 다르다고 판정했습니다.
2. **화면 HTML 비교.** `scripts/readability/demo-dom-snapshot.mjs`는 DEV 체험(가상 데이터, 외부·API 요청 차단, 시계 고정)의 로그인·학생·교사·관리자 화면 50개(1440px·360px 각 25개, 서로 다른 HTML 20종)에서 `#app` HTML을 모읍니다. 2단계 전후가 글자 단위로 같았습니다(285,220자, 페이지 오류 0, 차단된 외부·API 요청 0). 저장소에 넣은 도구로 다시 모은 결과도 분할 전 기준과 50개 모두 같았습니다. 수정 전에 두 번 모아 결과가 반복되는지 먼저 확인했습니다. 처음에는 시연용 생성 시각과 첫 로딩 타이밍 때문에 달랐고, 시계를 고정하고 화면이 그려질 때까지 기다리도록 고쳤습니다.
3. **전체 테스트.** 아래 표.

## 검증(2026-12-10 실제 실행)

| 항목 | 1단계 후 | 2단계 후 |
| --- | --- | --- |
| 단위 `npm test` | 614 통과 | 614 통과 |
| 체험 브라우저 `test:e2e` | 44 통과 | 44 통과 |
| 보안 규칙(Emulator, `test:firebase` 안에서 실행) | 41 통과 | 41 통과 |
| Emulator 통합 `test:firebase` | 162 통과 | 162 통과 |
| 운영 빌드 체험 차단 `test:production` | 1 통과 | 1 통과 |
| 서식 검사 `format:check` | 통과 | 통과 |
| 빌드 `npm run build` | 성공 | 성공 |
| 구문 트리 비교 | 231개 같음 | 231개 같음(1,545곳 합쳐 비교) |
| 체험 화면 HTML 비교 | — | 50개 같음 |

백업 도구 테스트 `node --test tests/workspace-backup.test.js`(`npm test` 목록 밖)는 16개 모두 통과했습니다(아래 백업 허용 목록 변경 확인 1개 포함). 실패한 테스트는 없었습니다. Firestore Rules SHA-256은 `88a250585b9e85fb3100e3034f79e7b11e79ce82033197ff39bb36b9e0daa323`로 그대로이고, 인덱스 파일도 바뀌지 않았습니다. 실제 OpenAI 호출은 0회이고, 실제 계정은 바꾸지 않았습니다.

실행 중 있었던 일: 1단계 뒤 e2e를 통합 테스트와 동시에 시작했다가, Vite의 개발 서버 중복 실행 방지 때문에 e2e용 서버가 뜨지 않았습니다. 코드 문제는 아니었고, 통합 테스트가 끝난 뒤 다시 실행해 모두 통과했습니다. 이 테스트들은 차례로 실행해야 합니다.

## 확인하지 않은 것

- 운영 사이트와 배포된 서버 함수(배포하지 않았습니다).
- 실제 OpenAI 응답(모의 응답 테스트만 실행).
- Firebase가 있어야 열리는 화면(학급 관리, 계정 관리, 연구 자료 관리)은 HTML을 따로 모아 비교하지 않았습니다. 구문 트리 비교와 Emulator 통합 테스트로 확인했습니다.

## 주의할 점

- **이전 보고서의 소스 해시:** `docs/F1_AI_QUALITY_RESULT_20261205.json` 등 이전 실제 검증 보고서에 적힌 소스 파일 SHA-256은 서식 정리 전 파일 기준입니다. 그래서 현재 파일과 다릅니다. 의미가 같다는 근거는 위 구문 트리 비교이며, 해당 검증 도구를 다시 실행하면 새 해시가 기록됩니다.
- **`git blame`:** 서식 정리 때문에 거의 모든 줄의 마지막 변경이 이 작업으로 표시됩니다. 커밋할 때 서식만 담은 커밋을 따로 만들고 그 해시를 `.git-blame-ignore-revs`에 적으면 blame에서 건너뛸 수 있습니다.
- **커밋 나누기:** 작업 전 백업(`mind-color-readability-before-…`)은 UI v3까지 반영된 서식 전 상태입니다. 기능 변경(UI v3)과 서식 변경을 서로 다른 커밋으로 나눌 때 기준으로 쓸 수 있습니다. Commit·Push는 별도 승인이 필요합니다.
- Prettier를 설치할 때 npm이 protobufjs·re2의 설치 스크립트를 실행하지 않았다는 경고를 냈습니다. 위 테스트는 모두 이 상태에서 통과했고, jwks-rsa 호환 패치 확인도 통과했습니다.

## 다시 쓰는 방법

서식이나 줄 나누기만 바꿀 때는 전후 결과를 비교합니다. 비교용 파일은 Git에서 제외되는 `output/readability/`에 둡니다. 체험 화면 비교는 개발 서버를 직접 띄우므로, `npm run dev`나 Playwright 테스트가 실행 중이 아닐 때 돌립니다.

```sh
# 1) 바꾸기 전 기준 저장
node scripts/readability/meaning-snapshot.mjs output/readability/meaning-before.json
node scripts/readability/demo-dom-snapshot.mjs output/readability/dom-before.json
# 2) 긴 줄 나누기와 서식 정리
node scripts/readability/split-long-templates.mjs src/views/<파일>.js
npm run format
# 3) 비교(다르면 종료 코드 1, 다른 파일·화면 이름 출력)
node scripts/readability/meaning-snapshot.mjs output/readability/meaning-after.json output/readability/meaning-before.json
node scripts/readability/demo-dom-snapshot.mjs output/readability/dom-after.json output/readability/dom-before.json
```

`meaning-snapshot`은 서식만 바꾼 변경을 확인하는 도구입니다. 기능을 바꾼 파일은 당연히 "다름"으로 나옵니다.

## 바뀐 파일

- 새 파일: `.prettierrc.json`, `.prettierignore`, `scripts/readability/split-long-templates.mjs`, `scripts/readability/meaning-snapshot.mjs`, `scripts/readability/demo-dom-snapshot.mjs`, 이 문서
- 서식: JS·MJS 231개(1단계), 그중 `src` 21개는 줄 나누기까지(2단계)
- 그 밖: `package.json`·`package-lock.json`(Prettier, format 스크립트), `src/main.js`(표식 주석), `tests/class-management-client.test.js`(표식으로 읽기), `AGENTS.md`(서식 규칙·검증 명령), `README.md`, `docs/WORK_STATUS.json`
- 백업 도구: `scripts/lib/workspace-backup.mjs`의 루트 파일 허용 목록에 `.prettierrc.json`, `.prettierignore` 두 이름만 추가했습니다. 점으로 시작하는 파일은 원래 백업에서 빠지므로, 이전 진행 중 백업 두 개에는 이 두 설정 파일이 없습니다. `tests/workspace-backup.test.js`에 정확히 이 두 이름만 들어가고 `.env*`·비슷한 이름·하위 폴더의 같은 이름은 계속 빠지는지 확인하는 테스트를 추가했습니다.

## 백업

`C:/Dev/mind-color-backups/` 아래에 만들고, 모두 SHA-256 재검증을 통과했습니다.

- 작업 전: `mind-color-readability-before-20261210-065123-281-KST-369459`(UI v3까지 반영된 서식 전 상태)
- 1단계 후: `mind-color-readability-prettier-in-progress-20261210-070337-350-KST-5cfc65`(295개 파일)
- 2단계 후: `mind-color-readability-split-in-progress-20261210-082535-770-KST-6471e5`(295개 파일)
- 완료 백업은 이 문서까지 담아야 하므로, 경로는 완료 보고에 적습니다.

## 다음 작업 후보

- Commit·Push·배포는 별도 승인 뒤 진행합니다.
- `src/main.js`(1,975줄)는 로그인·화면 전환·학생·교사·관리자 상태를 한 파일에서 다룹니다. 역할별 모듈로 나누면 더 읽기 쉬워지지만 동작이 바뀔 위험이 있는 구조 변경이므로 따로 계획하고 승인받아 진행합니다.
