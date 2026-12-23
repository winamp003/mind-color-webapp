# 오늘의 마음색 시스템 개요 (2026-12-22)

이 문서는 10단계 최종 정리용입니다. 2026-12-22 작업 폴더의 코드와 `docs/` 기록을 기준으로 썼습니다. 기록에 없는 것은 "확인 필요"로 적었습니다.

## 1. 지금 상태

| 구분 | 내용 |
| --- | --- |
| 운영 주소 | https://mindcolorwebapp.netlify.app |
| 운영 코드 | `38dd5f3` (2026-12-12, Netlify 배포 `6b1c248dc88d32e17bbc7082`) |
| 운영 Firestore Rules | readback SHA-256 `88a25058…a323` (2026-12-09) |
| 1~10단계 | **운영에 하나도 없습니다.** 모두 로컬입니다. |
| 1~6단계 배포본 | 별도 worktree `C:/Dev/mind-color-deploy-1to6`(로컬 브랜치, 커밋 없음). Rules SHA-256 `756083c0…4149`. 배포는 따로 승인받습니다(사용자 결정 D8). |
| 작업 폴더 Rules | SHA-256 `01a07e53…6435` (7~10단계의 `homeroomComments`·`hiddenComments` 포함). `AGENTS.md` 1절에는 아직 `756083c0…`으로 적혀 있습니다. |
| 7~10단계 진행 | `docs/WORK_STATUS.json` `stage7to10Parallel`은 `in-progress`입니다. 10단계 통합 검증(e2e, Firebase, 빌드, 화면 스냅샷)은 아직 하지 않았습니다. |

## 2. 구조

```
브라우저 (Vite + Vanilla JS)
  ├─ Firebase Auth: 로그인, 역할(Custom Claims)
  ├─ Firestore: Rules가 허락한 본인 문서만 직접 읽기·쓰기
  └─ 서버 함수 호출 (ID 토큰 첨부)
        └─ Netlify Functions (얇은 진입점) → server/*-core.mjs → Admin SDK, OpenAI
```

### 2-1. 브라우저 모듈

| 위치 | 하는 일 |
| --- | --- |
| `src/main.js` | 시작 순서만(컨트롤러 → 리스너 → 첫 렌더 → Firebase → 온라인·오프라인) |
| `src/app/` | 상태(`state.js`의 `appState` 하나), 이벤트 순서(`events.js`), 렌더, 경로·메뉴, 세션 |
| `src/views/` | 화면 HTML. 사용자 입력은 `escapeHtml` |
| `src/firebase/` | 설정(`client.js`), 인증(`auth.js`), 데이터(`repository.js`) |
| `src/domain.js` | 순수 로직(정렬, 기록 모양) |
| `src/privacy-text.js` | 학생 개인정보 문구. 교사 업무 켜짐/꺼짐 두 벌 |
| `src/school-roster.js` | 종이 동의 항목, 학년도·학기 계산, 첫 로그인 정보 검사 |
| 기능 모듈 | `chat.js`, `research.js`, `student-history.js`, `feedback-notes.js`, `staff-access.js`, `excellence.js`, `help-request-policy.js`, `learning-worksheets.js`, `learning-cohorts.js` 등 |
| `src/entry.js` DEV 분기 | `?demo=…` 체험. 개발 빌드에서만, 메모리 전용 |

### 2-2. 서버 함수

모든 함수는 `verifyIdToken(token, true)`와 **최신 Auth 계정의 역할·계정 상태**를 확인합니다. 아래는 그 밖에 확인하는 것입니다.

