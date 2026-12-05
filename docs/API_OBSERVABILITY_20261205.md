# API 사용량·RAG 관측 및 비용 — 2026-12-05

5단계 로컬 구현의 관측 계약과 계산 기준이다. **이번 실제 OpenAI 호출은 0회이며 실제 모델 품질·운영 과금·운영 배포는 미검증**이다. 합성 사용자·Emulator·모의 Responses API로 검사한다. 최종 실행 수·소스 일치·백업은 [WORK_STATUS.json](WORK_STATUS.json)과 [개발 인계](DEMO_HANDOFF_20261202.md)를 따른다.

## 구조와 개인정보

`server/api-observation.mjs`가 채팅·사진·RAG의 요청별 관측과 허용 목록을 공유한다. 채팅의 기존 `api` 메타데이터는 유지하고 추가 지표는 `observation`에 둔다. 기능 응답에 필요한 질문·사진 설명·근거 카드 원문을 관측에 복사하지 않는다.

| 기능 | 기존 처리 | 관측 |
| --- | --- | --- |
| `chat` | `server/chat-core.mjs` | 모델·호출·토큰·안전한 오류·종료 상태 |
| `photo-analysis` | `server/photo-analysis.mjs` | 이미지 전송의 상태·사용량만, 사진·설명 제외 |
| `rag` | `server/research-search.mjs` | Responses·File Search·승인 근거·캐시·카드 수 |

학생 식별정보·감정·대화·사진·파일명·AI 응답·프롬프트·키·인증 토큰·서비스 계정·요청 헤더·원본 오류는 넣지 않는다. 알려진 모델 식별자·오류 코드·수치만 새 객체로 구성한다. 공급자 객체를 통째로 저장하지 않는다. 종료된 스냅샷은 늦은 콜백으로 수정하지 않는다.

관측 전용 Firestore 컬렉션·영구 로그·외부 수집기·관리자 화면을 추가하지 않는다. 요청 메모리와 안전한 응답 메타데이터만 사용한다. 기존 익명 이용 제한 `aiUsage`는 관측 저장소와 다르며 이번에는 Emulator의 가상 자료만 검증한다. 학생 비공개 기록 접근 규칙은 유지한다.

`scripts/summarize-api-observations.mjs`는 관측 응답을 허용 필드로 다시 구성하고 기능별 호출·비용을 집계하는 오프라인 도구다. `npm.cmd run api:summary -- --stdin`으로 JSON 배열을 메모리에서 전달할 수 있어 파일 저장이 필요 없다. 각 원소는 `{httpStatus,body:{observation},renderedCardCount?}` 형식이며 실제 DOM을 측정하지 않으면 마지막 항목은 생략한다. 기존 합성 메타데이터 파일을 읽을 때만 `--file <경로>`를 사용할 수 있고 도구는 입력·결과를 파일에 쓰지 않는다. 원본 대화 응답·사진·HAR·헤더를 진단 파일로 저장하지 않는다.

요약은 공급자 비용 객체를 그대로 신뢰하지 않고 현재 번들 요금으로 재계산했다는 `costRecalculated`와 원래 요금 기준일을 구분한다. 누락·거부된 관측이 있으면 전체 합계를 미확인으로 둔다. 기존 `verify-live-chat.mjs`의 안전한 응답 요약도 이 관측 요약을 재사용하며 실제 호출 승인 조건은 유지한다.

## 필드와 미확인 상태

| 항목 | 의미 |
| --- | --- |
| `feature`, `requestedAt`, `durationMs` | 고정 기능, 요청 시각, 서버의 경과 시간 |
| `requestedModel`, `model` | 요청 모델과 실제 응답 모델. 운영 설정값을 조회한 결과가 아님 |
| `functionHttpStatus`, `openaiHttpStatus` | 함수와 공급자의 HTTP를 구분. 공급자 응답이 없으면 null |
| `providerErrorCode`, `appErrorCode`, `diagnosticCode` | 허용 목록 코드만, 원본 오류 제외 |
| `apiAttemptCount` | 실제 fetch 직전에 증가. 입력 거부·인증 실패·검색 캐시는 0회 |
| `usage`, `usageStatus`, `usageScope` | 보고 토큰, 사용량 확인 수준, 여러 시도의 포함 범위 |
| `outcome` | 성공·실패·취소·시간 초과·근거 부족 |
| `cost` | 요금표와 기준일, 보고량 계산·추정·부분 금액·누락 항목 |

