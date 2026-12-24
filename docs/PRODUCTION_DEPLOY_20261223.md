# 7~10단계와 추가 기능 1~5 운영 반영 (2026-12-23)

사용자 승인(2026-12-23): "7~10단계 배포 진행해 줘". Rules는 사용자가 PC에서 Firebase CLI로 배포했습니다. 기능 스위치는 하나도 등록하지 않은 채 배포했습니다(교사 업무는 이 배포를 확인한 뒤 사용자가 직접 등록, `docs/GUIDE_ADMIN.md` 11절).

## 무엇이 운영에 들어갔나

- 코드: 커밋 `00df4f4` "feat: stages 7-10 and features 1-5 - mind calendar, homeroom notes, staff duties, help requests, worksheet assist levels". `2f8efc4` 대비 200개 파일(새 파일 131, 바꾼 파일 69, 지운 파일 0). 작업본 `main` 브랜치를 `2f8efc4`로 옮긴 뒤(작업 파일은 그대로, `git update-ref`·`git read-tree`) 작업본 전체를 한 커밋으로 올렸습니다. 커밋 전 비밀·키·이메일 검사 깨끗함.
- 7단계 마음 달력·교사 현황, 추가 기능 1 담임 소통, 추가 기능 4·5 첫 로그인·쉬운 승인·교사 업무·종이 동의서, 8단계 도움 요청, 9단계 학습지 AI 도움 1~6단계, 추가 기능 3 우수작 선정, 추가 기능 2 그룹·학급 감정 학습지, 동의 화면 문구(C33·C25), 안전 문장 끝말 허용(C40).
- 켜지지 않은 것(운영 환경변수 미등록): `STAFF_DUTIES_ENABLED`·`VITE_STAFF_DUTIES_ENABLED`, `HELP_REQUESTS_ENABLED`·`VITE_HELP_REQUESTS_ENABLED`, `EXCELLENCE_AI_ENABLED`, `LEARNING_COHORT_AI_ENABLED`, `LEARNING_ASSIST_AI_ENABLED`. 그래서 교사 업무 화면, 도움 요청 저장, 우수작·그룹 학습지·학습지 2·6단계의 실제 AI는 아직 운영에서 동작하지 않습니다.
- 인덱스: `2f8efc4`와 같아 배포하지 않았습니다.

## 순서와 시각 (KST)

| 단계 | 누가 | 결과 |
|---|---|---|
| 시작 전 백업 | 로컬 | `mind-color-deploy-stage7-10-completed-20261223-091254-636-KST-0ea87b`(535개, `--verify` 통과) |
| 커밋 | 로컬 | `00df4f4`, 메시지 본문까지 건너뛰기 표시 없음 확인 |
| Rules 배포 1회차 | 사용자 | 릴리스 09:19:29. 읽기 전용 확인 결과 운영은 그대로 1~6단계 판(`756083c0…`). 명령을 1~6단계 배포본 폴더에서 실행해 같은 Rules가 다시 릴리스된 것으로 보임. 푸시하지 않음 |
| Rules 배포 2회차 | 사용자, 작업본 폴더에서 `npx.cmd firebase deploy --only firestore:rules --project mind-color-webapp` | 릴리스 09:34:51 |
| Rules 확인 | 읽기 전용 `.tools/inspect-deployed-rules-against.local.mjs` | 운영 = 작업본: 원문 SHA-256 `01a07e535bf6ff1c1b31221eb1698a9e06cae145df822dc70c7c256e56756435`, LF 기준 `2a76bedda73681c71e4d38a7edd525dfe94c5c22e657a9bad2adf75f7e4f2654`, 프로젝트 일치, 쓰기 없음 |
| 푸시 | `git push origin main` | 09:35:29, `2f8efc4..00df4f4`. 푸시 직전 `origin/main`이 `2f8efc4`인지 확인 |
| Netlify | 자동 빌드 | 배포 `6b2b1751606c5efb2a503422`, context production, 커밋 `00df4f4`, `ready`, 게시 09:36:21. 사이트의 게시 배포도 이 ID |

Rules 릴리스부터 게시까지 약 90초 동안은 열려 있던 옛 화면이 새 Rules를 썼습니다. 옛 화면이 깨지거나 엉뚱한 데이터를 쓰는 경우는 없고, 옛 교사 탭의 피드백 수정만 새 Rules에서 거부됩니다(설계대로, `docs/OLD_TAB_COMPAT_7_10_20261222.md` 1절). 새로고침하면 해결됩니다.

