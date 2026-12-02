# 오늘의 마음색 · 4-3단계

학생의 선택형 연구 근거 검색과 운영자 논문 관리는 [4-2단계 운영·검증 안내](docs/RESEARCH_RAG.md)를 참고하세요.

**최신 작업 범위: 로컬 검증 + Vercel 호환 준비.** Netlify 추가 배포를 중지합니다. 기존 Functions/설정/학생 기록은 유지하며, 실제 비용이 드는 호출·GitHub 푸시·Vercel 배포는 새 승인을 받아야 합니다. 로컬 서버 비밀은 Git 제외된 `.env.server.local`에 둡니다. [실행·환경변수·Vercel 설정](docs/PHASE3_LOCAL_VERCEL.md), [기말과제 제출 요약](docs/FINAL_SUBMISSION.md)을 우선합니다.

**3단계 로컬 실제 연결 검증 완료 (2026-12-01).** Firebase 에뮬레이터의 가상 학생 계정으로 OpenAI Responses API `gpt-6-luna` 실제 호출 두 턴이 모두 성공했습니다. 후속 답변에 첫 턴의 맥락이 반영됐습니다. [검증 결과](docs/PHASE3_RESULTS.md)

**현재 학생 이용 정책:** 관리자에게 학생 역할을 승인받은 계정만 ‘학생으로 시작’으로 진입합니다. 자기 역할 부여는 제거했습니다. 색→감정→선택 사진→글→선택 AI→확인·수정→저장을 연결했고, 무계정 개발 체험은 별도 메모리 모드입니다. [최신 실행·검증 안내](docs/STUDENT_START.md)가 이전 자기 초기화 설명보다 우선합니다.


