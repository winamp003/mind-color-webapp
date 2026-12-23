# 첫 로그인 정보, 쉬운 승인, 교사 업무 네 가지 (2026-12-20, 로컬)

요구사항: [ROADMAP_7_10_20261219.md](ROADMAP_7_10_20261219.md) "추가 기능 4", "추가 기능 5", 결정 D1–D5.
2026-12-22 보완: 업무별 열람 기간 제한(6절 "열람 기간"), 학생 안내 문구(11절 "학생 안내 문구"), 바뀐 버튼 이름과 상담·감정 학습지 연결을 반영했습니다.
운영 반영, 커밋, 실제 계정 변경은 하지 않았습니다. 모든 결과는 로컬 코드와 단위 테스트 기준입니다.

## 1. 한눈에 보기

| 무엇 | 누가 | 어디서 |
| --- | --- | --- |
| 첫 로그인 정보 적기 | 승인 전 사용자 | 로그인 뒤 "처음 오셨네요" 양식 |
| 확인하고 승인, 한꺼번에 승인 | 관리자 | 관리자 "오늘 할 일" 화면의 가입·학급 신청 관리 |
| 교사 업무 배정(담임·교과·상담·임시 관리자) | 관리자 | 관리자 메뉴 "교사 업무" |
| 종이 동의서 등록 | 관리자 | 관리자 메뉴 "동의서" |
| 관리 이력(변경·열람 기록) | 관리자 | 관리자 메뉴 "관리 이력" |
| 우리 반 기록 | 담임 | 교사 메뉴 "우리 반 기록" |
| 수업 학급 분위기 | 교과담임 | 교사 메뉴 "수업 분위기" |
| 기간 안내와 학생 기록 둘러보기 | 임시 관리자(기간 중) | 교사 메뉴 "기록 둘러보기" |

교사 메뉴에는 지금 맡은 업무의 메뉴만 나옵니다. 역할은 계속 Custom Claims(student, teacher, admin)이고, 업무는 서버가 쓰는 배정 기록입니다. 업무 기록만으로는 아무 권한도 생기지 않으며, 읽을 때마다 서버가 다시 확인합니다.

## 2. 첫 로그인 정보 (추가 기능 4)

학생
- 입학년도(선택 목록), 학번 다섯 자리, 이름을 적습니다.
- 학번을 적는 동안 바로 아래에 "2학년 3반 12번"처럼 읽은 결과를 보여 줍니다. 화면 낭독기는 aria-live로 읽습니다.
- 입학년도로 계산한 학년과 학번의 학년이 다르면 경고만 보여 주고 신청은 막지 않습니다(유급·편입 등).

교사
- 학급담임이면 학년·반을 고릅니다.
- 교과담임이면 과목 이름을 적고, 학년을 고른 뒤 1~15반 체크 상자에서 수업하는 학급을 고릅니다. 여러 학년을 섞어 고를 수 있고, 고른 학급이 요약으로 보입니다.
- 둘 다, 하나만, 둘 다 아님(나중에 관리자가 배정) 모두 됩니다.

저장과 권한
- 적은 정보는 서버 전용 신청 기록 `classRequests/{id}.profile`에만 들어갑니다. 권한의 근거가 아닙니다. 승인은 관리자가 미리보기를 확인한 뒤에만 합니다.
- 실명을 받습니다. 실명은 관리자 화면과 서버 전용 명단에만 쓰고, 로그·AI 요청·관측에는 넣지 않습니다.
- 양식은 `<form>`이 아니어서 Enter로 페이지가 다시 열리지 않습니다. 잘못된 칸이 있으면 그 칸으로 포커스를 옮기고 양식 아래에 안내를 보여 줍니다(칸과 안내를 aria-describedby로 이어 화면 낭독기가 함께 읽음). 한글 입력 중에는 다시 그리지 않습니다(조합이 끝난 뒤 반영).
- 서버(`src/school-roster.js`의 `requestProfile`, `server/class-requests-core.mjs`)가 같은 규칙으로 다시 검사합니다. 이름은 글자·공백·`·.'-`만, 20자까지입니다. 학번은 다섯 자리(학년 1~3, 반 두 자리, 번호 두 자리)이고 반·번호는 1 이상입니다. 화면의 반 선택은 1~15반입니다.
- AGENTS.md §5의 "학생 시작 요청은 UID·이메일·역할·학급·반·번호를 클라이언트에서 받지 않습니다"는 `startStudent`에 대한 규칙이며 그대로입니다. 첫 로그인 정보는 그와 별개인 신청 자료이고, 관리자가 확인하기 전에는 아무것도 바꾸지 않습니다.

## 3. 쉬운 승인 (추가 기능 4)

