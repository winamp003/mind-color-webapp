# 교수·학습 논문 RAG·실제 생성 연결 — 2026-12-07

이번 작업은 기존 학습지 흐름의 실제 공급자 연결 코드와 승인 후 최소 검증 준비다. 신규 제품 기능·이미지 생성·최적화는 추가하지 않았다. 실제 OpenAI 요청, Vector Store 생성·첨부, 운영 Firebase 변경, Netlify 배포, Commit·Push는 실행하지 않았다. 앞선765개 통과는 안정화 시점의 결과이며 이번에는 연결 코드와 영향 범위만 검증한다.

## 1. 논문·등록 준비 상태

| 논문 | 실제 파일·판본 | 근거 | 외부 등록 |
|---|---|---|---|
| FACET | `.tools/learning-research/facet-2026-publisher.pdf`; IJCAI2026,9쪽 | PDF2/인쇄7166; 기존 해시·짧은 구절 유지 | 권리·적용 범위 승인 전 보류 |
| Malik | `.tools/learning-research/malik-2024-eric.pdf`; ERIC August2024,48쪽 | PDF13/인쇄11; 기존 해시·짧은 구절 유지 | 선행판 이용 범위·기준 승인 전 보류 |
| Sargazi | `.tools/learning-research/sargazi-2024-publisher.pdf`; 2024권호32(7),표지 포함22쪽 | PDF5/인쇄3668; SHA97bc064cf100bb7718f52a9b1a72a544036f7d2c54ef6791bfdcffd1529aadf6 | CC BY-NC-ND4.0과 의도한 이용 범위·기준 승인 전 보류 |

Sargazi는 사용자가 이미 제공했다. 사용자 원본은 프로젝트 상위 폴더의 같은 제목 PDF에 있고, 원본을 바꾸지 않고 위 검토 캐시에 동일 바이트로 복사·해시 대조했다. 다시 다운로드하거나 다른 파일을 준비할 필요가 없다. 세 원본 모두 확보됐지만 파일 확보와 외부 보관·검색 이용허락, 교육적 기준 승인은 각각 별도다. 권리자는 코드를 통해 자동 확인할 수 없으므로 승인 양식에 실제 허가·라이선스·기관 검토의 근거를 기재해야 한다. 불명확한 자료는 등록 대상에서 제외하며 일부 승인 자료만으로도 동작한다.

정적 원문 메타데이터와 근거 구절은 `server/learning-research-catalog.mjs`, 실제 승인·등록 대조는 `server/learning-research-live.mjs`다. 정적 카탈로그의 held/draft를 자동 승인으로 바꾸지 않았다. 상세 권리 근거와 등록 파일 계약은 [등록 절차](LEARNING_REGISTRATION_20261207.md), 연구 대상·방법·결과·한계는 [기존 근거 검토](LEARNING_RESEARCH_EVIDENCE_20261206.md)를 따른다.

## 2. 교사가 승인할 적용 기준

| 기준·버전 | 허용 적용 | 유지할 제한 |
|---|---|---|
| LC-FACET-TEACHER-REVIEW v1 | 교사 원본·지원 요구·계획·초안 대조, 안내·설명·예시·힌트 검토 | 교사 중심 설계 근거다. 개별 변환 효과·학생 성취 향상이나 Multi-Agent 도입 필요성을 입증하지 않는다. |
| LC-MALIK-WARMUP v1 | 선수지식 접근 지원을 위한 교육과정·교사 지침 기반 도입 과제·힌트·예시 | 중학교 수학의 교사 평가다. 고등학교·타 교과 적용은 별도 확장 검토이며 필수 문제를 쉽게 바꾸는 근거가 아니다. |
| LC-SARGAZI-OPTIONAL-BREAK v1 | 별도 동의한 자기표현·선호 또는 교사 확인 요구에 따른 선택형 준비·짧은 휴식 | 10–15세 영어 e-learning40명 범위다. 능력·위험 점수나 필수 과제 삭제로 확대하지 않는다. |

각 기준에 승인/수정/보류, 정확한 대상 교과·학년, 검토자·검토시각을 결정한다. 초기 승인 양식 `.tools/learning-research/learning-approval.local.json`은 모든 권리·기준이 false다. allowedSubjects와 allowedGrades를 빈 배열 또는 '*'로 두면 활성화되지 않는다. 교과는 기본 학습지의 subject, 학년은 서버의 기존 학급 grade 값과 정확히 대조한다. 학년 정보가 없는 이전 학급을 추측하지 않는다. 적용 범위를 바꾸려면 신뢰된 기준 승인 문서에서 확정해야 한다.

