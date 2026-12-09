# 실제 교수·학습 RAG 및 웹앱 검증 결과 (2026-12-08)

실제 RAG 등록·검색과 가상 교사 수정/승인/PDF/학생 열람은 완료했다. **AI 생성 3회는 전부 보류되어 AI 작성 지원 문구 및 AI 작성 최종 PDF는 확보하지 못했다. 전체 AI 재구성 완료 또는 운영 배포 준비 완료로 보고하지 않는다.**

- 로컬 접속: http://127.0.0.1:60188/ — 상단 가상 교사/가상 학생 선택. 운영 인증을 우회하지 않는 별도 loopback 메모리 검증 환경이다.
- 원본: output/pdf/learning-final-20261208/renewable-energy-original.pdf
- 가상 교사 직접 작성·수정/승인본: output/pdf/learning-final-20261208/renewable-energy-teacher-reviewed.pdf
- 학생 다운로드: output/pdf/learning-final-20261208/renewable-energy-student-download.pdf
- 비교: test-results/learning-final-live-20261208/comparison.html, before-after-comparison.json
- 화면: test-results/learning-final-live-20261208/06-teacher-final-approval.png, 08-student-approved-worksheet.png, 09-student-mobile.png

## 실제 등록·검색

승인 버전 teacher-criteria-20261208-v2의 FACET-01/MALIK-01/SARGAZI-01 Markdown 3개만 mind-color-learning-v1에 등록했다. 기존 감정 Store와 ID가 다르고 기존 Store/파일 변경은 하지 않았다. 로컬 승인 바이트 SHA와 원격 파일 연결 속성이 모두 일치하고, Store 파일 목록은 승인한 3개와 정확히 일치한다. 논문 원문·로컬 원문 검증 자료 업로드는 0이다. purpose=assistants 파일의 content 재다운로드는 HTTP400 목적 제한으로 불가했으므로 원격 원시 바이트 재다운로드 SHA는 미검증이다. RAG 검색의 실제 chunk와 기준 ID/독립 작성 근거 문장은 검증됐다.

검색3회: 첫 응답은 출력32토큰 한도로 정상 결과 검증 실패, 두 번째는15초 timeout/이용량 미확인, 세 번째는60초 제한에서 약18초로 완료했다. 검색 출력 한도를512로 보완했다. 실제 결과 FACET/MALIK/SARGAZI 점수는 각각0.8812/0.8768/0.8753이며, 각 문서 자신의 기준 문장과 section이 동일 hit에 존재했다. 성공 이후 추가 검색하지 않았다.

## 실제 생성과 남은 제한

생성1/2는 ASSESSMENT_VALIDITY_REVIEW, 생성3은 SUPPORT_REQUIREMENT_UNCONFIRMED로 모두 text=null 보류였다. 원본을 자동 변경하지 않았다. 첫 생성 전 일반 문구 '단위를 학생이'가 엄격한 이름 탐지 규칙에 걸려 해당 가상 계획 문구를 정리했다. 일반 한국어 문구의 개인정보 오탐 가능성은 남아 있다. Malik 힌트의 범위를 명시한 뒤에도 보류됐고, FACET 활동 안내만 선택한 요청도 보류됐다. 원인과 해결을 실제 모델 검증으로 확정할 추가 호출은 한도 때문에 하지 않았다. 모의 응답으로 대체하지 않았다.

가상 교사가 직접 활동 안내를 작성하고 개별/최종 승인했다. 최종 문구: “문항 전체를 먼저 읽으세요. 원래 풀이 공간에 요구된 계산 과정과 설명을 모두 작성하고, 단위와 필수 요구 사항이 빠지지 않았는지 스스로 확인하세요.” 이는 AI 작성 문구가 아니다. 교사 수정 후 origin=teacher-edited를 저장하고 화면이 이를 OpenAI 생성 문구로 표시하지 않도록 최소 수정했다. 이 출처 표시와 보류 직접 승인 차단을 실제 브라우저 및 모의 테스트로 확인했다.

원본 목표/성취/핵심/필수 과제/학습 수준/교사용 평가기준/배점의 고정 해시와 원본문항이 보존됐다. 학생용 공개본·승인본 해시 일치, 교사용 정답/평가 원문 제외, 온라인 배포 없이 PDF 다운로드, 이후 학생별 배포/열람/다운로드가 확인됐다. 두 PDF 각2쪽의 한글·P=V×I/E=P×t·W/Wh/kWh·표·자체 제작 이미지·안전수칙·페이지 경계를 렌더링해 확인했다. 실제 이미지 생성 API는 사용하지 않았다.

## 비용·보관·설정

검색3/생성3(총6), 자동 재시도0. 검색은 원인 수정 후 수동 실행2회를 포함한다. 응답 토큰 기준 확인된 부분합 $0.004442265, 첫 검색 도구비 미확인 최대$0.0025, timeout1건 사용량 미확인 예약$0.008을 포함한 보수 상한 $0.014942265. 총 예약액$0.072로 승인한$0.20보다 작다. 청구서 확정 총액은 미확인이다. [모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna), [검색·저장 요금](https://developers.openai.com/api/docs/pricing).

신규 인덱싱11,683B × $0.10/GiB-day ×30 = $0.000032641925(무료 공제 가정0), 한도$0.05 이내. 기한은 2027-01-07T14:13:59.617Z(한국시간2027-01-07 23:13:59), 삭제 담당자는 프로젝트 소유자다. Store last_active_at 30일 만료와 파일 created_at 30일 만료는 고정 승인 기한과 별개이므로 기한에 신규 전용 Store/세 파일만 검토·삭제한다. 실제 ID는 .tools/learning-research/teacher-criteria-registration.local.json에만 보관한다. 기존 감정 RAG는 삭제 대상이 아니다.

.env.server.local에 학습 Store ID/승인 JSON/기한/활성화 및 일일 예산 변수를 설정했다. 기존 API 키와 감정 Store ID는 보존했다. 공개 VITE 비밀 추가0, Netlify 환경변수 변경0, 운영 Firebase 변경0. 본 가상 검증의 지속 ledger는3/3 한도를 소진해 추가 유료 호출을 차단한다.

## 검증·배포

관련 모의/단위 검증은 등록18, 검색·생성·검증58, 교사 승인/클라이언트40건 통과(단계별 근거; 전체765를 다시 실행하지 않음). 실제 Chrome 가상 계정 흐름과 최종 Production Build 통과. 기존846.18kB 번들 경고는 별도 개선 사항으로 남겼다. 스마트폰 카메라 실기기, 실제 학교의 학생 정보/교사 운영 계정, 운영 Firebase 배포·Netlify 배포는 검증/변경하지 않았다. 교사 알림/학생 도움 요청 운영 전달은 비활성 유지. Git Commit/Push0.

최종 배포 전 남은 필수 사항은 실제 AI가 허용된 지원 문구를 작성하는 생성 품질 검증 및 교육적 검토, 운영 설정과 기존 배포 절차의 확인이다. 이번 결과를 그 성공으로 대체하지 않는다. 최종 백업은 이번 작업 끝에1회만 만들고 독립 SHA 검증 결과를 test-results/learning-final-live-20261208/independent-backup/summary.json에 저장한다.
