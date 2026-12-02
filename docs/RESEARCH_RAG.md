# 4-3단계 학생 AI 대화와 논문 근거 검색

학생은 마음 대화 화면에서 **연구 근거 보기**를 열어 고정 주제를 선택합니다. 외부 검색에 동의하고 검색 버튼을 누른 경우에만 최대 세 건을 요청합니다. 서버는 Firebase ID 토큰과 학생 역할을 확인합니다. OpenAI로 보내는 검색 본문에는 이름, 사진, 개인 기록, 채팅 본문, 학생 UID를 포함하지 않습니다. Firebase 토큰은 앱 서버 인증에만 사용합니다. 일반 마음 대화는 별도 경로를 사용합니다.

## 승인된 논문 세 편

아래 세 편의 서지사항과 승인 판본을 검색의 기준으로 사용합니다. 사용자 제공 4-2D 완료 이력에 따르면 전용 Vector Store `mind-color-research-v1` 생성, 세 편 등록·색인, 실제 File Search 실패 항목 두 건의 수정 후 재검증이 완료됐습니다. 이번 4-3 작업은 이 이력을 보존하며 실제 OpenAI 조회나 재등록으로 재확인하지 않습니다. 이전 실제 검색의 별도 성공 결과 파일은 이번 로컬 조사 범위에서 발견하지 못했으므로, 사용자 제공 완료 이력과 이번 자동 테스트 결과를 구분합니다.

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

등록용 PDF 폴더는 `C:\Dev\mind-color-research\registration`입니다. 외부 승인 목록 `C:\Dev\mind-color-research\registration.approvals.json`은 승인 판본과 SHA-256을 담고 있습니다. 로컬 감사에서 세 PDF와 승인 목록의 해시 일치를 확인했습니다. 다음 명령은 읽기 전용 계획 확인용이며 재업로드하지 않습니다.

```powershell
$env:RESEARCH_APPROVED_DOCUMENTS = Get-Content -LiteralPath 'C:\Dev\mind-color-research\registration.approvals.json' -Raw
npm.cmd run research:papers -- --plan --pdf-dir 'C:\Dev\mind-color-research\registration'
```

## 판본 변경 시에만 사용하는 운영 절차

1. 승인된 전용 Vector Store에 연결한 뒤 업로드 세션에서만 `RESEARCH_UPLOADS_ENABLED=true`를 사용합니다. 기존 운영자 화면에서 파일별로 등록하거나, 신뢰할 수 있는 로컬 운영자 환경에서 일괄 등록합니다.
2. CLI 일괄 등록 시에만 `RESEARCH_ADMIN_TOKEN_FILE`을 저장소 밖의 접근 제한 파일 절대 경로로 지정합니다. 파일에는 현재 승인된 Firebase 운영자 계정의 단기 ID 토큰을 둡니다. 토큰은 셸 인수, 출력, 채팅에 남기지 않습니다. 서버는 토큰과 운영자 권한을 다시 확인합니다. 운영자 화면으로 등록할 경우 이 토큰 파일은 필요 없습니다.

   ```powershell
   npm run research:papers -- --apply --pdf-dir 'C:\local-research' --confirm-review '<PLAN_REVIEW_SHA256>'
   ```

3. `active-verified`는 세 편이 모두 색인 완료되고 활성 상태임을 뜻합니다. `indexing-pending`이면 같은 계획으로 재확인합니다. 현재 활성 상태이며 SHA-256·버전이 같은 파일은 재업로드하지 않습니다.
4. 판본 교체와 철회는 운영자 화면에서 진행합니다. 승인 목록에서 해당 SHA-256과 버전을 먼저 검토합니다. 철회 자료는 검색에서 즉시 제외되며, 외부 파일 정리 상태는 운영자 화면에서 확인합니다. 인덱스 확인 후 업로드 플래그를 끄고 별도 승인된 검색 검증에서만 `RESEARCH_API_ENABLED=true`를 사용합니다.

## 이전 실제 재검증 도구와 추가 실행 제한

아래는 이전 색상·감정 명명 재검증 도구의 사용법입니다. 기존 Store를 재생성하거나 논문을 다시 업로드하지 않습니다. 이번에는 실제 요청을 보내지 않으며, 추가 유료 검증은 새 승인 후에만 실행합니다. 아래 로컬 계획은 OpenAI와 Firebase를 호출하지 않습니다.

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

