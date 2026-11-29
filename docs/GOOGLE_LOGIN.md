# Google 로그인과 기존 계정 연결

## 기존 관리자 계정으로 사용하는 순서

1. 개발 서버를 실행하고 http://localhost:5173 으로 접속합니다.
2. 처음에는 기존 이메일/비밀번호로 로그인합니다.
3. 화면 위의 **Google 계정 연결**을 누르고, 팝업에서 연결할 본인 Google 계정을 선택합니다.
4. 버튼이 **Google 연결됨**으로 바뀌는지 확인합니다.
5. 로그아웃한 뒤 **Google로 로그인**을 누르면 이후에는 Google 계정을 사용할 수 있습니다.

기존 계정에 linkWithPopup으로 연결하므로 Firebase UID를 유지합니다. role Custom Claims와 UID에 연결된 개인 기록/학급 권한도 같은 계정을 기준으로 사용합니다. Google 이메일이나 표시 이름으로 권한을 복사하지 않습니다. 실제 본인 계정의 연결은 사용자가 Google 팝업에서 인증하고 선택해야 완료됩니다.

## 구현

- src/firebase/client.js: browserSessionPersistence와 browserPopupRedirectResolver를 함께 초기화합니다.
- src/firebase/auth.js: GoogleAuthProvider + signInWithPopup, 로그인 상태의 linkWithPopup, 계정 선택 prompt와 기존 이메일 login_hint.
- src/main.js / src/views/auth.js: Google 로그인·계정 연결·연결 완료 표시, 진행 중 중복 방지, 계정 변경 이후 늦은 결과 무시.
- 연결 전/후 현재 UID와 결과 UID를 비교합니다. 충돌한 다른 계정은 자동 병합하거나 삭제하지 않습니다.
- 연결 후 새 ID 토큰을 받아 role을 재확인합니다. 같은 UID·역할의 갱신은 작성 중인 학생 초안을 보존하며, 권한 변경이나 인증 실패 시 기존 접근 차단을 유지합니다.
- Google 로그인으로 처음 생성된 Auth 사용자에게 student/teacher/admin 역할이나 users 문서를 자동 생성하지 않습니다. 역할이 없으면 기존 승인 대기 화면이 표시됩니다.
- OAuth credential/Google access token/로그인 토큰을 추출해 앱 저장소나 로그에 보관하지 않습니다. Google에 추가 서비스 권한을 요청하지 않습니다.

## 실제 Firebase 설정 점검 (2026-11-29)

읽기 전용 API 조회로 다음을 확인했습니다.

- Google 로그인 제공자: 활성화됨.
- 기존 관리자: admin claim 유지, 점검 시 이메일/비밀번호 연결 상태이며 Google은 아직 연결 전.
- 승인 도메인: localhost 있음, 127.0.0.1 없음.
- 이번 구현에서 실제 계정 연결/역할/공급자 설정/승인 도메인/보안 규칙은 변경하지 않았습니다.

로컬에서는 **http://localhost:5173** 을 사용합니다. 127.0.0.1 주소를 사용할 경우 Console → Authentication → 설정 → 승인된 도메인에 해당 주소를 직접 추가해야 합니다. Netlify 등 다른 호스트에 배포할 때도 실제 사용 호스트를 확인합니다. 소스 구현만으로 배포 사이트가 갱신되지는 않습니다.

Firebase 웹 설정은 기존 VITE_FIREBASE_*를 그대로 사용합니다. Google 비밀키나 OAuth client secret을 Vite 환경변수에 추가하지 않습니다.

## 오류 안내

| 상황 | 동작 |
| --- | --- |
| 팝업 차단 | 해당 사이트의 팝업 허용 후 다시 시도 |
| 팝업 닫기 | 취소 안내 후 재시도 가능. SDK가 닫힘을 확인하는 데 수 초 걸릴 수 있음 |
| 기존 계정과 로그인 방법 충돌 | 기존 방식으로 로그인한 뒤 계정 연결 |
| 다른 UID에 이미 연결된 Google 계정 | 연결 중단, 기존 계정/기록/권한 유지 |
| 이미 연결됨 | 연결 상태 확인, 새로고침 안내 |
| 제공자 비활성화/도메인 미승인 | 해당 Console 설정 안내 |
| 연결 중 로그아웃/계정 변경 | 이전 작업의 결과를 현재 화면에 반영하지 않음 |

## 검증 범위

단위 테스트와 Firebase Auth/Firestore Emulator의 모의 Google IdP 팝업으로 검증합니다. 에뮬레이터 테스트는 실제 Google 서비스에 로그인하거나 실제 학생 데이터를 사용하지 않습니다. 테스트 trace/video/screenshot은 해당 Google 흐름에서 끕니다.

검증하는 흐름은 기존 관리자 UID/claims 보존·Google 재로그인, 새 Google 계정의 권한 대기, 다른 UID와의 연결 충돌, 학생 작성 초안 보존, 팝업 취소입니다. 실제 Google 동의 화면·사용자 계정 연결·배포 사이트·모바일 실기기 인증은 별도 확인이 필요합니다.

최종 검증 결과 (2026-11-29):

| 명령 | 결과 |
| --- | --- |
| npm.cmd run test:unit | 52/52 통과 |
| npm.cmd run test:firebase — Rules | 23/23 통과 |
| npm.cmd run test:firebase — UI/서버 통합 | 19/19 통과, Google 팝업 5개 사례 포함 |
| npm.cmd run test:e2e | 설정 없는 화면 4/4 통과 |
| npm.cmd run build | 성공, 기존 500 kB 초과 번들 경고만 있음 |

초기 검증에서 발견한 popupRedirectResolver 누락을 수정했습니다. 충돌 테스트의 독립 계정 준비와 SDK 팝업 취소 지연(약 8초)을 반영한 뒤 최종 전체 검증이 통과했습니다. 기본 화면 테스트는 사용 중인 개발 서버와 충돌하지 않도록 전용 포트 5175를 사용합니다. 기존 학생·교사 화면은 360/768/1440px에서 가로 넘침 검사를 통과했습니다.

실제 Google 계정의 동의/연결/재로그인과 배포 사이트는 미검증입니다. 공급자 활성화/도메인 상태 확인 외에 실제 프로젝트 데이터를 바꾸지 않았습니다.

## 공식 근거

- [Google 로그인](https://firebase.google.com/docs/auth/web/google-signin)
- [동일 UID를 유지하는 계정 연결](https://firebase.google.com/docs/auth/web/account-linking)
- [Authentication Emulator의 모의 IdP](https://firebase.google.com/docs/emulator-suite/connect_auth#emulated_third-party_identity_provider_idp_authentication)
