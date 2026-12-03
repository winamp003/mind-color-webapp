# 오늘의 마음색 개발 지침

## 현재 범위 – 4-2단계 논문 근거 검색
- Vite + Vanilla JavaScript ES modules. React와 UI 프레임워크를 추가하지 않습니다.
- 기존 학생·교사 화면과 디자인을 유지하며 Authentication, Firestore, 사용자 권한을 연결합니다.
- 사용자가 2단계 재검증 후 3단계 Netlify Functions/Responses API 멀티턴 구현을 승인했습니다. 이전 단계의 연결 금지는 이 범위에서 갱신됩니다.
- 실제 학생 데이터는 사용하지 않습니다. 실제 Firebase 프로젝트/키가 없으면 생성하거나 추측하지 않고 접근을 차단합니다.
- 4-2단계는 기존 학생 UX 확인 후 운영자 승인 논문과 File Search를 로컬 모의 응답으로 검증합니다. 실제 OpenAI 호출, Vector Store 생성·파일 업로드, Netlify Production 배포, GitHub 푸시는 사전 승인을 받습니다. 학생 입력이나 사진을 검색에 전달하지 않습니다.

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
- 미리보기는 탭 메모리에 두고, 명시적으로 동의한 학생이 분석 버튼을 눌렀을 때만 변환된 사진을 전송합니다. 파일명, 사진, 설명 초안을 Firestore나 별도 파일 저장소에 기록하지 않습니다.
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
- 사진 바이트와 파일명은 채팅에서 받지 않습니다. 학생이 확인한 사진 설명과 자기표현은 학생이 대화에 포함할 항목을 따로 선택한 경우에만 사용합니다. 전송과 교사 공유는 별개입니다.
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

## 3단계 실제 API 연결 검증 (2026-11-29)
- 현재 사용자 요청은 실제 OpenAI 호출과 멀티턴 검증입니다. RAG/멀티모달/UI/Firestore Rules를 변경하지 않습니다. 실제 성공 전에는 3단계를 완료로 표시하지 않습니다.
- 최신 Netlify 조회에서 Functions 서버 변수 여섯 개가 없었고 사용자가 설정 중이라고 답했습니다. 값을 채팅에 요구하지 않으며 콘솔 설정 후 존재/범위/모델 일치 여부만 재확인합니다.
- scripts/verify-live-chat.mjs는 명시적 --confirm-live 및 학생 UID가 있어야 브라우저를 열고 가상 입력 두 턴을 전송합니다. 실제 키·토큰·대화 원문·continuation·스크린샷·trace는 출력/저장하지 않습니다. 서버가 반환한 모델/사용량/오류와 맥락 개수만 수집합니다. test-results는 Git 제외입니다.
- 운영 반영은 이전 사용자 배포 제한을 존중해 준비 후 확인합니다. 환경변수 저장은 현재 실행 중 함수 반영과 다르므로 새 배포가 필요합니다. Netlify 접근 보호를 해제/우회하지 않습니다.
- 서버 logger 부재와 호스팅/관측 로그 검증은 구분합니다. 로그 원문은 출력하지 않으며 실제 점검이 없으면 미검증으로 남깁니다. 설정/검증 순서는 docs/OPENAI_LIVE_CHECK.md를 따릅니다.
- 이번 최종 준비 검증은 단위95/Rules25/Emulator+Chrome통합29/빌드 통과입니다. 실제 OpenAI 호출은 미실행이며 오류 코드·실제 응답 모델·토큰 사용량은 미측정입니다. logger 부재 소스 확인과 운영 플랫폼 로그 검증을 구분합니다. 운영 배포와 원격 환경변수 변경은 하지 않았습니다.

- 설정 완료 알림 후 최신 실제 조회: OPENAI_API_KEY/CHAT_SESSION_SECRET만 Production/Functions 비밀 변수로 등록됨. OPENAI_MODEL, FIREBASE_PROJECT_ID/CLIENT_EMAIL/PRIVATE_KEY와 필수 웹 Firebase 네 항목은 미등록. Secrets Controller is_secret=true의 Production 값은 외부 CLI/API에서 마스킹되므로 길이·형식·인증을 그 문자열로 판정하지 않습니다. 값을 노출하려고 secret flag를 해제하거나 dev로 복사하지 않습니다. 실제 원본의 적합성은 배포 후 기존 서버 처리로 확인하며 아직 배포/실제 호출하지 않았습니다.