| 함수 | 누가 | 더 확인하는 것 |
| --- | --- | --- |
| `student-start` | 학생 | 확인만 하고 쓰지 않음 |
| `chat` | 학생 | 대화 동의, 이용 한도, UID에 묶인 대화 상태(AES-GCM, 30분·8턴), 연구 참조(HMAC, UID, 10분), 응답 규칙(Q·R 번호) |
| `photo-analyze` | 학생 | 사진 동의, 이용 한도, 형식·크기, 설명 규칙(P 번호) |
| `research-search` | 학생 | 연구 동의, 이용 한도, 승인 문서만, 근거 검증, 같은 주제 5분 캐시 |
| `auto-sharing` | 학생 | 자동 공유 동의, 학급, 동의 버전(consentEpoch) |
| `record-delete` | 학생 본인 | 모든 학급의 공유·제출을 철회했는지 |
| `class-requests` | 미승인·학생·교사·관리자 | 신청은 서버 전용 기록. 승인은 관리자, 미리보기 검토 해시 |
| `admin-users` | 관리자 | UID별 원자 예약, 기존 claims 보존, 전후 해시, readback |
| `admin-directory` | 관리자 | 조회만 |
| `account-management` | 관리자 (스위치) | 자기 자신·마지막 관리자 보호, 역할과 상태 동시 변경 금지, 전역 잠금 |
| `class-management` | 관리자 (스위치) | 미리보기 → 해시 → 확인 → 적용, consentEpoch, 삭제 조건 |
| `staff-admin` | 관리자 (스위치) | 업무 배정, 종이 동의서, 관리 이력. 미리보기 → 확정, 자기 업무 변경 금지 |
| `staff-access` | 교사 (스위치) | accessVersion → 업무(담임 membership·교과 배정·임시 관리자 기간) → 학생 활성 재학 → 이번 학년도 종이 동의(임시 관리자는 제외). 응답 전에 열람 기록 |
| `help-requests` | 학생·교사 (스위치) | 같은 출처·JSON·크기, 역할별 동작, 담임·상담 업무, 하루 5건, 진입점 IP 1분 30회 |
| `excellence` | 교사(임시 관리자 기간), 관리자(결과 보기만) | 기간, 운영 학급, 활성 학생, AI는 `aiEvaluation` 동의만, 하루 요청 상한, 열람 기록 |
| `learning-worksheets` | 교사, 학생(배포본 열람) | 담당 권한, 감정 활용 동의(앱 동의 또는 종이 동의), 고정 내용 검증, 하루 예산, 생성 잠금 |
| `research-admin` | 관리자 | 권리 승인 확인, 승인 문서, `RESEARCH_UPLOADS_ENABLED` |

Vercel용 `api/*.mjs`도 같은 core를 씁니다. 운영 배포 대상은 Netlify입니다.

### 2-3. Firestore 모음

**브라우저가 Rules로 직접 쓰는 것**

| 모음 | 읽기 | 쓰기 |
| --- | --- | --- |
| `accountAccess/{uid}` | 본인 | 없음(서버) |
| `users/{uid}`, `enrollments` | 본인·관리자(목록은 관리자) | 없음(서버) |
| `studentConsents/{uid}`, `events` | 학생 본인 | 학생 본인(삭제 불가, 이력 수정 불가) |
| `privateRecords/{uid}/records` | 학생 본인 | 학생 본인 생성·수정. 삭제는 `record-delete` 서버 |
| `studentReflections/{uid}/periods` | 학생 본인 | 학생 본인(삭제 가능) |
| `homeroomComments/{uid}/items` | 학생 본인 | 없음(서버) |
| `classes/{cid}` | 구성원·관리자 | 없음(서버) |
| `classes/{cid}/members` | 본인·담당 교사·관리자 | 없음(서버) |
| `classes/{cid}/autoRecords` | 작성 학생(교사는 서버로만) | 작성 학생 |
| `classes/{cid}/sharedRecords` | 담당 교사(동의 확인)·작성 학생 | 작성 학생(원본과 같아야 함) |
| `classes/{cid}/activities/…/submissions` | 담당 교사(active만)·작성 학생 | 작성 학생 생성·취소. 삭제 불가 |
| `classes/{cid}/feedback`, `notes` | 담당 교사·대상 학생 | 담당 교사 생성만. 수정·삭제 불가 |
| `learningConsents`, `learningDeliveries` | 학생 본인 | 없음(서버) |

**서버만 쓰는 것** (Rules 기본 거부, 브라우저는 모든 역할이 읽기·쓰기 불가)

