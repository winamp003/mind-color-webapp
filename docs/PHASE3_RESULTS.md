# 3단계 구현 및 검증 기록

**최신 실제 연결 상태:** GitHub main 배포용 수정본의 npm run build와 단위103개가 통과했습니다. 검증한 함수 시작 호환성 수정·안전한 인증/API 진단·두 턴 검증 도구를 반영합니다. Netlify의 배포 생성403 이력과 정정한 서버 키의 런타임 인증·실제 두 턴·모델/사용량은 별도 검증 대상이며 3단계 실제 연결은 미완료입니다. [최신 실행 결과](OPENAI_LIVE_CHECK.md)를 우선합니다.

날짜: 2026-11-28 (Asia/Seoul). 실제 학생 데이터와 실제 OpenAI 키를 사용하지 않았습니다.

## 2단계 선행 확인

변경 전에 기존 단위 테스트 9개, Firestore 규칙 21개와 Auth/Firestore/기존 UI 통합 10개를 재실행해 통과했습니다. 인증/개인 기록/학급 승인/동의 철회/제출 사본 보존의 동작을 유지했습니다.

추가 코드 검토에서 제출 피드백 ID의 밑줄 단순 결합이 서로 다른 활동/기록 조합에서 충돌할 수 있음을 확인했습니다. 새 ID는 구분자를 이스케이프한 v2 형식으로 만들고, 기존 피드백은 대상 튜플이 정확히 일치할 때만 읽고 수정하도록 보완했습니다. 기존 ID 읽기 경로를 유지했습니다. 내부 제출물 Map/선택 ID도 튜플/인코딩으로 구분합니다. 피드백 v2와 특수문자 ID를 실제 에뮬레이터 Rules에서 검증했습니다.

## 구현

- Netlify v2 함수 `netlify/functions/chat.mjs`, Responses API 서버 호출, OPENAI_MODEL 기본 gpt-6-luna.
- Firebase Admin verifyIdToken(token,true), 학생 역할만 허용, 운영 에뮬레이터 모드 거부.
- 직접 입력한 텍스트의 별도 동의, 개인정보 일부 가림, 자동 프로필/개인 기록/사진 첨부 없음.
- 서버 지침 Role/Goal/Rules/Process/Output, 한 번에 질문 하나, 학생 정정·거절·선택 존중.
- UID에 결합한 AES-GCM 상태, 첫 턴 기준 30분/8턴, 임의 history/model/UID/역할 거부.
- 대화 원문 저장·로그 없음, 해시 식별자의 이용 횟수만 서버 전용 Firestore 문서에 저장.
- 전송 중 중복 방지, 취소, 종료, 초기화, 인증 변경 시 상태 제거.
- 기존 학생/교사/Firebase 기능과 모바일·태블릿·PC 화면 유지.

## 실제 실행 결과

| 항목 | 결과 | 확인 범위 |
| --- | --- | --- |
| npm test | 22개 통과 | 기존 9 + 서버/대화 클라이언트 13, 외부 OpenAI 응답은 모의 값 |
| Firestore Emulator Rules | 23개 통과 | 기존 21 + 충돌 없는 피드백 ID + AI 사용량 클라이언트 접근 금지 |
| Auth/Firestore + Chrome 통합 | 12개 통과 | 기존 10 + 실제 토큰을 통한 함수 핸들러/대화 UI/할당량 2 |
| Firebase 무설정 브라우저 | 4개 통과 | 기본 화면과 개인 경로 차단, 360/768/1440px |
| npm run build | 성공 | 실제 OpenAI/Firebase 서버 키 없이 정적 빌드 |
| npm audit --omit=dev | 취약점 0건 | 최종 실행 의존성 |
| 클라이언트 JS 검사 | 서버 비밀 항목 없음 | API 키/대화 암호화 비밀/Admin 비밀 키가 브라우저 번들에 포함되지 않음 |

서로 다른 자동 테스트는 총 61개(22+23+12+4)이며 최종 실패/건너뜀은 0개입니다.

추가 단위 테스트 범위: 인증 누락/실패/역할 거부, 출처·메서드·본문 제한, 키·동의 누락, 멀티턴 맥락 전달, 상태 변조/UID 변경/만료, 8턴 종료, 개인정보 일부 가림, 부적절한 출력 거부, 서버/제공자 오류 원문 비노출, 이용 제한 실패 시 차단, Responses 요청 형태, 클라이언트 취소·늦은 응답 제거.

통합 테스트는 실제 Auth Emulator가 발급한 토큰을 서버 Admin SDK로 검증했습니다. 교사 계정, 잘못된 토큰, 중지 계정의 거부, 다른 UID의 이어가기 거부, 서버 Firestore 트랜잭션의 이용 제한을 확인했습니다. 새 UI에서는 동의/멀티턴/마스킹/초기화/키 누락 안내/사용자 격리를 확인했습니다. 기존 전체 학생·교사 화면과 대화 화면은 360/768/1440px에서 가로 넘침·런타임 오류를 확인했습니다.

OpenAI HTTP 전송만 모의 응답으로 가로채고 실제 Netlify 함수 핸들러 코드를 실행했습니다. 이를 실제 OpenAI 모델 실행이나 Netlify 배포 검증으로 설명하지 않습니다. 실패 시 trace는 인증 비밀번호 기록 방지를 위해 사용하지 않습니다.

빌드에는 Firebase SDK 포함 청크가 500kB를 넘는 크기 경고가 있으며 빌드 오류는 아닙니다. 한 번의 읽기 전용 빌드는 dist 정리 권한으로 실패했고 동일 빌드를 승인된 쓰기 권한에서 다시 실행해 성공했습니다.

## 미검증

- 실제 OpenAI API 호출과 gpt-6-luna 모델의 지원/권한/응답 품질.
- 실제 모델이 모든 정상/정정/모호/악용/위기 입력에서 의도대로 행동하는지. 실제 모델 평가 시트는 SINGLE_AGENT.md에 구분했습니다.
- 실제 Netlify CLI 실행·함수 번들 배포·플랫폼 rateLimit 적용과 외부 제공자 보존 설정.
- 실제 Firebase 프로젝트/서비스 계정/배포된 Rules/App Check.
- 실제 카메라 하드웨어, Safari/Firefox, 실사용자 접근성.

RAG/Vector Store, 이미지·음성 멀티모달, 사진 업로드, 실제 학생 데이터 저장은 구현·실행하지 않았습니다.

## 파일 변경

새 파일: netlify.toml, netlify/functions/chat.mjs, server/agent-policy.mjs, server/chat-core.mjs, server/firebase-admin.mjs, src/chat.js, src/views/chat.js, tests/chat.test.js, docs/OPENAI_SETUP.md, docs/SINGLE_AGENT.md, docs/PHASE3_RESULTS.md.

수정 파일: src/main.js, src/style.css, src/firebase/repository.js, firestore.rules, tests/rules/firestore.test.js, tests/firebase-e2e/app.spec.js, scripts/test-emulated.mjs, playwright.config.js, playwright.firebase.config.js, package.json/package-lock.json, .env.example, .gitignore, README.md, AGENTS.md.
테스트 실행 참고: Firebase UI 테스트와 무설정 UI 테스트를 동시에 시작했을 때 Vite의 프로젝트별 실행 잠금으로 무설정 서버 시작이 한 번 거부되었습니다. Firebase 테스트 종료 후 순차 실행하여 4개 전부 통과했습니다. 두 브라우저 테스트 명령은 같은 저장소에서 순서대로 실행하세요. 이는 앱 기능 실패가 아닌 테스트 실행 환경 충돌입니다.