## 승인된 실제 3단계 배포와 대기 결과
- 사용자가 공개 설정 6개 정상화 및 기존 사이트 운영 배포를 최종 승인했습니다. 같은 승인을 다시 요청하지 않습니다. 환경변수 생성은 Netlify API 403으로 실패했고 삭제/변경은 없었습니다.
- 승인된 검증 dist와 Functions를 직접 운영 배포했고 6b0bcb8be03158e5203e0d94의 활성 ready·파일 해시·함수 업로드 확인을 완료했습니다. 공개 자동 빌드 설정 미완료와 실제 배포 성공을 구분합니다.
- 서버 여섯 변수는 Production/Functions에 모두 등록됐고 is_secret=true로 마스킹됩니다. 모델/프로젝트 실제 값·실제 PEM 적합성은 런타임 확인이 필요합니다. 테스트용 LF/escaped\n/CRLF PEM 파싱·SDK 초기화는 성공했습니다.
- 자동 브라우저 대기 시도는 실제 AI 요청 전에 종료됐습니다. 사용자가 기존 Chrome의 학생 홈/대화를 보고 있다고 답했으나 독립 검증 세션에는 탭이 없어 인증을 확인하지 못했습니다. 배포나 권한을 반복하지 않고 로그인된 원래 Chrome에서 안전한 콘솔 검증으로 전환했습니다.
- .tools/browser-live-chat-check.local.js는 코드만 클립보드에 준비했고 대상 UID 원문도 해시로 치환했습니다. 현재 가상 두 턴 결과 JSON 다운로드를 기다립니다. 실제 API 성공·토큰 수는 파일 검증 전 미검증이며 단계 완료로 표시하지 않습니다.

## 최신 운영 검증: Firebase Admin 자격증명 파싱 실패 (2026-11-29)

이 항목이 아래 과거 준비·배포 이력보다 최신입니다. **3단계 실제 API 연결은 미완료**입니다.

- 승인된 운영 배포 `6b0c21758eff14d6035bbcfe`: 활성 ready, 정적 파일 해시, chat/admin-users/student-start 함수 업로드 확인.
- 기존 `ERR_REQUIRE_ESM` 시작 실패는 jwks-rsa의 jose 로딩을 동적 import로 보완해 해결했습니다. 정확한 의존성 버전/파일 해시를 검사하는 postinstall 스크립트를 사용하며 의존성 버전은 변경하지 않았습니다. require(ESM)을 비활성화한 런타임 및 실제 RSA/JWKS 검증을 통과했습니다.
- 이미 생성한 대화 컨트롤러도 현재 fetch를 사용하게 수정했습니다. 정상 앱 경로의 요청을 검증 도구가 관찰하며 테스트 UID·가상 문구를 전송 전에 검사합니다.
- 사용자 로그인 브라우저의 최신 다운로드 결과: 비로그인 요청은 앱 JSON `401 / AUTH_REQUIRED`로 차단 성공. 학생 요청은 `503 / NOT_CONFIGURED`, `stage: admin-initialization`, `firebaseCode: app/invalid-credential`로 실패했습니다. OpenAI 응답/모델/사용량 메타데이터는 없으며 실제 API 성공으로 보고하지 않습니다.
- 환경변수의 존재와 이 초기화 경로를 SDK 소스에 대조하면 운영 FIREBASE_PRIVATE_KEY의 개인키 파싱 실패입니다. 로컬 서비스 계정 JSON은 스키마/키 파싱/웹 프로젝트 일치 검사를 통과했습니다. 로컬 키를 운영에 올리거나 값을 출력하지 않았습니다.
- Netlify Production / Functions의 FIREBASE_PRIVATE_KEY에는 서비스 계정 JSON의 private_key 값만 등록합니다. 바깥 따옴표·쉼표·JSON 전체·Windows 경로는 제외합니다. 실제 줄바꿈과 문자열 \n을 지원합니다. FIREBASE_CLIENT_EMAIL은 같은 JSON의 client_email을 사용합니다. 키/JSON을 채팅으로 보내지 않습니다.
- 현재 Netlify 환경변수 수정 API는 권한 거부 상태입니다. 소유자가 관리 화면에서 해당 값을 정정하고 저장 완료를 알린 뒤 기존 승인 범위에서 재배포하고 가상 두 턴 검증을 재개합니다. 공개 VITE_FIREBASE_* 자동 빌드 설정 문제도 별도로 남아 있으며 현재는 검증한 로컬 dist를 배포했습니다.
- 이번 재검증: 단위 103개, 보안 규칙 25개, Auth/Firestore Emulator + Chrome 통합 29개 통과. npm run build 성공(약 663 kB 번들 경고). 에뮬레이터/모의 OpenAI 통과를 실제 API 성공으로 취급하지 않습니다.
- 사용자 역할·학생 기록·학급·Firestore Rules는 이번 수정/배포로 변경하지 않았습니다. Rules SHA-256: 50c30334b4ce2db0da91df30f1a9c18ad9e0358c82667f79b73fc7b0b6ba9476.
- 인증 진단은 단계·허용된 SDK 오류 코드·프로젝트 일치 여부만 반환합니다. 키·토큰·오류 원문은 응답과 로그에 포함하지 않습니다. 운영 전체 관측 로그의 개인정보 부재와 실제 두 턴 맥락 유지/토큰 수는 아직 미검증입니다.

