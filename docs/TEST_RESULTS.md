# 2단계 검증 결과

검증일: 2026-11-28 (Asia/Seoul). 실제 학생 데이터·실제 Firebase 키를 사용하지 않았습니다.

## 실행 결과

| 실행 | 최종 결과 | 범위 |
| --- | --- | --- |
| `npm run build` | 성공 | Vite 정적 빌드, dist 생성 |
| `npm test` | 9/9 통과 | 필수 입력, 기본 동의, 설정 누락, 에뮬레이터 경계, 토큰 역할, 안전한 인증 오류 안내 |
| `npm run test:e2e` | 4/4 통과 | 무설정 접근 차단, 기존 localStorage 미사용, URL/로컬 역할 위조 무효, 360/768/1440px |
| `npm run test:rules` 및 통합 실행 내 동일 규칙 테스트 | 최종 규칙 21/21 통과 | 실제 Firestore Emulator에서 허용/거부 확인 |
| `npm run test:firebase`의 Chrome 통합 검증 | 10/10 통과 | 실제 Auth Emulator 로그인, Firestore, 기존 학생·교사 UI |
| `npm audit --omit=dev` | 취약점 0건 | 최종 실행 의존성 |
| 의존성 설치 후 전체 감사 | 취약점 0건 | 취약 버전에 대한 제한된 overrides 적용 후 |
| `git diff --check` | 오류 없음 | 추적 파일 공백 검사 |
| `.env.local`/도구/테스트 결과 ignore 검사 | 통과 | 실제 .env/.env.local 파일은 생성하지 않음 |

규칙 테스트는 초기 20개가 통과한 뒤 이전 학급 철회 검증을 추가했습니다. 최종 `npm run test:firebase` 안에서 현재 규칙 파일의 **21개 전부**가 실행되어 통과했습니다. 서로 다른 테스트는 총 44개이며 최종 실패/건너뜀은 0개입니다.

빌드는 성공했으나 Firebase SDK가 포함된 약 636kB(gzip 약 194kB) JS 청크에 대해 Vite의 500kB 크기 경고가 있습니다. 빌드 오류는 아니며 이번 인증/권한 단계에서는 임의로 경고 기준을 높이지 않았습니다.

## 요구된 보안 시나리오

| 시나리오 | 실제 결과 |
| --- | --- |
| 비로그인 개인 기록 조회/생성, 공유·제출 조회 | 거부 |
| 학생 A가 학생 B 개인 기록 조회/수정/목록 조회 | 거부 |
| 학생이 users.role=admin, 학급 구성원/등록을 변경 | 거부 |
| claim 없는 사용자, 미승인 교사, 다른 학급 교사 접근 | 거부 |
| 학생 본인의 개인 기록 생성·조회·수정 | 성공 |
| 작성자 UID/생성 시각 변경 | 거부 |
| 교사가 비공개 원본을 조회 | 거부 |
| 비공개 원본이 공유 목록에 노출 | 노출되지 않음 |
| 다른 학생/없는 원본/내용 불일치/recordId 위조 공유 | 거부 |
| 원본과 올바른 공유 사본의 원자적 배치 생성 | 성공 |
| 개인 원본의 사진 필드 추가 / UI 저장 사진 전송 | Rules 거부 / 서버 필드 미포함 확인 |
| 제출 사본의 본문/연결 수정·삭제 | 거부 |
| 제출 철회 후 교사 접근, 철회 후 재활성화 권한 | 규칙에 따라 거부/허용 검증 |
| 동의 대상·학생 UID·작성 교사를 위조한 피드백 | 거부 |
| 동의 철회 후 피드백 조회/수정 | 거부 |
| 운영자의 브라우저 역할 부여/개인 기록 우회 조회 | 거부 |
| 이전 학급 학생의 기존 공유 삭제·제출 취소 | 성공 |
| 이전 학급 학생의 새 공유/취소한 제출 재활성화 | 거부 |

## 실제 브라우저 통합 검증