- 신청 목록의 각 줄에 적은 정보, 추천 학급(고1·2·3 ↔ 학년 10·11·12와 반이 맞는 운영 중 학급), 종이 동의서 상태가 보입니다.
- 버튼은 "확인하고 승인" 하나입니다. 누르면 기존 미리보기가 열리고 "승인 확정"을 누르면 끝납니다. 학생 한 명당 두 번 누르면 됩니다.
- 처리 사유를 비워 두면 "입력한 학교 정보 확인"으로 보냅니다(정보를 적은 신청만). 예전 방식 신청은 지금처럼 사유가 필요합니다.
- "입력 내용 고치기"로 이름·학번·입학년도·과목 이름을 고칠 수 있고, 학급 선택 상자에서 추천과 다른 학급을 고를 수 있습니다. 고친 값은 서버와 같은 검사를 통과해야 보냅니다.
- 고친 값, 고른 학급, 교과 학급은 서버 검토 해시에 함께 묶입니다. 미리보기 뒤 값이 바뀌면 다시 미리보기를 해야 합니다.
- 한꺼번에 승인: 학생 신청에 "한꺼번에 승인에 넣기"를 표시하거나 "학생 신청 모두 선택"(최대 25명, 다시 누르면 "선택 해제")을 누릅니다. "선택한 N명 한꺼번에 확인"을 누르면 서버가 한 명씩 검토 해시를 만들고("한꺼번에 승인 미리보기"), 승인할 수 없는 신청은 이유를 보여 줍니다. "N명 승인 확정"을 누르면 한 명씩 차례로 승인합니다. 이미 처리된 신청 같은 업무 거절은 건너뛰고, 결과를 알 수 없는 오류(5xx·통신)가 나면 나머지를 멈춥니다. 교사 신청은 한꺼번에 승인하지 않습니다.
- 같은 반 학생 여럿 (2026-12-22 수정): 검토 해시에는 학급 버전이 묶이는데, 앞 학생을 승인하면 그 반 배정으로 학급 버전이 올라가 다음 학생의 미리보기 해시가 `409 STALE_REQUEST`로 거부됐습니다(첫 학생만 승인되고 "1명은 승인하지 못했어요"). 이제 브라우저가 학생마다 승인 직전에 그 학생만 다시 미리보기(`bulk-preview` 한 명)를 받아 새 해시로 승인합니다. 관리자가 본 내용(학급 이름·학년·반, 이름·학번, 역할)이 미리보기 때와 같을 때만 새 해시를 쓰고, 달라졌으면 그 자리에서 멈추고 "미리보기 뒤에 학생 정보나 배정할 학급이 바뀐 신청이 있어 남은 신청은 처리하지 않았어요. 다시 미리보기를 해 주세요."를 보여 줍니다. 다시 미리보기에서 업무 거절(취소된 신청 등)이 오면 그 학생만 건너뛰고, 알 수 없는 오류면 멈춥니다. 서버의 해시 검사는 그대로라서, 한 명씩 승인할 때 오래된 해시는 지금도 거부됩니다(`tests/bulk-approval.test.js`).
- 승인 뒤 후속 처리를 서버가 이어서 합니다. 이름·학번 저장(`schoolRoster/{uid}`), 학급 배정(기존 학급 관리 미리보기·적용), 수업 학급 등록(`staffAssignments/{uid}.subjects`)입니다. 후속 처리가 실패해도 역할 부여는 되돌리지 않고, 실패한 단계와 할 일을 안내합니다.

## 4. 교사 업무 네 가지 (추가 기능 5)

| 업무 | 저장 | 읽을 수 있는 것 |
| --- | --- | --- |
| 담임 | 기존 학급 교사 membership(학급 관리 서버로만 변경) | 자기 반의 활성 학생 중 종이 동의서에 "담임 열람"이 있는 학생의 모든 기록(비공개 포함)과 마음 돌아보기 |
| 교과담임 | `staffAssignments/{uid}.subjects` (과목 최대 5개, 과목마다 학급 최대 30개) | 수업 학급 중 "교과담임 감정 열람"이 있는 학생이 직접 고른 감정만(학급 비율, 학생별 감정) |
| 상담 | `staffAssignments/{uid}.counselor` | 기록은 읽지 않음. 8단계 도움 요청에서 상담 경로로 온 요청을 받음([HELP_REQUESTS_20261220.md](HELP_REQUESTS_20261220.md)) |
| 임시 관리자 | `staffAssignments/{uid}.tempAdmin {startsOn, endsOn}`, 목록 `staffIndex/tempAdmins` | 기간 중에만, 모든 운영 학급의 모든 활성 학생의 이번 학년도 기록(비공개 포함)과 마음 돌아보기(D5, 2026-12-20: 종이 동의 항목 없음, `TEMP_ADMIN_SEES_ALL_STUDENTS=true`) |

