# 오늘의 마음색 · 기말과제 제출 준비

## 목적과 원칙

학생이 자신의 색·감정·글을 직접 선택하고 수정하며, AI는 한 번에 질문 하나로 표현을 돕습니다. 사진이나 색으로 감정을 단정하거나 진단하지 않습니다. 개인 기록은 기본 비공개이며 공유·제출 동의를 구분합니다. 감정 종류나 긍정성을 수행평가 점수로 매기지 않습니다.

## 구현 범위

- Vite + Vanilla JavaScript 반응형 학생·교사 화면과 Google/이메일 Firebase 로그인.
- 검증된 Firebase Custom Claims 역할, 개인/공유/제출 사본/피드백 분리와 Firestore Rules.
- 기존 Netlify Functions 유지 및 비용 없는 로컬 개발 경로, Vercel Node.js API 호환 진입점.
- 공통 Responses API 대화 코어, 서버 인증 후 학생만 허용, UID 결합 암호화 continuation, 한 번에 질문 하나, 멀티턴/정정/종료.
- OpenAI/관리자 비밀은 서버만 사용하며 원문·토큰·키를 로그나 제출 결과에 넣지 않습니다.

```mermaid
flowchart LR
 UI[Vite 학생 화면] --> API[Netlify 로컬 또는 Vercel API]
 API --> Auth[Firebase 토큰과 student 검사]
 Auth --> Core[공통 대화 코어와 이용 제한]
 Core --> AI[OpenAI Responses API]
 AI --> UI
 UI --> DB[Firestore 개인 기록과 동의한 사본]
```

기록·사진은 AI에 자동 첨부하지 않습니다. 사진은 현재 탭 미리보기만 지원하고 업로드하지 않습니다. RAG/Vector Store·이미지/음성 멀티모달은 미구현입니다.

## 시연 순서

1. 승인된 테스트 계정 또는 명시적으로 구성한 에뮬레이터의 가상 학생으로 로그인합니다.
2. 색→감정→선택 사진→글→확인·수정→개인 저장/공유 선택 흐름을 시연합니다. 실제 학생 데이터는 사용하지 않습니다.
3. AI 동의와 질문 한 개, 후속 맥락, 종료를 시연합니다. 실제 API 비용은 사전 승인 후에만 발생시킵니다. 설정 전에는 AI를 건너뛰고 기본 활동이 작동함을 보여 줍니다.
4. 다른 학생의 기록·미승인 교사·역할 위조 차단은 자동 보안 테스트 결과로 제시합니다.

## 제출할 자료

승인 후 게시할 소스 저장소, README, `.env.example` / `.env.server.example`의 빈 예시, `PHASE3_LOCAL_VERCEL.md` 실행 설명, 실제 실행한 테스트 요약과 필요 시 개인정보 없는 시연 자료를 제출합니다. 실제 `.env.local` / `.env.server.local`, 관리자 로컬 파일, 서비스 계정 JSON, 토큰, test-results·스크린샷·trace 원문은 제출하지 않습니다.

## 검증 결과 표기 원칙

자동 테스트의 모의 응답 결과는 [로컬 검증 기록](PHASE3_LOCAL_VERCEL.md)에서 확인할 수 있습니다. 2026-12-01 로컬 검증에서는 `gpt-6-luna` 실제 응답 두 턴과 후속 답변의 맥락을 확인했습니다. [실제 API 검증 결과](PHASE3_RESULTS.md)