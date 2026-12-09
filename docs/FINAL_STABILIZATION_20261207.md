# 최종 안정화 및 실제 교수·학습 논문 RAG 연동 준비 — 2026-12-07

## 2026-12-07 실제 연결 코드 준비 최신 기록

사용자가 제공한 Sargazi2024 원본까지3편을 모두 확보·해시/판본/근거 시각 대조했다. 검토 캐시는 .tools/learning-research/sargazi-2024-publisher.pdf이며 SHA97bc064cf100bb7718f52a9b1a72a544036f7d2c54ef6791bfdcffd1529aadf6다. 아래2/3·미확보 문구는 이전 안정화 시점 기록이다. 권리와 교사 기준은 자동 승인하지 않았다. 실제 연결 코드·등록기·승인 후 최소 검증 절차는 [최신 연결 인계](LEARNING_LIVE_CONNECTION_20261207.md)를 우선한다. 실제 API/Vector Store/운영 변경은 이번에 실행하지 않았다.

현재 작업은 기존 기능 안정화와 실제 연동 준비뿐이다. 실제 OpenAI API, Vector Store 생성·첨부·업로드, 운영 Firebase 변경, Netlify 배포, Git Commit·Push는 실행하지 않는다. 학교 대응 절차·담당자·개인정보 처리 기준 확정 전 알림·도움 요청의 실제 전달도 활성화하지 않는다.

## 1. 기존 UI 실패 3건

| 검사 | 정확한 원인 | 수정 및 유지한 검증 |
|---|---|---|
| admin-bootstrap | 로그아웃이 닫힌 native 계정 메뉴 안으로 이동했는데 바로 클릭함 | 메뉴를 실제로 연 뒤 로그아웃. claim 등록·동일 UID·재로그인·프로필 문서 없는 운영자 진입 검증 유지 |
| admin-directory 지연 응답 | 같은 숨겨진 로그아웃 선택자가 있음. 과거 기록은 전체 timeout이라 그 실행의 정확한 중단 줄까지 확정하지 않음 | 메뉴 열기→로그아웃→다른 계정 로그인. 지연 응답이 사용자 목록/개인 원문을 복원하지 않는지 유지 |
| api-observation 카드 표시 | 숨겨진 로그아웃 가시성으로 로그인 완료를 확인하고, 삭제된 연구 주제 select를 조작함 | 학생 role로 로그인 완료 확인. 채팅의 고정 expression 주제·정확한 consent/topic POST·표시/숨김·호출1회·민감정보 비노출 유지 |

3차 시작 전 백업과 3차 완료본에서 이 세 테스트 및 활동별 연구 UI의 원본을 비교했다. 실패 원인은 1차 독립 활동/계정 메뉴 개편 뒤 남은 검사 계약이며 3차 학습지 코드가 새로 만든 권한 오류가 아니다. 전체 회귀에 같은 순차 활동·주제 선택·비활성 학습지 링크 가정도 남아 있어 사례를 삭제하거나 강제 클릭하지 않고 현재 화면 흐름으로 이행했다.

현재 사진 활동에는 사진 설명을 일반 채팅에서 선택하는 사용자 경로가 없다. 해당 안내를 탭의 사진 활동에서만 사용하고 자동 첨부하지 않는다는 내용으로 바로잡았다. 서버의 명시적 context 계약·동의 검사는 별도로 보존했다. 기능을 새로 연결하거나 학생 자료를 자동 첨부하지 않았다.

## 2. 실행 결과

<!-- FINAL_RESULTS_BEGIN -->
| 최종 동일 소스 실행 | 결과 |
|---|---|
| 전체 단위 | 525 통과 |
| 전체 무설정·DEV UI | 41 통과 |
| Firestore Rules Emulator | 41 통과 |
| 전체 Auth·Firestore Emulator + Chrome | 158 통과 |
| 앱 회귀 합계 | 765 통과 |
| Production Build | 성공; main 841.02kB, 기존 번들 경고 유지 |