## 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-CwtGZf20.js`(본문 `main-C6R4H4AM.js`).
- 번들 문구: "학교에서 받은 동의서 안내를 따라요", "내 정보는 이렇게 다뤄요" 있음. "가상 계정 전용", "현재는 테스트 계정으로 이용해요" 없음.
- `demo=student` 문자열은 본문 번들에 있음. 로그인 화면의 "개발용 체험 모드" 링크(`src/views/auth.js`)이며 `demoAvailable: import.meta.env.DEV`(운영 빌드에서 false)일 때만 그려집니다. 1~6단계 배포본의 마지막 로컬 빌드(`C:/Dev/mind-color-deploy-1to6/dist/assets/main-71zn57Ep.js`, 2026-12-22 15:37)에도 같은 문자열이 있었습니다. 2026-12-22 기록의 "`demo=student` 없음"은 시작 번들(`index-*.js`)만 본 결과였습니다. 새로 생긴 것이 아니고 화면에도 나오지 않습니다(아래 Chrome 확인).
- 함수(POST `{}`):

| 함수 | 출처 헤더 없음 | 같은 출처·토큰 없음 |
|---|---|---|
| `excellence`, `help-requests`, `staff-access`, `staff-admin` (새 함수) | 403 `NOT_ALLOWED` | 401 `AUTH_REQUIRED` |
| `class-requests` | 403 `NOT_ALLOWED` | 401 `AUTH_REQUIRED` |
| `auto-sharing` | 403 | 401 `AUTH_REQUIRED`(`{"error":{"code":...}}` 형식) |
| `student-start` | 403 | 401 `AUTH_REQUIRED` |

- Chrome 360·1440px, `/`와 `/?demo=student#/student/home`: Google 로그인 버튼과 이메일 로그인 양식만 보이는 로그인 화면, 체험 안내(`.demo-entry`) 없음, 메뉴 0, 페이지 오류 0, 콘솔 오류 0, 가로 넘침 0, localStorage 0, 바닥글 "개인정보는 학교에서 받은 동의서 안내에 따라 처리해요."

## 확인하지 않은 것

- 운영에서 실제 계정으로 로그인한 확인(첫 로그인 신청 → 관리자 승인 → 학생 저장·공유·제출 → 교사 열람, 마음 달력, 담임 소통). Emulator 통합 240/240은 운영 결과가 아닙니다.
- 기능 스위치를 켠 운영 동작(교사 업무, 도움 요청, 우수작 AI, 그룹 학습지 AI, 학습지 2·6단계 AI).
- 운영 실제 OpenAI 호출 0회. Netlify 환경변수·설정 변경 0건. 운영 계정·데이터 변경 0건(Rules는 위와 같이 사용자가 배포).

## 안내

- **관리자: 꼭 새로고침한 뒤 첫 로그인 신청을 승인합니다.** 옛 화면으로 승인하면 역할은 주지만 이름·학번 명단 저장과 학급 배정은 하지 않습니다(`docs/OLD_TAB_COMPAT_7_10_20261222.md` 4절).
- 승인을 기다리는 학생·교사는 새로고침한 뒤 신청합니다(옛 화면에는 입학년도·학번·이름 칸이 없음).
- 학생·교사: 열어 둔 창이 있으면 쓰던 글을 저장한 뒤 새로고침합니다.
- 누가 안내를 보낼지(B4)는 아직 정하지 않았습니다.

## 되돌리기

Netlify 배포 `6b2a1ae5566632c54ab452e7`(코드 `bfc8562`)와 Rules `756083c0dbe13e0a55663a9163c821cf709cc22078edf553d14710003c404149`(`C:/Dev/mind-color-deploy-1to6/firestore.rules`)를 짝으로 되돌립니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.

## 교사 업무 스위치 켜기 (같은 날)

