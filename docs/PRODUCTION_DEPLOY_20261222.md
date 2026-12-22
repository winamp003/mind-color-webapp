# 1~6단계 운영 반영 (2026-12-22)

사용자 결정(2026-12-22): 동의는 사용자가 따로 받음(현재 v1 문구로 배포), 공감 지침은 그대로 배포(실제 재확인 없음), 인덱스·Rules는 사용자가 PC에서 Firebase CLI로 실행, 오늘 바로. 이어서 "응, 커밋하고 푸시까지 진행해 줘".

## 무엇이 운영에 들어갔나

- 코드: 커밋 `69c3cef` "feat: stages 1-6 - consent, auto sharing, class management, class requests, expression chat, research reflection"(162개 파일). 7~10단계 시작 직전 백업(`mind-color-stage7-10-wave1-before-20261219-231430-938-KST-1a4b99`, 401개 원본 해시 대조)에서 만든 별도 worktree `C:/Dev/mind-color-deploy-1to6`(브랜치 `deploy-stage1-6`)에서 커밋했고, 학생 안내 문구 세 곳만 작업본과 같은 문장으로 고쳤습니다(`docs/DEPLOY_PREP_20261219.md` 1-2).
- 7~10단계와 추가 기능 1~5는 들어가지 않았습니다. 운영 번들에 교사 업무 화면 문구가 없고, `staff-access`·`help-requests` 함수는 404입니다.

## 순서와 시각 (KST)

| 단계 | 누가 | 결과 |
|---|---|---|
| 인덱스 배포 | 사용자, `npx.cmd firebase deploy --only firestore:indexes --project mind-color-webapp` | 삭제 질문 없음. 새로 만든 것 9개가 12:27:56까지 모두 READY(읽기 전용 확인 `.tools/inspect-deployed-indexes.local.mjs`) |
| Rules 배포 | 사용자, `npx.cmd firebase deploy --only firestore:rules --project mind-color-webapp` | 릴리스 시각 12:29:28 |
| Rules 확인 | 읽기 전용 `.tools/inspect-deployed-rules-against.local.mjs` | 운영 = 배포본: 원문 SHA-256 `756083c0dbe13e0a55663a9163c821cf709cc22078edf553d14710003c404149`, LF 기준 `64739c8736253046b76720bb81e46ed39800340a138755673d62319b467fed6c`, 프로젝트 일치 |
| 푸시 | `git push origin deploy-stage1-6:main` | 12:29:58, `1e89525..69c3cef`. 커밋 메시지에 건너뛰기 표시 없음을 푸시 전에 확인 |
| Netlify | 자동 빌드 | 배포 `6b29eeb6bbf76fa02ca02093`, context production, 커밋 `69c3cef`, `ready`, 게시 12:30:47. 사이트의 게시 배포도 이 ID |

Rules 배포부터 게시까지 약 80초 동안은 열려 있던 옛 화면에서 학생 저장·공유·제출이 거부될 수 있었습니다(`docs/DEPLOY_READINESS_20261219.md` 8절).

## 인덱스

배포 전 운영에는 복합 인덱스 `classOperations(classId↑, createdAt↓)` 하나뿐이었고 필드 재정의는 없었습니다. 그래서 예전부터 파일에 있던 정의도 이번에 처음 만들어졌습니다.

- 복합 3개: `classRequests(ownerKey↑, createdAt↓)`(새 정의), `members(role↑, status↑)`, `submissions(active↑, teacherEpoch↑)`
- 필드 재정의 5개(각각 컬렉션 오름·내림, 컬렉션 그룹 오름): `sharedRecords.authorUid`, `submissions.authorUid`, `sharedRecords.recordId`, `submissions.recordId`, `autoRecords.recordId`
- 기존 `classOperations`는 그대로 READY. 지운 인덱스 없음.

## 배포 뒤 확인 (로그인 없이)

- `/` 200, 번들 `index-Bm1IKQIA.js`. 번들에 작업본과 맞춘 세 문구가 있음("이번 학년도 동안 이 계정에 선택을 기억해요", "OpenAI에는 기능마다 따로 동의한 것만 보내요", "내가 확인한 마음 정리"). 체험 주소 문자열(`demo=student`) 없음.
- 함수: 출처 헤더 없는 요청에 새 `auto-sharing`·`class-requests`와 기존 `chat`·`photo-analyze`·`research-search`가 403. 같은 출처·토큰 없음에는 `auto-sharing`·`class-requests`·`student-start`가 401 `AUTH_REQUIRED`. `staff-access`·`help-requests`는 404(이번 배포 대상 아님).
- Chrome 360·1440px, `/`와 `/?demo=student`: Google 로그인 버튼만 보이는 로그인 화면, 메뉴 0, 체험 안내 없음, 페이지 오류 0, 가로 넘침 0, localStorage 0.