- 교과담임 배정은 기존 교사 membership을 만들지 않습니다. 그래서 기존 교사 화면(공유 사본 읽기, Rules의 `tm()`)으로는 아무것도 읽을 수 없습니다.
- 임시 관리자는 최대 인원을 넘을 수 없습니다(예정 포함). 기본 6명이고 서버 변수 `TEMP_ADMIN_MAX`(1~20)로 바꿉니다. 기간은 1년 안이며 끝나는 날은 오늘 이후여야 합니다.
- 한 교사가 여러 업무를 함께 맡을 수 있습니다(예: 2-1 담임 + 2학년 1~6반 수학).
- 업무 변경은 학급 관리와 같은 방식입니다. 미리보기 → 검토 해시 → 확정 → 요청 ID로 한 번만 적용, 계정 변경과 같은 전역 잠금, 최신 관리자 토큰. 자기 자신의 업무는 바꿀 수 없습니다. 담임 배정·변경·해제는 기존 학급 관리 서버를 그대로 거치므로 consentEpoch 규칙도 그대로입니다.
- 학급 삭제는 교과담임 배정에 그 학급이 남아 있으면 막힙니다(`server/class-management-firebase.mjs`).

## 5. 종이 동의서 등록

항목(`src/school-roster.js`의 `PAPER_ITEMS`)

| 키 | 화면 이름 | 쓰는 곳 |
| --- | --- | --- |
| homeroomRead | 담임 열람 | 우리 반 기록 |
| subjectEmotion | 교과담임 감정 열람 | 수업 학급 분위기 |
| aiEvaluation | AI 평가 활용 | 추가 기능 3 우수작 AI 추천(`docs/EXCELLENCE_SELECTION_20261220.md`) |
| emotionWorksheet | 감정 학습지 활용 | 그룹·학급 감정 학습지([GROUP_CLASS_WORKSHEETS_20261220.md](GROUP_CLASS_WORKSHEETS_20261220.md)) |

- 예전에 있던 "우수작 심사 열람"(`excellenceReview`)은 사용자 결정 D5(2026-12-20, 임시 관리자는 기간 중 모든 학생을 봄)로 뺐습니다. 이미 저장된 값이나 다시 보낸 값은 받아서 버리고 어디에도 쓰지 않습니다(`RETIRED_PAPER_KEYS`).
- 학급을 고르면 학생 × 항목 체크 표가 나옵니다. 열 "모두", 줄 "모두" 버튼으로 한 번에 표시할 수 있습니다. 받은 날을 고르고 "표시한 N명 저장"을 누릅니다. 아직 승인 전인 학생도 "승인 대기 학생" 묶음에서 미리 등록할 수 있습니다.
- 이번 학년도(3월~다음 해 2월, 한국 시간)에 받은 동의서만 유효합니다. 지난 학년도 기록은 "지난 학년도"로 보이고 열람 근거가 되지 않습니다.
- 올해 처음 받은 동의서는 모두 "아니요"여도 저장합니다(받았다는 기록). 40명씩 나눠 보냅니다.
- 저장: `paperConsents/{uid} {schoolYear, receivedOn, items}`. 변경은 `staffChanges`에 남습니다.

## 6. 열람 서버와 기록 (`staff-access`)

- 진입점: `netlify/functions/staff-access.mjs`, `api/staff-access.mjs` → `server/staff-access-core.mjs` / `server/staff-access-firebase.mjs`.
- 매 요청 확인 순서: 같은 출처 POST·JSON·크기 제한 → 입력 형식(계정 조회 전에) → `verifyIdToken(token,true)` → 최신 Auth의 teacher 역할·accessVersion·계정 상태 → 업무 확인(담임은 활성 교사 membership과 enrollment mirror, 교과는 배정 학급과 운영 중 학급, 임시 관리자는 기간) → 학생의 활성 enrollment → 이번 학년도 종이 동의서 항목.
- 답을 보내기 전에 열람 기록 `staffAccessLogs`를 먼저 씁니다. 기록에는 누가, 언제, 어떤 업무로, 어느 학급·학생을, 몇 건 봤는지만 들어갑니다. 기록 내용, 감정, 이름은 넣지 않습니다.
- 담임·임시 관리자의 학생 보기는 한 달 단위(최대 100건)이고, 아래 "열람 기간" 안의 달만 열 수 있습니다. 7단계 "마음 돌아보기"(`studentReflections/{uid}/periods/{week_YYYY-MM-DD | month_YYYY-MM}`) 중 그 달의 월 기록과 그 달에 걸친 주 기록을 같은 확인을 거쳐 함께 돌려줍니다. 열람 건수에 포함되고 내용은 기록하지 않습니다.
- 저장된 기록의 빈칸 표시(`src/domain.js`의 생략 표시)는 서버에서 풀어서 보냅니다. 생략된 감정은 세지 않습니다.
- 교과담임 답에는 날짜와 학생이 고른 감정 낱말만 들어갑니다. 글, 제목, 사진, 색, AI 대화, 마음 정리는 서버에서 읽지도 않습니다(`select('date','emotions')`).
### 열람 기간 (2026-12-22)

