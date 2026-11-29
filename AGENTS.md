# 오늘의 마음색 개발 지침

## 현재 범위: 3단계
- Vite + Vanilla JavaScript ES modules. React와 UI 프레임워크를 추가하지 않습니다.
- 기존 학생·교사 화면과 디자인을 유지하며 Authentication, Firestore, 사용자 권한을 연결합니다.
- 사용자가 2단계 재검증 후 3단계 Netlify Functions/Responses API 멀티턴 구현을 승인했습니다. 이전 단계의 연결 금지는 이 범위에서 갱신됩니다.
- 실제 학생 데이터는 사용하지 않습니다. 실제 Firebase 프로젝트/키가 없으면 생성하거나 추측하지 않고 접근을 차단합니다.
- Netlify Functions/Responses API는 현재 범위입니다. 실제 배포, 사진 업로드, 6주차 RAG/Vector Store와 9주차 멀티모달은 이번 작업에서 하지 않습니다.

## 인증과 권한: 반드시 유지할 규칙
- 계정 역할은 검증된 Firebase Auth 토큰의 Custom Claims `role`만 사용합니다. 허용 역할은 student, teacher, admin입니다.
- URL, 환경변수, localStorage, 수정 가능한 Firestore 프로필 필드를 권한 근거로 사용하지 않습니다.
- 교사·운영자 역할, 학급 구성원과 배정, enrollment mirror는 신뢰된 Admin SDK 환경만 변경합니다. 브라우저의 회원가입/역할 선택 UI를 만들지 않습니다.
- 인증 복원 전이나 로그아웃 상태에서 개인 기록을 불러오지 않습니다. 로그아웃/사용자 변경 시 구독, 초안, 사진, 피드백 입력 상태를 지웁니다.
- 학생은 자신의 privateRecords 경로만 접근합니다. 교사·운영자에게 개인 원본 읽기를 허용하지 않습니다.
- 교사는 Custom Claim과 해당 학급의 활성 교사 membership 둘 다 필요합니다.
- 사용자 프로필에 비밀번호를 저장하지 않습니다. 비밀번호나 인증 토큰·서비스 계정·키를 코드/로그에 출력하지 않습니다.

## 기록과 동의
- 개인 기록, 공유 사본, 제출 사본, 피드백은 서로 다른 문서입니다.
- 기본 비공개. 공유/제출 동의를 각각 명시적으로 받습니다.
- 공유 사본의 내용은 해당 학생의 개인 원본과 일치해야 합니다. 다른 학생 원본을 참조하거나 작성자를 변경할 수 없습니다.
- 제출 사본의 최초 내용과 생성 시각은 불변입니다. 개인 기록 수정이 제출 당시 자료를 덮어쓰면 안 됩니다.
- 제출 취소는 active=false로 교사 열람을 차단하고 사본은 보존합니다. 최초 사본을 재제출로 덮어쓰지 않습니다.
- 동의 철회 시 교사 목록·이미 선택된 상세·피드백 대상도 숨깁니다. 승인 학급이 바뀔 때 이전 학급의 상태가 섞이지 않아야 합니다.
- 사진과 파일명은 이번 단계에서 서버에 보내지 않습니다. 선택/압축/미리보기는 탭 메모리에서만 합니다.
- 사진이나 색으로 감정을 추론하지 않습니다. 학생이 직접 감정과 표현을 수정합니다. 긍정성·감정 종류·색상에 점수를 매기지 않습니다.

## 구현과 설정
- `src/firebase/client.js`, `auth.js`, `repository.js`에 설정/인증/데이터를 분리합니다.
- `src/domain.js`는 순수 입력 로직입니다. 1단계 `src/store.js`는 레거시이며 앱에 다시 연결하지 않습니다.
- Firestore 디스크 캐시는 켜지 않습니다. 사용자 입력은 escapeHtml로 렌더링합니다.
- `firestore.rules`의 기본 거부, 허용 키, UID 불변성, 서버 시각, 학급 승인, 동의/사본 규칙을 유지합니다.
- `.env.local`, 서비스 계정 JSON, `.tools`, 에뮬레이터 로그/데이터, 테스트 산출물은 커밋하지 않습니다.
- `VITE_FIREBASE_*`는 공개 웹 설정입니다. 관리자 역할이나 비밀을 넣지 않습니다.
- 향후 OpenAI 비밀은 Netlify Functions의 `OPENAI_API_KEY`만 사용합니다. `VITE_OPENAI_API_KEY`는 금지합니다.
- App Check는 인증/Rules를 대체하지 않습니다. 실제 프로젝트에서 등록·모니터링 후 enforcement하고, debug token을 소스에 넣지 않습니다.

