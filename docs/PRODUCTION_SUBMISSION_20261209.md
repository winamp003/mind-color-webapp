# 운영 배포 및 과제 제출 완료 — 2026-12-09

실제 운영 주소: https://mindcolorwebapp.netlify.app

운영 코드 a730eeab6498285714ee3444df7a6853622104cd, Netlify Published 6b18c8f6b5bc5b7aea9ea959. Linux Production Build/활성 배포 대조/HTTP200 확인. 최종 소스 수정은 학습지 토큰 획득 한 곳이며 새 기능·디자인 변경은 없다.

## 운영 검증 결과

실제 Google 버튼→계정 선택 팝업→기존 운영자 로그인→운영자 공간 복귀를 확인했다. 가상 teacher/student의 실제 Firebase 이메일 인증으로 감정 기록·별도 공유/활용 동의→교사 원본→실제 RAG 검색→변경 계획→실제 AI 생성→개별/최종 승인→PDF→학생 배포·열람·다운로드를 통과했다. 실제 계정 역할 변경·실제 학생 기록 열람/쓰기·기존 데이터 삭제는 없다.

교사 기준 FACET-01/MALIK-01/SARGAZI-01 세 개가 검증된 검색 결과로 저장됐다. 실제 생성은 확인된 요구와 연결된 FACET-01만 선택했다. 원문 검색으로 표시하지 않았고 원문 업로드0/추가 Store 생성0이다. 고교 신재생에너지는 확장 적용이며 학습 효과를 입증한 결과가 아니다.

원본 고정 해시/문항·수준·평가·배점·안전수칙 보존, 실제 AI 문구의 교사 직접 수정0, 승인 판본과 학생 공개본 일치. 원본/맞춤 PDF 각2쪽의 한글·공식·표·자체 도식·안전수칙·답안선과 잘림0을 시각 확인했다. 학생 다운로드와 교사 맞춤 PDF SHA256은 4c683f47d6c2313a31f6dfb58428a4dc71b8847d0196b29fbd3ff229039b2366으로 같다.

## 발견한 오류와 해결

- Netlify 빌드가 중지돼 있어 기존 main 자동 빌드를 재개했다. 신규 설정의 제한된 scope/secret 옵션에서403이 발생해 비밀정보 없는 승인 ID·해시·활성화 메타데이터를 일반 환경변수로 저장하고 Functions/Production readback을 대조했다. 기존 API 키/개인키/세션 비밀은 보호 상태를 유지했다.
- 첫 Linux 빌드의 보안 검사는 공개 FIREBASE_PROJECT_ID 오탐으로 실패했다. 공개 웹 설정과 모델명·프로젝트 식별자만 예외로 지정했고 키·개인키 검사는 유지했다. 재빌드 성공.
- 운영에서 학습지 요청마다 getIdToken(true)를 실행하면 Firestore 재인증 중 교사 공유 목록이 일시 숨겨져 context가 동의 철회로 처리하고 요청을 취소했다. 실제 abort 스택·SHARING_CONSENT_REQUIRED 화면으로 확인했다. 학습지만 SDK의 유효 토큰/자동 갱신을 사용하도록 수정했다. 서버의 verifyIdToken(token,true), 최신 Auth role, 학급·동의 검증 및 브라우저의 캐시 숨김·실제 철회 차단은 그대로다. 수정 후 전체 운영 흐름 성공.
- PDF 폰트의 함수 번들 경로와 pdfjs-dist worker 패키징 오류를 최소 수정했다. PDF7건, 실제 번들 경로/원본 대비 추출 검증을 통과했다.

## 테스트 및 비용

이번 관련 모의/회귀21건+PDF7건, 최종 로컬 및 Netlify Production Build, 실제 운영 브라우저 및 Google OAuth 통과. 기존765건을 반복 실행하지 않았다. Rules41/Emulator+Chrome158 통과 근거 중 현재 Rules SHA가 같은 부분을 재사용했고 운영 서버 readback이 88a250585b9e85fb3100e3034f79e7b11e79ce82033197ff39bb36b9e0daa323과 일치했다.

실제 운영 검색1·생성1, 성공 후 추가 호출0. 생성 입력2784/출력64/30분 cache write2781토큰, 공식 표준요금 계산 $0.000379925. 검색 결과는 정상 저장됐으나 수정 전 브라우저 취소로 검색 사용량을 수집하지 못했다. 재검색 없이 결과를 재사용했고 $0.008 예약을 포함한 보수 상한은 $0.008379925($0.20 이내), 총 예약액은 $0.024다. 이는 청구서 확정 총액이 아니다.

새 Store 11,683B의 무료 공제 가정 없는30일 예상 $0.000032641925($0.05 이내). 보관 검토 2027-01-07 23:13:59 KST, 삭제 담당 프로젝트 소유자. 기존 감정 Store는 보존한다. [공식 모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna), [검색·저장 요금](https://developers.openai.com/api/docs/pricing).

## 제출 결과물과 한계

output/submission-20261209/에 요약 PDF/HTML, 원본·실제AI·학생다운로드 PDF, 운영 비교, 주요 실제 화면, 검증 JSON 및 SHA 목록을 정리했다. 기존 발표 파일은 탐색 범위에서 발견되지 않았다. 원문·키·암호·실제 계정 화면은 제출 자료에 넣지 않았다.

가상 학생 한 명/샘플 하나/AI 안내 한 건의 기술 검증이다. Malik/Sargazi 적용 생성, 다양한 과제/실제 학생 학습효과, 스마트폰 카메라 실기기는 미검증. 교사 알림·도움 요청 전달은 비활성, 실제 이미지 생성 API는 미연동, 번들 크기 경고는 남았다. 실제 학생 운영에는 학교 대응·개인정보 절차와 담당 교사의 교육적 최종 검토가 필요하다.

인계 근거: test-results/production-release-20261209/combined-verification.json 및 test-results/production-browser-flow-20261209/summary.json. 최종 백업은 모든 제출 결과물 검토 후 한 번만 생성하고 독립 SHA로 검증한다.