원격 등록 승인 외에도 각 학습지에서 교사가 검색 기준을 다시 검토·승인해야 한다. 학습목표·성취기준·핵심내용·필수 과제·평가기준·배점·요구 성취 수준은 계속 서버에서 고정한다.

## 3. 신규 Vector Store 등록 방법

기존 `mind-color-research-v1`과 VECTOR_STORE_ID, 기존 emotion 등록기·승인 문서는 유지한다. 신규 등록기는 `scripts/register-learning-papers.mjs`, 이름은 `mind-color-learning-v1`로 고정한다.

지금 가능한 오프라인 명령:

```powershell
node scripts/register-learning-papers.mjs --plan --manifest .tools/learning-research/learning-approval.local.json
```

권리와 기준을 실제로 검토한 뒤 승인 대상 행만 확정하고 plan을 다시 실행한다. 표시된 review SHA는 선택한 판본·해시·권리·기준을 묶는다. 다른 내용으로 바뀌면 같은 SHA로 실행할 수 없다. 아직 실제 실행 승인은 받지 않았다.

승인 후에만 아래 경로를 실행한다. REVIEW_SHA를 실제 검토한 값으로 바꾸고 결과 파일은 기존 파일을 덮어쓰지 않는 `.tools` 경로를 사용한다.

```powershell
node --env-file-if-exists=.env.server.local scripts/register-learning-papers.mjs --apply --confirm-live --manifest .tools/learning-research/learning-approval.local.json --confirm-review REVIEW_SHA --out .tools/learning-research/learning-registration.local.json
```

최대3편 기준 최초 등록은 store생성1 + 업로드3 + 첨부3 + 파일별 최대3회 조회9 = 최대16 REST 요청이다. 생성 응답이나 업로드가 불확실하면 자동 재시도·자동 정리하지 않고 checkpoint를 보존한다. indexing-pending 재개는 기존 ID의 GET만 허용하며 추가 횟수는 별도 확인한다. registered가 확인된 checkpoint에서 고정 receipt와 승인 기준을 추출해 서버 환경에 넣는다. 자세한 추출 계약은 등록 절차를 따른다. 현재 실제 등록과 store ID는 없다.

## 4. 환경변수와 입력 위치

로컬은 Git 제외 `.env.server.local`의 서버 전용 변수, 향후 배포 때는 Netlify 사이트의 Production/Functions 환경변수를 사용한다. 현재 원격 환경은 변경하지 않았다. 키·서비스 계정·토큰을 채팅으로 보내지 않는다. 어떤 변수도 VITE 접두사나 브라우저 저장소로 옮기지 않는다.

| 변수 | 값·용도 |
|---|---|
| OPENAI_API_KEY | 기존 서버 키 재사용. Responses·Files·Vector Store 및 gpt-6-luna 접근 권한 필요. 이번 유효성 호출 없음 |
| OPENAI_MODEL | gpt-6-luna. 다른 모델 설정은 거부하며 임의 대체 없음 |
| CHAT_SESSION_SECRET | 기존 서버 비밀 재사용. 익명 비용/횟수 키를 만들며 값 출력 없음 |
| LEARNING_WORKSHEETS_ENABLED | 기존 학습지 기능 gate. 운영 연결 시 true |
| LEARNING_VECTOR_STORE_ID | 새 learning store ID. 기존 VECTOR_STORE_ID와 같으면 거부 |
| LEARNING_RESEARCH_API_ENABLED | 승인 후 실제 학습 검색 true |
| LEARNING_RESEARCH_UPLOADS_ENABLED | 로컬 승인 등록기 실행 때만 true. 운영 검색에는 필요 없음 |
| LEARNING_RESEARCH_APPROVED_DOCUMENTS | 완료된 등록 receipt JSON: schemaVersion/storeName/corpusVersion/vectorStoreId/sources |
| LEARNING_APPROVED_CRITERIA | schemaVersion1과 교과·학년·버전·검토자가 확정된 criteria 배열 JSON |
| LEARNING_GENERATION_ENABLED | 승인 후 실제 생성 true. 미설정·실패 때 모의 응답 대체 없음 |
| LEARNING_DAILY_BUDGET_USD | 교사별 하루 보수적 예약 한도, 기본0.05달러; 0.016~1 범위 |
| LEARNING_LIVE_VERIFICATION_APPROVED | 승인 후 전용 가상 메모리 검증을 실행할 로컬 세션에서만 true. 운영 변수로 활성화하지 않음 |
| LEARNING_GENERATION_TIMEOUT_MS | 선택, 최대20000ms; 기본20초. 검색은 최대15초 |

기존 Firebase Admin 자격증명·공개 웹 설정과 인증 경로는 재사용한다. 서버가 검증한 최신 teacher/student Auth role, 활성 학급 membership·enrollment·대상 계정 gate를 계속 확인한다. 서버 승인 JSON은 브라우저가 공급하거나 수정하지 않는다.