## Firebase 키 정정 후 재검증: 배포 생성 403 (2026-11-29)

이 항목이 이전 개인키 파싱 실패 기록보다 최신입니다. 사용자가 Netlify의 FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY 정정을 알렸으며 비밀값 자체는 조회·출력하지 않았습니다.

- OPENAI_API_KEY / OPENAI_MODEL / CHAT_SESSION_SECRET / FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY 여섯 변수 모두 Production 엔트리와 Functions 범위, 비밀 보호 설정을 확인했습니다. 등록 확인은 원본의 유효성 검증이 아닙니다.
- npm run build 성공. 서버 소스 변경은 없으며 기존 JWKS 런타임 호환 패치 확인도 통과했습니다.
- 기존 승인 범위에서 운영 재배포를 시도했으나 배포 생성 API POST가 HTTP 403 Forbidden으로 거부됐습니다. 안전한 HTTP 추적에서 사이트·환경변수 GET은 200, CREATE_DEPLOY POST는 403임을 확인했습니다. 헤더·본문·비밀값·오류 원문은 추적/저장하지 않았습니다.
- 현재 CLI 사용자와 사이트 소유자·팀 소유자 일치, 운영 배포 잠금 false, prevent_non_git_prod_deploys false, 사이트 정상 상태를 읽기로 확인했습니다. NETLIFY_AUTH_TOKEN 환경변수의 로그인 덮어쓰기도 없습니다. 거부 원인을 토큰 범위·SSO·계정 정책 중 하나로 확정하지 않습니다.
- 기존 활성 배포 6b0c21758eff14d6035bbcfe는 계속 ready입니다. 새 배포 완료 또는 정정한 키의 런타임 반영을 성공으로 보고하지 않습니다. Netlify CLI 재인증 후 재시도해야 합니다.
- 승인된 테스트 계정 한 명의 Auth 서버 조회에서 student 역할·disabled=false를 확인했습니다. 읽기만 수행했고 역할·학급·학생 기록·Rules는 변경하지 않았습니다.
- 이번 실제 AI 요청은 실행하지 않았습니다. 정정한 키의 운영 인증 성공, OpenAI 오류/응답 모델/토큰 수, 두 턴 맥락은 미검증이며 3단계 미완료입니다. 이전 개인키 파싱 실패를 정정 후에도 재현했다고 주장하지 않습니다.
- 사용자가 Windows PowerShell에서 npx.cmd netlify-cli login --new로 사이트 배포 권한이 있는 계정의 CLI 접근을 다시 승인한 뒤 알리면, 기존 승인 범위에서 재배포와 브라우저의 가상 두 턴 검증을 재개합니다. 토큰·비밀번호를 채팅에 요구하지 않습니다.

## CLI 재인증 후 검증: 배포 POST 403 유지 (2026-11-29)

