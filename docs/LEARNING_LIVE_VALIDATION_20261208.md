# 승인된 교사 기준 실제 연동 실행 기록 — 2026-12-08

상태: **저장비 조건 확인 단계에서 중단. 실제 등록·검색·생성 미실행.** 문서 v2의 최종 내용·외부 이용 승인은 완료됐으며 다시 승인받지 않는다. 총비용 $0.024·추가저장비 $0·검색1/생성1/재시도0 조건을 유지한다.

## 승인 및 로컬 보존

승인 버전 teacher-criteria-20261208-v2, FACET-01/MALIK-01/SARGAZI-01 세 파일의 SHA가 최종 승인본과 일치했다. 로컬 teacher-criteria-approval.local.json에만 project-owner·승인시각·명시된 범위를 기록했다. 원문 PDF와 로컬 인용 검증 자료는 승인/등록 대상에서 제외했다. .env.server.local과 모든 학습 활성화 변수는 변경하지 않았다.

| 문서 | 승인 SHA-256 |
|---|---|
| FACET-01 | 7f2892e9a6124df577387ef0ceb2f7590ca27a2534ee574d60cdb890f7eb2a2f |
| MALIK-01 | 5d4a9b390ba4d37786bcc7b685b5490bb9e627e3d5b528e00145991412a95cd8 |
| SARGAZI-01 | d21492c17eee66af1ad3d1d475316db2cea6bb6a71552cc887ee97f44514eae4 |

## 실제 수행한 읽기 점검

2026-12-08 15:14 KST에 기존 서버 키로 GET /v1/vector_stores?limit=100&order=asc 를1회 실행했다. HTTP200·페이지1개·has_more=false를 확인했다. 현재 프로젝트의 Store2개·합계758,471바이트(약0.72MiB), 기존 감정Store 확인, 같은 이름의 learning Store0개다. 무료1GiB 대비 사전10MiB 여유 조건은 프로젝트 범위에서 통과했다. 키값·헤더·공급자 원문 응답·다른 Store 이름은 보고서/로그에 기록하지 않았다.

이 목록은 현재 키의 프로젝트 범위다. 조직 전체의 다른 프로젝트 저장량과 무료 할당 사용 범위는 확인되지 않았다. 현재 환경에는 조직 사용량 API용 Admin Key가 없고 사용자에게 새 키를 요구하거나 권한을 넓히지 않았다. 로그인된 대시보드로 확인하려 했으나 브라우저 접근 호스트가 사용 불가였으며 네이티브 연결도 unknown-or-expired-continuation 도구 오류로 실패했다. 인증/보호를 우회하거나 대시보드를 변경하지 않았다. 따라서 $0 조건을 임의로 통과시키거나 LEARNING_STORAGE_ZERO_COST_CONFIRMED를 true로 바꾸지 않았다.

## 요금 확인과 이번 사용량

2026-12-08 공식 Standard 요금은 gpt-6-luna 입력$0.10/캐시$0.01/출력$0.50 per1M tokens, File Search 도구$0.0025/회다. 저장은 파싱 청크와 임베딩의 모든 Store 합산 기준이며1GiB까지무료·초과$0.10/GB-day다. 입력10,000/출력1,000토큰 예시는 약$0.004이며 저장비는 별도다. 기존 검증기는 검색$0.008+생성$0.016=최대$0.024를 예약한다. 이번에는 해당 예약/유료호출을 시작하지 않았다.

[모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna), [도구/저장 요금](https://developers.openai.com/api/docs/pricing), [전체 Store 합산 기준](https://developers.openai.com/api/docs/guides/retrieval#pricing), [조직 저장 사용량 API](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/vector_stores).

| 이번 실제 실행 | 결과 |
|---|---|
| 원격 저장량 GET | 1회·HTTP200 |
| Store 생성/파일 업로드/기존 Store 변경 | 0회 |
| RAG 검색/Responses 생성 | 각각0회 |
| 모델 토큰 사용량 | 호출하지 않아0토큰 |
| 재시도 | 0회 |
| 이번 모델·도구 호출 요금 | 유료호출0회·발생없음(계정 전체 청구액 검증과 구분) |
| 새 저장비 | 저장 변경0회·발생없음(기존 저장 과금은미확인) |
| 30일 이용기한 | 등록하지 않아아직시작하지않음 |

## 요청 결과의 확인 상태

가상 학생·신재생에너지 기본 샘플은 기존 검증기에 준비되어 있지만 이번 실제 실행에서는 원본 import/create, 유료검색/생성, 사용자 내용검토, PDF, 온라인배포로 진행하지 않았다. 실제 검색 결과·AI 지원 내용·원본/수정 비교·AI PDF·실제 검증 화면 주소는 아직 없다. 정답/개념/단위·감정에서능력추론·선택기준의실반영·최종PDF한글/수식/표/그림출력도이번실검증은미검증이다. 이전122개모의회귀/Build결과를실제모델성공으로바꾸지않는다. 운영Firebase/Netlify/Commit/Push·실제알림/도움전달변경0회다.

실행이가능해져도새생성물의교육적최종승인은사용자내용검토후수행한다. 체크박스를대리참으로만들거나PDF승인검사를우회하지않는다. richer샘플의표/수식/허용도식은검색전새가상원본import/revise로준비할수있으며앱구조변경은필요없다.

## 재개에 필요한 사실 확인

새권리/비용승인이아니라 **해당 API 과금 범위 전체의 Vector Store 합산 사용량과 무료 잔여량 확인**이필요하다. 모든프로젝트합산에서도1GiB무료한도에충분한여유(등록기사전예약10MiB)가있는지확인되면현재승인범위로재개한다. 이수치를기록하기위해키·토큰·결제정보를채팅으로받지않는다. 확인불가또는추가저장비가능성이있으면현재중단을유지한다.

문서승인·스토리지읽기요약은 test-results/learning-criteria-live-validation/에,StoreID가포함된최소관리기록은Git/소스백업제외된 .tools/learning-research/storage-preflight.local.json에보존했다. 앱소스/테스트를변경하지않아테스트와Build는재실행하지않았다. 기존소스·HEAD·미커밋보존,최종백업/독립SHA는WORK_STATUS.backups를따른다.
