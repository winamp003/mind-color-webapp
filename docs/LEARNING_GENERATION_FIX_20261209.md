# 실제 AI 학습지 생성 오류 해결 및 최종 검증 (2026-12-09)

로컬 완료. 실제 gpt-6-luna 생성 문구를 교사가 한 글자도 수정하지 않고 검토·승인했으며, PDF/학생 열람까지 확인했다. 운영 배포/운영 Firebase 변경/Commit/Push는0이다.

## 원인과 수정

이전 생성3회의 요청을 오프라인 재구성해 저장된 실제 SHA와 모두 일치함을 확인했다. 모두 HTTP200/completed, 출력35/35/36토큰(한도2000), 유효한 기존 JSON Schema였다. 생성의 timeout/출력 한도/서버 JSON 파싱 오류가 아니었다. 실제 반환 코드는 평가 타당성 보류2회와 지원 요구 미확인1회였다.

기존 개인정보 화이트리스트는 교사가 허용한 변경 필드와 서버에서 확인한 지원 전제의 검증 상태를 모델 요청에 전달하지 않았다. 모든 전달 문장을 untrusted data로 취급하면서 그 문장으로 다시 교사 확인 여부를 판정하게 하는 계약상 공백이 있었다. 서버가 이미 확인한 사실을 authorization 메타데이터로 직접 계산해 전달하고, 교과 문장과 검증 사실의 신뢰 경계를 명시했다. 원본 rubric/정답을 외부로 보내지 않으며, 그 의도적 누락만으로 무해한 활동 안내를 보류하지 않게 했다.

이 메타데이터는 클라이언트의 승인 주장으로 만들 수 없다. 기존 승인 근거·지원 전제·teacher editable 필드 검증을 통과한 선택 변경만 포함한다. 없는 지원 요구/불허 필드는 여전히 API 전 차단한다. 평가 힌트의 정답 노출/타당성, 미해결 충돌·안전 보류와 최종 교사 승인 규칙은 유지했다. 같은 원본/지원/계획/근거/모델/한도/JSON Schema에서 검증 메타데이터와 지침 경계만 바꾼 첫 추가 호출이 NONE+실제 지원 문구로 성공했다. 모델 내부 판단을 추측한 설명으로 대체하지 않았으며, 비교 근거는 test-results/learning-generation-fix-20261209/contract-cause-verification.json이다.

## 실제 결과물

AI 문구: “문항 전체를 먼저 읽고, 원래 풀이 공간에 계산 과정과 요구된 설명을 모두 작성한 뒤 문항의 요구 사항을 확인하세요.”

- 원본 PDF: output/pdf/learning-generation-fix-20261209/renewable-energy-original.pdf
- 실제 AI 승인 PDF: output/pdf/learning-generation-fix-20261209/renewable-energy-ai-approved.pdf
- 학생 다운로드: output/pdf/learning-generation-fix-20261209/renewable-energy-student-ai-download.pdf
- 비교: test-results/learning-generation-fix-20261209/comparison.html
- 교사/학생 화면: test-results/learning-generation-fix-20261209/04-teacher-approved-real-ai.png, 06-student-real-ai-worksheet.png, 07-student-mobile-ai.png
- 접속: http://127.0.0.1:60938/ (가상 교사/학생 선택, 새 실제 AI 판본20). 운영 주소가 아닌 loopback 검증 환경이다.

원본문항·목표·성취기준·핵심내용·필수 과제·수준·교사용 평가기준·10점 배점·표·공식·도식·안전수칙이 보존됐다. 모델 문구의 교사 직접 수정은0회, 교사 개별/최종 승인 후 PDF와 학생 공개본 해시가 일치했다. 개인정보/교사용 정답은 학생용에서 제외됐다. 원본/AI PDF 각2쪽을 렌더링해 한글·수식·표·이미지·페이지 경계를 확인했다.

적용 기준은 기존 검색에서 검증한 FACET-01(TC-FACET-01)이며 고등학교 신재생에너지의 교사 확장 적용이다. Malik/Sargazi를 일괄 적용하지 않았다. 세 등록 문서·승인·Vector Store는 변경하지 않았고 원문 검색/업로드도 하지 않았다.

## 검증·비용·남은 범위

관련 모의 테스트38개, 실제 Chrome 생성→비교→교사 승인→PDF→학생별 배포/열람, Production Build와 컴파일된 자산의 익명 진입 브라우저 검증을 통과했다. 기존765건이나 등록·검색 완료 작업을 다시 실행하지 않았다.

추가 검색0/추가 생성1(허용10), 성공 이후 추가 호출0. 새 사용량 입력2784/출력61토큰, 현재 공식 표준요금 계산 $0.000378425. 기존 확인분 포함 누적 부분합 $0.004820690, 과거 timeout 사용량/검색 도구비 미확인 예약을 포함한 보수 상한 $0.015320690로 $0.20 이내다. 청구서 확정 총액은 미확인이다. 기존 신규 Store30일 보수 저장비 $0.000032641925도 $0.05 이내이며 등록 시점/삭제 담당자는 변경하지 않았다. [모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna), [검색·저장 요금](https://developers.openai.com/api/docs/pricing).

이번 실제 AI 활동 안내 생성 경로의 미해결 오류는 없다. 실제 학교 계정·운영 인증·운영 Firebase·운영 호스팅 반영은 별도 승인/운영 점검 범위다. 본 생성1회로 모든 교과/힌트/학습 지원 유형의 교육 효과를 검증한 것은 아니다. 엄격한 개인정보 문구 검사에서 일부 일반 한국어의 오탐 가능성은 기존 한계로 남는다. 스마트폰 카메라 실기기와 기존 번들846.18kB 경고는 사용자 지시대로 별도 범위로 유지한다.

최종 백업은 이번 작업 종료 시1회 생성하며 독립 SHA 결과는 test-results/learning-generation-fix-20261209/independent-backup/summary.json에 남긴다.