## 검증과 보고
- `npm test`: 도메인/설정, `npm run test:e2e`: 무설정 차단 화면.
- `npm run test:rules`: Firebase Emulator 보안 규칙, `npm run test:firebase`: 규칙+실제 Auth 에뮬레이터+Firestore+Chrome 통합 검증.
- Java 21+, Node.js 22.12+가 필요합니다. 잠금 파일을 유지하고 `npm ci`를 사용합니다.
- Rules 변경 시 에뮬레이터에서 허용과 거부를 모두 검사합니다. 모킹만으로 실제 Rules 통과라고 보고하지 않습니다.
- 최소 검증: 비로그인 거부, 학생 간 개인 기록 격리, 역할 승격·학급 위조 차단, 미승인 교사 거부, 학생 본인 CRUD 중 허용한 작업, 공유 위조 차단, 제출 사본 불변, 동의 철회, 피드백 권한.
- UI 변경은 360/768/1440px와 키보드를 확인합니다. 브라우저 테스트는 업로드 입력을 사용하며 실제 카메라 하드웨어 검증과 구분합니다.
- 최종 `npm run build`를 실행합니다. 실제 실행한 테스트 결과와 미검증 항목을 분리하고 실패를 숨기지 않습니다.
- 학급별 공유 상태를 전역 비공개 상태로 오인시키지 않습니다. 이전 학생 enrollment는 inactive로 유지해 기존 동의를 철회하게 하되 새 공유/재활성화는 허용하지 않습니다.
- 교사의 오프라인/서버 미확인 캐시 기록을 표시하지 않습니다. 인증 브라우저 테스트 trace에 비밀번호를 남기지 않습니다.

