# 오늘의 마음색 · 3단계

Vite + Vanilla JavaScript, Firebase Authentication/Firestore, Netlify Functions + OpenAI Responses API로 구성한 학생 마음 표현 앱입니다. 기존 학생·교사 화면을 유지하며 학생 전용 **마음 대화**를 추가했습니다. React, RAG, Vector Store, 이미지·음성 멀티모달은 사용하지 않습니다.

실제 Firebase/AI 연결 정보는 저장소에 없습니다. Firebase 설정이 없으면 개인 기록을 차단하고, 서버 AI 설정이 없으면 안전한 안내를 표시합니다. 실제 학생 개인정보 대신 테스트 계정과 가상 데이터를 사용합니다.

## 실행

```sh
npm ci
npm run dev
npm run build
npm run preview
```

Node.js 22.12 이상이 필요합니다. `.env.example`의 Firebase 웹 항목을 `.env.local`에 입력한 뒤 개발 서버를 다시 시작합니다. 실제 값을 임의로 생성하지 않습니다. OpenAI 키는 요청하거나 소스에 넣지 않습니다.

Vite만 실행하면 서버 함수는 실행되지 않습니다. Netlify CLI가 설치된 환경에서는 `netlify dev`로 앱과 함수를 함께 실행합니다. 실제 Netlify 배포/CLI 실행은 이번 검증에 포함하지 않았습니다.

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

실제 OpenAI 응답과 모델 권한 검증, 실제 Netlify 배포/CLI 실행, 운영 Firebase 자격 증명/Rules 배포/App Check, 실제 기기 카메라 검증은 미검증입니다. 6주차 RAG, 9주차 멀티모달, 사진 업로드는 구현하지 않습니다.
## Firebase 연결 재점검 (2026-11-28)

`npm run firebase:check`는 환경변수 값 없이 존재 여부와 SDK/익명 읽기 상태만 확인합니다. 현재 실제 설정에서 SDK 초기화는 성공했으나 Firestore는 `unavailable`, REST 보조 조회는 `CONSUMER_INVALID`로 연결 완료가 아닙니다. 보안 규칙 23개와 에뮬레이터 통합 12개, 빌드는 통과했습니다. 실제 프로젝트의 규칙 배포·로그인·저장은 미검증이며 배포하지 않았습니다.

필수 환경변수, Console 점검, 승인 후 배포 명령, 테스트 계정→역할 부여→비공개 저장 절차와 별도 서버 설정은 [Firebase 연결 확인](docs/FIREBASE_CONNECTION_CHECK.md)에 정리했습니다.
## 본인 계정 운영자 초기 설정

`npm run admin:inspect`로 실제 프로젝트의 대상 계정·Custom Claims를 먼저 확인합니다. 사용자 확인 후에만 `npm run admin:apply -- --confirm-project ... --confirm-uid ... --review ...`로 해당 계정의 `role`을 변경할 수 있습니다. 기존 가상 계정용 `provision-user.mjs`는 본인 계정 초기 설정에 사용하지 않습니다. [로컬 파일 준비·관리자 인증·승인·재로그인 절차](docs/ADMIN_BOOTSTRAP.md)를 따르세요. 실제 관리자 등록 완료 여부는 이 도구의 조회/적용 결과로 구분합니다.
## 관리자 권한 오류 수정 (2026-11-29)

최초 복원·권한 재확인에서 ID 토큰을 강제 갱신하며, 인증 실패와 실제 역할 미승인을 구분합니다. `npm run admin:inspect -- --include-profile`로 Auth claim과 사용자 프로필 역할을 따로 읽을 수 있습니다. 이번 단위 44개/Rules 23개/통합 14개와 빌드가 통과했습니다. 실제 프로젝트·UID·인증 경로를 정정한 뒤 사용자 최종 승인을 받아 본인 계정 한 명의 admin claim 등록을 완료했습니다. 적용 직후 및 별도 프로세스의 서버 재조회가 성공했습니다. 기존 브라우저의 새 토큰/운영자 화면은 별도 확인합니다. [실제 진단 결과와 조치](docs/ADMIN_BOOTSTRAP.md)를 확인하세요.