360/768/1440px, 키보드, 업로드 입력과 학습지 기본·맞춤 PDF 다운로드를 포함한다. 백업 도구 15개는 이전 통과 소스와 동일함을 확인했고 이번 합계에 더하지 않았다.

초기 실패 3건의 별도 재검증은 3/3 통과했다. 이후 전체 148/158, 수정 사례 10/12, 전체 156/158 실패도 원본 요약과 실패 백업에 보존했다. 마지막 경합 사례 2개는 각각 3회 반복해 6/6 통과했고, 그 뒤 최종 전체 회귀가 모두 통과했다. 테스트 삭제나 검증 조건의 임의 완화는 없다.

추가 실제 결함은 교사 오프라인 복구 때 학생 명단 조회가 빠진 문제와 다른 운영자 조회 완료 때 논문 폼·선택 파일이 사라진 문제였다. 재연결은 SDK 네트워크를 한 번 재개하고, 명단·권한·기록을 모두 서버에서 확인한 경우에만 동일 세션의 오류를 해제한다. 캐시를 표시하거나 앱 재시도 타이머를 추가하지 않았다. 논문 폼은 다른 모듈 갱신 때만 같은 편집 DOM을 유지하며, 명시적 새 등록·검증·권한 차단은 컨트롤러의 새 화면을 사용한다.

모바일 긴 말풍선의 100% 폭은 기존 디자인이므로 중심 비교를 학생 오른쪽·AI 왼쪽 끝 정렬과 영역 내 포함 검사로 바꿨다. CSS는 변경하지 않았다. 초안 이탈 확인, 대상 표 선택, 카탈로그 캐시 판본, 완료 DOM·동의 대기는 현재 UI 계약으로 검사한다.
<!-- FINAL_RESULTS_END -->

단위와 Emulator·모의 OpenAI 결과는 실제 모델 품질·운영 Netlify·운영 데이터 검증이 아니다. 최종 결과·소스 지문·실패 이력은 WORK_STATUS.json과 test-results/final-stabilization/에 기록한다. 기존 500kB 초과 번들 경고는 최적화 기능을 추가하지 않고 남긴다.

## 3. 논문 확보 및 등록 상태

| 논문 | 실제 사용 판본·파일 | 현재 상태 |
|---|---|---|
| FACET, DOI 10.24963/ijcai.2026/797 | IJCAI-26 공식 PDF 9쪽/인쇄7165–7173; .tools/learning-research/facet-2026-publisher.pdf | 기존508,012바이트·SHA 보존. PDF2쪽/인쇄7166과 짧은 구절 시각 확인. 외부 재이용 범위 허가·교사 기준 승인 보류 |
| Malik 외, DOI 10.1111/bjet.13571 | ERIC ED660105, EdWorkingPaper24-1028 August2024, PDF48쪽; .tools/learning-research/malik-2024-eric.pdf | 이번 공식HTTP200 확보. 3,113,677바이트·SHA ef10bb2205ff8909903c63e90d01c0e150da78ad7fe59ec4669561e217d81387. PDF13쪽/인쇄11·판본·구절 시각 확인. 2025 정식판999–1027쪽 및 April2025 개정선행판과 구분. 외부 사용 허락·교사 승인 보류 |
| Sargazi Moghadam 외, DOI 10.1080/10494820.2023.2188398 | Interactive Learning Environments32(7),2024,3665–3685; 온라인 최초2023-03-23 | 공식 웹 원문·CC BY-NC-ND4.0·PDF5쪽/인쇄3668 구절 확인. 원본 다운로드는 이번에도403. 로컬 파일·전체 SHA·시각 대조 미확보 |

사용자가 준비할 원본은 Sargazi의 정당하게 확보한 2024 권호 PDF(출판사 표지 포함22쪽)다. 다른 판본이면 그 판본으로 다시 대조해야 한다. 확보한 두 PDF는 다시 만들지 않는다. 원문은 .tools 검토 캐시에만 있으며 소스 백업·Git·서버 번들·OpenAI에 넣지 않았다.