| 모음 | 내용 |
| --- | --- |
| `classRequests`, `classRequestLocks` | 가입·학급 신청, 첫 로그인 정보 |
| `roleApprovals`, `accountOperations`, `adminLocks` | 역할 승인 예약, 계정 변경, 전역 잠금 |
| `classOperations` | 학급 변경 이력 |
| `schoolRoster` | 이름·학번 |
| `staffAssignments`, `staffIndex` | 교사 업무, 임시 관리자 목록 |
| `staffChanges` | 업무·동의서·승인·명단·가리기·우수작 선정 변경 이력(내용 없음) |
| `staffAccessLogs` | 열람 기록(누가·언제·업무·학급·학생·건수, 내용 없음) |
| `paperConsents` | 종이 동의서 기록 |
| `hiddenComments` | 가린 소통 원문 보관 |
| `helpRequests`, `helpRequestIndex` | 도움 요청 |
| `excellenceSelections`, `excellenceUsage` | 우수작 선정, AI 하루 사용량 |
| `learningWorksheets`, `learningWorksheetAssets`, `learningWorksheetOperations`, `learningCohorts`, `learningAiLocks` | 학습지, 그룹·학급 구성, 생성 잠금 |
| `aiUsage` | 학생 AI 이용 횟수(UID를 HMAC으로 바꾼 ID) |
| `researchCatalog/papers` | 연구 자료 목록 |

7~10단계에서 새 복합 인덱스는 없습니다(같음 조건 쿼리만). 실제 Firestore에서는 확인하지 않았습니다.

## 3. 역할과 업무

- **역할**: Firebase Auth Custom Claims의 `role`(student, teacher, admin)만 권한 근거입니다. 역할은 Admin SDK 서버나 신뢰된 CLI만 바꿉니다. admin은 앱에서 줄 수 없습니다.
- **업무**(교사만): 역할은 그대로 두고 서버 기록으로 정합니다. 업무 기록만으로는 권한이 생기지 않고, 요청마다 서버가 다시 확인합니다.

| 업무 | 저장 | 읽을 수 있는 것 | 종이 동의 |
| --- | --- | --- | --- |
| 담임 | 학급 교사 membership | 자기 반 활성 학생의 모든 기록(비공개 포함), 마음 정리, 마음 돌아보기 (D1) | 담임 열람 |
| 교과 담임 | `staffAssignments.subjects` (과목 5개, 과목당 학급 30개) | 수업 학급 학생이 고른 감정만(비율, 학생별) (D3) | 교과담임 감정 열람 |
| 상담 | `staffAssignments.counselor` | 상담 앞으로 온 도움 요청 | 없음 |
| 임시 관리자 | `staffAssignments.tempAdmin {startsOn, endsOn}`, 기본 최대 6명, 1년 이내 | 기간 중 모든 운영 학급·모든 활성 학생의 기록(비공개 포함)과 마음 돌아보기, 우수작 선정 (D5) | **필요 없음** |

- 모든 교사는 담당 학급 학생이 공유·제출한 사본을 기존 화면에서 봅니다.
- 관리자는 학생 원본을 읽지 않습니다. 도움 요청 목록도 보지 않습니다.

## 4. 동의 모델

| | 앱 안 동의 | 학교 종이 동의서 |
| --- | --- | --- |
| 누가 | 학생 본인이 화면에서 선택 | 학교가 받고 관리자가 **동의서** 메뉴에 기록 |
| 저장 | `studentConsents/{uid}` + `events` | `paperConsents/{uid} {schoolYear, receivedOn, items}` |
| 기간 | 학년도(3월 1일 KST부터) | 학년도(3월~다음 해 2월 KST) |
| 항목 | 기본 기록 저장, 교사 공유, 자동 공유(마음색·감정·변화 통계), AI 대화, AI 사진, 연구 검색, 학습지 감정 활용 | 담임 열람, 교과담임 감정 열람, AI 평가 활용, 감정 학습지 활용 |
| 정하는 것 | 저장, 공유·제출, AI 전송 | 교사 업무 화면의 열람, 우수작 AI 전송, 그룹·학급 학습지 |
| 버전 | v1 "가상 계정 전용", 2027-03-01 00:00 KST까지 | 문구·보관 기간은 학교 결정 필요(B1) |

- 종이 동의 열람은 앱 안 공유 선택과 상관없습니다. 학생 화면에도 그렇게 안내합니다(교사 업무 켜짐 문구).
- 임시 관리자 열람은 어느 동의에도 묶이지 않습니다(D5). 학생·보호자 안내문에 꼭 넣어야 합니다.
- 승인할 때 종이 동의서는 상태만 보여 주고 막지 않습니다(D6). "동의한 학생만 참여"는 학교 절차로 지켜야 합니다.
- 자세한 기준은 [PRIVACY_CONSENT_GUIDE_20261222.md](PRIVACY_CONSENT_GUIDE_20261222.md)에 있습니다.

