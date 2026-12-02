# 2026-12-02 수업 시연 운영 배포 및 개발 인계

최종 결과: 기존 사이트 Production 배포 1회 성공. 사용자 브라우저의 학생 로그인 및 운영 비로그인 함수 차단 확인. 첫 실제 채팅은 OpenAI HTTP 401로 실패하여 재시도하지 않았고, RAG·두 번째 채팅은 실행하지 않았다. 운영 개인 저장은 사용자가 지금 진행할 수 없다고 답해 미검증으로 남긴다. AI·RAG를 오늘 성공한 시연 기능으로 안내하지 않는다.

이 문서는 오늘 작업의 최신 기록이다. 과거 문서의 ‘운영 미배포·환경변수 누락’ 상태는 아래 실제 확인 결과로 갱신한다. 배포 성공과 사용자 브라우저의 인증·기능 성공은 구분한다.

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

## 최종 보존 기록

- 배포 후 소스·테스트·문서 백업: C:/Dev/mind-color-backups/mind-color-webapp-demo-postdeploy-20261202-1796201512488
- 백업 대상 137개 파일, 원본과 복사본 SHA-256을 전부 대조한다. 비밀 환경설정·인증 파일·.tools·빌드/테스트 산출물은 제외한다.
- 운영 배포본은 앞의 배포 ID와 빌드 해시로 식별하며, 내일 개발할 작업본에는 이 최신 인계 문서가 추가되어 있다.
