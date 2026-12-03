# 오늘의 마음색 v1.0 후보 운영 배포 및 개발 인계

최종 로컬 결과(2026-12-03): 배포 기준 HEAD `6e956281ed99ab9dcc8aeb66f91cf7d9c96139ff`를 **v1.0 안정화 후보 기준**으로 유지한다. 기존 학생 삭제·P1 잠금 수정 작업을 보존하고 2-A 관리자 사용자 조회·검색·필터·집계·정렬·페이지·학급 확인을 구현했다. 현재 소스 기준 단위 218개·기본 브라우저 10개·Rules 27개·Firebase 통합 67개, 합계 322개와 최종 Production Build가 통과했다. 기존 274개를 유지하고 48개를 추가했다. 관리자 역할·계정 상태 변경과 학급 배정은 구현하지 않았으며 2-B는 시작하지 않았다. 운영 변경·실제 OpenAI 호출·배포·Commit·Push도 하지 않았다.

최신 상태는 `2026-12-03 v1.0 안정화 2-A — 관리자 사용자 관리 조회` 절을 우선한다. P1 재개·1단계·2단계 종합 검증은 이전 이력으로 보존한다. `2026-12-03 최종 Production 배포와 운영 검증` 절은 마지막으로 기록한 운영 배포의 기준이며 이번 2-A에서 운영 상태를 원격 재조회하지 않았다. 아래 과거 실제 AI·RAG·배포 성공과 실패를 이번 실행으로 혼동하지 않는다.

저장·백업의 최신 규칙과 복구 기준은 다음 `개발 작업 저장·백업 체계` 절, 루트 AGENTS.md, `docs/WORK_STATUS.json`, `docs/BACKUP_WORKFLOW.md`를 함께 따른다. 앱의 2-A 322개 통과와 이번 백업 도구 검증을 구분한다.

## 2026-12-03 개발 작업 저장·백업 체계

- 기존 AGENTS.md 내용을 유지하고 시작 전 확인·백업, 즉시 파일 저장, 기능 완료/긴 테스트 전/약 15분 작업 경계의 중간 저장·백업, 실패 보존, 최종 인계·백업·SHA-256 검증, 중단 복구 순서를 영구 지침으로 추가했다. OS 자동 저장 서비스나 백그라운드 타이머를 설치한 것은 아니다.
- 표준 도구는 `node scripts/backup-workspace.mjs --stage <단계> --status before|in-progress|completed|failed`다. 별도 재검증은 `node scripts/backup-workspace.mjs --verify <백업폴더>`로 수행한다. 경로는 `C:/Dev/mind-color-backups/`를 계속 사용하며 단계·상태·KST 날짜/시각·고유 접미사를 포함한 새 폴더만 만든다.
- 규칙 추가 전 백업: `mind-color-backup-policy-before-20261203-204403-459-KST-5c5ac1` — 소스 154개와 manifest/checksum 2개, 검증 통과.
- 새 도구·규칙·검증 코드를 저장한 뒤 중간 백업: `mind-color-backup-policy-in-progress-20261203-204910-727-KST-ac5aa0` — 소스 157개와 metadata 2개, 검증 통과. 도구 테스트와 빌드는 이 중간 백업 후 실행했다.
- 마지막 소스·테스트·AGENTS·인계·진행 기록은 `--stage admin-2a --status completed`로 최종 백업한다. 정확한 생성 경로·파일 수·검증 결과는 해당 폴더의 매니페스트와 CLI 출력/종료 보고를 확인한다. 이 문서를 먼저 저장하고 마지막 백업 뒤에는 원본을 다시 수정하지 않는다.
- API 키·환경 파일(예시 포함)·토큰·서비스 계정·학생 원문 자료·사진·CSV/PDF·원문 로그·Emulator/테스트 산출물을 제외한다. Git 추적/신규 소스를 허용 목록으로 수집하고 의심 키·토큰, 링크·경로 탈출·대소문자 충돌, 복사 중 원본 변경을 차단한다. 기존 백업을 삭제하거나 덮어쓰지 않는다.
- 과거 실제 계정 식별자가 남은 `AGENTS.md`, `docs/STUDENT_START.md`, `docs/USER_APPROVAL.md`는 **원본을 변경하지 않고 백업 사본만 비식별화**한다. 마스킹 이메일도 사본에서 가린다. 원본 SHA-256과 사본 SHA-256, 가림 건수를 따로 기록한다. 나머지 앱 소스와 테스트는 원본 바이트를 보존한다.
- 무결성은 각 사본 SHA-256·크기와 manifest checksum으로 확인한다. 독립 verify는 추가 파일·변조도 검사한다. 실패한 부분 폴더를 완료본으로 취급하지 않으며 자동 삭제하지 않는다.
- 새 백업 도구 테스트 **12/12 통과**: 수정/신규/규칙/인계 포함, 민감 파일 제외, 사본 비식별화·원본 보존, 비밀 패턴 차단, 덮어쓰기 거부, 복사 중 변경, 삭제/누락, 경로/링크 보호, 사본·manifest 변조/추가 파일, 과거 실패·소스 변경 결과 보존. 결과 요약은 `test-results/backup-policy-20261203/tool/summary.json`이다.
- `npm.cmd run build -- --outDir test-results/backup-policy-20261203/build/site --emptyOutDir false` 성공. 기존 주 번들 717.99 kB 경고만 유지했다. 2-A의 단위 218·기본 브라우저 10·Rules 27·Firebase 통합 67 = **322개는 이번에 재실행하지 않고 기존 성공 증거의 소스 해시 일치를 검증했다.** 새 도구 12개를 322개 회귀에 합산하지 않는다.
- 초기 비밀 검사에서 가상 URL/서비스 계정 fixture가 일반 이메일로 분류돼 복사 전 차단됐다. 고정된 합성 fixture만 구분하도록 보완했고, 테스트 폴더 전체를 검사 예외로 두지 않았다. 비밀값·식별자 원문을 출력하지 않았다.
- 진행 상태는 `docs/WORK_STATUS.json`에 완료·진행·미완료·안전한 실패 원인, 실제 테스트와 다음 작업을 기록한다. 복구는 현재 소스/Git → 최신 인계·백업 → 마지막 테스트·해시 → 미완료 재개 순서다. 이전 백업을 현재 작업본 위에 자동 복원하지 않는다.
- 이번 변경은 AGENTS.md, `scripts/backup-workspace.mjs`, `scripts/lib/workspace-backup.mjs`, `tests/workspace-backup.test.js`, `docs/BACKUP_WORKFLOW.md`, `docs/WORK_STATUS.json`, 이 인계 문서다. 2-A 앱 소스·기존 테스트·Rules·잠금 파일·역할·학급·학생 기록은 변경하지 않았다.
- 운영 Firebase·실제 OpenAI·Vector Store·배포·Commit·Push는 실행하지 않았다. 2-B 개발은 시작하지 않았다. 다음 개발은 사용자의 별도 요청을 기다리며, 중단 복구 때는 최신 completed 매니페스트부터 검증한다.

## v1.0 후보 안정화 기준과 다음 개발 인계

### 기준 버전

- 관리 명칭: `v1.0 후보` (문서상 안정화 기준이며 Git 태그는 아직 생성하지 않음)
- 소스 HEAD: `6e956281ed99ab9dcc8aeb66f91cf7d9c96139ff`
- 커밋: `feat: add research RAG topics, views, and verification scripts`
- 운영 주소: https://mindcolorwebapp.netlify.app
- Netlify Production 배포 ID: `6b1039b5fccd766f0cdc0f55` (`ready`)
- 운영 구성: 정적 파일 해시 일치, Netlify Functions 6개 반영, 기존 Netlify SSO 보호 유지
- 로컬 작업 트리: 기존 삭제·P1 수정과 회귀 테스트를 유지한다. 이후 2-A의 읽기 전용 관리자 사용자 조회와 권한 거부 시 관리자 데이터 정리를 추가했다. 새 관리자 API는 학생·교사 역할 변경, 계정 상태 변경, 학급 배정을 수행하지 않는다.

### 완료 및 운영 확인 기능

