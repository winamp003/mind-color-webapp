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

## 다음

- 교사 업무 기능 켜기: 사용자가 Netlify에 `STAFF_DUTIES_ENABLED`(Functions)·`VITE_STAFF_DUTIES_ENABLED`(Builds)를 등록하고 새 배포(`docs/GUIDE_ADMIN.md` 11절).
- 로그인 확인(사용자, 쓰기는 승인 필요).
