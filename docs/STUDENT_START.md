# 학생 시작과 전체 활동 흐름

## 현재 정책

로그인과 학생 승인은 별개입니다. **관리자가 Custom Claims에 `role: student`를 승인한 계정만** 학생 공간을 사용합니다. ‘학생으로 시작’은 Firebase ID 토큰을 강제 갱신하고 승인 상태를 확인하는 버튼입니다. 버튼 클릭이나 URL/localStorage/Firestore 프로필 필드로 역할을 생성하지 않습니다.

승인된 학생은 메인 화면으로 이동하고, 미승인 계정에는 관리자 승인 필요 안내가 표시됩니다. 네트워크 실패와 15초 이상 지연도 안내하며, 중복 클릭과 로그아웃·계정 변경 뒤 늦은 응답을 차단합니다. 기존 교사·운영자는 자신의 화면과 권한을 유지합니다.

## 확인한 원인과 수정

기존 클릭 이벤트와 학생 화면은 구현되어 있었으나, 학생 시작이 서버의 역할 생성 API에 의존했습니다. 이 구조를 제거했습니다. 이제 기본 진입은 Firebase 인증의 최신 서명된 student claim만 확인하므로 관리자 함수나 AI 서버 설정이 없어도 승인된 학생이 활동을 시작합니다.

호환용 `/.netlify/functions/student-start`도 읽기 전용 검증으로 변경했습니다. 토큰과 현재 Auth 계정이 모두 student인지 검사하며 Custom Claims/승인 기록/학급/학생 기록을 쓰지 않습니다. 관리자 승인은 기존 관리자 UI/신뢰된 CLI를 통해서만 수행합니다.

변경 전 실제 Firebase 읽기에서 동생 Google 계정은 role과 승인 이력이 없었습니다. 이후 사용자가 프로젝트·UID·마스킹 이메일을 대조한 최종 승인을 했고, 신뢰된 로컬 관리자 스크립트로 해당 UID 한 명에게만 student를 부여했습니다. 별도 Auth 서버 조회와 승인 이력 검증은 모두 성공했습니다. 자기 역할 부여는 허용하지 않습니다.

사용자가 알려준 `https://mindcolorwebapp.netlify.app/`는 독립 브라우저에서 Netlify 비공개 접속 보호(HTTP 401, This site is private)로 이동했습니다. 따라서 사용자의 로그인 세션에서 발생했던 원래 콘솔/함수 오류는 직접 확정하지 못했습니다. 보호 설정을 해제하지 않았습니다. 로컬·에뮬레이터의 실제 클릭과 서버 거부/저장 흐름을 별도로 검증합니다.

## 학생 활동

1. 메인 화면에서 ‘오늘의 마음 기록하기’를 누릅니다.
2. 마음색을 고릅니다. 색으로 감정을 추론하지 않습니다.
3. 감정 카드를 고르거나 직접 표현을 추가합니다.
4. 사진 촬영/첨부를 선택하거나 사진 없이 계속합니다.
5. 제목과 자신의 이야기를 씁니다.
6. AI 대화는 선택합니다. 별도 입력·전송 동의가 필요하며, 작성 중인 글·사진·색·감정은 자동 전송하지 않습니다. API 오류나 키 미설정이어도 ‘대화 없이도 확인으로’ 진행할 수 있습니다.
7. 최종 확인에서 색·감정·사진·글을 수정합니다. 수정 후에는 확인 화면으로 돌아옵니다.
8. 기본 ‘나만 보기’로 저장하거나 승인된 학급에서 교사 공유/수행평가 제출에 각각 동의합니다. 제출 대상과 마감일을 확인할 수 있습니다.

최종 확인 화면의 저장 버튼을 누르기 전에는 Firestore에 기록을 생성하지 않습니다. 저장 중에는 현재 초안의 사본을 사용하고 편집·단계 이동을 잠급니다. 기록 목록에서 조회·검색·범위 필터·수정이 가능합니다. 사진은 탭 메모리에만 두며 서버에 업로드하지 않습니다. 학생 감정의 종류나 긍정적인 정도로 평가하지 않습니다.