- 승인된 테스트 학생의 Firebase Google 로그인과 `student` Custom Claim 기반 요청 권한 확인
- AI 채팅 2턴 모두 Functions HTTP 200 / OpenAI HTTP 200, 모델 `gpt-6-luna` 확인
- 두 번째 요청에서 `turns=2`, `priorTurnCount=1`, `contextMessageCount=3`으로 이전 대화 상태 전달 확인
- 학생이 연구 근거를 명시적으로 선택했을 때만 RAG 검색 1회 실행
- 기존 `mind-color-research-v1`과 승인 논문 3편 유지, 검색 결과의 제목·저자·DOI·판본·주장·인용문·범위 일치 확인
- 검증된 논문 근거 카드의 운영 화면 표시와 검색 후 기존 채팅 유지 확인
- 비로그인 `chat` 및 `research-search` 요청의 HTTP 401 차단 확인
- 운영 검증 중 page error 0, console error 0, Function 오류 0
- 기존 Firebase 운영 데이터, Firestore Rules, 사용자 역할·학급, Vector Store와 논문 파일은 변경하지 않음

### 구현되어 있으나 운영 미검증인 기능

- 학생 개인 기록의 실제 운영 저장·새로고침 후 조회·수정
- 기록 공유 동의·철회와 교사 제출·제출 취소의 전체 운영 흐름
- 교사 역할, 학급 membership, 제출 목록·상세·피드백 권한의 종합 운영 검증
- 관리자 승인·사용자 관리 기능의 종합 운영 검증
- 모바일·PC 실제 파일 첨부와 모바일 실제 카메라 하드웨어 촬영
- 사진 AI 분석은 v1.0 후보의 완료 기능으로 간주하지 않으며 시연·보고에서 별도 미완료 기능으로 구분

### 알려진 문제와 운영상 주의

- 멀티턴 상태 전달은 확인됐지만 두 번째 모델 응답이 첫 입력의 기준 단어를 직접 반복하지 않아 의미적 맥락 참조 자동 판정은 `false`였다. 자동 재시도 없이 종료했으며 대화 품질 개선 대상으로 남긴다.
- RAG 성공과 근거 카드 검증은 확인했지만 연구 요청의 OpenAI upstream HTTP 숫자와 모델 토큰 사용량은 현재 앱 응답에 노출되지 않는다. 비밀값·대화 원문을 남기지 않는 범위의 관측 메타데이터가 필요하다.
- OneDrive의 Git pack 읽기와 관련된 과거 `mmap` 오류 이력이 있으며 전체 `git fsck` 완료 상태는 아니다. 작업 트리를 보존한 채 별도 안전 절차로 점검한다.
- 운영 사이트는 기존 Netlify SSO 보호를 유지한다. 새 브라우저나 수업용 브라우저에서는 먼저 허용된 Netlify 접근 인증이 필요할 수 있다.
- 운영 빌드는 성공했으나 약 697 kB 번들 크기 경고가 남아 있다. 기능 오류는 아니며 안정화 이후 별도 최적화 대상으로 다룬다.
- COSS UI와 디자인 변경은 이 기준 버전에 포함하지 않으며 후속 작업으로 분리한다.

### 다음 개발 순서

1. 학생 기록 저장·조회·수정·공유·동의 철회·제출·제출 취소 기능을 승인된 가상 테스트 데이터로 운영 검증
2. 교사 및 관리자 기능을 역할·학급 membership·권한 거부 사례까지 포함해 종합 검증
3. 사진 첨부의 탭 메모리·개인정보 보호를 재확인하고 모바일과 PC에서 실제 카메라/파일 입력 검증
4. 멀티턴 대화의 맥락 참조 품질을 개선하고 기존 8턴·30분·학생 주도 원칙 회귀 검증
5. 원문·키·토큰·개인정보를 기록하지 않는 API 사용량 및 RAG 관측 기능 개선

각 단계는 현재 v1.0 후보를 덮어쓰지 않고, 실행 전 운영 데이터 변경·API 비용·배포 필요 여부를 별도로 확인한다.

### 백업과 재개 기준

- 최종 소스 백업: `C:/Dev/mind-color-backups/mind-color-webapp-final-production-20261203`
- 백업 매니페스트: `C:/Dev/mind-color-backups/mind-color-webapp-final-production-20261203/BACKUP_MANIFEST.json`
- 백업은 추적 소스·테스트·문서를 포함하며 실제 `.env*`, API 키, 인증 토큰, 서비스 계정, `.tools`, 빌드/테스트 산출물을 제외한다.
- 다음 작업 시작 시 이 문서의 v1.0 후보 HEAD와 활성 배포 ID를 먼저 대조하고, 현재 작업 트리를 GitHub 버전으로 덮어쓰지 않는다.
- Git 태그·체크포인트 커밋·GitHub Push가 필요하면 현재 문서 변경을 검토한 후 별도 승인을 받아 실행한다.

## 2026-12-03 v1.0 안정화 1단계 학생 기능 보완

### 구현 결과

- 개인 기록 상세 화면에 기존 디자인을 따르는 삭제 버튼과 확인 Dialog를 추가했다. 취소하면 아무 변경도 없고, 확인 후 성공하면 목록으로 이동하며 상세·목록 상태를 즉시 갱신한다.
- 삭제는 복구 불가이며 학생 본인의 `privateRecords/{uid}/records/{recordId}` 원본만 대상으로 한다. 클라이언트가 UID·역할·학급을 전달하지 않고 서버가 검증된 Firebase ID 토큰의 `uid`와 `student` claim을 사용한다.
- 현재 데이터 구조는 모든 학급·활동의 활성 사본 존재 여부를 Firestore Rules 한 문서 조건만으로 안전하게 표현할 수 없다. 따라서 브라우저의 원본 직접 삭제는 계속 거부하고, 새 `record-delete` 서버 함수가 collection-group 조회와 Firestore 트랜잭션으로 모든 공유 사본과 활성 제출을 검사한 뒤 원본만 삭제한다.
- 공유 사본이 하나라도 있거나 `active=true` 제출 사본이 하나라도 있으면 HTTP 409 `WITHDRAW_REQUIRED`로 삭제하지 않는다. 현재 선택 학급 밖의 기존 공유·제출도 같은 검사에 포함한다.
- 공유 철회로 공유 사본은 삭제된다. 제출 철회 사본은 `active=false`로 보존하며 교사 피드백 문서도 삭제하지 않는다. 공유 사본이 없거나 제출이 비활성 상태이면 기존 Rules의 consent 조건 때문에 교사 화면에서는 해당 피드백·제출 내용을 다시 읽을 수 없다.
- 중복 삭제는 멱등 처리한다. 첫 요청이 원본을 삭제하고 동시에 도착한 다음 요청은 이미 삭제된 상태로 안전하게 성공한다. 삭제 중에는 편집 영역과 학생 내비게이션을 잠그며 네트워크 오류 시 원본을 유지하고 안전한 안내만 표시한다.
- 새 Netlify/Vercel 경로는 각각 `/.netlify/functions/record-delete`, `/api/record-delete`이며 새 환경변수는 필요하지 않다. 기존 Firebase Admin 설정만 사용한다.

### 추가 회귀 테스트

- 동일 가상 학생 로그인 → 새 기록 작성·저장 → 로그아웃 → 같은 학생 재로그인 → 제목·본문 일치 확인 → 다른 학생 상세 접근 차단을 하나의 Emulator 브라우저 테스트로 추가했다.
- 저장 응답을 오프라인으로 지연시킨 상태에서 같은 form에 `requestSubmit()`을 연속 두 번 호출하고, 이동을 시도한 뒤 Firestore Emulator 쿼리로 생성 문서가 정확히 1개임을 확인했다.
- 삭제 Dialog 취소, 삭제 응답 지연 중 이동 차단, 활성 공유·제출 삭제 거부, 철회 후 원본 삭제, 비활성 제출·피드백 보존, 다른 학생 삭제 차단, 동시 중복 삭제를 Emulator에서 확인했다.
- Firestore Rules에는 학생 브라우저가 신뢰된 서버의 전체 사본 검사를 우회해 자기 원본을 직접 삭제할 수 없다는 거부 테스트를 추가했다.

최종 실행 결과:

- 단위 테스트: 181/181 통과
- 무설정·학생 흐름 브라우저 테스트: 10/10 통과
- Firestore Rules: 27/27 통과
- Firebase Auth·Firestore Emulator 브라우저 통합: 48/48 통과
- Production Build: 성공. 주 번들 약 701.57 kB의 기존 크기 경고만 남음
- 실제 OpenAI API 호출 0회, 운영 Firebase 데이터 변경 0건, 운영 Rules 배포 0회, Netlify 배포 0회, GitHub Push 0회