이 항목이 이전 재인증 안내보다 최신입니다. 재인증 후 CLI 로그인, 연결된 mindcolorwebapp 사이트, 현재 사용자와 사이트/팀 소유자 일치를 읽기로 재확인했습니다. 서버 여섯 변수도 Production/Functions 등록 상태입니다. 기존 환경변수와 Netlify 배포 설정은 변경하지 않았습니다.

같은 승인 범위의 재배포에서 CREATE_DEPLOY POST가 다시 HTTP 403 Forbidden을 반환했습니다. 비밀값·헤더·본문 없이 작업명/메서드/상태만 수집했습니다. 배포 잠금 및 Git 외 운영 배포 차단은 false이며 별도 NETLIFY_AUTH_TOKEN 환경변수의 덮어쓰기도 없습니다. 설치된 캐시 CLI는 27.20.1 하나라서 다른 이전 CLI를 잘못 선택한 문제도 확인되지 않았습니다. 재인증이 쓰기 권한 문제를 해결했다고 보고하지 않습니다.

기존 활성 배포 6b0c21758eff14d6035bbcfe와 현재 검증한 로컬 빌드는 유지됩니다. 사용자의 일반 Windows PowerShell에서 아래 안전한 기존 도구를 실행하도록 요청했으며, 수동 실행 결과와 실제 활성 배포를 확인한 후 가상 두 턴을 진행합니다.

```powershell
node .tools/deploy-approved-phase3.mjs --approved
```

이 도구는 기존 사이트의 현재 dist/Functions 배포만 수행하며 환경변수/Netlify 설정/계정 역할/학급/개인 기록/Rules를 수정하지 않습니다. 결과에는 허용된 상태만 출력하고 원문 CLI 오류는 숨깁니다. 실제 AI 요청, 정정한 키의 운영 유효성, 응답 모델/사용 토큰, 두 턴 맥락은 이번 재시도에서도 미검증입니다. 3단계는 미완료입니다. 새로운 RAG/멀티모달 기능은 구현하지 않습니다.

## GitHub 배포 브랜치 반영 준비

Netlify의 연결 저장소가 winamp003/mind-color-webapp이고 운영 배포 브랜치가 main임을 읽기로 확인했습니다. git fetch origin 재시도 성공 후 로컬 main과 origin/main의 기존 커밋 차이는 0/0이었으며, 미커밋 파일 16개가 이번 반영 대상입니다. 사용자가 비밀정보 검사와 빌드 통과 후 커밋·푸시를 명시적으로 승인했습니다.

npm run build와 단위 테스트 103개가 통과했습니다. 실제 키처럼 보이는 두 테스트 입력은 실행 중 생성하는 가상 fixture로 바꿨고 외부 API를 호출하지 않습니다. .env.local, 관리자 로컬 JSON/인증 경로, 서비스 계정 JSON, .tools, dist, 테스트 결과는 기존 .gitignore로 제외합니다. git check-ignore와 git ls-files를 대조하고 커밋 직전 인덱스 내용도 검사합니다. 기존 파일이나 Netlify/Firebase 설정을 삭제하지 않습니다.

사용자가 VITE_FIREBASE_PROJECT_ID 등록을 알렸으나 현재 사이트·팀 공유 변수 조회에서는 새 등록을 확인하지 못했습니다. 이 항목은 미확인 상태로 남기고 설정을 임의로 수정하지 않습니다. 소스 반영과 Netlify 배포·서버 자격증명 유효성·실제 OpenAI 두 턴 성공은 별도로 검증합니다. 3단계 실제 연결은 아직 미완료이며 RAG/멀티모달은 범위 밖입니다.

## 최신 지침: Netlify 추가 배포 중지·로컬/Vercel 준비