## 5. 요청·응답, 비용, 최소 실제 검증

검색은 고정 교수·학습 용어만 전송하고 승인된 learning file의 source_key로 필터한다. 학생 글·감정·지원 요구·학습지·사진·파일명은 검색으로 전달하지 않는다. Responses의 file_search_call.results를 포함해 동일 file ID의 같은 chunk 안에서 실제 연속 구절과 정확한 인쇄 쪽수를 확인한다. 모델이 쓴 인용·페이지 숫자만 믿지 않는다. 다른 페이지가 섞이거나 쪽수 근거가 없으면 보류하며 자동 재검색하지 않는다.

생성은 신뢰한 기준·근거와 교사가 확인한 학습 자료/계획, 별도 동의한 표현의 제한된 필드만 전송한다. source/rubric/정답/파일·사진 바이트/상담·대화/개인 식별자는 제외하고 문항·변경 ID는 별칭으로 바꾼다. 현재 대상·교사의 알려진 이름·이메일·UID는 서버에서 Unicode 정규화 후 대조하며 이메일·전화·명시적 이름 등 패턴을 추가 차단한다. 임의의 새 인명이나 간접 식별자를 패턴 검사가 모두 찾는다고 보장하지 않으므로 교사는 수업 공개 본문·지원 계획에도 개인정보를 넣지 않아야 한다.

응답은 엄격한 JSON schema의 changes(id,text)만 받으며 필수 변경 누락·추가·중복, 고정 문항 교체를 거부한다. 교사 원본·문항·배점·표·수식·허용 이미지는 유지하고 새 보조 안내만 검토한다. 이미지 바이트는 모델에 보내지 않아 그림 내용을 AI가 확인했다고 표시하지 않는다. 새 이미지·만화 생성 API는 없다.

유료 작업은 트랜잭션 밖에서 한 번 실행한다. 같은 요청/판본은 원자 잠금으로 중복 전송을 막고 저장 직전에 최신 역할·학급·동의·근거·판본을 다시 대조한다. 실패·취소·네트워크 불확실성에서 자동 재시도하지 않는다. 기존 원본/확인된 판본은 유지하며 불확실한 요청의 새 시도는 원본·지원 요구를 수정 저장해 새 판본으로 검토해야 한다. 사용량은 원문 없는 공통 관측으로 반환하며 누락 토큰은 미확인 상태를 유지한다.