- 로그인 실패 안내, 비로그인 경로 차단, 새로고침 인증 복원, 로그아웃 후 접근 차단.
- 학생 A → 로그아웃 → 학생 B 전환 시 A의 기록과 초안이 노출되지 않음.
- localStorage/URL에 admin·teacher를 넣어도 서버 역할과 화면 권한이 바뀌지 않음.
- 사진 선택 → 색 → 복수/직접 감정 → 글 → 비공개 저장 → 새로고침.
- 서버에 저장된 개인 기록에 사진, 파일명, 공유/제출 플래그가 포함되지 않음.
- 입력 HTML 문자열은 실행되지 않고 글로 표시됨.
- 공유/제출 동의, 교사 피드백, 학생 수정, 제출 당시 내용 유지.
- 학생의 다른 탭에서 동의 철회 시 이미 열린 교사 상세와 피드백 창이 사라짐.
- 교사 브라우저 오프라인 시 기록 숨김, 복귀 시 서버 재확인, 승인 철회 시 열린 상세 제거.
- 학급 이동 후 새 학급과 이전 학급의 동의를 구분하고 이전 학급에서 철회 가능.
- 키보드 색·감정 선택의 포커스 유지, 본문 바로가기의 경로 유지.
- 360/768/1440px에서 학생/교사 전체 화면 가로 넘침과 런타임 오류 없음.

## 발견 후 수정한 항목

- 편집된 textarea를 찾는 테스트의 정확한 label 문자열이 초기 본문과 충돌했습니다. 브라우저의 접근성 이름을 사용하는 textbox 선택자로 고쳤습니다.
- 초기 실시간 구독 갱신이 파일 선택 input을 교체하는 경합을 발견했습니다. 초기 학급 로딩 완료 전 편집을 막고, 작성 중 관련 없는 갱신에서는 편집 DOM을 유지합니다.
- 학급 전환/이전 학급의 동의가 전역 비공개처럼 보이지 않도록 학급별 상태를 표시하고 과거 등록의 철회 경로를 추가했습니다.
- Firebase CLI의 DEBUG 환경 상속이 환경변수 로그를 만들 수 있어 실행 경로만 전달하도록 제한했습니다. 인증 브라우저 테스트의 trace는 비밀번호 기록 방지를 위해 비활성화했습니다.

## 미검증·미실행

- 실제 Firebase 프로젝트의 키/설정이 없으므로 실제 프로젝트 로그인, Rules/색인 배포, 허용 도메인, 운영 IAM은 미검증입니다.
- 신뢰된 cloud Admin SDK 도구의 실제 `--apply`는 실행하지 않았습니다. 구문 검사와 소스 검토만 했습니다.
- App Check 실제 등록/사이트 키/제공자/enforcement는 문서화만 했으며 미검증입니다.
- 실제 기기 카메라·Safari·Firefox·실사용자 접근성 평가는 미검증입니다. 사진 테스트는 Chrome 파일 입력으로 했습니다.
- 사진 서버 업로드, Netlify 배포/Functions, OpenAI, RAG, Vector Store, 멀티모달은 이번 단계에서 구현·실행하지 않았습니다.
- 실제 학생 데이터를 운영에 저장하기 전 실제 프로젝트에서 재검증하고 보관·철회·탈퇴·삭제 정책을 확정해야 합니다.

## 2단계 파일 변경 목록

### 새 파일

- `src/domain.js`, `src/views/auth.js`
- `src/firebase/client.js`, `src/firebase/auth.js`, `src/firebase/repository.js`
- `firestore.rules`, `firebase.json`, `firestore.indexes.json`
- `scripts/run-emulators.mjs`, `scripts/test-emulated.mjs`, `scripts/seed-emulator.mjs`, `scripts/provision-user.mjs`
- `playwright.firebase.config.js`
- `tests/domain.test.js`, `tests/config.test.js`, `tests/rules/firestore.test.js`, `tests/firebase-e2e/app.spec.js`
- `docs/FIREBASE_SETUP.md`, `docs/TEST_RESULTS.md`

### 수정 파일

- `package.json`, `package-lock.json`
- `src/main.js`, `src/views/student.js`, `src/views/teacher.js`, `src/style.css`
- `playwright.config.js`, `tests/e2e/app.spec.js`
- `.env.example`, `.gitignore`, `README.md`, `AGENTS.md`

1단계 작업이 아직 Git에 커밋되지 않아 git status의 새 파일 표시는 단계별 분류와 다를 수 있습니다. 기존 화면을 삭제하지 않았으며, 1단계 로컬 저장소 코드는 앱에서 분리해 레거시로 남겼습니다.