## 확인하지 않은 것

- 운영에서 실제 계정으로 로그인해 동의 → 저장 → 공유·제출 → 교사 열람까지 해 보는 확인. 배포본의 Emulator 검증(`test:firebase` 212/213, 남은 1개는 배포본에 로컬 비밀 파일이 없어 생기는 환경 차이)은 운영 결과가 아닙니다.
- 운영 실제 OpenAI 호출 0회. Netlify 환경변수·설정 변경 0건. 운영 계정·데이터 변경 0건(인덱스·Rules는 위와 같이 사용자가 배포).

## 학생 안내

- 열려 있던 탭은 새로고침해야 합니다. 새 화면에서 학년도 사전 동의를 확인해야 공유·제출이 됩니다.
- 예전 브라우저 설정은 동의로 옮겨지지 않습니다.

## 되돌리기

Netlify 배포 `6b1c248dc88d32e17bbc7082`(코드 `38dd5f3`)와 Rules `88a250585b9e85fb3100e3034f79e7b11e79ce82033197ff39bb36b9e0daa323`를 짝으로 되돌립니다. 새 인덱스는 남겨도 옛 코드에 해가 없습니다. 되돌리기는 운영 변경이라 따로 승인을 받습니다.

## 추가 수정: 학급 불러오기가 멈추던 문제 (같은 날)

사용자 승인(2026-12-22): "응, 검사 통과하면 운영에 반영해 줘".

- 증상: 로그인 직후 첫 학급을 불러오는 1초 남짓한 사이에 학급 선택을 바꾸면 화면이 "기록을 준비하고 있어요"에서 멈추고 새로고침해야 풀렸습니다. 기록·권한·동의에는 영향이 없습니다. 7~10단계 작업본의 통합 검사(`teacher-dashboard.spec.js`)에서 20번 중 4~6번 재현됐고, 같은 코드가 1~6단계 운영본에도 있었습니다.
- 원인: `src/firebase/repository.js`의 학급 불러오기(`loadClass`)는 구독마다 첫 응답을 기다립니다. 새 학급을 고르면 이전 구독은 멈추고 옛 버전의 응답을 버리므로, 처음 불러오기가 끝없이 기다렸고 그 위의 `start()`도 끝나지 않았습니다.
- 수정: 학급을 비우거나 새로 고를 때(`clearClass`) 기다리던 이전 불러오기를 풀어 줍니다(`releaseClassWait`, `Promise.race`). 버전 확인은 그대로라 이전 불러오기는 아무것도 바꾸지 않습니다. 구조 확인 단위 테스트 `tests/repository-class-wait.test.js`.
- 검증: 작업본에서 수정 뒤 같은 테스트 20번 모두 통과(수정 전 4~6번 멈춤), 작업본 전체 통합 검사 236/236. 배포본: 단위 834/834, Rules 54/54, Emulator 통합 212/213(남은 1개는 배포본에 로컬 비밀 설정 파일이 없어 생기는 Vite 파일 제공 검사, 수정 전과 같음), 학급 현황 20번 반복 20/20, 운영 빌드 검사·빌드 통과.
- Rules·인덱스·환경변수 변경 없음.
- 배포: 커밋 `bfc8562`를 푸시(`f4d642d..bfc8562`, 15:38:29 KST, 커밋 메시지에 건너뛰기 표시 없음 확인), Netlify 배포 `6b2a1ae5566632c54ab452e7` `ready`, 게시 15:39:10 KST. 되돌릴 때는 `6b29eeb6bbf76fa02ca02093`(코드 `69c3cef`)을 다시 게시합니다(Rules는 같음, 승인 필요).
- 배포 뒤 확인(로그인 없이): `/` 200, 번들 `index-BNOLNNIH.js`(본문 `main-JH8dGAty.js`, 이전 `main-DYmxIn5V.js`보다 `Promise.race` 1개 많음 = 이번 수정), 안내 문구 유지, `auto-sharing`·`class-requests`·`student-start` 같은 출처·토큰 없음 401, Chrome 360·1440px `/`·`/?demo=student` 로그인 화면·체험 없음·오류 0·넘침 0, 운영 Rules readback 배포본과 같음(릴리스 12:29:28 그대로).
- 확인하지 않은 것: 운영에서 실제 교사 계정으로 학급을 바꿔 보는 확인.