### 변경 파일과 운영 반영 상태

- 삭제 서버/API: `server/record-delete.mjs`, `netlify/functions/record-delete.mjs`, `api/record-delete.mjs`
- 클라이언트/UI: `src/record-delete.js`, `src/api.js`, `src/main.js`, `src/views/student.js`, `src/style.css`, `vite.config.js`
- 보안·회귀 테스트: `firestore.rules`, `tests/record-delete.test.js`, `tests/api-routing.test.js`, `tests/vercel-api.test.js`, `tests/rules/firestore.test.js`, `tests/firebase-e2e/app.spec.js`, `package.json`
- 현재 Git HEAD와 운영 배포 ID `6b1039b5fccd766f0cdc0f55`는 변경되지 않았다. 운영 사이트에는 아직 개인 기록 삭제 함수와 UI가 없다. 다음 운영 반영은 별도 승인된 빌드·배포에서 Functions 수가 기존 6개에서 7개로 증가했는지 함께 검증해야 한다.
- 실제 모바일 카메라, 운영 Firebase 기록 삭제, 실제 운영 Rules/Functions 조합은 이번 로컬 보완 범위에서 실행하지 않았다.

## 2026-12-03 v1.0 안정화 2단계 교사 및 관리자 기능 종합 검증

이 절은 중단 전 검증 이력이다. 아래 P1 실패와 50/51 결과를 수정 후 최신 결과로 사용하지 않는다. 재개 후 결과는 다음 `2단계 재개` 절에 기록한다.

이번 단계는 기능 추가가 아니라 현재 소스와 Firebase Auth·Firestore Emulator의 가상 계정·가상 기록을 이용한 검증이다. 운영 Firebase, 운영 Rules, OpenAI, Vector Store, Netlify, GitHub는 호출하거나 변경하지 않았다. 1단계의 개인 기록 삭제 구현과 기존 작업 트리도 그대로 보존했다.

### 교사 기능 판정

| 기능 | 판정 | 근거와 범위 |
| --- | --- | --- |
| 로그인·로그아웃·`teacher` Custom Claim 확인 | 통과 | 잘못된 역할, 미승인 교사, 로그아웃 상태를 차단하고 재로그인 후 담당 화면을 복원했다. |
| 담당 학급 조회·전환 | 통과 | 활성 교사 membership이 있는 학급만 조회·전환했다. 학급 생성·수정은 교사 기능으로 구현되어 있지 않다. |
| 소속 학생 목록 | 통과 | 선택한 담당 학급의 활성 학생만 표시하고 빈 학급은 0명과 빈 화면으로 처리했다. |
| 공유 기록·활성 제출 기록 조회 | 통과 | 학생이 명시적으로 만든 사본만 교사가 읽으며 개인 원본은 읽지 못한다. 제출 최초 내용의 불변성도 유지됐다. |
| 피드백 작성·수정·학생 반영 | 통과 | 담당 교사가 피드백을 작성하고 본인이 작성한 피드백을 수정했으며 학생 상세에 수정 결과가 반영됐다. 다른 교사의 피드백 수정은 Rules가 거부한다. |
| 공유·제출 철회 후 접근 차단 | 통과 | 공유 사본 삭제와 제출 `active=false` 이후 열린 교사 상세·피드백 대상에서도 즉시 숨겼다. |
| 다른 학급·미담당 학생·비공개 원본 차단 | 통과 | UI, Firestore Rules, 실시간 membership 철회에서 모두 차단했다. |
| 빈 데이터·새로고침·동일 계정 재로그인 | 통과 | 빈 담당 학급 화면과 공유 기록의 새로고침·로그아웃·재로그인 지속성을 추가 검증했다. |
| 담당 학급 생성·수정, 학생 배정 관리 | 미구현 | 현재 교사 화면은 배정된 학급의 조회·전환만 제공한다. |
| 활동·과제 생성·수정 | 미구현 | 기존 활동 조회와 제출 열람만 있고 교사 편집 UI/API는 없다. |

### 관리자 기능 판정

| 기능 | 판정 | 근거와 범위 |
| --- | --- | --- |
| 관리자 로그인·Custom Claim·fresh server role 확인 | 통과 | 토큰의 `admin` claim과 최신 Auth 계정 role을 모두 요구하며 강등된 관리자의 API 요청을 거부했다. |
| 사용자 목록 조회 | 부분 구현 | 전체 사용자 디렉터리가 아니라 승인 대기 및 검증 필요 계정 목록만 조회한다. |
| 학생·교사 최초 역할 승인 | 통과 | 승인 대기 계정 한 명에게만 `student` 또는 `teacher`를 부여하며 원자 예약·readback·감사 상태를 검증했다. |
| 기존 계정 관리·역할 변경·철회 | 미구현 | 기존 계정의 역할 변경, 회수, 비활성화, 삭제 UI/API는 없다. `admin` 역할 부여도 의도적으로 허용하지 않는다. |
| 학급 생성·수정·교사·학생 배정 | 미구현 | 브라우저에서 class·membership·enrollment 쓰기를 모두 차단하며 신뢰된 관리 기능은 아직 없다. |
| 연구 자료 관리 화면·논문 카탈로그 | 통과(모의) | 관리자 전용 화면에서 모의 등록·교체·갱신·철회와 카탈로그 표시를 검증했다. 실제 OpenAI 자료 변경은 금지 조건에 따라 미검증이다. |
| 권한 철회 후 관리자 API 차단 | 통과 | 서버에서 강등된 관리자의 오래된 토큰을 거부했다. 이미 열린 관리자 UI의 실시간 강등 전환은 미검증이다. |
| 학생·교사의 관리자 기능 차단 | 통과 | 임의 URL과 직접 API 요청 모두에서 차단했다. |
| 관리자 개인 기록 접근 차단 | 통과 | 관리자는 학생 개인 원본, 공유·제출·피드백 컬렉션에 브라우저 권한이 없다. |

### 학생·교사 연계와 보존 정책

- 가상 학생 기록 작성 → 공유·제출 → 담당 교사 조회 → 피드백 작성·수정 → 학생 확인 → 공유·제출 철회 → 교사 접근 차단 → 학생 개인 원본 삭제의 전체 흐름을 통과했다.
- 개인 원본 삭제 뒤 철회된 제출 사본은 `active=false`로, 교사 피드백 문서는 이력으로 보존됐다. 현재 Rules의 동의 조건 때문에 교사 화면에서는 둘 다 다시 읽을 수 없다.
- 삭제 확인 Dialog는 복구 불가, 모든 학급에서 선행 철회 필요, 철회된 제출 사본과 피드백 이력 보존 범위를 안내한다.
- 공유 생성과 신뢰된 삭제 요청을 동시에 발생시킨 경합에서 원본 없는 고아 공유 사본이 생기지 않았다. 공유가 먼저 성공하면 삭제가 거부되고, 삭제가 먼저 성공하면 공유가 Rules에서 거부된다.

### 발견한 문제와 우선순위

1. **P1 — 삭제 중 이동 잠금이 풀림(전체 회귀에서 2회 재현).** 삭제 요청 자체와 데이터 보존은 안전하지만, `getIdToken(true)`의 인증 갱신 중 `render()`가 실행되면 기존 `<main inert>`가 새 화면으로 교체되어 `mutationBusy` 동안의 이동 잠금이 사라질 수 있다. 저장 중 상태를 `savingRoute`·`mutationBusy`에서 렌더링하도록 만들거나 재렌더 뒤 `inert`와 `aria-busy`를 다시 적용해야 한다. 이번 검증 단계에서는 애플리케이션 코드를 수정하지 않았다.
2. **P1 — 전체 사용자·기존 역할 변경/철회·학급/membership 관리 미구현.** 이는 현재 제한된 승인 기능의 실패가 아니라 별도 관리자 기능 개발 범위다. 직접 Firestore 쓰기를 열지 말고 fresh-admin 검증 서버 API, 원자 처리, 감사 이력을 먼저 설계해야 한다.
3. **P2 — 교사 학급/학생 배정과 활동 관리 미구현.** 관리자 배정 정책과 함께 권한 모델을 확정한 뒤 구현해야 한다.
4. **P2 — 운영 교사·관리자 전체 흐름과 실제 연구 공급자 쓰기 미검증.** 이번 단계는 Emulator와 모의 공급자만 사용했으며 운영 데이터 변경 승인을 받기 전 실행하지 않는다.
5. **P3 — Production 번들 경고.** 빌드는 성공했지만 주 번들이 약 701.57 kB로 500 kB 경고를 유지한다.