파일 확보, 권리 검토, 교사 기준 승인, 실제 검색 등록은 서로 다른 상태다. FACET의 기타 재이용 서면허가 정책, Malik 선행판의 재이용 허락, Sargazi의 비상업·변경물 공유·외부 서비스 처리 조건을 실제 사용 범위와 대조해야 한다. 현재 externalApiTransmissionAllowed:false는 이 앱의 등록 보류이며 모든 RAG 사용이 법적으로 금지된다는 결론이 아니다. 자세한 연구 대상·방법·결과·한계·근거 위치와 원문 링크는 LEARNING_RESEARCH_EVIDENCE_20261206.md를 따른다.

## 4. 사용자 검토·승인할 교사용 기준

기존 세 기준의 내용은 유지하고 승인/수정/보류 결정은 아직 하지 않았다.

1. LC-FACET-TEACHER-REVIEW v1: 교사가 원본·지원 요구·변경 계획·초안을 대조하고 안내/보조설명/예시/도움말을 수정·반려·승인한다. 교사 중심 검토 설계 근거이며 개별 학습지 변환 효과나 실제 학생 성취 향상 근거로 확대하지 않는다.
2. LC-MALIK-WARMUP v1: 교사가 확인한 선수지식 접근 요구에 따라 원교육과정·교사 지침을 반영한 도입 과제·힌트·예시를 검토한다. 중학교 수학 교사 비교평가 범위이며 고등학교·타 교과·감정 반영은 확장 적용이다.
3. LC-SARGAZI-OPTIONAL-BREAK v1: 별도 동의한 자기표현/휴식 선호 또는 교사가 직접 확인한 지원 요구에 따른 선택형 짧은 준비·휴식 후 기존 과제로 복귀한다. 10–15세 영어 e-learning40명 연구 범위를 넘어 효과를 단정하지 않는다.

공통 불변: 주제·학습목표·성취기준·핵심 내용·필수 과제·평가기준·배점·요구 성취 수준. 색/사진에서 감정·능력을 추정하지 않고 위험/긍정성/감정 점수를 만들지 않는다. 기준ID/버전, 허용 대상학년/교과, 허용변경, 보류범위, 검토자·검토일을 확정한다. 권리 허락은 교사의 교육적 기준 승인과 별도로 확인한다. 상세 결정표는 기존 논문 검토 문서에 있다.

## 5. 실제 AI 및 RAG 연결 준비

### 현재 구현과 미연결 지점

기존 mind-color-research-v1은 VECTOR_STORE_ID와 기존 승인 문서/카탈로그·학생 전용 검색을 사용한다. 감정 표현 승인 논문3편·Vector Store·등록기는 유지한다. 기존 register-research-papers.mjs는 이 고정3편 전용이므로 신규 학습용 논문에 그대로 실행하지 않는다.

신규 mind-color-learning-v1은 별도 이름·카탈로그·교사 적용 기준·로컬 보류 검색까지만 있다. 원격 learning storeID, 신규 등록기, 실제 File Search/Responses provider는 아직 없다. Firebase 어댑터는 운영 주입 provider를 사용하지 않고, 생성 코어는 실제 공급자를 거부한다. 인용 validator는 판본·쪽·구절·해시 일치와 승인 보류를 구분하되 현재 항상 사용 불가를 반환한다. 따라서 환경변수와 논문 업로드만으로 실제 연동이 완료되지 않는다.

승인 후 필요한 최소 연결 수정은 기존 기능을 실제 공급자에 연결하는 다음 범위다. 현재는 실행하지 않았다.

