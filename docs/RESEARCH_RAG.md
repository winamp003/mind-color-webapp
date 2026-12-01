# 4-2단계 논문 검색과 근거 검증

학생은 마음 대화 화면에서 **연구 근거 보기**를 열어 고정 주제를 선택합니다. 외부 검색에 동의하고 검색 버튼을 누른 경우에만 최대 세 건을 요청합니다. 서버는 Firebase ID 토큰과 학생 역할을 확인합니다. 검색 요청에 이름, 사진, 개인 기록, 채팅 본문, 학생 UID를 포함하지 않습니다. 일반 마음 대화는 별도 경로를 사용합니다.

## 승인 후보 세 편

아래 세 편의 서지사항은 출판사와 PubMed에서 대조했습니다. 모든 파일은 운영자가 실제 등록할 PDF의 출처, 이용 조건과 내용, SHA-256, 판본, 버전을 확인한 뒤 승인합니다.

| 등록 파일 | 공식 서지정보 | 적용 범위 |
| --- | --- | --- |
| `colour-emotion.pdf` | Domicele Jonauskaite, Christine Mohr (2025). *Do we feel colours? A systematic review of 128 years of psychological research linking colours and emotions*. *Psychonomic Bulletin & Review*, 32, 1457–1486. [DOI](https://doi.org/10.3758/s13423-024-02615-z) · [PubMed](https://pubmed.ncbi.nlm.nih.gov/39806242/) | 128년간의 연구를 종합한 색과 감정의 일반적 연관성. 한 학생의 색 선택으로 그 학생의 감정을 판단할 수 없습니다. |
| `photo-elicitation.pdf` | J. Sibeoni, E. Costa-Drolon, L. Poulmarc’h, S. Colin, M. Valentin, J. Pradère, A. Revah-Levy (2017). *Photo-elicitation with adolescents in qualitative research: an example of its use in exploring family interactions in adolescent psychiatry*. *Child and Adolescent Psychiatry and Mental Health*, 11, 49. [DOI](https://doi.org/10.1186/s13034-017-0186-z) · [PubMed](https://pubmed.ncbi.nlm.nih.gov/29042905/) | 청소년과 부모의 가족 경험을 살핀 질적 면담 연구. 사진은 학생이 자신의 경험을 표현하는 데 참고할 수 있습니다. 등록 판본은 참여자 사진과 식별 가능한 임상 세부정보를 제외한 텍스트 발췌 PDF입니다. |
| `emotion-naming.pdf` | Erik C. Nook, Ajay B. Satpute, Kevin N. Ochsner (2021). *Emotion Naming Impedes Both Cognitive Reappraisal and Mindful Acceptance Strategies of Emotion Regulation*. *Affective Science*, 2, 187–198. [DOI](https://doi.org/10.1007/s42761-021-00036-y) · [PubMed](https://pubmed.ncbi.nlm.nih.gov/36043172/) | 성인의 단기 실험. 모든 청소년에게 일반화할 수 없으며 감정 카드를 선택하지 않고 진행할 수 있는 UX의 참고 자료입니다. |

세 논문 본문은 CC BY 4.0으로 공개됐습니다. 저자·출처·라이선스를 표시하고 발췌·편집·번역 여부를 알립니다. 별도 크레디트가 붙은 자료의 재사용 권한도 확인합니다. 사진 연구의 텍스트 발췌본에는 출처와 편집 여부를 표시하고, 승인 목록의 인용 구절을 원문 그대로 포함합니다. [색상 연구 전문](https://pmc.ncbi.nlm.nih.gov/articles/PMC12325498/) · [사진 연구 전문](https://pmc.ncbi.nlm.nih.gov/articles/PMC5629782/) · [감정 명명 연구 전문](https://pmc.ncbi.nlm.nih.gov/articles/PMC9383041/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## 출처를 표시하는 조건

1. 서버는 승인 목록에서 서지사항, DOI, 파일 판본, 파일 SHA-256, 문서 버전이 일치하며 색인이 완료된 등록본을 찾습니다. 요청 전후로 현재 활성 등록본을 확인합니다.
2. File Search는 승인된 파일 속성으로 검색을 제한합니다. 서버는 실제 검색 결과의 파일 ID와 텍스트를 읽고, 등록된 원문 구절이 그 결과에 포함됐는지 확인합니다.
3. 학생에게 표시하는 설명은 검토된 인용문과 미리 연결한 한국어 요약입니다. 요약과 근거의 관계는 승인 목록 작성 시 검토합니다. 서버는 모델이 생성한 설명, 인용 주석, 쪽 번호를 버립니다. 근거가 확인되지 않으면 **관련 연구 근거를 확인하지 못했어요**를 표시하고 채팅은 계속 사용할 수 있습니다.

4. 학생이 고른 한국어 주제는 서버의 고정 영문 학술 용어에 대응합니다. 색상은 `colour–emotion correspondences`와 `many-to-many`로 논문의 초록과 결과를 우선 검색합니다. 결과는 요청당 세 개, File Search는 한 번입니다.
5. 색상은 검토된 복수의 원문 표현 중 하나를 확인해 같은 제한된 요약을 표시합니다. 감정 명명에서는 재해석과 마음챙김 수용을 별도 원문 구절과 연결합니다. 공백, 줄바꿈과 PDF 추출용 비가시 문자를 정리한 뒤 한 검색 조각 안에서 구절이 그대로 일치해야 합니다. 일부 확인 가능한 경우 확인된 요약만 표시하고, 확인되지 않은 근거는 서버에서 검토 필요로 구분합니다.
6. 승인된 판본이 동일하면 검증된 카드만 서버 인스턴스 메모리에서 최대 5분 재사용합니다. 학급이나 학생 기록은 캐시하지 않습니다. 모든 요청에서 학생 권한, 검색 동의와 현재 승인 판본을 먼저 확인합니다.

## 운영자 파일 준비와 로컬 계획

1. 위 이름의 PDF 세 개를 저장소 밖의 전용 폴더에 준비합니다. 브라우저와 배포 함수는 파일당 2 MiB, 로컬 일괄 등록 CLI는 파일당 5 MiB까지 지원합니다. 2 MiB를 넘는 공식 원본은 로컬 CLI에서 등록합니다. 학생 사진, 학생 기록, 개인정보를 포함하지 않습니다.
2. 각 파일의 SHA-256을 로컬에서 구합니다. 아래 PowerShell 예시는 PDF 내용이나 인증 정보를 출력하지 않습니다.

   ```powershell
   Get-FileHash -LiteralPath 'C:\local-research\colour-emotion.pdf' -Algorithm SHA256
   ```

3. 기존 Firebase Admin 인증과 동일한 프로젝트를 `FIREBASE_PROJECT_ID`에 사용합니다. OpenAI 대시보드에서 현재 키의 프로젝트를 확인하고 재사용할 전용 Store를 선택합니다. 새 Store가 필요하면 생성 승인을 먼저 받습니다. 대상이 정해지면 그 ID를 `VECTOR_STORE_ID`로 지정합니다. `OPENAI_API_KEY`, 이 항목들과 아래 승인 목록은 서버 전용 `.env.server.local`에 둡니다. 아래 해시 표시는 각각 해당 파일에서 확인한 64자리 SHA-256으로 바꿉니다.

   ```dotenv
   RESEARCH_APPROVED_DOCUMENTS='{"colour-emotion":{"sha256":"APPROVED_SHA256_1","version":"v1","edition":"publisher-pdf"},"photo-elicitation":{"sha256":"APPROVED_SHA256_2","version":"v1","edition":"text-only-extract"},"emotion-naming":{"sha256":"APPROVED_SHA256_3","version":"v1","edition":"publisher-pdf"}}'
   ```

4. 대상 Firebase 프로젝트, 자료 판본, 버전을 로컬 계획으로 점검합니다. Store가 미정이면 `ready-for-store`로 자료 검증 결과를 받고, Store ID를 설정한 뒤 계획을 다시 실행해 해당 Store에 묶인 `review` 값을 받습니다. 이 명령은 네트워크를 사용하지 않습니다.

   ```powershell
   npm run research:papers -- --plan --pdf-dir 'C:\local-research'
   ```

### 지금 준비한 세 편의 등록본

등록용 PDF 폴더는 `C:\Dev\mind-color-research\registration`입니다. 외부 승인 후보 목록 `C:\Dev\mind-color-research\registration.approvals.json`은 준비한 판본과 SHA-256을 담고 있습니다. 아직 업로드를 승인하지 않아도 로컬 절차를 시험할 수 있습니다. 다음 명령은 해당 세션에서만 승인 후보를 읽습니다.

```powershell
$env:RESEARCH_APPROVED_DOCUMENTS = Get-Content -LiteralPath 'C:\Dev\mind-color-research\registration.approvals.json' -Raw
npm.cmd run research:papers -- --plan --pdf-dir 'C:\Dev\mind-color-research\registration'
```

## 실제 등록과 검색 승인 후

1. 승인된 전용 Vector Store에 연결한 뒤 업로드 세션에서만 `RESEARCH_UPLOADS_ENABLED=true`를 사용합니다. 기존 운영자 화면에서 파일별로 등록하거나, 신뢰할 수 있는 로컬 운영자 환경에서 일괄 등록합니다.
2. CLI 일괄 등록 시에만 `RESEARCH_ADMIN_TOKEN_FILE`을 저장소 밖의 접근 제한 파일 절대 경로로 지정합니다. 파일에는 현재 승인된 Firebase 운영자 계정의 단기 ID 토큰을 둡니다. 토큰은 셸 인수, 출력, 채팅에 남기지 않습니다. 서버는 토큰과 운영자 권한을 다시 확인합니다. 운영자 화면으로 등록할 경우 이 토큰 파일은 필요 없습니다.

   ```powershell
   npm run research:papers -- --apply --pdf-dir 'C:\local-research' --confirm-review '<PLAN_REVIEW_SHA256>'
   ```

3. `active-verified`는 세 편이 모두 색인 완료되고 활성 상태임을 뜻합니다. `indexing-pending`이면 같은 계획으로 재확인합니다. 현재 활성 상태이며 SHA-256·버전이 같은 파일은 재업로드하지 않습니다.
4. 판본 교체와 철회는 운영자 화면에서 진행합니다. 승인 목록에서 해당 SHA-256과 버전을 먼저 검토합니다. 철회 자료는 검색에서 즉시 제외되며, 외부 파일 정리 상태는 운영자 화면에서 확인합니다. 인덱스 확인 후 업로드 플래그를 끄고 별도 승인된 검색 검증에서만 `RESEARCH_API_ENABLED=true`를 사용합니다.

## 실패 사례 실제 재검증 준비

색상과 감정 명명 각 한 건을 검증합니다. 실제 요청은 별도 승인 후 실행합니다. 승인 후보 파일은 PowerShell 세션에만 불러오며, 아래 로컬 계획은 OpenAI와 Firebase를 호출하지 않습니다.

```powershell
$env:RESEARCH_APPROVED_DOCUMENTS = Get-Content -LiteralPath 'C:\Dev\mind-color-research\registration.approvals.json' -Raw
node --env-file-if-exists=.env.server.local scripts/verify-research-live.mjs --plan --pdf-dir 'C:\Dev\mind-color-research\registration'
```

별도 비용 승인을 확인한 뒤 같은 세션에서 아래 명령을 사용합니다.

```powershell
node --env-file-if-exists=.env.server.local scripts/verify-research-live.mjs --live --confirm-two-searches
```

실제 검증은 가상 학생 신원과 읽기 전용 Firestore 카탈로그로 연구 검색 핸들러를 실행합니다. 색상은 승인된 다대다 연관 구절과 근거 카드를 확인하고, 감정 명명은 재해석 구절과 성인 연구 범위를 확인합니다. 마음챙김 수용은 별도 구절이 일치했을 때 결과에 포함합니다. 검증 도구는 File Search를 두 번까지 허용하고 검색 원문, 학생 정보, 인증 키를 출력하지 않습니다.

## 비용과 로컬 검증

File Search는 검색 1,000회당 $2.50이고 모델 토큰 요금이 별도로 적용됩니다. 전체 Vector Store 색인 크기 첫 1 GB는 무료이며 초과분은 1 GB·일당 $0.10입니다. 로컬 모의 테스트는 합성 파일과 SDK 전송 모의 응답을 사용합니다. [OpenAI API 가격](https://developers.openai.com/api/docs/pricing) · [File Search](https://developers.openai.com/api/docs/guides/tools-file-search) · [Retrieval](https://developers.openai.com/api/docs/guides/retrieval)
