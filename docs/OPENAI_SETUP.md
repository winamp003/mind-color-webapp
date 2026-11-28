# 3단계 서버 설정과 검증 범위

Netlify Functions + OpenAI Responses API를 사용합니다. 요청 경로는 `/.netlify/functions/chat`이며 모델은 서버 `OPENAI_MODEL`, 기본값은 `gpt-6-luna`입니다. 실제 모델 지원 여부와 권한은 실제 연결 후 확인해야 하며 다른 모델로 자동 대체하지 않습니다.

## 서버 환경변수

다음 값은 Netlify의 Functions 실행 환경에 설정합니다. 실제 키를 소스, 예시 파일, 채팅 또는 VITE_ 변수에 넣지 않습니다.

| 변수 | 용도 |
| --- | --- |
| OPENAI_API_KEY | OpenAI 서버 인증 키 |
| OPENAI_MODEL | 기본 gpt-6-luna, 운영자가 선택 |
| CHAT_SESSION_SECRET | 32바이트 이상 무작위 서버 비밀, 대화 상태 암호화·이용 제한 식별자 |
| FIREBASE_PROJECT_ID | 웹 앱과 같은 실제 Firebase 프로젝트 |
| FIREBASE_CLIENT_EMAIL | 제한된 서비스 계정 이메일 |
| FIREBASE_PRIVATE_KEY | 해당 계정 비밀 키, 문자열의 이스케이프된 줄바꿈 지원 |

신뢰된 실행 환경의 ADC를 사용할 수 있으면 FIREBASE_CLIENT_EMAIL/PRIVATE_KEY 대신 ADC를 사용합니다. 서비스 계정 JSON은 저장소 밖에 보관합니다. Auth 토큰의 중지/회수 확인과 Firestore 이용 횟수 트랜잭션에 필요한 최소 IAM 권한을 지정하세요. Admin SDK가 Rules를 우회한다는 점을 기억해야 합니다.

키가 없거나 Firebase Admin/암호화 설정이 없으면 503 안내를 반환합니다. 가짜 AI 질문을 만들지 않으며 기존 학생 기록과 교사 기능은 계속 동작합니다. `.env.example`에는 값 없는 입력 항목과 비밀이 아닌 기본 모델명만 있습니다.

## 실행과 배포

- `npm run dev`: 기존 Vite 앱. Netlify Functions를 실행하지 않으므로 대화 전송에는 함수 서버가 별도로 필요합니다.
- Netlify CLI가 설치된 개발 환경에서는 저장소의 `netlify.toml`을 사용해 `netlify dev`로 앱과 함수를 함께 실행할 수 있습니다. 이 작업에서 Netlify CLI나 실제 Netlify 호스팅은 검증하지 않았습니다.
- `netlify.toml`에 빌드 명령, dist, 함수 경로, esbuild 및 Firebase Admin 런타임 패키징을 지정했습니다.
- 실제 배포와 비밀 등록은 이번 작업에서 수행하지 않았습니다. 이전에 대화에 노출된 키를 재사용하지 않습니다.

## 요청 경계

1. 같은 출처의 JSON POST만 허용합니다. 교차 출처 CORS를 열지 않습니다.
2. Firebase Admin `verifyIdToken(token, true)`로 요청마다 검증하고 student claim만 허용합니다. 비로그인/위조/중지 계정/교사·운영자의 AI 호출을 차단합니다.
3. 입력은 message, consent, continuation만 받습니다. UID·역할·시스템 지침·모델·이미지·임의 history를 받지 않습니다.
4. 최대 요청 32KB, 학생 입력 600자, 대화 8회/30분으로 제한합니다.
5. 이메일·전화번호·일부 식별 정보/비밀 키/학교·학급 표현을 가린 뒤 OpenAI로 보냅니다. 자동 가림은 완전한 익명화를 보장하지 않으므로 개인정보를 직접 적지 않도록 UI에서 안내합니다. 원문은 전처리를 위해 Netlify 함수에 도달하지만 앱이 로그나 DB에 저장하지 않습니다.
6. 서버의 Role·Goal·Rules·Process·Output 지침으로 Responses API를 호출하고 store:false를 지정합니다. 사진·기록·프로필은 읽어 첨부하지 않습니다.
7. JSON/길이/물음표/일부 진단·개인정보 출력 조건을 검증합니다. 검증 불가·모델 권한 오류·불완전 응답은 안전한 오류로 처리합니다.