- 신규 learning store 전용 등록/승인 manifest와 provider를 연결하고 기존 emotion storeID/카탈로그를 덮지 않는다.
- File Search 실제 결과를 include하여 fileID·전체 원본 SHA·판본·쪽수·실제 연속 구절·기준ID/승인버전을 대조한다. 모델이 쓴 인용·페이지 숫자만으로 통과하지 않는다.
- 생성에는 승인된 기준·검색 근거·적용 제한을 서버에서 연결한다. 현재 전달하는 evidenceIds만으로 실제 근거를 검증했다고 할 수 없다.
- 현재 모의 전용 gate를 단순 해제하지 않는다. 실제 provider 허용목록, 학생 정보 최소화/가림, timeout/cancel, 자동 재시도0, 입력/출력 한도, 요청 예약·멱등성, 사용자별 쿼터·비용 예약, 안전한 사용량 관측을 기존 공통 경로와 연결한다. 유료 생성 중복·네트워크 불확실성은 무조건 재시도하지 않는다.
- 생성은 트랜잭션 밖에서 실행하고 저장 전에 최신 교사/학생 역할·학급·동의 버전·자기표현·판본을 다시 확인한다. 학생 출판본은 별도 허용 스키마만 사용하고 최종 교사 검토·승인은 계속 필요하다.

### 환경변수와 기존 키

| 구분 | 현재 상태 |
|---|---|
| OPENAI_API_KEY | 로컬 서버 변수 존재. 값/길이/일부 문자열 출력 없음. 기존 키가 같은 OpenAI 프로젝트의 Responses·Files·Vector Store 권한과 모델 접근을 갖는다면 재사용 가능. 실제 유효성·권한은 호출 금지 때문에 이번에 확인하지 않음 |
| OPENAI_MODEL | 사용자 지정 gpt-6-luna 일치만 확인. 모델 임의 교체 없음 |
| CHAT_SESSION_SECRET/FIREBASE_PROJECT_ID/서버 Admin 자격증명 | 로컬 존재. 로컬은 외부 JSON 경로 방식 존재, 개별 email/private-key 환경변수 방식은 없음. 원문/경로/키를 출력하지 않음. 운영 설정은 이번 미조회 |
| VITE_FIREBASE 필수4개 | 로컬 존재 확인. 권한 역할·비밀을 넣지 않음 |
| VECTOR_STORE_ID, RESEARCH_API_ENABLED, RESEARCH_UPLOADS_ENABLED, RESEARCH_APPROVED_DOCUMENTS | 기존 emotion RAG 설정 존재. 실제 원격 상태/정합성은 미조회. 덮어쓰지 않음 |
| LEARNING_WORKSHEETS_ENABLED | 현재 코드가 인식하는 기능 gate. 로컬 변수는 없음. 이 플래그만 켜도 실제 AI가 연결되지는 않음 |
| LEARNING_VECTOR_STORE_ID, LEARNING_RESEARCH_API_ENABLED, LEARNING_RESEARCH_UPLOADS_ENABLED, LEARNING_RESEARCH_APPROVED_DOCUMENTS, 학습지 실생성 enable | 제안 설정명이며 현재 코드에는 미구현. 실제 provider/등록기 연결 때 함께 확정해야 하며 지금 등록해도 활성화되지 않음 |

OpenAI 키·문서 manifest·Vector Store ID를 VITE 변수나 브라우저/localStorage에 넣지 않는다. 실제 키를 채팅으로 보내거나 비밀 보호를 해제할 필요가 없다.

### 승인 후 실행 순서(아직 실행 금지)

1. 위 원본·이용 범위·교사 기준을 확정한다. 현재 가능한 오프라인 확인은 아래 두 명령뿐이다. 둘 다 권리/승인을 부여하거나 업로드하지 않는다.

    node scripts/prepare-learning-research.mjs
    node scripts/prepare-learning-research.mjs --inspect-file malik-2024-preprint .tools/learning-research/malik-2024-eric.pdf