### 이번 실행 결과

- 단위 테스트: 181/181 통과
- 무설정·학생 기본 브라우저 테스트: 10/10 통과
- Firestore Rules: 27/27 통과
- Firebase Auth·Firestore Emulator 브라우저 통합: 51개 중 50개 통과, 위 삭제 중 이동 잠금 1개 실패
- 신규 교사 지속성·빈 학급, 학생–교사 전체 흐름, 공유–삭제 경합 검사: 3/3 통과
- 360px·768px·1440px 학생·교사 화면: 통과
- Production Build: 성공. 주 번들 약 701.57 kB 경고 유지
- 실제 OpenAI API 호출 0회, 운영 Firebase·Rules 변경 0건, Vector Store·논문 변경 0건, Netlify 배포 0회, Git Commit·Push 0회

이번 단계에서 추가·보강한 검증 코드는 `tests/firebase-e2e/app.spec.js`이며, 위 결과와 구현·미구현 경계를 이 문서에 갱신했다. 현재 운영 배포 ID `6b1039b5fccd766f0cdc0f55`와 기준 HEAD는 변경되지 않았고, 운영 사이트에는 아직 1단계 개인 기록 삭제 기능이 포함되지 않는다.

## 2026-12-03 v1.0 안정화 2-A — 관리자 사용자 관리 조회

### 보존과 백업

- 작업 전 274개 테스트의 주요 소스 해시가 일치함을 확인하고 기존 수정 12개·신규 8개, 총 미커밋 20개를 포함한 소스·테스트·문서 143개를 새로 백업했다.
- 백업: `C:/Dev/mind-color-backups/mind-color-webapp-admin-2a-before-20261203T083622Z`. `BACKUP_MANIFEST.json`에 원본·사본 SHA-256, HEAD·작업 목록, 기존 테스트 기준을 기록했다. 전체 사본 검증 통과.
- `.env*`, 인증정보·서비스 계정·키, `.git`, `.tools`, 의존성, 빌드·테스트 산출물·로그는 제외했다. 이전 백업과 기존 미커밋 파일을 삭제·복원·초기화하지 않았다.
- HEAD는 `6e956281ed99ab9dcc8aeb66f91cf7d9c96139ff` 그대로다. 기존 P1 `syncMutationLock()`과 세션 버전 방어, Auth·repository·Rules·잠금 회귀 파일을 보존했다. `firestore.rules`와 `package-lock.json`은 이번 백업과 byte 해시가 같다.

### 구현 결과

- 기존 운영자 공간 안에 전체 사용자 조회 패널을 추가했다. 이름·이메일 부분 검색, 학생·교사·관리자·승인 대기·확인 필요 역할 필터, 활성·비활성 상태 필터, 이름·이메일·역할·상태 정렬, 오름·내림차순, 10/20/50명 페이지를 제공한다.
- 조회 목록 전체 수·역할별 수·상태별 수와 조건에 맞는 전체 수를 구분한다. 필터·정렬은 서버가 전체 수집 목록에 적용한 뒤 페이지를 나누므로 현재 페이지만 검색한 결과를 전체 검색으로 표시하지 않는다.
- 현재 페이지 사용자에 한해 enrollment·member·class 최소 필드를 교차 확인한다. 정상 활성 학급과 미배정, 불일치로 인한 “학급 배정 확인 필요”를 구분한다. 개인 마음 기록·감정·AI 대화·사진·피드백 내용은 조회하지 않는다.
- 기존 가입 승인과 연결했다. 디렉터리의 승인 가능 행에서 정확한 대상과 새 review를 읽고 기존 승인 폼으로 이동한다. 이 연결은 읽기만 하며, 기존 UID·이메일 확인·확인 체크·최초 역할 승인·예약·readback 절차를 유지한다.
- 빈 결과·로딩·서버 오류·통신 오류·목록 변경·만료를 처리한다. 검색어·목록은 탭 메모리에 두고 URL·localStorage에 저장하지 않는다. 요청 취소와 이전 응답 폐기를 적용하며 로딩 중 중복 제출을 막는다.

### 권한과 개인정보

- 새 `admin-directory` API는 같은 출처 POST JSON, 허용된 조회 키와 `action:list`만 받는다. 클라이언트의 role 필터·UID·프로필 값을 권한 근거로 사용하지 않는다.
- 요청 시작과 최종 응답 전에 실제 Admin SDK `verifyIdToken(token,true)`와 최신 Auth admin·활성 상태를 확인한다. 비로그인·학생·교사·권한 철회·중지·취소 토큰, 조회 중 관리자 상태 변경을 거부한다.
- 사용자 조회·가입 승인·기존 연구 관리에서 401/403 또는 토큰 취득 실패가 발생하면 열린 사용자·승인·연구 상태를 지우고 권한 재확인 화면을 표시한다. 오래된 요청의 늦은 실패는 새 세션을 차단하지 않는다.
- 응답·캐시는 UID·계정 이름·이메일·역할·disabled·승인 가능 여부·검증 학급 메타데이터만 포함한다. 전체 claims·provider 원문·비밀번호 hash/salt·키·토큰·원문 SDK 오류는 반환·기록하지 않는다. Firestore 메타데이터 조회에도 field projection을 적용했다.
- `admin-directory` 서버 어댑터에는 Auth·Firestore 쓰기 의존성이 없다. 기존 계정 역할 변경·철회, 활성·비활성, 학급 생성·배정은 새 API에서 허용하지 않는다.

### 이번 최종 회귀 결과

| 항목 | 결과 | 실행 근거 |
| --- | --- | --- |
| 단위 | 218/218 통과 | `test-results/admin-2a-20261203/unit-20261203T110814Z/` |
| 기본 브라우저 | 10/10 통과 | `test-results/admin-2a-20261203/browser-20261203T110814Z/` |
| Firestore Rules | 27/27 통과 | 아래 Firebase 실행의 `emulator-stages.log` |
| Auth·Firestore Emulator + Chrome | 67/67 통과 | `test-results/admin-2a-20261203/firebase-20261203T110958Z/` |
| 전체 테스트 | 322/322 통과 | 기존 274개 + 새 48개. 신규 P1 검사는 기존 통합 수에 포함 |
| Production Build | 성공, 주 번들 717.99 kB | `test-results/admin-2a-20261203/build-final/site/` |

단위에는 모의 Auth 1,000+5명 전체 순회, 두 번째 Auth 페이지에만 있는 검색 결과, 전역 집계·정렬 후 페이지, singleflight·수집 제한·타임아웃·지연 캐시 결과 폐기, 최소 반환·projection·권한 전후 재검사를 추가했다. 실제 Emulator·HTTP 30개 가상 계정으로 검색·필터·페이지·학급 교차 확인·실제 토큰 차단을 검사했다. 관리자 UI 신규 11개 검사는 승인 폼 연결, 중복 요청·오류·늦은 응답·계정 전환·권한 철회·가입 승인/연구 관리 거부 이후 전체 숨김과 360/768/1440px·키보드를 포함한다.

실행 중 소스 전체의 해시를 `summary.json`에 기록해 이번 결과를 과거 274개·319개 선행 실행과 구분한다. 기본 브라우저와 Firebase 브라우저는 Vite 프로젝트 잠금 충돌을 피하도록 순차 실행했다. 마지막 빌드 명령은 `npm.cmd run build -- --outDir test-results/admin-2a-20261203/build-final/site --emptyOutDir false`이며 이전 dist와 결과 폴더를 보존했다.

초기 신규 HTTP 검사에서는 Vite 설정 번들의 변수 문자열 dynamic import가 함수 경로를 찾지 못해 503이 발생했다(`target-20261203T105528Z`: 8실패/1통과). 기존처럼 literal import를 사용하는 최소 수정 후 신규 9개를 통과했고, 이후 공통 권한 거부 경계를 추가 보완한 최종 전체 322개를 다시 통과했다. 실패 기록을 삭제하거나 테스트의 기대값을 완화하지 않았다.

### 변경 파일