- 기록 커밋 `9ab73b7`(`[skip netlify]`, 09:45:38 푸시)은 빌드되지 않았습니다(Netlify 목록에 새 배포 없음).
- 사용자가 Netlify 관리 화면에서 `VITE_STAFF_DUTIES_ENABLED`·`STAFF_DUTIES_ENABLED`를 등록하고 새 배포를 했습니다. 새 배포 두 개가 모두 커밋 `9ab73b7`(코드는 `00df4f4`와 같음)입니다: `6b2b1dec26b5e718458bf342`(게시 10:04:23), `6b2b1f23379750448c8255d2`(게시 10:09:38, 지금 게시 배포).
- 변수 확인(읽기 전용, 이 두 변수만 조회): 둘 다 Production 값만 `true`, 다른 배포 환경(dev, branch-deploy, deploy-preview, dev-server)은 `true` 아님, 비밀값 아님. 범위는 둘 다 builds·functions·post_processing·runtime 전체입니다(안내는 각각 Builds·Functions만). 서버 이름 `STAFF_DUTIES_ENABLED`는 `VITE_`로 시작하지 않아 빌드에 있어도 브라우저 번들에 들어가지 않고, `VITE_STAFF_DUTIES_ENABLED`는 서버가 읽지 않습니다. 두 값 모두 비밀이 아니어서 그대로 둡니다.
- 번들 `index-CCYFo2jE.js`·`main-BhBHKiGZ.js`: 브라우저 스위치 함수가 `return!0`(켜짐)으로 빌드됨. 같은 줄의 계정 관리·도움 요청 스위치는 그대로 Emulator 때만 켜짐. 번들의 공개 환경 객체에 `VITE_STAFF_DUTIES_ENABLED:"true"`가 들어감(공개 웹 설정과 같은 종류).
- 다시 확인한 것: 새 함수 4개와 `class-requests` 출처 없음 403 `NOT_ALLOWED`·같은 출처·토큰 없음 401 `AUTH_REQUIRED`, `auto-sharing`·`student-start` 403/401, Chrome 360·1440px `/`·`/?demo=student#/student/home` 로그인 화면·체험 없음·오류 0·넘침 0·localStorage 0, 새 동의 문구 있음.
- 확인하지 않은 것: 서버 스위치가 함수에서 실제로 켜졌는지(토큰 없는 요청은 스위치보다 먼저 401로 막혀 로그인 없이는 알 수 없음), 관리자 화면의 "교사 업무"·"동의서"·"관리 이력" 메뉴. 둘 다 사용자 로그인 확인이 필요합니다.
- 끄기: 두 변수를 지우거나 `false`로 바꾸고 새 배포(승인 필요).

## 다음

- 로그인 확인(사용자): 관리자 화면 새로고침 → "교사 업무"·"동의서"·"관리 이력" 메뉴. 종이 동의서 등록·교과 배정·임시 관리자 기간 지정은 운영 데이터 변경이라 사용자가 직접 하거나 따로 승인합니다.

## 가입·승인 개편 v2 1단계 (같은 날)

사용자 승인(2026-12-23): "응, 한 커밋으로 묶어서 푸시해 줘". 내용은 `docs/SIGNUP_V2_STAGE1_20261223.md`입니다.

- 코드: 커밋 `71c1032` "feat: signup v2 stage 1 - school class table, new signup forms, school info check, class check". `9ab73b7` 대비 42개 파일(새 파일 8, 바꾼 파일 34). 위 교사 업무 스위치 기록(AGENTS.md, `docs/GUIDE_ADMIN.md`, 이 문서, `docs/WORK_STATUS.json`)도 같은 커밋에 들어갔습니다. 메시지 본문까지 건너뛰기 표시 없음, 커밋 전 비밀·키·이메일 검사 깨끗함.
- 커밋 전 검증(로컬): 단위 1162 중 1161(실패 1 = 가끔 시간 초과되는 learning-live-verifier, 단독 14/14), Rules 65/65, DEV 체험 59/59, Emulator 통합 244 중 243(실패 1 = student-consent 한 테스트가 45초 제한에 23.8분 걸림, 검사 중 컴퓨터가 멈춘 것으로 보임, 단독 4/4·5회 반복 5/5), 운영 빌드 검사 1/1, 서식, 빌드. 완료 백업 `mind-color-signup-v2-stage1-completed-20261223-170101-748-KST-8acf9a`(544개, `--verify` 통과).
- Rules·인덱스: 바뀐 것이 없어 배포하지 않았습니다(`01a07e53…6756` 그대로).
- Netlify: `6b2b80adce88854c85f607f0`(커밋 `71c1032`, 만들어짐 17:05:01, 게시 17:05:49, 오류 없음).

### 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-DKNY3LDb.js`·`main-DCtx-NSh.js`. 새 문구 "없는 학급 모두 만들기", "내 학교 정보 보기", "학년도 확인함", "그래픽아트과" 있음. 동의 문구 "학교에서 받은 동의서 안내를 따라요" 그대로.
- 교사 업무 스위치: 공개 환경 객체에 `VITE_STAFF_DUTIES_ENABLED` `true` 그대로(새 빌드 도구가 문자열을 백틱으로 써서 따옴표 검색으로는 안 잡힘).
- `class-requests`·`admin-users`·`class-management`·`staff-admin`·`student-start`: 출처 없음 403, 같은 출처·토큰 없음 401 `AUTH_REQUIRED`.
- Chrome 360·1440px, `/`와 `/?demo=student#/student/home`: Google 로그인 버튼과 이메일 로그인 양식만, 체험 안내 없음, 메뉴 0, 페이지·콘솔 오류 0, 가로 넘침 0, localStorage 0.