## 3단계 대화 규칙
- 서버 OPENAI_API_KEY만 사용합니다. 실제 키를 요청/입력/출력/커밋하지 않습니다. OPENAI_MODEL 기본은 사용자가 지정한 gpt-6-luna이며 임의로 대체하지 않습니다.
- Firebase Admin verifyIdToken(token,true) 후 student claim만 AI를 호출할 수 있습니다. 운영의 에뮬레이터 토큰 수용을 금지합니다.
- 역할/모델/UID/임의 history를 클라이언트에서 받지 않습니다. 대화 상태는 UID 결합 AES-GCM, 30분/8턴, 탭 메모리만 사용합니다.
- 서버/클라이언트에서 토큰·키·대화·업스트림 오류 원문을 로그에 남기지 않습니다. Firestore에는 익명화된 이용 횟수만 둡니다.
- 기존 기록·사진·학급·프로필을 대화에 자동 첨부하지 않습니다. 직접 입력한 텍스트의 전송에 별도 동의를 받습니다.
- docs/SINGLE_AGENT.md의 확인된 5주차 원칙을 적용합니다. 학생 생각 먼저 확인, 최종 선택과 수정은 학생, 대필·단정·진단 금지, 한 번에 질문 하나.
- 종료/정정/거절을 존중합니다. 종료/로그아웃/계정 변경 때 미완료 요청을 취소하고 늦은 응답을 버립니다.
- 모의 OpenAI 응답 테스트를 실제 모델 품질 통과로 보고하지 않습니다. Netlify 핸들러 직접 검증을 실제 Netlify 배포 검증으로 보고하지 않습니다.
## Firebase 연결 점검 범위 (2026-11-28)
- 현재 요청은 기존 UI 유지와 Firebase 연결 점검입니다. 신규 AI/RAG/멀티모달 작업은 추가하지 않습니다.
- `.env.local`은 값/길이/일부 문자열을 출력하지 않고 필요한 변수의 존재 여부만 보고합니다. 브라우저 진단에서 URL·응답/오류 원문·console·trace·스크린샷을 남기지 않습니다.
- `npm run firebase:check`는 고정 가상 경로 익명 읽기만 수행합니다. SDK ready, 통신 완료, 배포된 Rules 검증, 계정 로그인/쓰기 성공을 구분합니다. timeout/unavailable/CONSUMER_INVALID를 보안 검증 통과로 보고하지 않습니다.
- 실제 Firebase 규칙 배포와 클라우드 권한 도구 --apply는 사용자 확인 없이 실행하지 않습니다. 명령을 안내하고 로컬 에뮬레이터에서는 가상 데이터만 사용합니다.
- 현재 결과와 수동 확인 절차는 docs/FIREBASE_CONNECTION_CHECK.md를 확인합니다. 과거 단계의 테스트 수와 이번 실행 결과를 섞지 않습니다.
## 본인 계정 단일 admin 초기 설정
- 현재 사용자 요청은 본인 계정 한 명의 실제 Custom Claim 확인과 승인 후 admin 등록입니다. 본인 운영자 계정은 @example.test 제한의 예외이며 실제 학생 데이터는 여전히 사용하지 않습니다.
- scripts/bootstrap-admin.mjs는 신뢰된 로컬 Auth 전용 도구입니다. 기본 inspect는 실제 getUser를 수행하며 기존 provision-user.mjs의 dry-run과 구분합니다.
- .admin-target.local.json/.admin-review.local.json/.admin-credential-path.local과 외부 인증 파일은 커밋하거나 원문 출력하지 않습니다. 대상 프로젝트·UID와 마스킹 이메일은 사용자 승인 확인에만 사용합니다. 키·토큰·전체 claims·오류 원문은 출력하지 않습니다.
- 실제 변경 전 읽기 전용 조회로 프로젝트/UID/이메일/현재 role을 검증하고 사용자의 명시적 확인을 받아야 합니다. 승인받은 대상만 적용하며 Firestore/학급/다른 계정은 변경하지 않습니다.
- 서버 getUser readback, 새 ID 토큰, 실제 운영자 UI 검증은 각각 구분합니다. 검사 실패/입력 부재를 admin 미등록이나 등록 완료로 단정하지 않습니다.
- 절차와 검증 기록: docs/ADMIN_BOOTSTRAP.md. 테스트는 합성 계정/Emulator만 사용합니다.
## 2026-11-29 권한 오류 회귀 방지
- observeSession은 stop()/refresh()를 제공합니다. 최초/명시 갱신은 force=true, 중첩 이벤트는 합치며 이전 epoch 응답을 버립니다. 로그아웃 시작에 stop()을 호출합니다.
- 인증 실패와 unapproved를 구분하고 acceptSession에서 상태/안전한 오류를 덮어쓰지 않습니다. 실패 시 개인 데이터 접근을 계속 차단합니다.
- 기존 --inspect --include-profile만 users/{uid}의 제한된 역할 메타데이터 읽기를 허용합니다. --apply와 혼용하지 않으며 사용자 문서 역할은 권한 근거가 아닙니다.
- 실제 인증 파일이 JavaScript 예제인지 서비스 계정 JSON인지 구분합니다. 예제의 require를 실행하거나 키/토큰/오류 원문을 출력하지 않습니다.
## Google 로그인/계정 연결
- GoogleAuthProvider와 signInWithPopup/linkWithPopup을 사용하며 initializeAuth에 browserPopupRedirectResolver를 유지합니다.
- 기존 계정 연결은 현재 UID/완료 UID/현재 세션 UID를 대조합니다. Google 이메일/표시 이름으로 role을 주거나 계정을 자동 병합/삭제하지 않습니다.
- role Custom Claims만 권한 근거입니다. Google 신규 로그인만으로 역할/학급/users 문서를 생성하지 않습니다.
- 명시 링크 뒤 refresh({preserveData:true})는 같은 UID·역할의 초안을 보존하고, 오류/다른 역할일 때 기존 정리·차단을 유지합니다.
- 실제 Google 계정 연결은 사용자의 팝업 인증으로 수행합니다. 테스트는 demo/loopback Emulator와 가상 Google IdP만 사용하고 provider credential/trace/video를 저장하지 않습니다.
- 실제 프로젝트의 Google 활성화와 localhost 승인 여부는 읽기로 확인했습니다. 127.0.0.1은 승인되지 않았으므로 로컬 사용 주소는 localhost입니다. 클라우드 Auth 설정 변경이나 실제 사용자 Google 연결을 테스트 통과로 보고하지 않습니다.
- 문서: docs/GOOGLE_LOGIN.md.
## 관리자 가입 승인 작업 (2026-11-29)
- 현재 사용자는 Google 신규 가입자의 관리자 승인 화면과 서버 구현을 명시적으로 요청했습니다. 앞선 브라우저 권한 부여 UI 금지 지침은 브라우저 직접 권한 변경 금지로 적용합니다. UI는 UID/이메일 확인만 받고 신뢰된 서버가 변경합니다.
- `netlify/functions/admin-users.mjs` → `server/user-approval-core.mjs` → Admin SDK 경로만 student/teacher를 부여합니다. admin 부여, 자동 승인, 클라이언트 users.role 쓰기, 학급 배정은 금지입니다.
- 토큰 검증과 최신 Auth role admin을 모두 요구하고, UID별 원자 예약/기존 claims 보존/전후 상태 해시/서버 readback을 유지합니다. Auth/Firestore 부분 실패를 완료로 보고하거나 무조건 재시도하지 않습니다.
- `.admin-target.local.json`의 기존 운영자 계정은 실제 admin 확인 완료입니다. 동생 UID 식별 확인은 최종 역할 변경 승인이 아닙니다. 실제 student 역할을 부여하기 직전에 별도 승인을 받습니다.
- 실제 배포된 Firestore Rules는 전체 거부이며 로컬과 불일치합니다. 규칙은 완화하거나 사용자 별도 승인 없이 배포하지 않습니다. 테스트 성공은 로컬 규칙의 Emulator 검증으로 구분합니다.
- Vite 로컬 브리지는 서버에서만 외부 관리자 JSON 경로를 읽습니다. `.env*`, `.admin-*`, `.tools`, 서비스 계정 JSON은 HTTP에서도 제공하지 않습니다. 브라우저 번들로 서버 모듈/관리자 인증을 가져오지 않습니다.
- 정확한 운영 명령과 실패 복구: docs/USER_APPROVAL.md. 승인 UI/API 테스트: tests/user-approval.test.js, tests/firebase-e2e/user-approval.spec.js. 학생 기록/기존 Google 로그인 회귀 검증을 유지합니다.