- 새 서버·진입점: `server/admin-directory-core.mjs`, `server/admin-directory-firebase.mjs`, `netlify/functions/admin-directory.mjs`, `api/admin-directory.mjs`
- 서버 연결: `server/user-approval-core.mjs`의 읽기 전용 lookup
- 화면·상태: 새 `src/admin-directory.js`, `src/views/admin-directory.js`; 기존 `src/admin.js`, `src/main.js`, `src/views/auth.js`, `src/research-admin.js`, `src/style.css`
- 라우팅·검증 연결: `src/api.js`, `vite.config.js`, `package.json`
- 새 테스트: `tests/admin-directory.test.js`, `tests/admin-directory-client.test.js`, `tests/firebase-e2e/admin-directory.spec.js`
- 기존 검사 보강: `tests/user-approval.test.js`, `tests/api-routing.test.js`, `tests/vercel-api.test.js`
- 문서: `docs/ADMIN_DEVELOPMENT_PLAN_20261203.md`의 0절과 이 인계 문서

### 남은 제한과 종료 지점

- 목록은 최대 10,000명·10 Auth 페이지·최소 메타데이터 4 MiB·수집 8초·캐시 60초로 제한된다. 전체 수집이 실패하면 부분 목록·부분 집계를 반환하지 않는다. 규모가 커지면 별도 승인된 디렉터리/인덱스 설계가 필요하다.
- Auth 전체 수집은 원자 snapshot이 아니므로 화면에 “조회 목록 기준”과 수집 완료 시각을 표시한다. 학급은 해당 페이지를 읽을 때 별도로 검증하며 학급별 전역 검색·집계·정렬은 이번 범위가 아니다.
- 기존 500 kB 초과 번들 경고가 남는다. 실제 운영 사용자 목록·운영 배포·서버리스 다중 인스턴스 동작은 이번 로컬 검증과 구분한다.
- 실제 OpenAI API 호출·운영 Firebase 데이터/Rules/인덱스 변경·Vector Store 변경·Netlify 배포·Commit·Push는 모두 0회다. 계정 변경·학급 배정·COSS UI·맞춤형 학습지는 구현하지 않았다.
- 2-A 구현과 보고에서 종료한다. 2-B 개발이나 운영 반영을 임의로 시작하지 않는다.

## 2026-12-03 v1.0 안정화 2단계 재개 — P1 잠금 검증과 관리자 설계

### 변경 전 백업과 보존

- 복구 조사에서 확인한 수정 12개·신규 5개를 포함해 소스·테스트·문서 140개를 변경 전에 백업했다.
- 백업: `C:/Dev/mind-color-backups/mind-color-webapp-stabilization-resume-20261203T052640Z`
- 매니페스트: 위 폴더의 `BACKUP_MANIFEST.json`. 원본과 사본의 SHA-256 전체 대조를 통과했다.
- `.env*`, 인증·서비스 계정 파일, `.git`, `.tools`, node_modules, dist, 테스트 산출물·로그를 제외했다. 비밀정보 패턴 검사도 통과했다. 검사 중 문서 URL을 키로 오인한 항목은 값 노출 없이 확인하고 경계 패턴을 수정했다.
- 기존 HEAD는 `6e956281ed99ab9dcc8aeb66f91cf7d9c96139ff` 그대로다. Git reset/restore/clean/강제 pull, Commit·Push를 하지 않았다. 새 테스트 결과와 빌드는 별도 폴더에 저장해 기존 결과와 dist도 보존했다.

### P1 판정과 최소 수정

중단 전에 저장된 `syncMutationLock()`은 같은 UID·role의 토큰 갱신과 재렌더 후에도 정상적으로 잠금을 재적용했다. 이 함수는 다시 작성하지 않았다. 테스트에서 실제 Auth Emulator claims에 가상 marker를 추가하고 `getIdToken(true)` 후 marker 일치와 이전 `<main>` 노드의 연결 해제를 확인해 인증 갱신과 DOM 교체를 명시적으로 증명했다. 토큰 값은 반환·출력·저장하지 않았다.

추가로 같은 앱 인스턴스에서 A의 삭제 대기 → 실제 SDK 인증 종료 → B 로그인·새 삭제 대기 → A 응답 종료 순서를 재현했다. 기존 `finally`가 B의 `mutationBusy`와 `savingRoute`를 초기화해 `inert=false`가 되는 실패를 확인했다. `src/main.js`의 종료 처리에 `version===sessionVersion` 조건만 추가해 이전 세션 요청이 현재 잠금을 해제하지 못하게 했다. 역할·인증·Rules·데이터 접근 조건은 바꾸지 않았다.

일반 로그아웃 버튼은 문서를 새로 불러오므로 이 경계 테스트는 실제 SDK `signOut` 이벤트를 사용한다. 로그아웃 버튼의 기존 동작과 계정 격리는 전체 통합 회귀에서 따로 확인했다.

### 신규 회귀와 기존 검사 보강

- `tests/firebase-e2e/mutation-lock.spec.js`에 5개 추가: 삭제 성공, HTTP 503 실패, 네트워크 실패, 저장 대기·중복 제출, 이전 세션의 늦은 응답.
- 삭제 대기 중 강제 토큰 갱신·인증 상태 재렌더·storage 재렌더 뒤 새 `<main>`의 `inert=true`와 `aria-busy=true`, 메뉴의 ARIA disabled·tabIndex를 확인했다.
- 실제 포인터 메뉴 클릭, hash 변경, 편집 동작, 중복 form 제출을 시도하고 이동 차단·삭제 요청 1회·저장 문서 1개를 검사했다. 완료 후 잠금 속성 해제와 메뉴 이동도 확인했다.
- 삭제 성공은 실제 로컬 함수·Firestore Emulator 삭제로 확인했다. 서버 오류·통신 오류는 제어된 실패 응답으로 주입하고 원본 보존을 확인했다.
- `tests/firebase-e2e/helpers/browser-session.js`는 DEV·loopback·`demo-mind-color`에서만 기존 브라우저 SDK 세션을 조작한다. 운영 코드가 이 helper를 가져오지 않는다.
- 기존 `app.spec.js`의 잠긴 메뉴 검사는 `aria-disabled`에서 대기하는 Playwright locator 클릭 대신 실제 좌표 클릭으로 보강했다. 기존 이동 차단·원본 보존·중복 저장 기대값은 유지했다.

### 현재 소스로 다시 실행한 전체 결과

| 항목 | 이번 최종 결과 | 저장 위치 |
| --- | --- | --- |
| 전체 단위 테스트 | 181/181 통과 | `test-results/stabilization-resume-20261203/unit-20261203T053910Z/` |
| 무설정·학생 기본 브라우저 | 10/10 통과 | `test-results/stabilization-resume-20261203/browser-20261203T053910Z/` |
| Firestore Rules | 27/27 통과 | 아래 Firebase 실행의 `emulator-stages.log` |
| Auth·Firestore Emulator + Chrome 전체 통합 | 56/56 통과 | `test-results/stabilization-resume-20261203/firebase-20261203T054051Z/` |
| 신규 P1 회귀 | 5/5 통과, 위 통합 56개에 포함 | 별도 선행 실행 `target-20261203T053952Z/`도 5/5 |
| Production Build | 성공, 주 번들 702.02 kB | `test-results/stabilization-resume-20261203/build-final/site/` |

단위·기본 브라우저·통합 실행의 `summary.json`에는 종료 코드, 실행 시각, 주요 소스 SHA-256과 실행 중 소스 불변 여부를 기록했다. Firebase 검증은 기존 순서대로 실제 Rules → 가상 데이터 준비 → Chrome 통합을 실행했다. Rules 수와 신규 P1 수를 통합 수에 중복 합산하지 않는다. AI·연구·사진 공급자는 모의 응답이며 실제 모델 품질이나 운영 배포 검증을 뜻하지 않는다.

최종 빌드 명령은 `npm.cmd run build -- --outDir test-results/stabilization-resume-20261203/build-final/site --emptyOutDir false`다. 기존 500 kB 초과 번들 경고가 남았으며 오류 없이 종료했다. 360/768/1440px 화면과 기존 키보드 회귀도 통과했다.

검증 중 실패도 보존한다. `target-20261203T053758Z`는 수정 전 이전 세션 잠금 결함의 실제 실패 기록이다. 그 앞의 테스트 준비 과정에서는 요청 라우트 처리 충돌과 로그아웃의 문서 재로딩을 확인해 동일 앱 인스턴스 재현으로 바로잡았다. `target-20261203T053910Z`는 기본 브라우저 서버와 동시 실행한 Vite 프로젝트 잠금 충돌로 테스트 시작에 실패했으며, 서버 종료 후 순차 실행한 선행 5/5와 최종 전체 56/56으로 재검증했다. 이 준비 오류를 앱 결함이나 통과 결과로 섞지 않는다.