### 확인하지 않은 것

- 로그인한 화면: 새 가입 양식(학생·교사), 내 학교 정보, 관리자 신청 검토의 학급 연결, 학급 화면의 "2026학년도 학급 확인". 사용자 로그인 확인이 필요합니다.
- 실제 학생 계정의 가입·승인. 운영 데이터는 읽지도 바꾸지도 않았습니다.

### 안내

- 관리자: 배포 전에 열어 둔 관리자 탭은 새로고침합니다. 옛 탭으로 승인하면 "새로고침하세요"(`REFRESH_REQUIRED`)가 나옵니다.
- 배포 뒤 처음 로그인하는 승인된 학생·교사는 한 번씩 "내 학교 정보"를 서버에 묻습니다(확인하면 그 학년도에는 다시 묻지 않음). 같은 학교 IP에서 1분에 60번을 넘으면 일부는 "불러오지 못했어요"가 보일 수 있으나 이용은 막히지 않습니다.
- 2027학년도 학급표를 2027-02-28까지 `src/school-classes.js`에 넣어야 3월부터 학생 가입 신청이 막히지 않습니다.

### 되돌리기

Netlify `6b2b1f23379750448c8255d2`(바로 전 게시 배포, 교사 업무 스위치 켜짐)를 다시 게시합니다. Rules는 그대로 둡니다. 새로 생긴 자료(`profileChecks`, `users/{uid}.schoolInfoYear`)는 옛 코드가 읽지 않아 남아도 됩니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.

### 기록 커밋

이 절과 AGENTS.md·`docs/WORK_STATUS.json`·`docs/SIGNUP_V2_STAGE1_20261223.md`의 배포 기록은 따로 커밋하지 않고 아래 2단계 커밋 `b72c68e`에 함께 들어갔습니다.

## 가입·승인 개편 v2 2단계·감정 카드 12개 (같은 날)

사용자 승인(2026-12-23): "응, 한 커밋으로 묶어서 푸시해 줘". 내용은 `docs/SIGNUP_V2_STAGE2_20261223.md`(학생 명렬 업로드와 신청·승인 때 대조), `docs/EMOTION_CARDS_12_20261223.md`(감정 카드 12개, 수업 분위기 가로 막대)입니다.

- 코드: 커밋 `b72c68e` "feat: signup v2 stage 2 roster upload and matching, stage 5 twelve emotion cards". `71c1032` 대비 53개 파일(새 파일 21, 바꾼 파일 32). 위 1단계 배포 기록도 같은 커밋에 들어갔습니다. 메시지 본문까지 건너뛰기 표시 없음, 커밋 전 비밀·키·이메일 검사 깨끗함, 견본 명렬 파일(`tests/fixtures/roster-sample.xlsx`)의 이름은 모두 가상 이름임을 확인했습니다.
- 커밋 전 검증(로컬): 단위 1218/1218(두 번), Rules 65/65, DEV 체험 59/59, Emulator 통합 252/252, 운영 빌드 검사 1/1, 서식, 빌드. 실제 앱 화면 HTML은 의도한 1곳(`#/admin/users`의 학생 명렬)만 바뀌고 18곳 같음. 완료 백업 `mind-color-signup-v2-stage2-5-completed-20261223-184358-210-KST-bf25f2`(564개, `--verify` 통과).
- Rules·인덱스: 바뀐 것이 없어 배포하지 않았습니다(`01a07e53…6756` 그대로). 새 서버 전용 모음(`schoolRosterEntries`, `schoolRosterSets`, `rosterOperations`, `rosterChecks`, `rosterClaims`)은 기본 거부로 막힙니다.
- Netlify: `6b2ba55e645d786e0b76246b`(커밋 `b72c68e`, 만들어짐 19:41:34, 게시 19:42:21, 오류 없음).