## 5. AI와 RAG 상태

모델은 `gpt-6-luna`, 모든 실제 연결은 Responses API `store:false`입니다. "실제 확인"은 승인받은 실제 OpenAI 호출을 로컬 서버 코드로 보낸 기록입니다. 운영 배포 검증이 아닙니다.

| 기능 | 상태 | 기록 |
| --- | --- | --- |
| AI 대화(자기표현 연결, 5단계) | **실제 확인** | 검증 3회(대화·사진 합계 26/27, 26/27, 28/28 통과), 사람 검토 5회. 마지막 검토 28개 모두 "맞음". 그 뒤 지침 보완(Q20 관련)은 실제 확인 안 함 |
| AI 사진 설명 | **실제 확인** | 검증마다 4회. 실제 스마트폰 카메라는 미검증 |
| 연구 근거 검색(감정 RAG) | **실제 확인** | 2026-12-19 6단계 실행(검색·연구 참고 대화·정리 19/19 통과) 중 검색 3회 |
| 연구 참고 대화(6단계) | **실제 확인** | 같은 실행에서 Q22 위반 0. 사람 검토에서 6/6 받아들여짐 |
| 오늘의 마음 정리 | **실제 확인** | 같은 실행의 정리 10회 + 지침 보완 뒤 정리만 10회 |
| 맞춤 학습지 생성 + 교사 기준 RAG(기존) | **운영에서 실제 확인** | 2026-12-09 운영, 가상 계정, 검색 1·생성 1, 승인·PDF·배포까지 |
| AI 도움 단계 1·3·4·5 | AI 없음 | 로컬 규칙 |
| AI 도움 단계 2·6 | **실제 확인 1회(로컬)** | 2026-12-22 5회 호출, 고정 내용 보존 5/5, 서버가 2건 보류. 문장 사람 검토는 안 함. 운영은 전용 스위치 `LEARNING_ASSIST_AI_ENABLED`가 꺼져 있어 부르지 않음(C36) |
| 그룹·학급 학습지 제안 | **모의만** | `LEARNING_COHORT_AI_ENABLED` 꺼짐 |
| 우수작 AI 추천 | **모의만** | `EXCELLENCE_AI_ENABLED` 꺼짐. 실제 호출 0회 |
| 도움 요청 | AI 없음 | |

- 운영(`38dd5f3`)의 예전 대화·사진·연구 검색이 지금 동작하는지는 이 문서에서 확인하지 않았습니다(확인 필요).
- 사람 검토는 검토자 한 명이 한 번씩 본 결과입니다. 재발 없음의 증명은 아닙니다.

## 6. 기능 스위치와 운영 상태

| 스위치 | 운영 상태(기록 기준) |
| --- | --- |
| `CLASS_MANAGEMENT_ENABLED`, `VITE_CLASS_MANAGEMENT_ENABLED` | 켜짐 |
| `ACCOUNT_MANAGEMENT_ENABLED`, `VITE_ACCOUNT_MANAGEMENT_ENABLED` | 미등록 |
| `STAFF_DUTIES_ENABLED`, `VITE_STAFF_DUTIES_ENABLED` | 미등록 |
| `TEMP_ADMIN_MAX` | 미등록(기본 6) |
| `HELP_REQUESTS_ENABLED`, `VITE_HELP_REQUESTS_ENABLED` | 미등록 |
| `EXCELLENCE_AI_ENABLED`, `EXCELLENCE_AI_DAILY_MAX` | 미등록(기본 300) |
| `LEARNING_COHORT_AI_ENABLED` | 미등록 |
| `LEARNING_ASSIST_AI_ENABLED` | 미등록(2026-12-22 새로 만듦, 학습지 AI 도움 2·6단계) |
| `LEARNING_WORKSHEETS_ENABLED`, `LEARNING_GENERATION_ENABLED`, `LEARNING_RESEARCH_API_ENABLED`, `LEARNING_VECTOR_STORE_ID`, `LEARNING_RESEARCH_APPROVED_DOCUMENTS`, `LEARNING_APPROVED_CRITERIA`, `LEARNING_CRITERIA_EXPIRES_AT`, `LEARNING_DAILY_BUDGET_USD`, `LEARNING_GENERATION_TIMEOUT_MS` | 2026-12-09 운영 사용 기록 있음. 지금 값은 확인 필요 |
| `RESEARCH_API_ENABLED`, `RESEARCH_APPROVED_DOCUMENTS`, `VECTOR_STORE_ID`, `RESEARCH_UPLOADS_ENABLED` | 확인 필요 |
| 서버 변수 `OPENAI_API_KEY`, `OPENAI_MODEL`, `CHAT_SESSION_SECRET`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | 등록 여부만 기록. 값은 보지 않음 |
| `CHAT_ALLOW_EMULATORS`, Emulator 주소 변수 | 운영에 있으면 안 됨 |
| `VITE_OPENAI_API_KEY` | 금지 |