### 관리자 상세 설계와 종료 범위

- `docs/ADMIN_DEVELOPMENT_PLAN_20261203.md`에 전체 사용자 목록·검색, 기존 역할 변경·철회, 계정 활성·비활성, 학급 생성·수정, 교사·학생 배정·해제·이동, 감사 이력을 설계했다. 관리자 새 기능은 구현하지 않았다.
- 현재 Auth·class/member/enrollment 구조, fresh-admin 서버 검증, claims 보존, 반복 작업 예약·부분 실패/readback, 토큰 신선도·접근 게이트, 향후 Rules·Functions 변경과 검증 단계를 명시했다.
- 관리자 API의 학생 개인 원본 접근은 금지한다. 학급 이동은 동의 철회와 구분하고 이전 enrollment inactive 보존·학생 철회 경로·새 학급 자동 공유 금지를 유지한다. 정책 결정과 운영 마이그레이션은 향후 별도 구현 범위다.
- 이번에 변경·추가한 추적 대상 파일은 `src/main.js`, `tests/firebase-e2e/app.spec.js`, 신규 잠금 spec·browser helper, 관리자 계획 문서, 이 인계 문서다. 기존 삭제 서버·API·Rules·다른 미커밋 파일을 덮어쓰거나 삭제하지 않았다.
- 실제 OpenAI API 호출 0회, 운영 Firebase 데이터·Rules 변경 0건, Vector Store 변경 0건, Netlify 배포 0회, Git Commit·Push 0회. COSS UI·맞춤형 학습지는 추가하지 않았다.
- 운영 Firebase 기록 삭제·실제 모바일 카메라·관리자 신규 기능의 운영 검증은 미실행이다. 여기서 요청 작업을 종료하며 다음 기능 구현이나 운영 반영을 임의로 시작하지 않는다.

## 1. 배포 코드와 Git 상태

- 프로젝트: mind-color-webapp, 기존 로컬 작업본 유지.
- HEAD: b2abe85c34dba1a9e478ea7679dc003e0355d07d (main).
- 코드 기준: 위 커밋 + 배포 시점의 미커밋 수정 12개·신규 4개. 커밋 SHA만으로 오늘 배포본을 재현할 수 없으므로 외부 백업과 빌드 해시를 함께 사용한다.
- 이전 76개 변경 파일은 위 커밋에 포함되어 보존됨. 오늘 소스 기능 추가·재작성·리팩터링 없음.
- GitHub와 마지막 읽기 비교에서 local main/origin main/GitHub HEAD가 같고, 로컬 미커밋 코드가 GitHub에 없는 차이였다. 오늘 Commit/Push 없음.
- Git 객체 전체 검사는 mmap 오류 때문에 미완료. OneDrive Offline/RecallOnDataAccess Git pack 4개가 원인 후보다. 정상 읽기 가능한 pack/idx 체크섬 검사와 전체 무결성 검사를 혼동하지 않는다. reset/clean/강제 pull/checkout/repack을 실행하지 않았다.

## 2. 운영 사이트와 배포

- 주소: https://mindcolorwebapp.netlify.app
- 기존 사이트 ID: a8376510-f35c-4365-913d-298a86660213
- 오늘 배포 ID: 6b0fd6a32b0d55741bfb7c0f
- 상태: 활성 ready. 로컬 정적 파일 5개의 SHA-1과 운영 파일 해시 일치, Functions 6개 확인.
- Functions: chat, student-start, admin-users, photo-analyze, research-search, research-admin.
- Production 배포 명령 1회/승인 한도 1회 사용. 중복 배포·GitHub Push 없음.
- 이전 활성 배포: 6b0c21758eff14d6035bbcfe.
- 배포 경로: test-results/demo-20261202/site (현재 검증한 로컬 빌드). dist 및 과거 빌드로 교체하지 않았다.
- Netlify API 파일 경로는 소문자로 반환되므로 해시 확인 시 경로 대소문자를 정규화했다. 최초 불일치는 이 비교 문제였으며 재배포하지 않았다.
- 사이트의 Netlify 팀 로그인 보호(SSO)는 유지했다. 새 Chrome 첫 접근 HTTP 401 이후 사용자가 정상 Netlify 인증으로 앱과 학생 홈 진입을 확인했다. 자동화 창과 실제 로그인 탭이 연결되지 않아 자동 대기를 종료하고, 로그인된 탭의 일회용 UI 검증 결과 JSON을 확인했다. 보안 설정을 변경하거나 우회하지 않았다.

## 3. 포함된 기능과 검증 범위

| 기능 | 배포/확인 상태 |
| --- | --- |
| Google 로그인, student/teacher/admin 역할 검사 | 사용자 Google 학생 홈 진입 확인 + 실제 요청의 승인 UID/claim 검사 및 Firebase 서버 인증 통과. 교사/관리자는 이번 운영 로그인 미실행 |
| 마음색·감정 카드·선택 사진·글쓰기·각 단계 건너뛰기 | 구현·배포, 로컬 브라우저 검증 |
| AI 멀티턴 대화 | 첫 실제 채팅 실패: 앱 503 AI_UNAVAILABLE, OpenAI 401. 두 번째 턴 미실행. 오늘 제외 |
| 선택 주제만 보내는 연구 근거 검색 | 구현·배포, 첫 채팅 인증 실패 후 검색 미실행. 오늘 제외 |
| 논문 제목·저자·DOI·검증된 주장/인용 카드 | 구현·모의 검증, 운영 카드 표시 검증 대기 |
| 나만의 기록 저장·조회 | 구현·Firebase Emulator 검증, 운영 새 가상 기록 저장 미실행 |
| 사진 선택/촬영 입력과 탭 내 미리보기 | 구현. 실제 카메라 하드웨어는 미검증 |
| 사진 원본 영구 저장·사진 AI 분석 | 오늘 시연의 확인된 기능에서 제외 |

기본 비공개, Auth Custom Claims만 권한 근거, 학생 본인 privateRecords만 접근하는 기존 정책을 유지한다. 학생 데이터·권한·학급·Rules·논문·Vector Store 변경 없음. 사진과 AI 대화는 자동으로 개인 기록에 저장되지 않는다. 사진만 있는 기록은 현재 탭의 임시 기록이다.

## 4. 테스트와 실제 호출 예산

- 오늘 단위 테스트 177개 통과. 운영 설정으로 Vite 빌드 성공. 약 697 kB 주 번들 경고는 기존 크기 경고이며 빌드는 성공했다.
- 오늘 Netlify Functions 6개 로컬 패키징 성공, runtime API v2 확인.
- 오늘 빌드 PC 1440px/모바일 360px 로그인 기본 화면 확인, 가로 넘침 없음·pageerror 0. 외부 인증·OpenAI 요청을 막은 검사다.
- 오늘 정적 빌드의 실제 서버 비밀값/비밀 패턴 포함 검사 0건.
- 이전 최근 검증: Firebase Rules 26개, Auth/Firestore Emulator + 브라우저 45개, 무설정 학생 화면 10개 통과. 이번 배포에서 대규모 검사를 반복 실행한 결과로 쓰지 않는다.
- 4-4A 실제 로컬 Netlify Dev + 가상 Auth Emulator 토큰 검사: 비로그인 chat/research 401, teacher/admin 검색 403, 검색 비활성 학생 503. 이 검사는 실제 운영 브라우저 성공과 다르다.
- 실제 호출 한도: 채팅 2회 + 연구 검색 1회, 자동 재시도 없음. 최종 실제 OpenAI 채팅 요청 1회(401 인증 실패), 연구 요청 0회·File Search 실행 0회, 성공 모델 응답 0건. 사용량·청구 메타데이터가 없어 실제 청구액은 확정하지 않는다. 자동 재시도·잔여 호출 소진 없음.
- 계획은 A 첫 가상 메시지 → B self-understanding 주제 검색 → C 이전 가상 맥락 질문이었다. A에서 OpenAI 401이 발생해 B/C를 실행하지 않았다. 일반 채팅은 File Search 0회, 명시적 B만 최대 1회.
- 응답·대화·토큰·continuation·console 원문·trace·스크린샷은 저장하지 않는다. 연구 응답에는 사용량이 없으므로 연구 토큰 비용을 실측으로 주장하지 않는다.