예전에는 고른 달만 보고 기록을 골라서, 학생이 이 반에 오기 전이나 지난 학년도에 쓴 비공개 기록도 열 수 있었습니다. 지금은 서버가 학생마다 열람 기간을 정하고(`readWindow`, `src/school-roster.js`) 그 밖의 것은 보내지 않습니다.

| 업무 | 열람 기간 |
| --- | --- |
| 담임(학생 보기, 우리 반 한눈에, 30일 기록 수, 소통 대상) | 이번 학년도(한국 시간 3월 1일~다음 해 2월 말) 중, 학생이 이 반에 들어간 뒤 |
| 교과담임(수업 학급 분위기) | 이번 학년도 중, 학생이 그 학급에 들어간 뒤 |
| 임시 관리자(기록 둘러보기) | 이번 학년도. 임명 기간 중에만 열 수 있음(학급과 관계없이 모든 학생, D5) |

- "들어간 뒤"의 기준은 학급 구성원 문서와 학생 소속 문서의 `updatedAt` 중 늦은 시각입니다. 학급 관리 서버가 학생을 그 반에 넣을 때 씁니다(자동 공유도 같은 값을 `memberSince`로 씁니다). 이 값이 없는 예전 자료는 학년도 첫날을 씁니다. 나중 값은 기간을 좁히기만 하고 넓히지 않습니다. 미래 시각이면 오늘부터로 봅니다.
- 기록: 날짜가 기간 안이고, 만든 시각(`createdAt`)이 들어간 시각 이후여야 합니다. 그래서 들어간 날 아침에 예전 반에서 쓴 기록도 빠집니다.
- 마음 돌아보기: 주·월 기간 전체가 이번 학년도 안이고, 기간 끝이 열람 시작 이후이고, 만든 시각이 들어간 시각 이후여야 합니다(학년도 경계에 걸친 주는 빠짐).
- 학생 보기에서 열람 기간 밖의 달을 요청하면 서버가 `403 MONTH_OUT_OF_RANGE`로 거부합니다. 같은 달 안에서도 기간 밖 기록은 다시 걸러 냅니다. 소통은 기간 밖 기록에 남길 수 없습니다(`404 RECORD_NOT_FOUND`, 기록이 있다는 사실도 알리지 않음).
- 화면: 서버가 학생 보기 답에 `allowed: {first, last}`(열 수 있는 첫 달과 마지막 달)를 함께 보내고, "이전 달"·"다음 달" 버튼은 그 밖으로 가지 않습니다. 버튼 아래에 "YYYY년 M월부터 볼 수 있어요. 이번 학년도에, 이 학급에 들어온 뒤 쓴 기록만 보여요."(임시 관리자는 "이번 학년도 기록만 보여요.")를 보여 줍니다.
- 들어간 시각과 만든 시각은 서버 안에서만 쓰고 교사 화면에 보내지 않습니다. 교사 업무 동의서 화면(관리자)에도 보내지 않습니다.
- 30일 기록 수는 날짜 기준으로만 셉니다(같은 날 들어가기 전에 쓴 기록 1건이 숫자에 들어갈 수 있음, 내용은 열리지 않음).
- 이번 변경에 포함하지 않은 곳: 우수작 선정 집계(`server/excellence-core.mjs`)는 이미 이번 학기 범위만 읽습니다. 그룹·학급 감정 학습지(`server/learning-cohort-firebase.mjs`)의 기간은 그 작업 문서를 따릅니다.

- 감정에 점수·순위·위험 표시를 붙이지 않습니다. 원형 그래프는 감정 카드마다 고정 색(dataviz 범주 팔레트 1~6번, 인접 색 구분 검사 통과)을 쓰고, 학생이 직접 쓴 감정은 회색 "직접 쓴 감정" 한 조각으로 묶습니다. 색만으로 구분하지 않도록 범례에 이름·횟수·비율을 적고, 화면 낭독기용 설명을 붙였습니다.

## 7. 관리자 서버 (`staff-admin`)