**2026-11-29 학생 시작 수정본 배포 완료:** [운영 사이트](https://mindcolorwebapp.netlify.app)에 반영했습니다. 동생 계정 한 명의 student 승인은 사용자 최종 승인 후 실제 등록·서버 재검증까지 완료했습니다. Netlify의 VITE_FIREBASE_* 저장은 권한 거부로 미완료이며, 이번 배포에는 로컬에서 검증한 공개 웹 설정이 포함되어 있습니다. 다음 자동 빌드 전에는 사이트 소유자가 Netlify 환경변수를 설정해야 합니다. [배포·승인·재로그인 절차](docs/STUDENT_START.md)를 확인합니다.

**2026-11-29 Firestore 배포 결과:** 사용자 승인 후 Firestore 보안 규칙을 실제 프로젝트에 배포했고 서버 소스와 로컬의 정확한 일치를 확인했습니다. 인덱스는 로컬 인증의 생성 권한 부족으로 미완료입니다. [현재 배포 상태와 남은 명령](docs/FIRESTORE_DEPLOYMENT.md).


현재 기본 학생 흐름은 **Google 로그인 → 관리자 학생 승인 → 권한 다시 확인/학생으로 시작 → 개인 기록 사용**입니다. 학급·반·번호는 나중에 관리자가 배정하고, 배정 전 공유·제출은 제한됩니다. 교사·운영자 권한도 관리자 승인 절차를 유지합니다. [학생 시작 설정·실제 Firebase 규칙 배포 안내](docs/STUDENT_START.md)를 먼저 확인하세요.


Vite + Vanilla JavaScript, Firebase Authentication/Firestore, Netlify Functions + OpenAI Responses API로 구성한 학생 마음 표현 앱입니다. 학생은 마음색과 감정을 직접 선택하고, 필요할 때 AI 대화와 사진 관찰 설명을 사용할 수 있습니다.

실제 Firebase/AI 연결 정보는 저장소에 없습니다. Firebase 설정이 없으면 개인 기록을 차단하고, 서버 AI 설정이 없으면 안전한 안내를 표시합니다. 실제 학생 개인정보 대신 테스트 계정과 가상 데이터를 사용합니다.

## 실행

```sh
npm ci
npm run dev
npm run build
npm run preview
```

Node.js 22.12 이상이 필요합니다. `.env.example`의 Firebase 웹 항목을 `.env.local`에 입력한 뒤 개발 서버를 다시 시작합니다. 실제 값을 임의로 생성하지 않습니다. OpenAI 키는 요청하거나 소스에 넣지 않습니다.

Vite 개발 서버에는 관리자 승인 함수의 로컬 브리지가 있습니다. 전체 Netlify 함수 환경은 `netlify dev`로 실행할 수 있습니다. 2026-11-29 수정본을 실제 Netlify에 배포했고 활성 배포·정적 파일 해시·함수 업로드를 확인했습니다. 실제 사용자 브라우저 세션의 Google 로그인과 저장은 별도 확인이 필요합니다.

## 구현한 기능

- 학생: 홈, 사진 선택/촬영 입력·미리보기, 색상·감정 직접 선택/수정, 글쓰기·개인 기록, 학급별 공유·수행평가 제출과 철회.
- 교사: 승인 학급 현황, 동의한 공유 사본/제출 사본, 피드백.
- 인증: 이메일 로그인·로그아웃·새로고침 복원, Custom Claims 역할, 신뢰된 학급 배정, 개인/공유/제출/피드백 분리, 제출 당시 사본 보존.
- 대화: 학생이 입력한 텍스트만 명시적 동의 후 전송, 이전 맥락을 이어 질문 하나씩 제공, 정정/거절 존중 지침, 종료·초기화·취소와 계정 격리.
- 서버: Firebase 토큰 검증 후 학생만 허용, Responses API와 OPENAI_MODEL(기본 gpt-6-luna), 키 누락 안내, 암호화 상태, 이용 제한, 요청/출력 검증.
- 사진은 서버로 업로드하지 않으며 대화에 자동 첨부하지 않습니다. 대화는 개인 기록이나 교사 화면에 자동 저장/공유하지 않습니다.

## 서비스 원칙

사진이나 색으로 감정을 단정하지 않습니다. 학생이 자신의 감정 표현을 선택하고 수정합니다. 공유와 제출은 각각 동의한 기록에만 적용합니다. 감정 종류나 긍정적인 정도를 수행평가 점수로 매기지 않습니다. AI는 학생 대신 글을 완성하거나 진단하지 않도록 지침과 출력 검증을 둡니다. 실제 모델의 행동 검증은 실연결 후 추가로 필요합니다.

## 설정과 설계 문서

- [Firebase 설정·데이터 모델·보안 규칙](docs/FIREBASE_SETUP.md)
- [Netlify/OpenAI 서버 설정과 보안 경계](docs/OPENAI_SETUP.md)
- [5주차 강의 원칙 적용·행동 테스트 시트](docs/SINGLE_AGENT.md)
- [2단계 검증 기록](docs/TEST_RESULTS.md)
- [3단계 검증 결과](docs/PHASE3_RESULTS.md)

서버에는 OPENAI_API_KEY, OPENAI_MODEL, CHAT_SESSION_SECRET, FIREBASE_PROJECT_ID와 Firebase Admin 자격 증명 또는 ADC가 필요합니다. VITE_ 접두사는 Firebase 공개 웹 설정에만 사용합니다. 비밀 키를 VITE_ 변수에 넣지 않습니다.

## 검증

```sh
npm test                # 서버·클라이언트 단위 검증, OpenAI는 모의 응답
npm run test:e2e         # Firebase 무설정 접근 차단
npm run test:rules       # Firestore 보안 규칙
npm run test:firebase    # Auth/Firestore + 기존 UI + 서버 핸들러 + 대화 UI
```

에뮬레이터에는 Java 21 이상이 필요합니다. 이 Windows 환경에서는 Git에서 제외된 `.tools/java/`의 검증된 JRE를 사용합니다. 테스트 실행기는 로컬 demo-mind-color만 사용하고 임시 비밀번호/암호화 비밀을 메모리에서 생성합니다. 실제 OpenAI 호출과 실제 키를 사용하지 않습니다. 인증 브라우저 테스트의 trace는 비밀번호 기록 방지를 위해 끕니다.

## 파일 구조

```text
src/main.js, views/student.js, views/teacher.js  기존 앱과 Firebase 연결
src/chat.js, views/chat.js                      학생 대화 상태와 UI
src/firebase/                                  설정·인증·개인/학급 데이터
server/agent-policy.mjs                         Role/Goal/Rules/Process/Output
server/chat-core.mjs                            요청·암호화 상태·Responses·출력 검증
server/firebase-admin.mjs                       실제 토큰 검증과 서버 이용 제한
netlify/functions/chat.mjs, netlify.toml         Netlify 함수와 빌드 설정
firestore.rules, firestore.indexes.json         기본 거부와 색인
scripts/                                       신뢰된 관리/에뮬레이터 실행
```

1단계의 `src/store.js`와 관련 옛 테스트는 레거시로 남아 있으며 현재 앱은 이를 가져오지 않습니다. 기존 localStorage 기록을 새 계정으로 자동 이전하지 않습니다.

## 이번 작업에서 하지 않은 것

4-1단계의 실제 OpenAI 이미지 응답 품질과 실제 기기 카메라 동작은 별도 검증합니다. 4-3단계 학생 대화와 논문 검색은 [최신 구현·검증 기록](docs/RESEARCH_RAG.md)을 따릅니다. 사용자 제공 4-2D 실제 등록·검색 완료 이력과 이번 로컬 모의 테스트, 운영 미검증 상태를 구분합니다.
## Firebase 연결 재점검 (2026-11-28)

`npm run firebase:check`는 환경변수 값 없이 존재 여부와 SDK/익명 읽기 상태만 확인합니다. 현재 실제 설정에서 SDK 초기화는 성공했으나 Firestore는 `unavailable`, REST 보조 조회는 `CONSUMER_INVALID`로 연결 완료가 아닙니다. 보안 규칙 23개와 에뮬레이터 통합 12개, 빌드는 통과했습니다. 실제 프로젝트의 규칙 배포·로그인·저장은 미검증이며 배포하지 않았습니다.

필수 환경변수, Console 점검, 승인 후 배포 명령, 테스트 계정→역할 부여→비공개 저장 절차와 별도 서버 설정은 [Firebase 연결 확인](docs/FIREBASE_CONNECTION_CHECK.md)에 정리했습니다.
## 본인 계정 운영자 초기 설정

`npm run admin:inspect`로 실제 프로젝트의 대상 계정·Custom Claims를 먼저 확인합니다. 사용자 확인 후에만 `npm run admin:apply -- --confirm-project ... --confirm-uid ... --review ...`로 해당 계정의 `role`을 변경할 수 있습니다. 기존 가상 계정용 `provision-user.mjs`는 본인 계정 초기 설정에 사용하지 않습니다. [로컬 파일 준비·관리자 인증·승인·재로그인 절차](docs/ADMIN_BOOTSTRAP.md)를 따르세요. 실제 관리자 등록 완료 여부는 이 도구의 조회/적용 결과로 구분합니다.
## 관리자 권한 오류 수정 (2026-11-29)

최초 복원·권한 재확인에서 ID 토큰을 강제 갱신하며, 인증 실패와 실제 역할 미승인을 구분합니다. `npm run admin:inspect -- --include-profile`로 Auth claim과 사용자 프로필 역할을 따로 읽을 수 있습니다. 이번 단위 44개/Rules 23개/통합 14개와 빌드가 통과했습니다. 실제 프로젝트·UID·인증 경로를 정정한 뒤 사용자 최종 승인을 받아 본인 계정 한 명의 admin claim 등록을 완료했습니다. 적용 직후 및 별도 프로세스의 서버 재조회가 성공했습니다. 기존 브라우저의 새 토큰/운영자 화면은 별도 확인합니다. [실제 진단 결과와 조치](docs/ADMIN_BOOTSTRAP.md)를 확인하세요.
## Google 계정으로 로그인

Google 로그인과 기존 계정 연결을 지원합니다. 기존 관리자는 이메일/비밀번호로 로그인한 뒤 상단 **Google 계정 연결**을 먼저 사용하면 같은 UID와 권한을 유지합니다. 이후 **Google로 로그인**을 사용할 수 있습니다. 로컬 주소는 승인된 **http://localhost:5173**을 사용하세요. [설정과 검증 범위](docs/GOOGLE_LOGIN.md).
## 가입 대기 사용자 승인 (2026-11-29)

운영자 공간에서 Firebase UID와 이메일을 확인해 학생·교사 한 명씩 승인할 수 있습니다. 실제 변경은 관리자 ID 토큰과 최신 서버 역할을 검증한 Netlify 함수에서만 수행하며, 기존 Custom Claims를 보존하고 Auth 재조회로 확인합니다. 학생의 역할 변경과 학급 자동 배정은 허용하지 않습니다. 로컬은 기존 관리자 인증경로 파일과 `npm.cmd run dev`를 사용합니다.

실제 운영자 `role: admin`은 서버에서 재확인했습니다. 사용자가 확인한 동생 Google UID는 아직 미승인이며 최종 역할 변경 승인을 기다립니다. 실제 배포 Firestore 규칙은 현재 전체 거부여서 로컬 규칙의 별도 배포가 필요합니다. 이번 작업은 규칙을 배포하거나 동생의 역할을 변경하지 않았습니다. [승인 화면·정확한 명령어·규칙 배포·복구 안내](docs/USER_APPROVAL.md)를 확인하세요.