### 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-DKXErNsj.js`·`main-XdahEnD_.js`. 명렬 업로드·대조 문구("고른 반의 명단에서 확인되지 않아요" 등)와 새 감정 카드 이름이 들어 있음.
- 교사 업무 스위치: `VITE_STAFF_DUTIES_ENABLED` `true` 그대로.
- 새 함수 `roster-admin`: 출처 없음 403 `ADMIN_REQUIRED`, 같은 출처·토큰 없음 401 `AUTH_REQUIRED`. `class-requests`·`admin-users`·`class-management`·`staff-admin`·`student-start`도 403·401 그대로.
- Chrome 360·1440px, `/`와 `/?demo=student`: 로그인 화면만, 체험 안내 없음, 메뉴 0, 페이지·콘솔 오류 0, 가로 넘침 0, localStorage 0.

### 확인하지 않은 것

- 로그인한 화면: 관리자 사용자 화면의 "학생 명렬", 학생 승인 요청 때 명렬 불일치 안내, 관리자 신청 카드의 "명렬 확인" 줄, 감정 카드 12개, 교과담임 "수업 분위기" 가로 막대. 사용자 로그인 확인이 필요합니다.
- 실제 명렬 업로드와 실제 학생의 가입·승인. 운영 데이터는 읽지도 바꾸지도 않았습니다.

### 안내

- 관리자: 배포 전에 열어 둔 관리자 탭은 새로고침합니다.
- 명렬을 올리기 전에는 모든 학년이 "명렬 없음"이라 학생 신청은 예전처럼 경고 없이 들어옵니다. 실제 명렬 업로드는 운영 데이터 변경이라 사용자가 직접 합니다.

### 되돌리기

Netlify `6b2b80adce88854c85f607f0`(바로 전 게시 배포, 1단계, 교사 업무 스위치 켜짐)를 다시 게시합니다. Rules는 그대로 둡니다. 새로 생긴 명렬 자료는 옛 코드가 읽지 않아 남아도 됩니다. 감정 카드 6개 화면으로 돌아가도 이미 새 카드로 저장된 기록의 감정 이름은 그대로 보입니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.

### 기록 커밋

이 절과 AGENTS.md·`docs/WORK_STATUS.json`·2단계·감정 카드 문서의 배포 기록은 사용자 승인("응, 기록 커밋 올려 줘")으로 운영 배포 없는 기록 커밋(`[skip netlify]`)에 올렸습니다.

## 가입·승인 개편 v2 3A·3B (같은 날)

사용자 승인(2026-12-23): "응, 한 커밋으로 묶어서 푸시해 줘". 내용은 두 문서에 있습니다.

- `docs/SIGNUP_V2_STAGE3A_20261223.md`: 관리자 신청 목록의 탭·검색·거르기·쪽 나누기, 학생 100명 일괄 승인
- `docs/SIGNUP_V2_STAGE3B_20261223.md`: 승인 결과 단계별 기록, 실패한 단계만 다시 하기, 결과 확인, 일괄 승인 이어 하기, 교사 업무·동의서 저장의 전역 잠금

### 배포 내용

- 코드: 커밋 `bb469fe` "feat: signup v2 stage 3A request list and 100-student bulk approval, stage 3B approval results and recovery".
  - `219841b` 대비 30개 파일이 바뀌었습니다(새 파일 8, 바꾼 파일 22).
  - 메시지 본문까지 건너뛰기 표시가 없습니다.
  - 커밋 전 비밀·키·이메일 검사는 깨끗했습니다.
- 커밋 전 검증(로컬):
  - 단위 1285/1285, Rules 65/65, DEV 체험 59/59, Emulator 통합 262/262, 운영 빌드 검사 1/1, 서식, 빌드
  - 실제 앱 화면 HTML 19곳 같음
  - 완료 백업 `mind-color-signup-v2-stage3b-completed-20261223-215418-575-KST-1d1a16`(572개, `--verify` 통과)
- Rules·인덱스: 바뀐 것이 없어 배포하지 않았습니다(`01a07e53…6756` 그대로). 새 서버 전용 모음 `approvalJobs`·`approvalRuns`는 기본 거부로 막힙니다.
- 환경변수: 바꾸지 않았습니다.
- Netlify: `6b2bccdb9e4aeb4c50665299`(커밋 `bb469fe`). 만들어진 시각 22:30:03, 게시 22:30:56, 오류 없음.

### 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-D45eozTW.js`.
- 번들에 새 문구가 들어 있습니다: "이 페이지 모두 선택", "남은 처리 다시 하기", "지난 한꺼번에 승인이 다 끝나지 않았어요", "처리할 것이 남은 것만", "다른 메뉴에서 이미 승인됐어요".
- `class-requests`·`staff-admin`·`admin-users`: 출처 없음 403, 같은 출처·토큰 없음 401 그대로.
- Chrome 360·1440px, `/`와 `/?demo=student`:
  - 로그인 화면만 보이고 체험 안내가 없습니다.
  - 메뉴 0, 페이지·콘솔 오류 0, 가로 넘침 0, localStorage 0.