- 사용자가 Netlify 크레딧 소진으로 추가 Netlify 배포를 금지했습니다. 과거 승인된 운영 배포/푸시/유료 두 턴 요청을 이번 작업에 재사용하지 않습니다.
- 현재는 로컬 Netlify Dev offline, 공통 코어를 재사용한 Vercel Node.js 진입점, 환경별 같은 출처 경로, 테스트·제출 문서만 준비합니다. React/Next.js, RAG/멀티모달은 추가하지 않습니다.
- 유료 OpenAI 실제 호출, GitHub 푸시, Vercel 프로젝트 생성·실제 배포는 각각 준비를 마친 뒤 사용자의 최종 승인을 받습니다. 이번 작업에서는 실행하지 않습니다.
- `.env.server.local`은 서버 전용 실제 비밀 파일이며 `.env.server.example`은 빈 예시만 공유합니다. 비밀값·토큰·대화 원문·서비스 계정 경로 원문을 로그에 출력하지 않습니다.
- Netlify 설정/기존 학생 기록/Rules는 보존합니다. Vercel에서도 verifyIdToken(token,true), student, UID 결합 continuation과 Firestore 이용 제한을 유지하고 운영 에뮬레이터 모드를 차단합니다.
- 새 GitHub 푸시 전 Netlify 자동 빌드가 다시 실행되지 않도록 확인해야 합니다. 외부 설정은 별도 확인 없이 임의로 삭제하거나 변경하지 않습니다.
- 최신 실행·수동 설정·미검증 범위: docs/PHASE3_LOCAL_VERCEL.md, 제출 요약: docs/FINAL_SUBMISSION.md. 실제 API 성공 전에 3단계를 완료로 표시하지 않습니다.
- 이번 실제 실행 결과: 단위122/UI9/Rules25/Auth통합31/빌드 통과. Vercel 경로 컴파일·서버 비밀 canary 유출0·로컬 Netlify HTTP200/401/403 확인. 실제 서버 설정은 NOT_READY이며 유료 호출/푸시/배포 미실행. 로컬 점검 서버는 종료했습니다. 부가 Netlify Database 초기화 경고는 별도 미해결로 기록합니다.

- 승인 후 새 GitHub 푸시에서도 Netlify 금지를 유지해야 합니다. 최신 커밋 메시지의 [skip netlify] 또는 확인된 자동 빌드 중지를 사용하고, 기본 Netlify 설정/사이트를 삭제하지 않습니다. 현재는 커밋·푸시를 실행하지 않습니다.

## 최신 영구 지침: 중간 저장·백업·중단 복구 (2026-12-03)

이 프로젝트의 모든 개발 작업에 적용한다. 기존 지침과 미커밋 작업을 보존하며, 과거의 배포·Commit·Push 승인을 새 작업에 재사용하지 않는다.

### 작업 시작 전
- Git HEAD·status와 수정·신규·삭제 파일 목록을 확인한다. 현재 작업본을 Git 버전으로 덮어쓰지 않는다.
- `docs/DEMO_HANDOFF_20261202.md`, `docs/WORK_STATUS.json`과 해당 단계 문서를 읽고 완료·진행 중·미완료·실패를 구분한다.
- 수정 전에 시작 전 백업을 생성하고 SHA-256 검증까지 완료한다. 기존 백업을 덮어쓰거나 삭제하지 않는다.

### 작업 진행 중
- 수정 파일은 즉시 디스크에 저장한다. 저장되지 않은 IDE 버퍼나 대화 기록만을 복구 수단으로 삼지 않는다.
- 주요 기능 구현 직후와 긴 테스트 시작 전에 `in-progress` 백업을 생성한다.
- 작업이 길어지면 약 15분마다 가능한 작업 경계에서 파일·진행 상태·인계를 저장하고 중간 백업을 생성한다. 도구 실행 중이면 제어가 돌아온 첫 안전한 경계에서 수행한다.
- 이 규칙은 작업 경계에서 실행하는 절차다. 별도의 OS 자동 저장 서비스·백그라운드 타이머를 설치한 것으로 설명하지 않는다.
- 완료·진행 중·미완료·실패, 최근 변경 파일, 실행 중/중단된 명령, 실제 테스트 결과와 다음 재개 지점을 `docs/WORK_STATUS.json`과 인계 문서에 수시로 기록한다.
- 테스트가 실패해도 당시 수정 코드·재현 조건·안전한 오류 코드·원인을 보존하고 `failed` 백업을 생성한다. 원문 로그의 비밀값·토큰·학생 입력을 복사하지 않는다. 실패를 성공으로 덮어쓰지 않는다.