- 진입점: `netlify/functions/staff-admin.mjs`, `api/staff-admin.mjs` → `server/staff-core.mjs` / `server/staff-firebase.mjs`.
- 동작: teachers, classes, duty-preview, duty-apply, consent-list, consent-save, history.
- 관리 이력 화면은 `staffChanges`(업무·동의서·승인·명단 변경)와 `staffAccessLogs`(열람)를 최근 50건까지 보여 줍니다. 학생 기록 내용은 없습니다.

## 8. 켜는 방법

| 변수 | 위치 | 뜻 |
| --- | --- | --- |
| `STAFF_DUTIES_ENABLED=true` | 서버(Netlify·Vercel·로컬) | 두 서버를 켭니다. 없으면 `STAFF_DUTIES_UNAVAILABLE` |
| `VITE_STAFF_DUTIES_ENABLED=true` | 브라우저 빌드 | 관리자·교사 메뉴를 보여 줍니다 |
| `TEMP_ADMIN_MAX` | 서버 | 임시 관리자 최대 인원(1~20, 기본 6) |

- demo Emulator 테스트 모드(`NODE_ENV=test`, `CHAT_ALLOW_EMULATORS=true`, `demo-` 프로젝트)와 브라우저의 Emulator 연결에서는 자동으로 켜집니다.
- 첫 로그인 정보와 쉬운 승인은 기존 학급 관리 설정(`CLASS_MANAGEMENT_ENABLED`, `VITE_CLASS_MANAGEMENT_ENABLED`)을 따릅니다.
- 운영에는 아무것도 등록하지 않았습니다. `.env*` 예시 파일도 건드리지 않았습니다.

## 9. Firestore Rules

- 이 작업에서는 `firestore.rules`를 고치지 않았습니다(같은 시기 다른 작업의 Rules 변경은 그 작업 문서 참고). 새 모음(`staffAssignments`, `staffIndex`, `staffChanges`, `staffAccessLogs`, `paperConsents`, `schoolRoster`)은 기본 거부로 브라우저에서 읽기·쓰기가 막히고, Admin SDK 서버만 씁니다.
- `privateRecords`와 `studentReflections`는 계속 본인만 접근합니다. 담임·임시 관리자는 위 서버를 통해서만 읽습니다.
- `tests/rules/firestore.test.js`에 비로그인·학생·교사·관리자 모두 새 모음을 읽기·쓰기·삭제·목록 조회할 수 없고, 교사·관리자가 `privateRecords`·`studentReflections`를 직접 읽을 수 없다는 테스트를 추가했습니다. **Emulator로 실행하지 않았습니다**(이번 작업에서 금지).

## 10. AGENTS.md에서 바뀌어야 하는 것 (D1·D3 결정의 결과)

바뀌는 것
- §4 "교사·운영자는 개인 원본을 읽지 못합니다" → 담임(자기 반, 담임 열람 동의)과 임시 관리자(기간 중, 모든 학생, D5)는 서버를 통해 비공개 원본과 마음 돌아보기를 읽습니다.
- §5 "기본은 비공개이며 공유와 제출 동의를 각각 명시적으로 받습니다" → 앱 안의 공유·제출 동의는 그대로지만, 종이 동의서가 별도의 열람 근거가 됩니다.
- §8 "비공개 원본은 읽지 않습니다" → 담임 업무 화면은 예외. 기존 교사 현황·학생 기록 화면은 그대로 공유·제출 사본만 씁니다.
- 교과담임은 앱 안의 동의 없이(종이 동의서로) 학생이 고른 감정을 봅니다.
- 담임·교과담임·임시 관리자의 열람은 이번 학년도로 한정되고, 담임·교과담임은 학생이 그 반에 들어간 뒤의 기록만 봅니다(6절 "열람 기간").

그대로인 것
- 역할은 Custom Claims만, 역할·소속 변경은 Admin SDK 서버만, Rules의 본인 전용 규칙, 로그에 내용 없음, 점수·순위 없음, 사진·색으로 감정 추론 없음, AI에 실명·식별정보 보내지 않음.

AGENTS.md와 WORK_STATUS.json은 이번 작업에서 고치지 않았습니다(금지 범위).

## 11. 화면 (UI)