### 확인하지 않은 것

- 로그인한 화면: 관리자 신청 목록의 탭·검색·쪽 나누기, 일괄 승인, 처리 결과와 "남은 처리 다시 하기", "결과 확인하기", 이어 하기 안내. 사용자 로그인 확인이 필요합니다.
- 실제 학생의 가입·승인과 Netlify 속도 제한·함수 시간 제한에서의 일괄 승인. 운영 데이터는 읽지도 바꾸지도 않았습니다.

### 안내

- 관리자: 배포 전에 열어 둔 관리자 탭은 새로고침합니다.
  - 예전 탭의 승인도 서버에서 그대로 처리되고 결과가 기록됩니다.
  - 다만 예전 탭에는 새 목록·다시 하기 화면이 없습니다.
- 일괄 승인은 60초에 40회 이하로 보내므로 100명이면 약 5분 걸립니다.

### 되돌리기

Netlify `6b2ba55e645d786e0b76246b`(바로 전 게시 배포, 2단계·감정 카드 12개, 교사 업무 스위치 켜짐)를 다시 게시합니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.

- Rules는 그대로 둡니다.
- 새로 생긴 `approvalJobs`·`approvalRuns` 문서와 신청 문서의 `jobState`는 옛 코드가 읽지 않으므로 남아 있어도 됩니다.

## 가입·승인 개편 v2 3C (2026-12-24 아침)

사용자 승인(2026-12-24): "푸시+점검+기록 커밋". 내용은 `docs/SIGNUP_V2_STAGE3C_20261223.md`에 있습니다(승인된 계정의 정보 고치기, 학생 학급 이동, 승인 취소, 재신청과 다시 승인, 학생 알림).

### 배포 내용

- 코드: 커밋 `18b9a9d` "feat: signup v2 stage 3C - edit approved accounts, move students, cancel approval, reapply and notices".
  - `7c65cc6` 대비 23개 파일이 바뀌었습니다(새 파일 4, 바꾼 파일 19).
  - 메시지 본문까지 건너뛰기 표시가 없습니다.
  - 커밋 전 비밀·키·이메일 검사는 깨끗했습니다(가상 `@example.test` 주소만).
- 커밋 전 검증(로컬):
  - 단위 1321/1321, Rules 65/65, DEV 체험 59/59, Emulator 통합 267/267(새 3C 통합 5개 포함), 운영 빌드 검사 1/1, 서식, 빌드
  - 실제 앱 화면 HTML 19곳 같음
  - 그 뒤 바뀐 파일은 문서 2개(`docs/HUMAN_REVIEW_20261219.md`, `docs/WORK_STATUS.json`)뿐임을 완료 백업의 해시와 대조했습니다. 푸시 직전 서식과 단위 1321/1321을 다시 통과했습니다.
  - 완료 백업 `mind-color-signup-v2-stage3c-review-record-completed-20261224-081636-360-KST-dbd5c9`(576개, `--verify` 통과)
- Rules·인덱스: 바뀐 것이 없어 배포하지 않았습니다(`01a07e53…6756` 그대로). 새 서버 전용 모음 `accountChanges`·`accountChangeHeads`·`accountNotices`·`reapplyAccounts`는 기본 거부로 막힙니다.
- 환경변수: 바꾸지 않았습니다. 계정 관리 스위치(`ACCOUNT_MANAGEMENT_ENABLED`, `VITE_ACCOUNT_MANAGEMENT_ENABLED`)는 미등록 그대로라, 운영에서 승인 취소와 다시 승인은 `ACCOUNT_MANAGEMENT_OFF`입니다. 정보 고치기와 학생 학급 이동은 학급 관리 스위치만으로 됩니다.
- Netlify: `6b2c57fe1f58a31176502c3f`(커밋 `18b9a9d`). 만들어진 시각 08:23:42, 게시 08:24:31, 오류 없음.