### 백업 도구와 개인정보
- 기본 위치는 `C:/Dev/mind-color-backups/`다. `scripts/backup-workspace.mjs`를 사용한다. 예:
  - 시작 전: `node scripts/backup-workspace.mjs --stage admin-2a --status before`
  - 중간: `node scripts/backup-workspace.mjs --stage admin-2a --status in-progress`
  - 실패 보존: `node scripts/backup-workspace.mjs --stage admin-2a --status failed`
  - 완료: `node scripts/backup-workspace.mjs --stage admin-2a --status completed`
  - 재검증: `node scripts/backup-workspace.mjs --verify <백업폴더>`
- 폴더명은 단계·상태·Asia/Seoul 날짜/시각·KST·고유 접미사를 포함한다. 같은 이름이 있으면 중단하고 새 백업을 만든다. 기존 폴더/사본을 갱신하지 않는다.
- 허용된 추적 소스·테스트·문서와 신규 미추적 소스를 포함한다. `.env*`(예시 포함), API 키·토큰·인증정보·서비스 계정·개인키·학생 개인정보·원문 대화·사진·개인 기록·데이터 내보내기는 제외한다. 실제 학생 정보를 소스나 인계에 기록하지 않는다.
- `.git`, `.tools`, node_modules, dist, 원문 로그, Emulator 데이터, 테스트 산출물은 소스 백업에서 제외한다. 테스트는 허용된 요약·실행 시각·결과·소스 해시와 원본 결과 경로만 보존한다.
- 기존 문서의 계정 식별자·비합성 이메일은 원본을 변경하지 않고 백업 사본에서 가린다. 매니페스트의 `sourceSha256`과 사본 `sha256`, 비식별화 건수를 구분한다. 가린 사본을 원본과 바이트가 같은 복사본이라고 보고하지 않는다.
- 민감 패턴·허용되지 않은 파일·link/경로 이탈·원본 변경이 확인되면 완료 처리하지 않는다. 자동 패턴 검사만으로 임의의 학생 개인정보 부재가 증명됐다고 주장하지 말고, 불명확한 자료는 소스에 넣거나 백업 대상으로 추가하기 전에 확인한다.
- 백업마다 Git HEAD·변경 목록·제외 정책·단계·상태·시각과 파일별 SHA-256을 기록한다. 사본·매니페스트 checksum을 재검증하며 실패 디렉터리는 삭제하지 않고 완료 manifest가 없는 미완료본으로 남긴다.
- 백업이 실패하면 새 수정이나 긴 테스트를 계속하지 않고, 현재 상태와 안전한 실패 원인을 보존해 백업부터 해결한다.

### 작업 완료 후
- 최신 소스·테스트·규칙·인계 문서를 저장하고, Git 상태와 변경 파일, 실제 실행한 테스트와 미검증/실패, 다음 작업을 기록한다.
- 신규·수정 파일을 모두 포함한 `completed` 최종 백업과 SHA-256 검증을 완료한 뒤에만 종료하고 경로·파일 수·검증 결과를 보고한다.
- 최종 백업 뒤 소스·테스트·인계가 바뀌면 새 최종 백업을 생성한다. 백업 경로를 문서에 뒤늦게 추가한 경우에도 그 변경을 포함해 다시 백업한다.
- 과거 322개 회귀 결과와 이번 백업 도구 검증을 구분한다. 재실행하지 않은 과거 테스트를 이번에 실행했다고 보고하지 않는다.

### 중단 후 복구 순서와 실행 제한
- ① 현재 소스·Git HEAD/status 확인 → ② 최신 인계·진행 기록·백업 매니페스트 확인 → ③ 마지막 테스트 결과와 파일 시각·소스 해시 대조 → ④ 백업 무결성 확인 → ⑤ 미완료 작업부터 재개한다.
- 현재 수정 내용을 임의로 삭제하거나 이전 백업으로 덮어쓰지 않는다. Git reset/restore/clean/강제 pull을 복구 방법으로 사용하지 않는다. 비교가 필요하면 별도 경로에서 원본·백업을 보존한다.
- 별도 명시 승인 없이 Git Commit·GitHub Push·Netlify 등 배포·실제 OpenAI 호출·운영 Firebase 변경을 수행하지 않는다.
- 현재 관리자 2-A는 완료 상태로 보존한다. 이번 작업은 저장·백업 체계 정비이며 2-B 개발은 시작하지 않는다.