- 교사 업무와 도움 요청은 demo Emulator 테스트 모드와 DEV 체험에서만 자동으로 켜집니다.
- 브라우저 스위치와 서버 스위치는 함께 켜야 합니다. 바꾸면 새 배포가 필요합니다.

## 7. 검증 기록

| 대상 | 실행한 것 | 결과 |
| --- | --- | --- |
| 1~6단계 배포본 | npm test, format:check, test:rules, test:e2e, test:firebase, test:production, build | 832/832, 통과, 54/54, 52/52, 212/213(환경 원인 1건), 1/1, 통과 |
| 작업 폴더(7~10 포함) | npm test | 1,045/1,045 (2026-12-22) |
| 작업 폴더 | test:rules | 61/61 (2026-12-20). 그 뒤 Rules가 바뀌었고 새 Rules 테스트는 실행하지 않음 |
| 작업 폴더 | test:e2e, test:firebase, test:production, build, DOM 스냅샷, 360·768·1440px·키보드 | **실행 기록 없음**(10단계 통합 검증 남음) |

기능별 단위 테스트 수는 각 단계 문서에 있습니다.

## 8. 예상 운영 비용

**요금 기준**: `gpt-6-luna` Standard, 100만 토큰당 입력 USD 0.10, 캐시 입력 0.01, 출력 0.50(30분 캐시 쓰기 0.125). File Search 호출당 0.0025. 입력이 27만 2천 토큰을 넘으면 입력·캐시 2배, 출력 1.5배. 요금표 기준일 2026-12-04, 공식 문서 재확인 2026-12-05·2026-12-19(`docs/API_OBSERVABILITY_20261205.md`).

아래 "기록"은 보고된 토큰으로 계산한 값이고, 실제 청구액은 확인하지 않았습니다. "추정"은 실행하지 않고 계산한 값입니다.

### 8-1. 호출당 비용

| 기능 | 호출당 | 근거 |
| --- | --- | --- |
| AI 대화 | 약 USD 0.00028 (지침이 짧던 때 약 0.00014) | 기록: 5차 사람 검토 23회 0.00651978. 그 뒤 지침이 더 길어져 지금 값은 확인 필요 |
| 연구 참고 대화 | 약 0.00025 | 기록: 6회 0.001491815 |
| AI 사진 설명 | 약 0.00007~0.00008 | 기록: 4회 0.000293~0.000305 |
| 오늘의 마음 정리 | 약 0.00029 | 기록: 10회 0.0029 |
| 연구 근거 검색 | File Search 0.0025 + 모델 토큰 | 기록: 19회 실행 0.0112 중 File Search 3회 0.0075. 같은 주제는 5분 캐시 |
| 맞춤 학습지 생성(기존) | 약 0.00038 | 기록: 2026-12-09 운영 1회 0.000379925 |
| AI 도움 단계 2·6 | 0.0028~0.0035 | **추정**. 실제 6회 최악 약 0.019 |
| 그룹·학급 학습지 제안 | 학급 0.0002 이하, 그룹 0.0006 이하 | **추정** |
| 우수작 AI 추천 | 실행 한 번(100명) 0.02~0.04 | **추정**(기준 3~10개). 700명 전체 0.14~0.30 |

### 8-2. 앱이 거는 한도