## 실제 계정 없이 개발 체험

```powershell
npm.cmd run dev
```

`http://localhost:5173/?demo=student`에서 **학생으로 시작**을 누릅니다. 일반 개발 로그인 화면의 ‘개발용 체험 모드’ 링크로도 들어갈 수 있습니다.

- `src/entry.js`가 DEV 조건에서 별도 `demo-main.js`를 불러옵니다. 실제 main/Auth/Firestore 초기화 경로로 들어가지 않습니다.
- 가상 UID와 순수 메모리 repository만 사용합니다. 기존 localStorage 기록도 읽지 않습니다.
- 색·감정·선택 사진·글·확인·저장·조회·수정·검색을 시험합니다. 실제 교사 공유/제출은 차단합니다.
- AI는 연결 안내만 표시하고 실제 API를 호출하지 않습니다. Firebase/AI/Netlify Functions 요청 0건을 브라우저에서 검증합니다.
- 새로고침/종료 시 체험 기록·사진·초안은 사라집니다. 가상 내용만 입력합니다.
- **운영 빌드에서는 URL이나 localStorage로 체험을 켤 수 없습니다.** 체험 코드와 가상 UID는 운영 번들에 포함되지 않음을 확인합니다.

## 테스트 명령과 결과

```powershell
npm.cmd run test:unit
npm.cmd run test:e2e
npm.cmd run test:firebase
npm.cmd run build
npm.cmd run test:production
```

2026-11-29 실제 최종 실행 결과:

- 단위 테스트 85개 통과.
- 설정 없는 기본 화면/체험 브라우저 테스트 9개 통과. 전체 활동, 사진 입력/미리보기, 수정, 검색/필터, 메모리 초기화, 실제 서버 요청 없음, 360/768/1440px 포함.
- Firestore Rules 25개 통과. 학생 간 기록 격리, 역할 위조/학급 자가 등록 거부, 교사 공유 제한 유지.
- Firebase Auth/Firestore Emulator + Chrome 통합 29개 통과. 미승인 안내·HTTP 자기승격 거부, 승인된 학생 버튼→메인→활동→기록 저장, AI 503 뒤 건너뛰기, 느린 저장 중 잠금, 기존 교사 공유·제출·피드백·철회 포함.
- `npm.cmd run build` 성공. Firebase 포함 main 번들의 약 663 kB 크기 경고는 남습니다.
- 운영 빌드 체험 우회 차단 브라우저 테스트 1개 통과.

검증 중 사진 화면의 다음 버튼 연결 누락을 발견해 수정했습니다. 테스트의 오래된 필드 라벨과 중복 링크 선택도 수정했고 최종 실패는 없습니다. 가상 Google 공급자는 Auth Emulator이므로 실제 Google/Netlify 세션 성공으로 보고하지 않습니다.

## 보존·미검증 범위

`firestore.rules`는 수정/배포하지 않았으며 SHA-256 `50c30334b4ce2db0da91df30f1a9c18ad9e0358c82667f79b73fc7b0b6ba9476`을 유지합니다. 기존 교사 화면과 서버의 관리자 승인 구조도 유지합니다. 사용자 최종 승인으로 동생 UID 한 명의 student 역할 및 승인 감사문서만 변경했습니다. 다른 계정·학급 배정·학생 기록은 변경하지 않았습니다.

실제 사용자 Google 로그인부터 클라우드 저장까지, 실제 카메라 하드웨어, 실제 OpenAI 응답은 미검증입니다. 서버 비밀값/서비스 계정 JSON/로그인 토큰을 채팅에 보내거나 소스·로그에 넣지 않습니다.

## 실제 Netlify 배포 결과 (2026-11-29)