## Google 기본 학생 시작 정책 (2026-11-29 최신)
- 사용자가 관리자 개별 승인 대신 Google 로그인 후 '학생으로 시작' 버튼을 요청했습니다. 본인 클릭에 한해 검증된 서버가 해당 UID에 student만 초기화할 수 있습니다. 앞선 일반 학생 개별 승인 지침보다 이 요청을 우선합니다.
- 클라이언트는 UID/email/role/학급/반/번호를 전달하지 않습니다. student-start는 action:start만 받고 verifyIdToken(token,true)의 UID와 검증된 Google 공급자·이메일 인증 및 최신 Auth 계정을 사용합니다.
- teacher/admin/unknown/legacy 관리자 표시를 덮어쓰지 않습니다. 기존 student는 쓰기 없는 확인이며, 다른 claims는 보존합니다. 관리자 승인과 같은 UID별 원자 예약을 사용합니다.
- 미배정 학생은 자신의 개인 기록만 사용합니다. 학급·반·번호 배정 UI는 추후 작업이며 이번에는 배정 데이터나 Rules를 변경하지 않습니다. 공유·제출은 기존 학급 권한과 학생 동의를 계속 요구합니다.
- 실제 계정을 로컬 운영자 명령으로 미리 student로 부여하지 않습니다. 사용자가 웹앱의 학생 시작 버튼을 누르면 서버가 처리합니다. 실제 프로젝트 규칙 배포는 이전처럼 별도 사용자 승인이 필요합니다.
- 학생 시작 후 refresh({preserveData:true})로 새 claims를 읽습니다. 같은 UID unapproved 토큰 이벤트는 진행 요청을 지우지 않고 계정/역할 변경과 오류·로그아웃은 요청을 폐기합니다.
- 현재 설정과 검증: docs/STUDENT_START.md. 기존 관리자·학생·교사·Google 흐름을 유지하고 단위/Emulator/브라우저 테스트 후 빌드합니다.

## 승인된 실제 Firestore 규칙 배포 (2026-11-29)
- 사용자가 검증한 규칙·인덱스 배포를 명시적으로 승인했습니다. 같은 범위를 다시 승인받지 않습니다. 현재 활성 Rules는 로컬과 원본 SHA까지 일치하며 기본 거부와 역할/학급 조건을 유지합니다.
- Firebase CLI 전체 배포는 로컬 인증 IAM 부족으로403이었고 성공으로 기록하지 않습니다. 허용된 Firebase Rules REST create+release PATCH로 규칙만 실제 배포·서버 검증 완료했습니다.
- 인덱스는 `datastore.indexes.create` 부족으로 미완료(MISSING)입니다. Firebase 프로젝트 소유자 CLI 로그인이 필요하며, 로그인 완료 후 기존 승인 범위에서 인덱스만 배포합니다. IAM을 임의로 확대하지 않습니다.
- 실제 Auth 역할/학급/학생 기록은 변경하지 않았습니다. 실제 사용자 로그인·기록 저장은 미검증입니다. 정확한 실행 명령과 결과: docs/FIRESTORE_DEPLOYMENT.md.