### 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-CPa6jA2B.js`.
- 번들에 새 문구가 들어 있습니다: "정보 고치기", "바뀌는 점 보기", "승인 취소 확정", "관리 작업 미완료", "이어서 하기", "알려 드려요", "확인했어요", "정보를 고쳤어요.".
- 번들에 "demo=student" 글자는 있습니다. 로그인 화면의 체험 링크가 실행 중 조건(`demoAvailable`)으로만 숨겨지기 때문이며, 이번에 바뀐 파일이 아닙니다. 아래 화면 확인에서 체험 안내는 보이지 않았습니다.
- `class-requests`·`account-management`·`admin-users`·`class-management`·`staff-admin`·`student-start`: 출처 없음 403, 같은 출처·토큰 없음 401 그대로.
- Chrome 360·1440px, `/`와 `/?demo=student`:
  - 로그인 화면만 보이고 체험 안내가 없습니다.
  - 메뉴 0, 페이지·콘솔 오류 0, 가로 넘침 0, localStorage 0.

### 확인하지 않은 것

- 로그인한 화면: 승인됨 탭의 "정보 고치기", 학생 학급 이동, "이어서 하기", 학생 알림. 사용자 로그인 확인이 필요합니다.
- 운영의 승인 취소·다시 승인: 계정 관리 스위치가 없어 쓸 수 없습니다. 켜려면 사용자가 Netlify에 두 변수를 등록하고 새 배포를 합니다(매번 승인 대상).
- 실제 학생 계정의 학급 이동과 공유 닫기. 운영 데이터는 읽지도 바꾸지도 않았습니다.

### 안내

- 관리자: 배포 전에 열어 둔 관리자 탭은 새로고침합니다. 예전 탭에는 "정보 고치기" 버튼이 없습니다.
- 학생: 따로 할 일이 없습니다. 알림은 관리자가 학급을 옮기거나 승인을 취소한 뒤 다음 로그인 때 한 번 보입니다.

### 되돌리기

Netlify `6b2bccdb9e4aeb4c50665299`(바로 전 게시 배포, 3A·3B, 교사 업무 스위치 켜짐)를 다시 게시합니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.

- Rules는 그대로 둡니다.
- 새로 생긴 `accountChanges`·`accountChangeHeads`·`accountNotices`·`reapplyAccounts` 문서와 `users/{uid}.noticePending`은 옛 코드가 읽지 않으므로 남아 있어도 됩니다. 다만 옛 코드에서는 승인 취소된 계정이 재신청할 수 없습니다.

## 가입·승인 개편 v2 4단계 (2026-12-24 저녁)

사용자 승인(2026-12-24): "진행해". 내용은 `docs/SIGNUP_V2_STAGE4_20261224.md`에 있습니다(승인된 교사의 수업 학급 더하기·빼기 신청, 관리자 미리보기와 한 트랜잭션 승인).

### 배포 내용

- 코드: 커밋 `ff224a5` "feat: signup v2 stage 4 - teachers ask to add or remove teaching classes".
  - `a606c83` 대비 22개 파일이 바뀌었습니다(새 파일 4, 바꾼 파일 18).
  - 메시지 본문까지 건너뛰기 표시가 없습니다.
  - 커밋 전 비밀·키·이메일 검사는 깨끗했습니다(가상 `@example.test` 주소만).
- 커밋 전 검증(로컬):
  - 단위 1350/1350, 서식, DEV 체험 59/59, Rules 65/65, Emulator 통합 271/272, 운영 빌드 검사 1/1, 빌드
  - Emulator 실패 1개는 학생 명렬 키보드 테스트(이번에 바꾸지 않은 화면)이며 단독 재실행 6/6·6/6 통과, 원인 미확정. 새 4단계 테스트 5개는 모두 통과
  - 실제 앱 화면 HTML 19곳 같음
  - 완료 백업 `mind-color-signup-v2-stage4-completed-20261224-164334-324-KST-0f9b2f`(580개, `--verify` 통과)와 해시를 대조해 그 뒤 바뀐 파일이 없음을 확인했습니다.
- Rules·인덱스: 바뀐 것이 없어 배포하지 않았습니다(`01a07e53…6756` 그대로). 새 모음도 없습니다.
- 환경변수: 바꾸지 않았습니다. 교과 학급 변경 신청은 이미 켜진 교사 업무 스위치로 동작합니다.
- Netlify: `6b2ce8bf3ea1080cff82fd89`(커밋 `ff224a5`). 만들어진 시각 18:41:19, 게시 18:42:08, 오류 없음.