- 휴대폰(≤760px): 메뉴가 6개 이상이면 하단 탭 글자를 줄여 7개까지 한 줄에 넣습니다. 동의서 표는 첫 열(학생 이름)을 고정하고 가로로 넘깁니다. 고정 요소를 새로 만들지 않아 하단 탭에 가리는 것이 없습니다.
- 761~1100px: 위 메뉴가 6개 이상이면 간격을 줄입니다.
- 모든 버튼·체크 상자·선택 상자는 키보드로 쓸 수 있습니다. 승인 신청과 관리자 업무 화면은 결과(미리보기의 확정 버튼, 오류, 완료 안내)를 방금 누른 곳 옆에 그리고 그곳으로 포커스와 화면을 옮깁니다(`focusRequestResult`, `focusStaffResult`).
- 학급이 하나뿐인 업무 화면은 선택 상자 대신 학급 이름을 글로 보여 줍니다.
- 교사 업무 화면의 키보드 포커스 (2026-12-22 수정): 다시 그릴 때 누른 버튼이 사라지거나 잠겨 포커스가 페이지 맨 처음으로 떨어졌습니다. 이제 컨트롤러가 갈 곳을 정하고 `focusDutyResult`(`src/staff-access.js`)가 옮깁니다. 포커스가 페이지로 떨어졌을 때만 옮기고(다른 곳으로 이미 옮긴 교사는 그대로), 잠긴 버튼은 건너뜁니다.
  - "기록 보기", "이전 달"·"다음 달" → 학생 기록 영역 `#duty-detail`
  - "학생 목록" → 같은 학생의 "기록 보기" 버튼
  - "소통 전하기" → 보내는 동안 글 상자, 보낸 뒤 그 기록의 "소통 남기기"(실패하면 글 상자 그대로). "닫기"와 내 소통 가리기도 그 기록의 "소통 남기기"로
  - "최근 7일"·"최근 30일" → 수업 분위기 영역 `#duty-mood`(`tabindex="-1"` 추가)
  - 학급 선택 바꾸기 → 그 페이지 영역 `#duty-homeroom`·`#duty-browse`·`#duty-mood`(`tabindex="-1"` 추가)
  - 우리 반 한눈에(기간 버튼)는 다른 작업의 화면이라 이번에 바꾸지 않았습니다.
### 학생 안내 문구 (2026-12-22, `src/privacy-text.js`)

교사 업무가 꺼져 있을 때(지금 운영)의 문구는 바꾸지 않았습니다. 켜져 있을 때만 바뀝니다.

| 문구 | 전 | 후 |
| --- | --- | --- |
| `STAFF_READ_NOTE`(안내·가이드·동의 시작·설정) | 학교 동의서에서 허락하면 담임 선생님은 공유하지 않은 기록과 마음 돌아보기도 볼 수 있어요. 우수작 심사 기간에는 심사를 맡은 선생님도 볼 수 있어요. | (앞 두 문장 그대로) + 두 경우 모두 이번 학년도 기록에 한하고, 담임 선생님은 내가 그 반에 들어간 날부터의 기록을 봐요. |
| `STAFF_READ_SHORT`(저장 안내, 마음 돌아보기 줄) | 학교 동의서에 따라 담임 선생님이, 우수작 심사 기간에는 심사를 맡은 선생님이 볼 수 있어요. | 학교 동의서에 따라 담임 선생님이, 우수작 심사 기간에는 심사를 맡은 선생님이 볼 수 있어요(이번 학년도만). |
| `STAFF_SUBJECT_NOTE`(새, D3) | 없음 | 수업 선생님은 학교 동의서에서 허락하면 내가 고른 감정만 볼 수 있어요. |
| `STAFF_WORKSHEET_NOTE`(새, D4) | 없음 | 학교 동의서에서 허락하면 내가 고른 감정이 학급·모둠 학습지의 말투를 정하는 데 쓰일 수 있어요. 이름은 AI에 보내지 않아요. |

- 새 두 문장은 자세한 안내가 들어가는 `guide`(개인정보 안내)와 `settingsNote`(동의 설정 화면)에만 붙였습니다. 위쪽 안내(`notice`)와 동의 시작 문구(`consentStart`)는 `STAFF_READ_NOTE`만 씁니다.

- CSS는 `src/theme.css` 끝의 `/* ===== roles-and-first-login ===== */` 한 블록에만 있습니다.
- DEV 체험: `?demo=admin`(교사 업무·동의서·관리 이력·쉬운 승인), `?demo=teacher`(우리 반 기록·수업 분위기·기록 둘러보기), `?demo=login`의 "처음 로그인(이용 신청) 화면 보기". 모두 메모리 전용 가상 서버(`src/demo-staff.js`)이며 실제 컨트롤러와 화면을 씁니다.

## 12. 파일