운영에서 FIREBASE_AUTH_EMULATOR_HOST가 설정된 경우 안전하게 거부합니다. 로컬 테스트만 CHAT_ALLOW_EMULATORS=true + demo 프로젝트 + loopback + 명시적 test/Netlify Dev 환경을 모두 만족해야 합니다. 에뮬레이터의 서명 없는 토큰을 실제 운영 검증으로 오인하지 않습니다.

## 상태와 이용 제한

대화 원문은 Firestore/localStorage에 저장하지 않습니다. 서버가 암호화한 이전 대화 상태를 현재 탭 메모리의 요청 본문으로만 주고받습니다. 상태를 URL에 넣거나 출력하지 않습니다. 새로고침·종료·로그아웃 시 앱에서 제거합니다. 클라이언트 취소는 늦은 응답의 표시를 막지만 이미 시작된 서버 처리/과금의 취소까지 보장하지 않습니다.

Firestore의 서버 전용 `aiUsage/{HMAC(uid)}`에는 분/일 구간, 이용 횟수, 시각만 보관합니다. 대화·이메일·UID 원문은 넣지 않습니다. 인증 사용자당 분당 6회/일 30회이며 실패한 외부 시도도 계산합니다. 저장소 오류 시 호출을 허용하지 않습니다. 클라이언트 접근은 기존 기본 거부 규칙으로 차단합니다. expiresAt 필드는 Console에서 TTL 정리를 선택적으로 설정할 수 있습니다.

Netlify config에는 IP/domain 단위 분당 120회 제한도 선언했습니다. 학교 공용 IP를 고려한 보조 제한이며 실제 플랫폼 강제 적용은 배포 후 확인해야 합니다.

앱은 요청/토큰/대화/업스트림 오류 원문을 로깅하지 않습니다. 호스팅·프록시·관측 도구에도 본문과 Authorization 수집을 켜지 않아야 합니다. store:false는 Responses 저장을 끄는 설정이며 OpenAI 측의 모든 보존/남용 모니터링이 없다는 의미는 아닙니다. 실제 학생 사용 전 제공자 정책·동의·운영 보관 정책을 검토하세요.

## 검증 방법

- `npm test`: 순수 서버·클라이언트 테스트. OpenAI 응답은 모의 값입니다.
- `npm run test:firebase`: 실제 Auth/Firestore 에뮬레이터와 Chrome으로 기존 흐름 및 실제 Netlify 함수 핸들러를 검증합니다. OpenAI HTTP 요청만 모의 응답으로 가로채며 실제 외부 호출은 하지 않습니다.
- `npm run test:e2e`: Firebase 웹 설정이 없는 기본 화면.
- `npm run build`: OpenAI 키 없이 빌드.

실제 OpenAI 응답 품질, gpt-6-luna 모델 권한/호환성, 운영 Firebase 서비스 계정, Netlify 배포·rateLimit, 실제 제공자 보존 설정은 미검증입니다. RAG/Vector Store, 이미지·음성 멀티모달과 사진 업로드는 구현하지 않았습니다.

## 참고

- [Responses 대화 상태](https://developers.openai.com/api/docs/guides/conversation-state)
- [Netlify Functions API](https://docs.netlify.com/build/functions/api/)
- [Firebase ID 토큰 검증](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- 강의 적용 근거와 행동 검증 구분: [SINGLE_AGENT.md](SINGLE_AGENT.md)