### 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-D5kTKwyC.js`.
- 번들에 새 문구가 들어 있습니다: "내 수업 학급", "바뀌는 점 보기", "변경 신청 보내기", "다른 과목에 남아요", "교과 조회가 끝나는 학급", "바뀐 업무를 보고 확인했어요", "교과 학급 변경", "이 교사의 교과 학급 변경 신청이 열려 있어요".
- `class-requests`·`account-management`·`admin-users`·`class-management`·`staff-admin`·`student-start`: 출처 없음 403, 같은 출처·토큰 없음 401 그대로.
- Chrome 360·1440px, `/`와 `/?demo=student`:
  - 로그인 화면만 보이고 체험 안내가 없습니다.
  - 메뉴 0, 페이지·콘솔 오류 0, 가로 넘침 0, localStorage 0.

### 확인하지 않은 것

- 로그인한 화면: 교사의 "내 수업 학급" 카드와 신청, 관리자의 교과 학급 변경 미리보기·승인, 교사 업무 메뉴의 열린 신청 안내. 사용자 로그인 확인이 필요합니다.
- 실제 교사 계정의 교과 업무 변경. 운영 데이터는 읽지도 바꾸지도 않았습니다.

### 안내

- 관리자·교사: 배포 전에 열어 둔 탭은 새로고침합니다. 예전 탭에는 "내 수업 학급" 카드가 없습니다.

### 되돌리기

Netlify `6b2c57fe1f58a31176502c3f`(바로 전 게시 배포, 3C)를 다시 게시합니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.

- Rules는 그대로 둡니다.
- 이미 승인된 교과 학급 변경은 `staffAssignments`에 남으며 옛 코드도 같은 모양을 읽습니다.
- 열린 `subject-update` 신청은 옛 코드가 처리하지 못하므로 되돌리기 전에 반려합니다.

## 파일 선택 다시 그리기 수정 (2026-12-24 밤)

사용자 승인(2026-12-24): "응 끝내자"(마무리 수정 푸시·공개 점검·기록 커밋). 내용은 `docs/SIGNUP_V2_STAGE4_20261224.md` 5절 끝과 `docs/WORK_STATUS.json` `filePickRedraw_20261224`에 있습니다(파일 선택 창이 열린 사이 화면이 다시 그려지면 고른 파일이 버려지던 문제).

### 배포 내용

- 코드: 커밋 `f246897` "fix: keep a file chosen while the page redraws". `c3242e3` 대비 7개 파일(새 파일 2: `src/file-picks.js`, `tests/file-picks.test.js`). 메시지 본문까지 건너뛰기 표시가 없습니다.
- 커밋 전 검증(로컬): 단위 1354/1354, 서식, 명렬 화면 7/7, DEV 체험 59/59, Rules 65/65, Emulator 통합 272/273, 운영 빌드 검사 1/1, 빌드, 실제 앱 화면 HTML 19곳 같음.
  - Emulator 실패 1개는 `class-requests.spec.js` "열린 계정 메뉴" 테스트입니다. 접힌 메뉴 머리에 Enter를 누르는 순간 다른 목록의 늦은 응답으로 화면이 다시 그려진 타이밍 실패로 보며, 이번 수정(파일 입력칸만 다룸)과 무관하다고 판단했습니다. 단독 재실행은 6번 중 4번 모두 통과, 2번은 같은 종류로 1개씩 실패했고, 수정 전 코드로는 2번 모두 통과했습니다. 고치지 않고 남겼습니다.
  - 완료 백업 `mind-color-file-pick-redraw-completed-20261224-212340-428-KST-f73230`(582개, 검증 통과)과 해시를 대조해 그 뒤 바뀐 파일이 없음을 확인했습니다.
- Rules·인덱스·환경변수: 바꾸지 않았습니다.
- Netlify: `6b2d2e71e3535438fa1f4e92`(커밋 `f246897`). 만들어진 시각 23:38:41, 게시 23:39:30, 오류 없음.

### 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-BFbUBhc9.js`에 새 코드(`file-pick-forward`)와 4단계 문구가 그대로 있습니다.
- `class-requests`·`account-management`·`admin-users`·`class-management`·`staff-admin`·`student-start`: 출처 없음 403, 같은 출처·토큰 없음 401 그대로.
- Chrome 360·1440px, `/`와 `/?demo=student`: 로그인 화면만, 체험 안내 없음, 메뉴 0, 페이지·콘솔 오류 0, 가로 넘침 0, localStorage 0.

### 확인하지 않은 것

- 로그인한 화면에서 파일 고르기(명렬 업로드, 학습지 원본, 학생 사진)와 실제 휴대폰 카메라. 브라우저 동작을 흉내 낸 테스트만 했습니다.

### 되돌리기

Netlify `6b2ce8bf3ea1080cff82fd89`(바로 전 게시 배포, 4단계)를 다시 게시합니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.