실제 비용은 추가 유료 검증 승인 직전에 공식 요금표에서 확인합니다. 이번 실제 OpenAI 호출은 0회입니다. 로컬 모의 테스트는 합성 파일과 SDK 전송 모의 응답을 사용합니다. [OpenAI API 가격](https://developers.openai.com/api/docs/pricing) · [File Search](https://developers.openai.com/api/docs/guides/tools-file-search) · [Retrieval](https://developers.openai.com/api/docs/guides/retrieval)

## 2026-12-02 · 4-3단계 기존 작업 보존과 로컬 마무리

### 보존과 Git 상태

- 시작 브랜치는 main, HEAD는 b2abe85c34dba1a9e478ea7679dc003e0355d07d입니다. 이전 확인 커밋 496f7a2와의 GitHub 비교에서 기존 32개 수정·44개 신규 파일 총 76개가 이후 한 커밋에 포함된 것을 확인했습니다. 모두 현재 추적 파일로 남아 있고 누락은 없습니다. 이번 작업에서 Commit·Push는 실행하지 않았습니다.
- 직전 보고의 '변경 파일 1개'는 보안 점검 종료 당시 전체 작업 트리가 .gitignore 수정 하나였다는 뜻입니다. 과거 76개가 사라졌다는 뜻이 아닙니다.
- 코드 수정 전 C:/Dev/mind-color-backups/mind-color-webapp-phase43-20261202072219에 소스·문서·테스트·비밀 없는 설정 132개를 복사했습니다. BACKUP_MANIFEST.json의 SHA-256으로 전부 일치함을 검증했습니다. 실제 환경파일·관리자 인증·토큰·개인키·의존성·배포·테스트 산출물은 제외했습니다.
- 현재 .gitignore는 작업 시작 시 백업과 바이트가 일치합니다. Rules와 package.json/package-lock.json도 보존했습니다. 전체 작업 트리는 기존 .gitignore 변경을 포함해 수정 11개·신규 3개·삭제 0개·스테이징 0개입니다. 이번 작업이 새로 바꾼 것은 수정 10개와 신규 3개입니다.

### 학생 주제와 기존 검색 ID

| 표시명 | 유지한 ID | 승인 논문 |
| --- | --- | --- |
| 색상과 감정의 관계 | self-understanding | colour-emotion |
| 사진을 활용한 청소년 자기표현 | communication | photo-elicitation |
| 감정에 이름 붙이기와 정서조절 | expression | emotion-naming |

주제·동의 선택만으로 전송하지 않습니다. '자료 찾기'를 눌러야 검색하며, 진행 중 중복 요청을 막고 '검색 취소'를 제공합니다. 패널 닫기·화면 이동은 요청을 취소하고 주제·결과를 지웁니다. 같은 계정·탭의 명시적 연구 검색 동의는 재사용하며, 철회·로그아웃·계정/권한 변경 때 제거합니다. 기존 버전별 텍스트·사진 동의 기록과 별도 공유·제출 동의는 유지합니다.

### 로컬 실행과 실제 연결의 구분

- 일반 npm run dev의 Vite 브리지는 기존 관리자 승인·학생 시작 경로만 처리합니다. 전체 Functions 로컬 실행은 npm run dev:netlify이며 localhost:8888에서 같은 출처 경로를 사용합니다. 운영 배포를 수행하지 않습니다.
- node scripts/check-local-netlify.mjs는 캐시의 고정 Netlify CLI 27.20.1과 합성 설정만 사용합니다. 실제 Netlify Dev offline에서 chat·research-search 두 함수의 앱 JSON 401/AUTH_REQUIRED를 확인했고 자식 서버를 종료했습니다. 최초 시작 시간초과 후 재시도에서 두 경로가 통과했습니다. 인증된 모델 검색 성공과 구분합니다.
- tests/firebase-e2e/research-http.spec.js는 브라우저에서 실제 HTTP로 Netlify 함수 기본 export를 호출합니다. Firebase Auth/Firestore는 실제 demo Emulator, 카탈로그·승인 해시는 합성 fixture, OpenAI 전송만 모의입니다. 앱의 chat·research-search HTTP 경로를 page.route로 가로채지 않습니다. 이 테스트 서버를 실제 Netlify 런타임이라고 부르지 않습니다.
- npm run local:check는 READY_FOR_APPROVED_LIVE_TEST이며 네트워크 요청 0회, 자격증명 형식 점검만 통과했습니다. 실제 Firebase 인증/OpenAI 연결 성공을 뜻하지 않습니다. 기존 .env.server.local의 서버 변수 로딩과 VECTOR_STORE_ID 존재를 확인했고 실제 값은 출력하지 않았습니다. Firebase 인증은 외부 ADC 경로 방식을 사용합니다.
- 기존 서버 환경파일에는 RESEARCH_APPROVED_DOCUMENTS와 RESEARCH_API_ENABLED가 등록되지 않은 상태입니다. 실제 연구 검색을 추가 승인 후 재개할 때 기존 외부 승인 목록과 활성 설정을 확인해야 합니다. 이번에는 실제 환경파일을 수정하지 않고 테스트 프로세스에서만 합성 승인 목록과 활성 플래그를 설정했습니다.

### 이번 테스트와 실패 수정 이력

| 명령 | 최종 결과 | 검증 범위 |
| --- | --- | --- |
| npm run test:unit | 177 통과 / 0 실패 | 연구 검색 17개 포함, 3중 검증·취소·주제 매핑·멀티턴·권한 |
| npm run test:e2e -- --output=test-results/phase43/unconfigured | 10 통과 / 0 실패 | 무설정 차단·개발 체험·전부 건너뛰기·360/768/1440px |
| npm run test:firebase | Rules 26 + 브라우저 45 통과 / 실패·미실행 0 | 실제 Rules 허용·거부 + Auth/Firestore/Chrome, HTTP 연구 연동 4개와 연구 UX 4개 포함 |
| node scripts/check-local-netlify.mjs | 2 경로 통과 | 실제 Netlify Dev 라우팅과 익명 요청 차단 |
| npm run build -- --outDir test-results/phase43/build --emptyOutDir false | 성공 | 기존 dist 보존, 약 697.33 kB 번들 경고 |

첫 통합 실행은 40 통과·3 실패·2 미실행이었습니다. 동의 직후 사라지는 체크박스에 check()를 사용한 테스트 조작과, worker 재시작 시 가상 계정 UID 중복을 수정했습니다. 이어 한 실행은 다른 Vite 테스트와 병렬 실행해 프로젝트 잠금으로 브라우저 시작이 차단됐습니다. 잠금 파일을 지우거나 우회하지 않고 순차 실행으로 바꿨습니다. 다음 실행은 44 통과·1 실패였으며, 브라우저가 정규화한 flow-start/flow-end 계산값을 이전 이름과 비교한 테스트를 실제 말풍선 좌표 검증으로 수정했습니다. 제품 코드에 이 테스트 오류를 맞추는 변경은 하지 않았습니다. 최종 순차 전체 실행은 Rules 26개와 브라우저 45개가 모두 통과했고 미실행도 없습니다.

### 개인정보·근거·비용 경계

1. Firebase Admin verifyIdToken(token,true), student claim, 같은 출처 POST와 서버 동의를 유지합니다. 교사/타 학생의 개인 원본 접근과 연구 카탈로그 브라우저 접근은 Rules에서 차단합니다.
2. 연구 검색 본문은 topic·consent만 허용합니다. 외부 검색어는 서버의 고정 비식별 학술 용어입니다. 학생의 이름·학교·학급·채팅·사진·감정 기록을 검색·Vector Store에 넣지 않습니다.
3. 승인 메타데이터·파일 해시/판본/버전, 실제 결과의 파일 ID, 원문 구절과 검토한 주장 연결을 검사합니다. 미승인 파일과 모델이 만든 허위 인용은 버립니다. 색상으로 개인 감정을 판단하지 않고, 사진 발췌본 안내와 성인 감정 명명 연구의 한계를 표시합니다.
4. 일반 채팅의 File Search 호출은 0회입니다. 연구 검색은 요청당 도구 1회·결과 최대 3개, 검증 카드의 서버 메모리 캐시는 같은 활성 판본에 한해 5분입니다. 검색 결과를 일반 채팅 맥락에 자동 첨부하지 않습니다.
5. 실제 OpenAI 호출, Store 생성·업로드·수정, 실제 학생/학급/역할/기록 변경, Rules 배포, Git Commit·Push, Netlify Production 배포는 모두 0회입니다. 전체 소스 135개에서 검사 대상 비밀 패턴 0건·제외 대상 추적 파일 0개를 확인했습니다.

### 완료 판정의 범위

4-3단계의 이번 목표인 로컬 구현과 모의 통합 검증은 완료했습니다. 360/768/1440px에서 열린 카드·세 주제·본문 한계 안내·키보드·취소를 확인했고, Enter/Shift+Enter/한글 조합 방지·좌우 말풍선·로딩·오류·긴 대화 스크롤도 통과했습니다. 첫 채팅 → 세 주제 검색 → 닫기 → 두 번째 채팅에서 UID 결합 continuation과 첫 턴 맥락이 유지됐습니다. 사용자 제공 이전 4-2D 실제 검색 완료 이력, 이번 로컬 모의 통과, 운영 미배포·미검증을 구분합니다. 실제 학생 Google 세션·클라우드 저장, 실제 Netlify의 인증된 RAG, 실제 모델의 한국어 품질·지연시간과 실기기 카메라는 이번에 검증하지 않았습니다. 추가 유료 호출과 운영 반영은 사용자 별도 승인 후 진행합니다.

Git의 status·ls-files·check-ignore 조회는 성공했지만, git show의 객체 읽기는 GIT_OBJECT_MMAP_FAILED가 계속 발생합니다. 이전/현재 동일 커밋의 GitHub 파일·비교 결과와 로컬 인덱스/백업을 대조했습니다. .git 내부를 수정하지 않았으며, 추후 Commit·Push 전에 이 별도 Git 읽기 환경 오류를 점검해야 합니다.

## 4-4A 최신 준비 상태

검증한 승인 목록을 로컬 서버 환경파일에 추가했고 검색·업로드는 계속 비활성입니다. 4-3 기록의 당시 미등록 상태보다 이 준비 결과가 최신입니다. Git/OneDrive 진단, 실제 Firebase 읽기 전용 대조, Netlify Dev 5개 차단 검사와 별도 승인할 A/B/C 비용 계획은 [4-4A 연결 준비](PHASE4_4A_READINESS.md)를 따릅니다. 실제 OpenAI 호출과 운영 배포는 이번에도 하지 않았습니다.