사용량 누락은 null이다. `not-called`, `reported`, `partial`, `unavailable`을 구분하고 공급자가 숫자 0을 보고한 경우만 그 수치를 쓴다. 미호출은 usage가 null이지만 이번 요청의 API 비용은 확인된 0이다. 호출 후 usage가 없으면 과금 0이라고 단정하지 않는다.

캐시 입력 세부 항목은 읽기·쓰기 전체·30분 쓰기·12시간 쓰기를 구분한다. 쓰기 성분 합계가 전체 쓰기와 다르거나 읽기·쓰기 합계가 입력보다 크면 완전한 금액을 만들지 않는다. 양의 쓰기에서 수명별 성분이 없으면 요청 TTL만으로 누락값을 0으로 채우지 않는다. 쓰기 전체가 명시적으로 0이면 수명별 수치 없이 쓰기 비용 0을 확정할 수 있다.

현재 요청은 재시도 0회다. 미래에 시도가 여러 번이면 마지막 응답 사용량만으로 전체 비용을 확정할 수 없다. `usageScope:'all-attempts'`로 전체 범위가 확인돼야 완전 합계를 인정한다. `last-response`이면 알려진 부분만 남기며 시도 수로 토큰을 곱하지 않는다.

## RAG 관측

`fileSearchCalls`는 응답의 `file_search_call` 수이며 검색 결과·카드 수가 아니다. 실제 응답에서 도구 호출 정보가 없으면 null이고, 캐시나 미호출은 0이다. `rawResultCount`는 검증 전 결과 수, `returnedCards`는 기존 최대 3개·현재 승인·버전·인용 검사를 거친 카드 수다.

| 상황 | 승인 검증 | 결과 |
| --- | --- | --- |
| 승인 자료 없음·빈 검색 결과 | `no-evidence` | 근거 부족 |
| 결과는 있으나 승인·인용을 통과 못함 | `failed` | 카드 없음, `EVIDENCE_VERIFICATION_FAILED` |
| 일부 필요한 인용만 확인 | `partial` | 기존 `review-needed` 처리 |
| 필요한 검증 통과 | `passed` | 검증된 카드 제공 가능 |
| SDK·통신·형식 오류 | `not-checked` 등 | 검색 실패 안내 |

서버의 `cardsAvailable`은 제공 가능성이다. 실제 화면을 확인하지 않으면 `cardsDisplayed`는 null이며 카드 수를 표시 성공으로 바꾸지 않는다. 안전한 요약 도구에서 실제 DOM 카드 수를 전달한 경우만 표시 여부를 기록한다.

앱 검색 결과 캐시는 OpenAI 프롬프트 캐시와 별개다. 기존 승인 자료·버전·모델 조합과 5분 수명을 유지한다. 캐시에는 호출 관측·비용을 저장하지 않고, 적중마다 새 관측을 반환한다. 이번 요청의 API·File Search는 0회, usage는 미호출, 비용은 0이다. 이전 응답 토큰을 다시 집계하지 않는다.

## 오류와 학생 안내

안전한 진단은 `API_KEY_AUTHENTICATION`, `RESOURCE_PERMISSION`, `CREDIT_OR_ACCOUNT_LIMIT`, `RATE_LIMIT`, `NOT_CONFIGURED`, `TIMEOUT`, `CANCELLED`, `NETWORK_FAILURE`, `INVALID_AI_OUTPUT`, `EVIDENCE_VERIFICATION_FAILED`, `NO_EVIDENCE` 등이다. 앱 인증·역할·로컬 이용 제한도 공급자 오류와 구분한다.

공급자 401을 학생에게 함수 503 안내로 반환해도 HTTP 두 값을 따로 남긴다. 앱의 401·403을 공급자 키 오류로 기록하지 않는다. 학생 화면의 쉬운 안내는 유지하고 기술 진단을 학생 문장에 추가하지 않는다.

## 공식 요금과 계산

요금표 기준일은 **2026-12-04**, 공식 문서 재확인일은 **2026-12-05 KST**다. `API_PRICING`은 변경 가능한 별도 설정으로 전달할 수 있으나 실행 중 임의로 외부 요금을 가져오지 않는다. 세 기능의 코드 기본 모델은 `gpt-6-luna`이며 실제 환경 파일·운영 값은 조회하지 않았다.