새 파일
- 공통: `src/school-roster.js`
- 서버: `server/staff-http.mjs`, `server/staff-core.mjs`, `server/staff-firebase.mjs`, `server/staff-access-core.mjs`, `server/staff-access-firebase.mjs`, `netlify/functions/staff-admin.mjs`, `netlify/functions/staff-access.mjs`, `api/staff-admin.mjs`, `api/staff-access.mjs`
- 브라우저: `src/staff-admin.js`, `src/staff-access.js`, `src/views/first-login.js`, `src/views/staff-admin.js`, `src/views/staff-duties.js`, `src/demo-staff.js`
- 테스트: `tests/school-roster.test.js`, `tests/staff-core.test.js`, `tests/staff-access-core.test.js`, `tests/class-requests-profile.test.js`, `tests/first-login-client.test.js`, `tests/staff-client.test.js`

고친 파일
- `server/class-requests-core.mjs`, `server/class-requests-firebase.mjs`, `server/class-management-firebase.mjs`
- `src/class-requests.js`, `src/views/class-requests.js`, `src/views/admin-overview.js`, `src/api.js`, `vite.config.js`, `src/login-preview.js`, `src/demo-activities-main.js`
- 공유 파일(작은 추가만): `src/app/routes.js`, `src/app/controllers.js`, `src/app/render.js`, `src/app/events.js`, `src/app/session.js`, `src/theme.css`
- 테스트: `tests/api-routing.test.js`, `tests/rules/firestore.test.js`

2026-12-22 열람 기간·안내 문구
- 고친 파일: `src/school-roster.js`(`readWindow`·`clampRange`·`recordInWindow`·`noteInWindow`·`windowMonths`), `server/staff-firebase.mjs`, `server/staff-access-core.mjs`, `server/staff-access-firebase.mjs`, `src/staff-access.js`, `src/views/staff-duties.js`, `src/demo-staff.js`
- 다른 작업 영역의 파일(지시에 따라 고침): `server/homeroom-comments-core.mjs`·`server/homeroom-comments-firebase.mjs`(요약 기간 제한, 기간 밖 기록에 소통 거부, 기록 읽기에 `date`·`createdAt` 추가), `tests/homeroom-comments.test.js`(가짜 기록 읽기가 `date`·`createdAt`도 돌려주게), `src/privacy-text.js`(11절 "학생 안내 문구")
- 같은 반 한꺼번에 승인·포커스 수정: `src/class-requests.js`(승인 직전 다시 미리보기), `src/staff-access.js`(`focusDutyResult`와 포커스 위치), `src/views/staff-duties.js`(페이지 영역 `tabindex="-1"`), `src/demo-staff.js`, 공유 파일 `src/app/controllers.js`(`onChange`에서 `focusDutyResult` 호출만 추가). 새 테스트 `tests/bulk-approval.test.js`(5개), `tests/duty-focus.test.js`(4개)
- 새 테스트: `tests/staff-read-window.test.js`(7개: 한국 시간 학년도 경계, 들어가기 전·같은 날 이전·지난 학년도 기록 제외, 기간 밖 달 거부, 소통 대상, 교과담임, 임시 관리자, 안내 문구 켜짐·꺼짐, 화면의 달 버튼)

## 13. 실행한 검증 (2026-12-20)

- `node --test` 새·관련 단위 테스트 12개 파일: 69/69 통과(school-roster 5, staff-core 7, staff-access-core 6, class-requests-profile 5, first-login-client 6, staff-client 8, 그리고 기존 class-requests-client·class-requests-core·api-routing·app-handler-inventory·app-modules·app-module-rules).
- `npm test` 전체: 946/946 통과. 바로 앞 실행에서는 다른 작업 영역의 `tests/worksheet-pptx.test.js` 하나가 실패(기대 6, 실제 4)했고, 다시 실행하자 통과했습니다. 동시에 진행 중인 학습지 작업의 수정 도중이었던 것으로 보입니다.
- Prettier: 고친 JS 파일 모두 통과. 긴 HTML 문자열은 `scripts/readability/split-long-templates.mjs`로 나눴고 `meaning-snapshot.mjs`로 전후 의미가 같음을 확인했습니다.
- 2026-12-22 열람 기간·안내 문구: `tests/staff-read-window.test.js` 7/7, `tests/homeroom-comments.test.js` 16/16, `tests/staff-client.test.js` 8/8, 관련 7개 파일 63/63 통과. `npm test` 전체 1068/1068 통과. 고친 JS 12개 Prettier 통과. Emulator·e2e·빌드는 실행하지 않았습니다.
- 2026-12-22 같은 반 한꺼번에 승인·포커스: `tests/bulk-approval.test.js` 5/5(같은 반 3명 모두 승인·배정, 한 명씩 승인할 때 오래된 해시 거부 유지, 학급이 바뀌면 멈춤, 취소된 신청만 건너뜀, 다시 미리보기 실패 시 멈춤), `tests/duty-focus.test.js` 4/4. `npm test` 전체 1077/1077 통과. 고친 JS Prettier 통과. e2e(`first-login-approval.spec.js` 3번, `staff-access.spec.js`)는 실행하지 않았습니다.
- 실행하지 않음(이번 작업에서 금지): `test:e2e`, `test:firebase`, `test:rules`, `test:production`, `npm run build`, DEV 체험 DOM 스냅샷, 실제 화면의 360·768·1440px 확인. 화면 폭과 키보드 확인은 CSS와 마크업 설계로만 했고 브라우저로 확인하지 않았습니다.