## 학생 시작 오류 수정: 최신 승인·체험 정책 (2026-11-29)
- 사용자가 학생의 자기 student 역할 부여를 명시적으로 금지했습니다. 앞선 Google 자기 초기화 정책보다 이 요청을 우선합니다. `src/student-start.js`는 authSession refresh만 수행하고 역할 생성 API를 호출하지 않습니다.
- 호환 서버 startStudent도 getUser와 token의 student 일치만 확인하며 setClaims/reservation/학급/기록 쓰기를 하지 않습니다. 역할 변경은 기존 fresh-admin 승인 UI와 신뢰된 CLI에만 남깁니다.
- `src/entry.js`의 DEV 분기에서만 별도 demo-main을 가져옵니다. demo는 Firebase/AI 모듈 초기화, HTTP API, localStorage를 사용하지 않고 순수 메모리 가상 기록만 다룹니다. 운영 URL/환경/저장소 값으로 demo 또는 실제 역할을 활성화하지 않습니다.
- 학생 활동은 색→감정→사진선택→글→선택AI→확인·수정→최종저장입니다. journal-form은 이동만, journal-save-form만 실제 저장합니다. AI에 초안/사진을 자동 첨부하지 않으며 오류·미설정에서도 건너뜁니다. 저장 스냅샷과 편집/이동 잠금을 유지합니다.
- 실제 Firebase Rules는 기존 SHA50c30334…ba9476을 보존하며 재배포하지 않습니다. 학생/교사 권한·제출 사본·공유 동의/철회 규칙은 유지합니다.
- 단위85/개발브라우저9/Rules25/통합29/운영체험차단1/빌드 통과했습니다. 실제 학생 데이터/계정 역할은 변경하지 않았습니다. 실제 사용자 Google·클라우드 저장·Netlify 세션 검증과 에뮬레이터 결과를 구분합니다.
- 실제 Netlify 주소는 mindcolorwebapp.netlify.app이며 별도 브라우저에서는 비공개401입니다. 보호를 해제하거나 인증을 우회하지 않습니다. 공식 CLI 로그인 및 기존 사이트 ID 대조 후 검증된 수정본만 반영합니다. 비밀값·토큰·전체 환경변수 응답을 출력하지 않습니다.
- 최신 문서: docs/STUDENT_START.md. 예전 자기 초기화 문구가 남은 이력보다 최신 사용자 정책을 우선합니다.

## 학생 시작 최종 운영 반영 (2026-11-29)
- Netlify 활성 배포 6b0bb76d4d495bae1721fe31이 ready이며 기존 운영 주소와 일치합니다. index.html 및 세 번들 파일 SHA-1 일치와 admin-users/chat/student-start 업로드를 인증 API로 확인했습니다. 비공개 사이트 보호는 유지하며 사용자 Google 세션/클라우드 저장 성공과 구분합니다.
- Netlify 환경변수 저장은 Forbidden으로 미완료입니다. 검증된 공개 웹 설정 포함 dist 직접 배포이며 다음 자동 빌드 전 소유자가 VITE_FIREBASE_* 여섯 변수를 설정해야 합니다. 서버 Firebase/Admin 및 OpenAI 비밀은 미설정이며 임의 업로드하지 않습니다.
- Firebase Auth allowed domain에 mindcolorwebapp.netlify.app을 추가·서버 재조회했고 기존 도메인은 보존했습니다.
- 사용자에게 프로젝트/대상 UID/마스킹 이메일을 명시해 최종 승인을 받은 뒤 기존 로컬 users:approve로 동생 UID f6XOnNinnBPKQnG2sr7VytXwMGo2 한 명만 student로 실제 등록했습니다. 기존 claims 보존 및 별도 users:inspect/users:verify 성공을 확인했습니다. 역할 미변경이라는 이전 기록은 변경 전 이력이며 이 결과가 최신입니다. 다른 계정·학급·학생 기록·Firestore 규칙은 변경하지 않았습니다.
- 학생 브라우저의 권한 다시 확인/재로그인 후 화면·클라우드 저장은 사용자 확인이 남아 있습니다. 검증 결과와 정확한 명령은 docs/STUDENT_START.md를 따릅니다.
