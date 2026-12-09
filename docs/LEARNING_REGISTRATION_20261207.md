# 교수·학습 논문 전용 등록기 — 2026-12-07

이 문서는 기존에 준비한 학습 RAG를 실제 공급자에 연결하기 위한 등록 절차다. 기능 범위는 `mind-color-learning-v1`에 한정하며 기존 `mind-color-research-v1`과 감정 표현 등록기는 수정하거나 호출하지 않는다. **현재 실제 OpenAI 요청·Vector Store 생성·파일 업로드·운영 변경은 실행하지 않았다.** 테스트의 공급자는 메모리 모의 응답만 사용한다.

## 원본과 이용 범위

공식 IJCAI 정책은 공개 읽기·다운로드와 기타 재이용을 구분하고 후자에는 서면 허가를 요구한다. 공개 ERIC 선행판도 외부 API 보관·검색 허가까지 자동으로 부여하지 않는다. Sargazi의 CC BY-NC-ND 4.0은 비상업 원본 공유·변경물 공유와 기술적 처리를 구분하므로 모든 RAG가 금지됐다는 판정을 내리지 않는다. 현재 세 자료의 외부 업로드는 모두 보류다. 권리 검토·허가와 교사의 교육적 적용 기준 승인은 별도다.

- [IJCAI 공식 정책](https://ijcai.org/copyright_and_access/)
- [Malik ERIC August 2024 선행판](https://files.eric.ed.gov/fulltext/ED660105.pdf)
- [Sargazi 원문](https://www.tandfonline.com/doi/pdf/10.1080/10494820.2023.2188398)
- [CC BY-NC-ND 4.0 법문](https://creativecommons.org/licenses/by-nc-nd/4.0/legalcode.en)

원본 3편의 위치는 아래와 같다. Sargazi는 사용자가 이미 제공한 파일이며 다시 준비하거나 다운로드할 필요가 없다. 사용자 제공 원본과 검토 캐시의 동일 SHA는 상위 인계 기록을 따른다. PDF 전체·실제 키·소유자의 승인 파일·등록 결과는 Git과 소스 백업에 넣지 않는다.

| sourceId | 판본 | 검토용 파일 |
|---|---|---|
| facet-2026 | IJCAI-26 출판사 PDF, 9쪽, 인쇄7165–7173 | `.tools/learning-research/facet-2026-publisher.pdf` |
| malik-2024-preprint | ERIC ED660105, August2024, 48쪽 | `.tools/learning-research/malik-2024-eric.pdf` |
| sargazi-2024 | 2024 권호32(7), 표지 포함22쪽, 인쇄3665–3685 | `.tools/learning-research/sargazi-2024-publisher.pdf` |

사용자 제공 Sargazi 원본의 SHA-256은 `97bc064cf100bb7718f52a9b1a72a544036f7d2c54ef6791bfdcffd1529aadf6`다. FACET·Malik의 기존 SHA와 판본·쪽수·짧은 근거는 `server/learning-research-catalog.mjs`가 정본이다. 파일 지문을 출판사 체크섬 인증이나 외부 이용허락으로 해석하지 않는다.

## 기본 동작은 오프라인

`node scripts/register-learning-papers.mjs`는 승인 필요 상태만 반환한다. `--template`은 세 자료의 고정 ID·판본·알려진 해시·실제 캐시 경로가 들어간 승인 양식을 표준 출력에 보여 주며 파일을 자동 생성하지 않는다. 모든 권리·교사 승인 값은 false이고 허용 교과/학년은 빈 배열이다. 이 상태에서는 업로드할 수 없다.

```powershell
node scripts/register-learning-papers.mjs
node scripts/register-learning-papers.mjs --template
node scripts/register-learning-papers.mjs --inspect-file sargazi-2024 .tools/learning-research/sargazi-2024-publisher.pdf
node scripts/register-learning-papers.mjs --plan --manifest .tools/learning-research/learning-approval.local.json
```

`--inspect-file`은 제한 크기의 로컬 PDF 형식·바이트·해시 및 카탈로그 지문 일치만 검사한다. 출판사 진위·교육적 타당성·권리 승인을 새로 부여하지 않는다. 파일 내용과 원본 경로를 출력하지 않는다. `--plan`은 실제 파일과 승인 선언을 검토해 선택 자료와 보류 사유, 정확한 일괄 작업의 review SHA를 반환한다. 네트워크·SDK 초기화·운영 Firebase 접근은 없다.

승인 파일은 `.tools/learning-research/` 또는 저장소 밖의 신뢰된 로컬 경로에 둔다. 심볼릭 링크·경로 우회·일반 소스 디렉터리의 승인/원본/결과 파일을 거부한다. 원본 PDF 한도는 파일당5MiB, 최대3편이다. 알 수 없는 자료·잘못된 판본/해시·권리 미확인·교사 승인 누락 자료는 보류 목록으로 분리하고 업로드 대상에서 제외한다. 다른 승인 자료가 있으면 그 부분집합만 준비할 수 있다.

## 승인 파일 계약

최상위 키는 schemaVersion(1), storeName(고정 `mind-color-learning-v1`), corpusVersion(현재 카탈로그 버전), vectorStoreId(null 또는 검토한 learning store), sources다. 각 sources 항목에는 sourceId, edition, sha256, filePath, rights, criteria만 허용한다.

rights는 approved, basis, reviewedBy, reviewedAt, reference를 모두 갖는다. basis는 `written-permission`, `license-reviewed`, `institutional-review` 중 하나다. 원문을 읽었다는 사실만으로 approved를 true로 바꾸지 않는다. 검토자·ISO UTC 검토시각·해당 파일/서비스의 외부 보관과 검색 사용 범위를 확인할 수 있는 참조가 필요하다. 코드는 입력 선언의 구조와 일치를 검사하며 실제 법적 권리를 대신 판단하지 않는다.

교사 criteria에는 criterionId, sourceId, version, approved, reviewedBy, reviewedAt, allowedSubjects, allowedGrades를 정확히 기록한다. 정적 카탈로그의 기준 ID·source 연결·버전과 일치해야 한다. 두 허용 범위는 각각1~20개의 명시적 항목이며 빈 배열과 범용 `*`는 승인으로 인정하지 않는다. 학습목표·성취기준·필수 과제·평가·배점을 낮추는 승인을 이 파일로 만들 수 없다. 기준의 원문 인용이나 적용 방법을 임의 필드로 덮어쓰는 것도 받지 않는다.

권리 허가된 자료와 교육적으로 승인된 기준의 교집합만 등록한다. 소유자의 신뢰된 로컬 승인 파일과 서버 환경설정을 권한 경계로 사용하며 브라우저 입력으로 승인 상태를 변경하지 않는다.

## 실제 실행 차단과 제한

아래 조건을 모두 만족할 때만 실제 REST 요청 경로에 도달한다. 이번 작업에서는 이 실행을 하지 않는다.

- `--apply`와 별도 `--confirm-live` 둘 다 명시
- 검토한 `--manifest`와 오프라인 계획의 정확한 `--confirm-review` SHA
- 새로운/검증된 로컬 `--out` 결과 경로
- 서버 `OPENAI_API_KEY` 존재 및 `LEARNING_RESEARCH_UPLOADS_ENABLED=true`
- 모든 선택 자료의 원본 해시·판본·권리·교사 기준 일치
- 기존 emotion store와 다른 학습 전용 store. 기존 store를 지정하면 실제 이름이 `mind-color-learning-v1`이고 빈 store인지 확인

```powershell
# 아직 실행하지 않는다. 아래 REVIEW_SHA는 바로 앞 plan에서 검토한 실제 값이다.
node scripts/register-learning-papers.mjs --apply --confirm-live --manifest .tools/learning-research/learning-approval.local.json --confirm-review REVIEW_SHA --out .tools/learning-research/learning-registration.local.json
```

모델 생성 요청은 등록기에서 보내지 않는다. 고정 OpenAI HTTPS origin의 vector_stores/files 경로만 사용하며 다른 API base URL로 키를 보내지 않는다. 키·원문·원래 파일명·공급자 오류 본문을 출력하지 않는다. 새로 업로드하는 이름은 sourceId.pdf이며 purpose는 assistants다. 자동 삭제나 기존 emotion store 변경은 하지 않는다.

처음 실행은 store 생성 또는 기존 learning store 조회1회, 선택 파일별 업로드1회·첨부1회·최대3회 상태조회다. 3편이면 최대16회다. 각 요청 기한은15초이며 상태조회 간격1초, 자동 네트워크 재시도는0회다. 고정 source_key=`sourceId:sha256`와 source_id/edition/sha256 속성을 첨부하고 회신에서 같은 값인지 검사한다. completed·같은 fileID/storeID·속성 일치 전에는 준비 완료 receipt를 제공하지 않는다.

원격 쓰기 전 로컬 pendingOperation을 저장한다. 시간 초과·통신 불확실성·잘못된 회신은 review-required로 남기고 자동 재업로드·자동 정리하지 않는다. 이미 원격 작업이 진행됐을 수 있으므로 같은 out으로 무조건 다시 실행할 수 없다. 알려진 ID와 원격 상태를 운영자가 별도 확인해야 한다.

모든 파일이 첨부된 뒤 제한 횟수 안에 indexing이 끝나지 않으면 indexing-pending이다. 같은 manifest/review/out으로 명시 재실행할 때는 기존 동일 ID의 GET 확인만 수행하며 파일을 다시 올리지 않는다. 이 재개는 store조회1회+최대9회 파일조회, 최대10 GET이며 새 실제 실행 승인/예산 범위에 포함해야 한다. 완료된 동일 out 재실행은 로컬 기록을 확인해0회 요청으로 already-registered를 반환한다. 이는 과거 완료 기록의 로컬 확인이며 현재 원격 파일 존재의 새 실측이라고 표시하지 않는다.

## 서버에 전달할 완료 결과

프로그램 반환값은 완료 receipt와 approvedCriteria를 제공한다. CLI 표준 출력에서는 원격 store/file ID와 이 승인 자료를 숨기고 상태·review·선택/보류 개수·실제 시도 횟수만 보여 준다. 결과 out에는 sources와 criteria를 포함한 등록 checkpoint를 보관한다. 완료 상태에서 {schemaVersion,storeName,corpusVersion,vectorStoreId,sources}만 추출하면 receipt이고, {schemaVersion:1,criteria}가 approvedCriteria다. 서버 설정은 소유자가 신뢰된 로컬 결과에서 아래 JSON을 설정하며 채팅으로 복사할 필요가 없다.

- `LEARNING_VECTOR_STORE_ID`: 완료 receipt의 vectorStoreId
- `LEARNING_RESEARCH_APPROVED_DOCUMENTS`: receipt만 JSON으로 직렬화
- `LEARNING_APPROVED_CRITERIA`: approvedCriteria만 JSON으로 직렬화
- `LEARNING_RESEARCH_API_ENABLED`: 별도 검증 승인 뒤 true

receipt는 schemaVersion, storeName, corpusVersion, vectorStoreId, sources만 갖는다. sources의 키는 sourceId/edition/sha256/fileId/sourceKey/indexingStatus/rights다. 실제 검색 어댑터가 이를 정적 카탈로그와 다시 대조한다. 추가 wrapper나 업로드 준비 manifest의 filePath를 서버 승인 receipt로 넣지 않는다. 기존 VECTOR_STORE_ID나 기존 emotion 승인 manifest를 이 값으로 덮어쓰지 않는다.

실제 검색은 고정 교수·학습 질의와 학습 전용 source_key 필터를 사용한다. 인용은 실제 검색 결과의 동일 fileID·연속 근거 구절·해당 판본의 인쇄 쪽수를 대조해야 한다. 등록 완료만으로 학생에게 AI 초안을 자동 배포하지 않는다. 실제 생성 연결·쿼터/비용 예약·교사 승인·개인정보 최소화 검증은 상위 연동 문서와 별도 최소 실제 검증 승인을 따른다.

## 검증 범위

`tests/learning-registration.test.js`는 모의 HTTP만 사용한다. 기본 무호출, 권리/기준 보류, 해시/판본 결합, 명시 승인, 세 파일별 실제 요청 계약, 다른 store 차단, bounded polling, GET만 재개, 완료 무호출, 불확실한 쓰기 재시도 차단, 속성 위조·기한·checkpoint 변조를 검사한다. 실제 OpenAI 인증·실제 업로드·원격 인덱싱 성공을 대신하지 않는다. 실제 실행 결과는 루트 인계/WORK_STATUS에 기록하며 이 문서 자체는 실제 등록 완료 기록이 아니다.

## 최신 결정: 독립 교사 기준만 등록 (2026-12-07)

원문PDF3편의실제업로드는금지한다. [외부등록문서실제전체](LEARNING_TEACHER_CRITERIA_REVIEW_20261207.md)를최종확인한후에만 `--criteria` 분기를사용한다. corpusVersion은 teacher-criteria-20261207-v1,독립문서.utf8.md3개/교사기준version2다. 원문모드승인파일은false유지한다.

오프라인확인: `npm run learning:papers -- --criteria --plan --manifest .tools/learning-research/teacher-criteria-approval.local.json`. 확인전권리/기준false면0편held/API0이정상이다.

최종내용·제공권한확인후동일문서의SHA에만approved/reviewer/date를기록한다. 기존키를유지하고공식요금및과금전체무료저장범위를확인한다. LEARNING_STORAGE_ZERO_COST_CONFIRMED=true는프로젝트밖무료할당도확인한경우에만설정하며목록조회만으로추정하지않는다. 빈도/예산승인은이미검색1/생성1·$0.024·재시도0으로확정됐다. 원격프로젝트Store목록을등록전/후끝까지조회해usage_bytes합계와중복이름을검사한다(각최대10페이지·전체REST36). 무료1GiB에서사전10MiB여유를보수적으로요구하나이여유는청구확정이아니며과금범위불명/추가저장비우려는등록보류다. 일반한페이지/파일당한poll이면등록REST12회,각최대3poll이면18회다.

실제등록명령(최종확인전실행금지): `npm run learning:papers -- --criteria --apply --confirm-live --manifest .tools/learning-research/teacher-criteria-approval.local.json --confirm-review REVIEW_SHA --out .tools/learning-research/teacher-criteria-registration.local.json`. 실패/불확실pending이면재시도하지말고checkpoint와원인을확인한다. 완료receipt를재실행하면추가요청0이며기존감정store는수정하지않는다.

신규MD는생성일기준30일TTL을요청하고문서당한청크(4096tokens/overlap0;현재각4KiB미만)로기준ID와본문을같이검증한다. 신규Store TTL은마지막활동기준30일이므로checkpoint.management.reviewDueAt의고정기한에소유자확인이필요하다. 등록후receipt/criteria를로컬서버변수에설정하고 LEARNING_CRITERIA_EXPIRES_AT=management.reviewDueAt 를설정한다. 기한후검색/기존근거재사용을차단한다. 노출되는page는교사문서기준ID이며원문쪽수는로컬검토한서지연결로만표시한다.

30일검토/삭제: 검색활성화를끄고소유자가계속보관필요를확인한다. 불필요하면checkpoint에기록된신규Store ID1개와이작업이새로업로드한전용fileID만삭제요청·결과확인한다. file연결삭제만으로Files원본이삭제되지않으므로전용File도개별관리하며기존감정store/fileID는절대재사용·삭제하지않는다. 공급자물리삭제완료는API삭제요청일과구분한다. 자동정리서비스/예약작업을설치하지않았다.

실제검증은동일로컬주소의가상교사/가상학생으로검색1→기준검토→계획→생성1→사용자내용검토→최종승인→기본/맞춤한글PDF→가상배포순서다. 사용자내용확인전에체크박스를대리승인하지않는다. 안전summary.progress의bool은성공이력이므로현재판본승인증거는최신worksheet.revision/approval.hash와PDF/publicVersion.hash를대조한다. 주소와실제AI PDF는아직생성되지않았다.


## 2026-12-08 교사 기준 v2 최신화

[수정전문과해시](LEARNING_TEACHER_CRITERIA_REVIEW_20261208.md)가새최종승인대상이다. corpusVersion=teacher-criteria-20261208-v2/기준정의version3이며원문판본은변경없다. Malik실사용2024선행판 DOI와정식2025판 DOI를분리했다. v1로컬문서는archive와이전백업에보존했다. 모든권리/기준approved=false를유지하고, 최종승인전등록/실제호출을보류한다. 검색1/생성1/재시도0/$0.024/추가저장$0조건은그대로다. 문서의우선순위는같은정본에서생성지침으로전달되며미해결변경은held/교사검토로유지하고직접승인할수없다.