## 14. 통합 담당이 확인할 것

1. `tests/firebase-e2e/class-requests.spec.js`: 이용 신청 버튼이 이제 첫 로그인 양식 안에 있고, 이름·학번(교사는 "선생님이에요"와 이름)을 채워야 제출됩니다. 화면으로 제출하는 단계를 양식 채우기로 바꾸거나 API로 보내야 합니다. 승인 전 사용자는 화면을 열 때 신청 목록을 자동으로 불러옵니다.
2. Emulator에서는 교사 업무 메뉴가 자동으로 켜져 관리자 메뉴가 7개가 됩니다. 관리자 메뉴 개수나 순서를 확인하는 e2e가 있으면 바뀝니다.
3. 기준 파일: `app-handler-inventory`는 바뀌지 않음(테스트 통과). 리스너를 새로 등록하지 않았으므로 `listener-order`도 같아야 합니다. `app-dom-snapshot`(관리자·교사 메뉴, 승인 대기 화면)과 DEV 체험 DOM 스냅샷(로그인 미리보기 버튼, 관리자·교사 메뉴)은 바뀝니다.
4. `tests/rules`(Emulator) 실행, 새 e2e(첫 로그인 제출, 확인하고 승인, 한꺼번에 승인, 교사 업무 배정, 동의서, 업무별 열람과 열람 기록) 작성.
5. `playwright.firebase.config.js`에 필요하면 `STAFF_DUTIES_ENABLED`·`VITE_STAFF_DUTIES_ENABLED` 추가(지금은 Emulator 조건으로 켜짐).
6. Vite 로컬 브리지에 staff-admin·staff-access를 넣었습니다. `npm run build`의 비밀 검사와 번들에 서버 모듈이 들어가지 않는지 확인.
7. 7단계 학생 화면의 "나만 볼 수 있어요" 같은 안내 문구(다른 작업 영역)는 D1에 맞게 바꿔야 합니다.

## 15. 남은 일

- 추가 기능 3 우수작 선정 화면: 로컬 구현됨(`docs/EXCELLENCE_SELECTION_20261220.md`). e2e·Emulator·실제 AI 확인은 남음.
- 8단계 도움 요청과 상담 업무 연결: 로컬 구현됨([HELP_REQUESTS_20261220.md](HELP_REQUESTS_20261220.md)).
- 그룹·학급 감정 학습지에 교과담임 업무와 감정 학습지 활용 동의 연결: 로컬 구현됨([GROUP_CLASS_WORKSHEETS_20261220.md](GROUP_CLASS_WORKSHEETS_20261220.md)).
- 열람 기간 제한(2026-12-22)은 단위 테스트만 했습니다. Emulator·e2e로 실제 구성원 문서의 `updatedAt` 값과 함께 확인해야 합니다.
- 7단계 교사 대시보드·담임 소통에 담임 업무(비공개 기록 포함) 연결.

## 16. 사용자 확인이 필요한 것

1. ~~종이 동의서에 다섯째 항목 "우수작 심사 열람"을 넣을까요?~~ 결정됨(D5, 2026-12-20): 동의서 항목 없이 기간 중 모든 학생을 봅니다. 항목을 뺐습니다.
2. ~~승인할 때 종이 동의서 등록을 필수로 할까요?~~ 결정됨: 상태만 표시합니다(지금처럼 승인은 막지 않음).
3. 학생·보호자 안내 문구(D1·D5로 "기본 비공개" 원칙이 바뀜): 앱 안 문구는 11절 "학생 안내 문구"처럼 넣었습니다(교사 업무가 켜졌을 때만). 종이 동의서와 보호자 안내 문구는 사용자가 정합니다. 앱 문구는 "심사를 맡은 선생님도 볼 수 있어요"라고만 하므로, 동의서와 관계없이 모든 학생이 대상이라는 점(D5)을 종이 안내에 적을지 정해야 합니다.
4. ~~상담 업무가 실제로 할 일~~ 8단계 도움 요청의 상담 경로를 받습니다(HELP_REQUESTS 문서). 학교의 전달 범위·담당자 결정은 그 문서의 남은 확인 사항을 따릅니다.