## 5. 환경변수 (값 제외)

오늘 확인한 신규 7개는 모두 등록·필요 Scope·Production 엔트리 확인. 비밀 보호가 아닌 항목은 준비한 로컬 입력본과 메모리 내 일치 확인.

| 이름 | Scope | Production | 내용 검증 |
| --- | --- | --- | --- |
| VITE_FIREBASE_PROJECT_ID | Builds | 등록 확인 | 입력본 일치 확인 |
| VITE_FIREBASE_USE_EMULATORS | Builds | 등록 확인 | 입력본 일치 확인 |
| VITE_API_PROVIDER | Builds | 등록 확인 | 입력본 일치 확인 |
| VECTOR_STORE_ID | Functions | 등록 확인 | 비밀 보호: 원격 원문 읽기 불가 |
| RESEARCH_APPROVED_DOCUMENTS | Functions | 등록 확인 | 비밀 보호: 원격 원문 읽기 불가 |
| RESEARCH_API_ENABLED | Functions | 등록 확인 | 입력본 일치 확인 |
| RESEARCH_UPLOADS_ENABLED | Functions | 등록 확인 | 입력본 일치 확인 |

- 기존 OPENAI_API_KEY, OPENAI_MODEL, CHAT_SESSION_SECRET, FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY는 Production/Functions 등록 확인. 비밀값의 실제 유효성은 런타임 확인과 구분한다.
- 승인 JSON의 로컬 원본은 현재 서버 readResearchApprovals 검사 통과, 정확히 승인 논문 3편의 SHA-256·판본·버전과 일치. Netlify 비밀 보호된 운영 JSON 자체는 직접 읽거나 JSON.parse하지 않았다. 실제 운영 검색 성공 전 원격 원문의 유효성을 확정하지 않는다.
- 기존 Vector Store 유지. 재생성·PDF 업로드 없음. 연구 검색 활성 설정, 업로드 비활성 설정의 입력본 일치 확인.
- 로컬 .env.server.local의 검색·업로드 비활성은 그대로다. .env.demo-production.local은 소유자의 콘솔 입력용 보조 파일이며 정상 개발 실행에는 불러오지 않는다.
- 비밀값을 VITE_ 변수·소스·보고서·로그·Git·백업으로 옮기지 않았다. 환경설정 파일은 Git 제외 유지.

## 6. 남은 확인과 제한

- 접근 인증은 사용자가 정상 완료했다고 확인했다. 이후 접속 시에는 사이트 소유/허용 팀 계정으로 로그인한 뒤 같은 운영 주소로 재접속한다. Netlify 접근 인증과 앱 Firebase Google 인증은 별개다.
- 테스트 학생 Google 로그인/학생 홈은 사용자 확인 및 실제 함수 요청으로 확인했다. AI 2턴·승인 검색·카드 표시는 OpenAI 인증 문제 해결 뒤 별도 검증해야 한다.
- 운영 비로그인 chat/research-search는 모두 앱 JSON 401/AUTH_REQUIRED를 확인했다. 초기 Netlify 보호 HTML 401과 구분했다.
- 오늘 승인된 호출 한도를 다 쓰거나 실패하면 자동 재시도하지 않는다. 운영 JSON 문제나 서버 자격증명 오류가 드러나면 값을 출력하지 말고 원인만 기록한다. 이미 1회 배포했으므로 추가 배포는 별도 승인 사항이다.
- Git 전체 무결성 검사 미완료, 실제 모바일 카메라·사진 AI·플랫폼 전체 로그의 개인정보 부재는 미검증이다.

## 7. 오늘 권장하는 5~7분 수업 시연 순서

1. 0:00~1:00: 수업에 사용할 같은 Chrome에서 Netlify 정상 접근 인증을 유지하고 승인된 가상 테스트 학생 Google 계정으로 로그인한다. 개인 실명/기존 감정 기록을 화면에 노출하지 않는다.
2. 1:00~2:00: 마음 기록하기 → 마음색 선택. 색에 고정된 감정 의미를 부여하지 않음을 설명하고 건너뛰기 가능함을 보여준다.
3. 2:00~3:00: 감정 카드 또는 직접 입력. 감정을 선택하지 않고도 진행할 수 있음을 설명한다.
4. 3:00~4:00: 비식별 사진의 선택/탭 미리보기 또는 사진 없이 다음. 사진 AI 분석은 사용하지 않는다. 사진 원본 영구 저장을 설명하지 않는다.
5. 4:00~5:00: 가상 제목과 짧은 가상 글을 작성하고 AI 대화를 건너뛴다. 현재 운영 AI/RAG는 연결 오류로 오늘 제외한다고 정확히 설명한다.
6. 5:00~6:30: 최종 확인·수정 화면과 기본 비공개 원칙을 설명한다. 실제 클라우드 저장/조회는 이번 운영 검증에서 미실행이므로 ‘운영 저장 성공 확인’으로 소개하지 않는다. 오늘 저장을 하려면 같은 승인 테스트 계정의 새 가상 기록만 한 번 저장하고 결과를 직접 확인한다.

AI·RAG는 로컬 모의 검증 및 배포가 되어 있지만 운영 성공 시연에서 제외한다. 해당 성공 결과를 보여줘야 하는 수업이라면 현재 상태만으로 전체 목표 달성은 아니다.

## 8. 백업과 내일 재개

- 기존 백업 유지: C:/Dev/mind-color-backups/mind-color-webapp-phase43-20261202072219 (132개 파일·체크섬 재검증).
- 오늘 배포 전 백업 유지: C:/Dev/mind-color-backups/mind-color-webapp-demo-20261202162602 (136개 파일, 1,380,062 bytes, SHA-256 전부 검증).
- 배포 후 문서 포함 소스 백업 경로는 아래 최종 보존 기록에 추가한다. 비밀 환경설정·관리자 JSON·토큰·.tools·node_modules·dist·테스트 산출물 제외.
- Antigravity IDE/Codex에서 기존 프로젝트를 연 뒤 AGENTS.md와 이 문서를 먼저 읽는다. GitHub 버전으로 덮어쓰지 않는다.

~~~powershell
git status --short
git rev-parse HEAD
npm.cmd run local:check
npm.cmd run dev:netlify
~~~

로컬 주소 http://localhost:8888. 운영 입력용 .env.demo-production.local을 개발 환경에 가져오지 않는다. 내일 우선순위는 운영 OpenAI 인증 설정 정정 및 추가 배포 별도 승인 → AI/RAG·개인 저장 실제 검증 마무리 → Git pack 로컬 다운로드와 읽기 무결성 검사 → 필요한 회귀 검사다. 새 기능 개발은 이 확인 후 진행한다.

Git mmap 해결은 탐색기에서 .git/objects/pack을 ‘이 장치에 항상 유지’로 내려받고 동기화 완료를 확인한 뒤 git fsck --full --strict --no-progress를 읽기로 실행한다. 현재는 위험한 Git 복구나 체크포인트 커밋을 하지 않는다.

## 9. 복구 방법

Netlify Deploys에서 이전 ready 배포 6b0c21758eff14d6035bbcfe를 선택해 Publish deploy로 되돌릴 수 있다. 이는 운영 변경이므로 오늘 1회 한도 이후 자동 실행하지 않으며 필요 시 별도 승인을 받는다. 이전 배포에는 오늘 RAG 기능이 없을 수 있다. 로컬은 백업을 새 별도 폴더에 복사해 비교하고 현재 작업 트리를 덮어쓰거나 reset하지 않는다. GitHub Push로 자동 배포를 유발하지 않는다.

## 10. 배포 아티팩트 해시

| 파일 | SHA-1 |
| --- | --- |
| favicon.svg | 33213ed47fedf2a3fb082b68aeae063b073d6089 |
| index.html | 3bd5ccf575f1735e6ddf996e888061f1479daf4d |
| assets/index-CekikU9L.js | 6d52591f6b3da09b69844c10bee3a2a80cab7ac5 |
| assets/main-6elVFOPS.js | a330a5e2d11e9c08a2f042b2bea80f0e8e9178e8 |
| assets/main-l_qTAsJ7.css | a315bd4c5f52a5dd965f8cd691a5b557fedf11c4 |

이 파일에는 환경변수 실제 값·API 키·인증 토큰·개인키·승인 JSON 원문·학생 대화를 기록하지 않는다.