- 기존 사이트 https://mindcolorwebapp.netlify.app 에 수정본과 세 함수를 배포했습니다. 활성 배포 ID는 `6b0bb76d4d495bae1721fe31`이며 서버 상태 ready입니다.
- Netlify 인증 API에서 활성 배포 ID, index.html 및 세 JS/CSS 파일의 SHA-1이 로컬 검증 빌드와 일치함을 확인했습니다. admin-users, chat, student-start 함수 업로드도 확인했습니다. 함수 실제 인증 호출 성공과는 구분합니다.
- Firebase Authentication authorizedDomains에 mindcolorwebapp.netlify.app을 추가하고 서버에서 재조회했습니다. 기존 도메인은 보존했습니다.
- Netlify 환경변수 저장은 Forbidden으로 실패했습니다. 실제 값이 저장됐다고 보고하지 않습니다. 이번에는 공개 Firebase 웹 설정이 이미 포함된 테스트 완료 dist를 직접 배포했습니다. 다음 Git/서버 빌드 전에 사이트 소유자가 Netlify Project configuration → Environment variables에 아래 여섯 공개 웹 변수를 Production/Builds 범위로 설정해야 합니다. 값은 로컬 설정 또는 Firebase Console에서 직접 입력하며 채팅에 보내지 않습니다.

`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_STORAGE_BUCKET`.

Netlify 서버용 FIREBASE_PROJECT_ID/FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY 및 OPENAI_API_KEY/CHAT_SESSION_SECRET은 현재 미설정입니다. 운영 관리자 승인 함수와 AI 기능은 서버 설정 후 별도 검증해야 합니다. 기본 학생 진입·색·감정·글·개인 저장에는 이 관리자/AI 비밀값이 필요하지 않습니다. 승인 작업은 기존 신뢰된 로컬 관리자 환경을 이용할 수 있습니다.

비공개 사이트 보호는 유지했습니다. 독립 브라우저에서는 HTTP 401이므로 실제 사용자 세션의 운영 화면·클라우드 저장을 성공이라고 표시하지 않습니다.

## 동생 계정 실제 승인 및 다시 로그인

프로젝트 mind-color-webapp과 기존 운영자 admin 역할을 변경 직전 다시 확인했습니다. 사용자 최종 승인 대상은 UID `f6XOnNinnBPKQnG2sr7VytXwMGo2`, 마스킹 이메일 `l***@gmail.com` 한 명입니다. 기존 claims를 보존해 role: student로 등록했으며 서버 재조회와 승인 이력 검증 모두 성공했습니다. 학급은 배정하지 않았습니다.

실행한 변경 명령(이미 성공했으므로 재실행하지 않음):

```powershell
npm.cmd run users:approve -- --uid f6XOnNinnBPKQnG2sr7VytXwMGo2 --role student --confirm-uid f6XOnNinnBPKQnG2sr7VytXwMGo2 --review ca838941b21bc097337e384e4a49b389dbe6d088848c92770dc7ff2c935cd648
```

이어서 실제 실행한 검증 명령은 모두 성공했습니다.

```powershell
npm.cmd run users:inspect -- --uid f6XOnNinnBPKQnG2sr7VytXwMGo2
npm.cmd run users:verify -- --uid f6XOnNinnBPKQnG2sr7VytXwMGo2
```

1. 운영 사이트를 Ctrl+Shift+R로 새로고침합니다. Netlify 비공개 보호가 표시되면 기존 소유자 접근 방식으로 접속합니다.
2. 동생의 같은 Google 계정으로 로그인하고 권한 다시 확인 또는 학생으로 시작을 누릅니다. Firebase ID 토큰이 강제 갱신됩니다. 여전히 이전 화면이면 로그아웃 후 같은 계정으로 재로그인합니다.
3. 학생 홈에서 색→감정→선택 사진→글→AI 건너뛰기→확인·수정→나만 보기로 저장을 진행합니다. 가상 제목/내용으로만 시험하고 기록 목록 및 새로고침 후 보존을 확인합니다.
4. 학급 배정 전 교사 공유·수행평가 제출이 제한되는 것은 의도한 권한입니다. 승인되지 않은 다른 계정은 계속 차단됩니다.

실제 사용자 브라우저의 토큰과 Google 자격증명은 다루지 않았으므로 이 재로그인·클라우드 저장 절차는 사용자 확인이 남아 있습니다.