| Standard 항목 | USD |
| --- | ---: |
| 일반 입력 / 1M tokens | 0.10 |
| 캐시 읽기 / 1M tokens | 0.01 |
| 30분 쓰기 / 1M tokens | 0.125 |
| 12시간 쓰기 / 1M tokens | 0.25 |
| 출력 / 1M tokens | 0.50 |
| File Search / 호출 | 0.0025 |

272,000 입력 토큰 초과 시 입력·캐시 단가는 2배, 출력은 1.5배다. 등록되지 않은 모델·별칭에 단가를 추측 적용하지 않는다. [공식 Luna 모델·가격](https://developers.openai.com/api/docs/models/gpt-6-luna)

일반 입력 = 전체 입력 − 캐시 읽기 − 캐시 쓰기다. 각 범주에 해당 단가를 한 번 적용한다. 최신 Responses API는 `prompt_cache_options.ttl`을 쓰고, usage의 `cache_write_tokens_details.ttl_30m_tokens`와 `ttl_12h_tokens`를 각각 과금한다. 두 수치는 전체 쓰기에 포함되며 또 더하지 않는다. 이전 모델의 `prompt_cache_retention`을 Luna의 수명 정보로 오인하지 않는다. [공식 캐시 사용량·요금](https://developers.openai.com/api/docs/guides/prompt-caching)

RAG는 모델 토큰 비용 + 실제 File Search 호출 비용이다. 저장량·보존 일수는 조회하지 않아 Vector Store 저장 비용은 요청별 합계에서 제외한다. 공식 저장 요금은 하루 GB당 USD 0.10, 1 GB 무료 범위이며 GB는 2^30 bytes다. [공식 도구 가격](https://developers.openai.com/api/docs/pricing)

사진은 공급자가 보고한 전체 입력 토큰을 사용한다. 임의의 사진별 토큰 수를 더하거나 다른 모델의 저해상도 환산 규칙을 가져오지 않는다. [공식 이미지 입력 안내](https://developers.openai.com/api/docs/guides/images-vision)

`calculateApiCost()`는 입력·출력·모델 합계·File Search·전체 금액과 알려진 부분 합계·추정을 분리한다. `aggregateApiCosts()`는 한 관측의 계산액과 추정을 중복 합산하지 않는다.

- `no-call`: 현재 공급자 시도 0회, 요청 비용 0.
- `measured`: 실제 응답 모델과 필요한 보고 사용량으로 요금표 계산 가능. **실제 청구 확인이라는 의미가 아니다.**
- `estimated`: 요청 모델·명시적인 가정 사용량에 따른 추정. 확정 합계와 분리.
- `partial`: 일부 구성만 계산 가능. 부분 합계는 보존하고 전체는 null.
- `unverified`: 필요한 모델·요금·사용량 미확인. 0이나 다른 모델 가격으로 대체하지 않음.

Standard 외 처리 등급·지역 프리미엄·세금·환율·약정 할인·저장 비용을 포함한 청구액으로 설명하지 않는다. 실패·취소라도 실제 보고된 사용량은 보존하고, 미보고량은 미확인으로 둔다.

4단계 실제 품질 평가 계획의 USD 0.023/0.024는 캐시 쓰기 없는 입력 요금 가정으로 작성된 과거 계획값이다. 최신 캐시 쓰기 정책을 반영한 지출 상한으로 재사용하지 않는다. 실제 평가 승인을 준비할 때 최종 입력·캐시 읽기/쓰기·수명·현재 요금으로 다시 계산해야 하며, 이번 작업에서는 그 평가를 실행하지 않는다.

## 검증 경계

정상·누락·부분 usage, 허용 오류, 캐시 미호출, 근거 성공·부족·검증 실패, 취소·시간 초과, 비용 산술과 개인정보 비노출을 모의 응답으로 검사한다. 최종 전체 회귀·WebKit·백업 도구·Build 개수는 WORK_STATUS에 기록한다. 이 문서 작성 시 최종 수치는 아직 집계하지 않았다.

실제 AI 품질 평가·운영 배포는 별도 승인 전 실행하지 않는다. 실제 스마트폰 미검증도 이전 인계 목록에 유지한다. 영구 관측 저장이 필요해지면 수집 목적·항목·보존 기간·접근 권한·삭제 정책을 먼저 설계한다.