## 최종 운영 진단과 소유자 조치

- 배포된 함수에서 Firebase Admin 학생 인증을 통과한 뒤 OpenAI Responses 요청이 HTTP 401을 반환했다. 앱의 안전한 오류는 HTTP 503 / AI_UNAVAILABLE이다. 요청 모델 이름은 기존 지정 모델과 일치하며 실제 응답 모델·토큰 사용량은 없다.
- 401은 업스트림 인증 실패 근거다. 비밀 보호된 원격 키의 내용을 읽지 않았으므로 키 만료·취소·오입력·프로젝트/조직 문제 중 하나로 단정하지 않는다.
- 소유자 점검 경로: Netlify → mindcolorwebapp → Project configuration → Environment variables → OPENAI_API_KEY → Production / Functions. 유효한 서버 키가 입력됐는지 소유자가 직접 확인한다. 키를 채팅·VITE_·문서로 옮기거나 비밀 보호를 해제하지 않는다. 기존 Vector Store에 접근 가능한 프로젝트인지도 확인한다.
- 현재 실행 중 Functions에 정정 설정을 반영하려면 새 배포가 필요하지만 오늘 승인된 Production 1회를 이미 사용했다. 추가 배포·재시도는 수행하지 않았으며 별도 사용자 승인이 필요하다.
- 현재 운영 성공으로 확인한 항목: 활성 사이트/파일/6개 함수 반영, 사용자 학생 홈, 학생 요청의 서버 인증 통과, 비로그인 두 함수 JSON401 차단.
- 사용자에게 새 가상 기록 저장 후 새로고침 확인을 요청했으나 ‘지금은 저장 확인을 진행할 수 없음’ 응답. 저장을 강행하지 않았으며 기존 학생 기록을 수정하지 않았다.
- 일회용 콘솔 검증은 재실행하지 않는다. 비밀값 없는 결과는 .tools/demo-production-console-result.local.json, 요청 예산은 .tools/demo-production-api-attempts.local.json에 있다. .tools는 Git/외부 소스 백업 제외다.

## OPENAI 키 교체 후 추가 배포 및 검증

- 사용자가 `…uSrGTD` 프로젝트에서 발급한 키를 Netlify `OPENAI_API_KEY`에 등록했다고 알렸다. 키 값과 인증정보는 읽거나 기록하지 않았다.
- 환경변수 수정 시각이 기존 활성 배포보다 뒤인 것을 확인하고, 별도 승인에 따라 기존 사이트에 Production 배포를 정확히 1회 추가 실행했다.
- 추가 배포 ID: `6b0fe4ee6f3f3b0e868edf1e`. 상태 `ready`, 정적 파일 5개 SHA-1 일치, Functions 6개 반영 확인. GitHub Push와 자동 재배포 없음.
- 테스트 학생의 Firebase 인증과 요청 UID/`student` claim/프로젝트 대조를 통과했다.
- 실제 AI 채팅 요청 1회 결과: 앱 HTTP 503 / `AI_UNAVAILABLE`, OpenAI HTTP 401. 요청 모델은 `gpt-6-luna`, 실제 응답 모델과 토큰 사용량은 없음.
- 채팅 성공 시에만 RAG를 실행하는 조건에 따라 연구 검색 0회, File Search 0회. 기존 Vector Store와 승인 논문 3편은 변경하지 않았다.
- 자동 재시도와 추가 배포를 실행하지 않았다. 새 키가 OpenAI 인증 단계에서 거부되어 키와 Vector Store의 프로젝트 일치는 아직 확인할 수 없다.
- 다음 조치는 OpenAI 프로젝트의 실제 secret key인지, 만료·취소 여부, API key 권한과 Responses API 접근을 소유자가 확인하는 것이다. Netlify에는 키 이름·프로젝트 ID·`Bearer ` 접두어·따옴표가 아닌 secret 값만 Production/Functions 비밀 변수로 등록한다.
- 운영 검증 결과 파일에는 상태·호출 횟수·모델·사용량 메타데이터만 있으며 키·토큰·대화 원문·학생 개인정보를 포함하지 않는다.

## 2026-12-03 최종 Production 배포와 운영 검증

- 배포 소스: `6e956281ed99ab9dcc8aeb66f91cf7d9c96139ff` (`feat: add research RAG topics, views, and verification scripts`). 앱 소스는 깨끗했고 이 문서만 인계 갱신 상태였다.
- 운영 설정으로 새 빌드를 생성했으며 이전 검증 빌드와 정적 파일 5개 SHA-1이 모두 같고 실제 비밀값 포함 검사는 0건이었다.
- 기존 사이트 `https://mindcolorwebapp.netlify.app`에 승인된 Production 배포를 정확히 1회 실행했다. 새 활성 배포 ID는 `6b1039b5fccd766f0cdc0f55`, 상태 `ready`, 정적 파일 해시 일치, Functions 6개 반영, 기존 Netlify SSO 보호 유지 확인. GitHub Push와 자동 재배포 없음.
- 승인된 테스트 학생 세션의 UID/`student` claim/프로젝트를 요청 전 검사했다. 비로그인 `chat`과 `research-search`는 모두 앱 JSON HTTP 401 차단을 확인했다.
- 운영 AI 채팅 2회 모두 함수 HTTP 200 / OpenAI HTTP 200. 모델은 `gpt-6-luna`. 첫 턴 사용량 672 입력·200 출력·872 합계, 둘째 턴 730 입력·108 출력·838 합계. 전체 1,402 입력·308 출력·1,710 토큰.
- 둘째 턴은 `turns=2`, `priorTurnCount=1`, `contextMessageCount=3`으로 이전 대화 전송을 확인했다. 모델 답변이 첫 입력의 핵심 단어를 직접 되풀이하지 않아 의미적 맥락 참조 자동 판정은 `false`였다. 호출 제한을 모두 사용했으므로 재시도하지 않았다.
- RAG 연구 검색 1회는 함수 HTTP 200 / `status=ok`. 승인된 `colour-emotion` 논문 카드 1개가 반환됐고 제목·저자·DOI·판본·검토 주장·실제 인용문·범위 제한 및 화면 카드 표시가 모두 승인 목록과 일치했다. 검색 후 채팅 화면 유지 확인.
- 운영 검증 호출은 Responses 3회(채팅 2 + 연구 검색 1), File Search 1회이며 자동 재시도 0회. 연구 응답은 모델 토큰 사용량과 업스트림 HTTP 숫자를 외부 응답에 노출하지 않으므로 함수 200과 검증된 검색 결과를 기록하고 해당 값은 추정하지 않는다.
- 2026-12-03 공식 Standard 요금 기준 채팅 토큰 비용은 약 USD 0.0002942, File Search 도구 비용은 USD 0.0025. 알려진 소계는 USD 0.0027942이고 RAG 모델 토큰까지 포함한 보수적 예상은 약 USD 0.0034~0.0036이다.
- 학생 홈·기록·채팅 내비게이션 스모크 확인, page error 0, console error 0, 예상 밖 Function 요청 차단 0. 기존 개인 기록의 생성·수정·공유·제출, 교사/관리자 운영 흐름, 실제 카메라는 운영 데이터 보존을 위해 이번 검증에서 실행하지 않았다.
- 운영 학생 개인 기록·학급·역할·Rules·Vector Store·논문 변경 없음. 정상 서버 흐름의 익명화된 `aiUsage` 쿼터 기록만 최대 3회 갱신될 수 있다. COSS UI와 디자인 변경 없음.
- 최종 비밀정보 제외 소스 백업: `C:/Dev/mind-color-backups/mind-color-webapp-final-production-20261203`. API 키·토큰·서비스 계정·`.env*` 실제 파일·`.tools`·빌드/테스트 산출물은 제외하고 모든 복사본 SHA-256을 대조한다.

## 최종 보존 기록

- 배포 후 소스·테스트·문서 백업: C:/Dev/mind-color-backups/mind-color-webapp-demo-postdeploy-20261202-1796201512488
- 백업 대상 137개 파일, 원본과 복사본 SHA-256을 전부 대조한다. 비밀 환경설정·인증 파일·.tools·빌드/테스트 산출물은 제외한다.
- 운영 배포본은 앞의 배포 ID와 빌드 해시로 식별하며, 내일 개발할 작업본에는 이 최신 인계 문서가 추가되어 있다.