- 학생 AI(대화·사진·연구 검색 합계): 학생 한 명당 1분 6회, 하루 30회. 대화 한 번은 8턴·30분.
- 맞춤 학습지: 교사별 하루 USD 0.05(호출마다 0.016 예약 → 하루 3회), 분당 2회.
- 우수작 AI: 학교 전체 하루 300요청(약 USD 0.3, 추정).
- 자동 재시도는 없습니다.

### 8-3. 시나리오 (추정)

가정: 학생 700명, 한 명이 일주일에 대화 4턴, 마음 정리 1회, 사진 설명 1회.

- 700 × (4 × 0.00028 + 0.00029 + 0.000076) ≈ **주 USD 1.0**, 4주 약 USD 4.2.
- 이론상 상한(모든 학생이 매일 대화 30회): 700 × 30 × 0.00028 ≈ 하루 USD 5.9. 연구 검색이 섞이면 File Search 때문에 더 늘 수 있습니다.
- 교사 학습지와 우수작은 위 한도 안에서 하루 몇 센트 수준입니다(추정).

### 8-4. 그 밖의 비용 (확인 필요)

- Vector Store 보관: GB·일당 0.10, 1GB 무료. 학습 Store(약 11.7KB) 30일 약 USD 0.00003(2026-12-09 추정).
- Firebase(Auth, Firestore), Netlify Functions 요금제와 사용량 비용은 기록이 없습니다.

## 9. 남은 한계

- 1~10단계 모두 운영 미반영입니다. Rules를 먼저 배포하면 옛 웹앱의 학생 저장이 거부되므로, Rules 직후 바로 푸시하고 새로고침을 안내해야 합니다(`docs/DEPLOY_READINESS_20261219.md` 8절).
- 앱 동의 문구는 v1 "가상 계정 전용"입니다. 첫 로그인은 실명을 받습니다. 실제 사용 전 확정 문구와 버전이 필요합니다.
- 학생 문구(`src/privacy-text.js`)는 담임과 우수작 심사 교사만 말합니다. 교과 담임의 감정 열람과 학습지 감정 활용은 학생 화면에 나오지 않습니다.
- 교사 업무가 꺼진 상태의 마음 돌아보기 안내 "나와 담임 선생님만 볼 수 있어요"는 실제(본인만)보다 넓게 말합니다(안전한 방향).
- 도움 요청은 앱 안 목록뿐입니다. 외부 알림이 없고 실시간이 아닙니다. 학교 대응 기준이 정해지지 않아 꺼 두었습니다.
- 보관 기간이 정해지지 않았고 자동 삭제가 없습니다(도움 요청 365일은 임시값).
- 쓴 선생님이 학급을 떠나면 잘못 보낸 소통을 아무도 가릴 수 없습니다. 학생은 앱에서 답장할 수 없습니다.
- 학급 학습지는 종이 동의와 상관없이 반 전체에 갑니다(학생 사본에는 감정이 드러나지 않음).
- 실제 AI를 부르지 않은 기능: 도움 단계 2·6, 그룹·학급 제안, 우수작 추천.
- `README.md` 46행의 "교사와 관리자는 학생의 비공개 원본을 읽지 못합니다"는 7~10단계 동작과 맞지 않습니다.

## 10. 실제 기기·실제 사용자 확인이 필요한 것

- 실제 스마트폰(Android, iPhone)의 카메라 촬영, 권한, 카메라 전환
- 7~10단계 새 화면의 실제 휴대폰 표시(하단 탭, 운영의 Netlify 배지), 360·768·1440px, 키보드
- 운영에서 새 사용자의 Google 로그인 → 첫 로그인 정보 → 승인 → 권한 다시 확인
- 실제 Firestore에서 속도: 관리 이력 열람 500건, 학생 700명 우수작 숫자 계산, Netlify 함수 시간 제한
- 실제 OpenAI 품질: 도움 단계 2·6, 그룹·학급 제안, 우수작 추천, 마지막 대화 지침 보완
- 실제 교사·학생이 문구를 이해하는지(동의 화면, 누가 볼 수 있는지, 도움 요청 안내)
- 도움 요청을 받은 교사의 실제 대응 절차(학교가 정한 뒤)
- 학습지 PDF의 실제 인쇄, PPTX를 교실 기기에서 열기
- 운영 배포 직후 옛 화면을 쓰던 학생의 새로고침과 동의 다시 확인