2. 위 최소 adapter/승인 manifest/인용·쿼터 연결 수정을 로컬 모의 공급자로 확인한다. 현재 학습용 업로드 CLI는 없으므로 존재하지 않는 실행 명령을 안내하거나 기존 emotion 등록기를 대신 실행하지 않는다.
3. 별도 승인을 받은 고정 프로젝트에서 POST /v1/vector_stores로 mind-color-learning-v1을1개 생성한다. 허가된 원문만 POST /v1/files(purpose:assistants) 후 해당 learning store의 files 경로에 첨부한다. 전체3편이 모두 허가된 경우에만3편을 등록하며 권리 보류 문서를 편의상 올리지 않는다. 기존 emotion store는 변경하지 않는다.
4. 파일별 인덱싱 completed와 manifest의 원본 SHA/판본/fileID·허용 기준 버전을 확인한다. polling에는 기한·횟수 상한을 두며 미완료/오류면 중단하고 자동 재업로드하지 않는다. 제안 상한은3파일·첨부3회·상태조회파일별3회로 등록 REST 최대16회다. 실제 실행 전 한도를 사용자와 확정한다.
5. 가상 과학 학습지1개·선택 변경1개로 File Search1회+생성1회만 시험하는 안을 제시한다. 검색에는 서버가 정한 교수·학습 용어만 사용하고 학생 글·감정·사진·지원 요구 원문을 넘기지 않는다. 생성은 학생이 별도 동의한 자료만 최소화하며 개인 식별자·사진 원본·파일명을 보내지 않는다. 동일 고정내용, 근거 대조, 실패시 보류, 교사 검토·재승인, 출판/PDF 일치를 확인한다.
6. 실제 호출 결과의 모델·토큰·File Search 횟수·안전 오류·비용과 인용 검증만 기록한다. 모의 통과와 실제 호출 통과를 구분한다. 등록/실연동·최소 검증 뒤에만 운영 Firebase Rules/인덱스·환경변수·함수 배포 호환성을 확인하고 최종 배포 승인을 진행한다.

### 요청·응답 계약

브라우저는 같은 출처 learning-worksheets action/classId/worksheetId/revision과 허용 입력만 보낸다. 호출자 UID·역할·모델·임의 history는 전달하지 않는다. create의 대상 studentId는 교사가 선택하며 서버가 현재 담당 학급 membership을 다시 확인한다. getIdToken(true) 뒤 검증된 teacher/student 및 현재 담당 membership을 서버에서 확인한다.

서버 생성 입력은 base(고정내용·원본 버전), changes(id/itemId/field/proposed/reason/method/evidenceIds), support(교사가 확인한 지원 요구와 별도 동의한 선택 표현)다. 실어댑터는 신뢰한 근거 내용·판본·제한을 서버에서 보충해야 한다. 출력은 changes의 id/text만 허용한다. 모델이 fixed/items를 바꾸거나 문항을 누락·추가·중복하면 거부한다. 수정·재생성 후 개별 변경과 최종 승인을 다시 거친다.

### 사용량과 비용

2026-12-07 공식 문서 확인: gpt-6-luna 입력 $0.10/캐시입력 $0.01/출력 $0.50 per1M tokens. File Search $2.50/1000호출, 저장 $0.10/GB-day(첫1GB 무료, 기존 store까지 합친 실제 과금 크기 확인 필요). 검색 모델 토큰은 도구 비용과 별도다.

예시: 검색+생성 합계 입력10,000·출력1,000·File Search1회라면 토큰 $0.0015+검색 $0.0025=약 $0.004,10회약 $0.04이며 저장비는 별도다. 실제 청구액이나 토큰 사용량으로 측정한 값이 아니다. 모델·누락 사용량·캐시·storage indexing 크기·비용 불확실성을0으로 채우지 않는다. 다음 최소 검증은 Responses최대2회/File Search1회/자동재시도0/사용자 승인 예산 상한을 별도로 확정한 뒤 수행한다. 이번 호출·사용료는0이다.

공식 근거: https://developers.openai.com/api/docs/models/gpt-6-luna · https://developers.openai.com/api/docs/pricing · https://developers.openai.com/api/docs/guides/tools-file-search · https://developers.openai.com/api/docs/guides/retrieval · https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform

## 6. 구현과 미연동 기능

| 기능 | 현재 구분 |
|---|---|
| 개인 기록/공유·제출 사본/철회/교사 피드백/대시보드 | 실제 서버·Firebase SDK 구현. 가상 Emulator 전체 회귀 대상. 운영 실제 학생 데이터로는 이번 검증하지 않음 |
| 기본 학습지 보존·고정내용·승인/재승인·학생 배포·한글 PDF | 실제 서버/PDF 구현과 별도 공개 스키마. 원격 운영 enable/배포와 구분 |
| 기존 감정 표현 RAG | 실제 Responses/File Search 경로 구현. 현재 테스트는 모의 공급자이며 이번 운영 API 호출 없음 |
| 교수·학습 논문 RAG | 로컬 보류 카탈로그·기준/인용 준비. 실제 검색 어댑터·등록 미완료 |
| AI 맞춤 학습지 생성 | DEV 가상 근거·모의 생성만. 운영 실제 생성 미연동. 승인 근거 없는 변경은 보류하고 원본 사용 가능 |
| 교사 확인 알림/학생 도움 요청 | DEV 모의 요청·탭 메모리·후속 상태 체험. 운영 전달/감시/상담 처리는 비활성. 학교 절차·담당자·개인정보 기준 확정 전 활성화 금지 |
| 실제 이미지·만화 생성 | 구현/연동 없음. PDF의 교사 제공 수업용 그림 임베딩과 AI 이미지 생성을 혼동하지 않음 |
| 스마트폰 카메라 | 업로드 입력과 capture 속성·변환/취소/개인정보 처리는 구현·합성 파일 검증. 실제 Android/iPhone 촬영·권한·전후면 전환은 미검증, 자체 카메라 스트림·HEIC 변환 미구현 |

## 7. 최종 배포 판정

현재 즉시 '실제 교수·학습 논문 기반 AI 학습지 운영 완료'로 배포할 수 없다. 학습 RAG/실생성 어댑터 연결, Sargazi 원본 또는 해당 논문 보류 결정, 이용 범위·교사 기준 승인, 제한된 실제 연동 검증이 남아 있다. 기존 기록 기능의 로컬 회귀 통과와 이 연동 미완료를 구분한다.

다음 승인 범위에서만 현재 Firebase Rules/인덱스와 원격 배포본 정합성, 필요한 인덱스 READY, 서버/Firebase 공개설정 프로젝트 일치, Netlify 권한·크레딧·자동빌드 상태, 현재 전체 Functions와 폰트 포함을 확인한다. 과거 권한부족/인덱스 MISSING이나 과거 배포 승인을 새 성공/승인으로 재사용하지 않는다. 실제 배포는 이번 실행하지 않는다. 사진 하드웨어·이미지/만화·운영 알림을 새 개발 선행 단계로 추가하지 않으며 미지원 기능은 비활성 표시를 유지한다.

## 8. 저장·백업

시작 전: C:/Dev/mind-color-backups/mind-color-final-stabilization-before-20261207-091304-951-KST-e43c85

중간·실패 백업과 최종 현재 소스·문서/테스트 지문은 WORK_STATUS.backups에 기록한다. 최종 백업은 C:/Dev/mind-color-backups/의 최신 **검증 완료된 mind-color-final-stabilization-completed-***와 매니페스트로 식별한다. .env/인증정보/.tools/원문PDF/로그/Emulator 데이터/빌드·테스트 산출물은 소스 백업에서 제외한다. 원본·의도적으로 가린 사본은 각자의 SHA-256으로 검증하며 바이트가 같다고 주장하지 않는다. 최종 원본·사본·매니페스트·이전 F1 안전 메타데이터·테스트 실행 원본 요약/코드 지문·고정 공개 글꼴을 독립 확인한 뒤 완료 처리한다.