2026-12-07 공식 Standard 요금: gpt-6-luna 입력0.10/캐시0.01/출력0.50달러 per1M tokens. File Search는1회0.0025달러, 저장은0.10달러/GB-day이며 첫1GB 무료 범위는 기존 store를 포함해 확인한다. [모델 요금](https://developers.openai.com/api/docs/models/gpt-6-luna), [도구 요금](https://developers.openai.com/api/docs/pricing).

실제 최소 검증안은 검색1 + 생성1, Responses최대2회/File Search최대1회/자동 재시도0다. 합계 입력10,000·출력1,000토큰 예시에서는 약0.004달러, 저장비 별도다. 코드는 실제 청구액과 구분해 검색0.008·생성0.016, 합계0.024달러를 보수적으로 예약한다. 교사별 분당2·하루20회와 비용 한도를 함께 검사하며 실패한 불확실 호출의 예약을 함부로 환급하지 않는다.

승인 후 검증은 운영 Firebase와 분리한 가상 학생/샘플의 탭·프로세스 메모리에서 수행한다. 기존 DEV 예제를 live로 단순 교체하지 않는다(예제 seed는 모의 검색·생성·승인을 자동 실행하기 때문). 전용 검증기는 샘플 원본만 준비하고 검색·생성·개별 검토·최종 승인·PDF·배포는 교사가 같은 기존 UI 버튼으로 직접 실행한다. 기본 실행과 --plan은 네트워크0회다. 서버 변수·등록 receipt·승인 기준을 설정한 뒤 별도로 실제 검증을 승인하면 아래 명령을 실행한다.

```powershell
npm run learning:verify -- --plan
# 사용자 실제 검증 승인 이후에만 해당 로컬 PowerShell 세션에서 설정:
$env:LEARNING_LIVE_VERIFICATION_APPROVED = 'true'
npm run learning:verify -- --serve --confirm-live
```

로컬 검증 전용 gate 외에 표의 학습지/검색/생성 gate와 승인 manifest가 모두 필요하다. 전용 fixture는 신재생에너지·태양광 발전의 가상 고1이다. 이번 가상 검증에서만 고1→grade10·고2→11·고3→12로 정하며 운영 학급의 학년 의미가 확인됐다는 뜻은 아니다. 고등학교1–3학년·전기전자/신재생에너지 적용과 모든 권리·기준은 아직 승인 대기다. 최신 일괄 승인안은 [LEARNING_LIVE_APPROVAL_20261207.md](LEARNING_LIVE_APPROVAL_20261207.md)를 따른다. debug/logging 설정이 남으면 plan에서 차단하며 값을 출력하지 않는다. 표시된127.0.0.1 주소를 열어 가상 교사로 샘플 열기 → 검색1회 → 기준 개별 승인 → 근거 선택 변경 계획 → 생성1회 → 개별 변경 검토 → 최종 승인 → 실제 한글 PDF 다운로드 → 별도 학생 배포 → 가상 학생으로 전환해 내용 확인 순서로 진행한다. 자동 seed에는 원본 import/create만 있고 유료 호출·교사 승인을 자동 실행하지 않는다. 검색에서 인용/쪽수 검증이 실패하면 변경을 보류하고 생성 유료 호출을 추가하지 않는다. 프로세스를 종료하면 가상 데이터가 사라진다. 안전한 요약 다운로드는 API 횟수/관측/내용 해시와 제공 상태만 포함하며 PDF 제공을 실제 다운로드·열람 성공으로 단정하지 않는다. 실제 결과 품질과 근거 추출 성공은 별도 실제 검증 전 미확인이다.

## 6. 코드·검증 결과와 운영 구분

<!-- CONNECTION_RESULTS_BEGIN -->
| 이번 동일 소스 실행 | 결과 |
|---|---|
| 변경 관련 단위·모의 공급자 | 177 통과 |
| 기존 학습지 Chrome UI | 5 통과(360/768/1440px 포함) |
| 학습지 Auth·Firestore Emulator+Chrome | 7 통과 |
| 필요한 회귀 합계 | 189 통과 |
| Production Build | 성공·main 842.75kB, 기존 번들 경고 유지 |

기존765개 전체와 Rules41개를 이번에 반복하지 않았다. 실제 등록/모델/원격 검색 성공이 아니라 모의 HTTP 연결 검증이다. 전용 검증기의 실제 로컬 Vite 부팅·민감 경로404·메모리 API 연결은 확인했고 외부 요청은0회였다. 기존 UI에서 실제 한글 PDF 다운로드를 확인했고, 새 실제 공급자 경로도 모의 응답으로 기본 내용/승인 hash와 PDF를 대조했다. PDF 생성기·글꼴·앞선6쪽 시각 검토는 변경하지 않아 재사용했다.

실패 이력은 숨기지 않는다. 등록기12/14의 Windows junction fixture·불확실 오류 분류, core31/32의 undefined signal 인자, 새로운 통합37/41→19/22의 정적 연구 문구 이름 오탐·Responses fixture role/status 누락, 검증기12/13의 비전송 reviewedBy 메타데이터 개인정보 오탐을 수정했다. 이후 현재 소스177개와 모든 범위 회귀가 통과했다. 실제 요청 데이터의 개인정보 검사는 유지했고 테스트 삭제나 고정 내용 검증 완화는 없다.
<!-- CONNECTION_RESULTS_END -->

원본 보존·고정 내용·교사 검토/수정/재승인·한글 PDF·PDF만 다운로드·학생별 온라인 배포·학생 비공개 분리를 유지했다. 실제 모델의 교육적 타당성은 교사가 확인해야 한다. 교사 확인 알림·학생 도움 요청의 운영 전달은 계속 비활성이며 실제 전달됐다고 표시하지 않는다. 스마트폰 카메라 실기기와 번들 최적화는 별도 개선 항목으로 유지한다.

## 7. 저장·다음 실행 순서

시작 전 백업: C:/Dev/mind-color-backups/mind-color-learning-live-connection-before-20261207-171922-264-KST-ef0d08. 중간·실패와 최종 백업은 WORK_STATUS.backups를 따른다. .tools의 PDF·소유자 승인/등록 JSON, .env·인증정보·로그·테스트 산출물은 Git/소스 백업에서 제외한다. 최종 백업은 최신 독립 검증 완료 mind-color-learning-live-connection-completed-*와 매니페스트로 식별한다.

사용자 실행 순서: (1) 권리 자료와3개 기준의 교과·학년 범위 확정 → (2) 로컬 승인 JSON 검토·plan SHA 대조 → (3) 실제 등록 횟수 승인 후 등록 → (4) 완료 receipt/criteria와 서버 변수 설정 → (5) 검색1·생성1의 예산/가상 검증 승인 → (6) 결과·인용·목표·평가·교사 승인·PDF·메모리 배포 확인 → (7) 별도 운영 배포 승인. 이전 실제 호출·배포 승인을 이번 승인으로 재사용하지 않는다.
