# 4-4A단계 실제 연결 검증 준비 · 2026-12-02

이번 단계는 환경 준비와 읽기 전용 확인입니다. OpenAI API 요청, Store 변경·업로드, 실제 계정/학생 기록/학급/Rules 변경, Git Commit·Push, Netlify Production 배포는 실행하지 않았습니다. Firebase에는 승인 카탈로그, 기존 운영자/테스트 학생, Google 설정, 익명 이용 제한 상태만 읽었습니다. 실제 학생 개인 기록은 읽지 않았습니다.

## 1. Git와 보존 상태

- main / b2abe85c34dba1a9e478ea7679dc003e0355d07d, 커밋 시각 2026-12-02 07:05:42 KST. GitHub main의 현재 SHA와 로컬 HEAD/origin/main이 일치합니다.
- 시작 작업 트리는 수정 11·신규 3·삭제 0·스테이징 0입니다. 기존 4-3 작업을 덮어쓰거나 초기화하지 않았습니다.
- C:/Dev/mind-color-backups/mind-color-webapp-phase43-20261202072219의 132개 파일이 모두 존재하고 manifest SHA-256과 일치합니다. 현재 트리에도 백업 대상 파일의 누락이 없습니다. .gitignore의 보안 보강은 그대로입니다.
- git status/log는 되지만 git show와 읽기 전용 git fsck --full --strict --no-progress는 mmap 오류로 종료했습니다(fsck exit 128). 전체 객체 무결성 통과를 뜻하지 않습니다.
- pack 6개 중 읽히는 2개는 헤더·파일 체크섬이 정상입니다. 6개 idx와 multi-pack-index의 체크섬도 정상입니다. 나머지 pack 4개는 파일 읽기가 실패하고, Windows 속성 Offline·RecallOnDataAccess가 설정되어 있습니다. OneDrive 프로세스도 실행 중입니다.
- 이 관측은 OneDrive 파일 가용성/다운로드 문제를 강하게 가리킵니다. 공급자 측 읽기 실패의 세부 원인과 나머지 객체의 손상 여부는 아직 확정하지 않았습니다. 온라인 전용 pack을 반복 읽지 않으며, Git 설정·pack/index·OneDrive 속성은 바꾸지 않았습니다.

사용자 확인 순서:
1. OneDrive 로그인·네트워크·동기화 오류를 확인합니다.
2. 탐색기에서 이 프로젝트의 .git/objects/pack 폴더만 '이 장치에 항상 유지'로 지정하고 다운로드 완료를 확인합니다. 기존 백업과 작업 트리는 보존합니다.
3. 로컬 가용 상태가 확인된 뒤 git fsck --full --strict --no-progress와 git show HEAD:.gitignore를 다시 실행합니다. 이번 단계에서 reset/clean/강제 checkout/pull/repack/파일 삭제·이동은 하지 않았습니다.

속성 의미와 다운로드 방법: [Microsoft 파일 속성](https://learn.microsoft.com/en-us/windows/win32/fileio/file-attribute-constants), [OneDrive Files On-Demand](https://support.microsoft.com/en-us/onedrive/save-disk-space-with-onedrive-files-on-demand-for-windows). Git의 pack 메모리 매핑 설명은 [git-config](https://git-scm.com/docs/git-config#Documentation/git-config.txt-corepackedGitWindowSize)를 참고합니다.

## 2. 실제 RAG 로컬 설정

| 항목 | 확인 결과 |
| --- | --- |
| OPENAI_API_KEY | 기존 값 존재·보존. 인증 유효성/잔액은 미검증 |
| OPENAI_MODEL | 프로젝트가 지정한 모델과 일치·보존 |
| VECTOR_STORE_ID | 기존 값 보존·형식과 이전 검증 대상 식별 조건 일치 |
| RESEARCH_APPROVED_DOCUMENTS | 외부 승인 목록 세 편을 검증한 뒤 누락된 설정 추가 |
| RESEARCH_API_ENABLED | 비활성으로 명시 |
| RESEARCH_UPLOADS_ENABLED | 비활성으로 명시 |

기존 mind-color-research-v1을 재사용하며 생성·재업로드·교체하지 않았습니다. OpenAI에서 Store 이름·현재 색인/파일 상태를 새로 조회하지 않았으므로, 아래 결과는 Firebase 활성 카탈로그와 로컬 승인 자료의 대조입니다.

세 논문 colour-emotion / photo-elicitation / emotion-naming 모두 외부 PDF의 SHA-256과 승인 판본·버전이 일치합니다. Firebase의 해당 Store에 결합된 카탈로그도 정확히 세 활성 등록본이며, 정규 서지·승인 해시·판본·버전이 모두 일치하고 파일 ID는 유효·고유합니다. 파일 ID와 source_key는 화면·로그에 출력하지 않았습니다.

승인 JSON은 서버 readResearchApprovals 기준으로 논문 ID마다 sha256, version, edition 세 필드만 허용합니다. SHA-256은 소문자 16진수 64자리, version은 서버가 허용하는 1~48자 식별자, edition은 해당 논문의 승인 판본이어야 합니다. 중복 키·해시와 추가 필드는 거부합니다. 전체 JSON은 4096자 이내입니다. fileId나 Store ID를 이 JSON에 넣지 않습니다. 파일 ID는 서버의 활성 등록본과 실제 검색 결과를 대조하는 별도 정보입니다.

다음은 형식 설명용 자리표시자이며 실제 승인 값이 아닙니다.

~~~json
{
  "colour-emotion": {"sha256":"<approved-sha256>","version":"<approved-version>","edition":"<approved-edition>"},
  "photo-elicitation": {"sha256":"<approved-sha256>","version":"<approved-version>","edition":"<approved-edition>"},
  "emotion-naming": {"sha256":"<approved-sha256>","version":"<approved-version>","edition":"<approved-edition>"}
}
~~~

실제 .env.server.local에는 검증한 JSON을 한 줄의 따옴표 값으로 저장했고, Node --env-file-if-exists 재로딩과 서버 파서로 세 편을 재검증했습니다. 다른 키·모델·Store·설정은 보존했습니다. 환경값·길이·부분 문자열은 출력하지 않았습니다. 서버 비밀을 담은 VITE_ 이름은 없고, 실제 환경파일은 Git 제외·미추적입니다. 예시 파일은 비밀 없는 상태로 유지합니다.

## 3. Firebase 인증과 로컬 연결

- 실제 서버 getUser 읽기에서 기존 운영자의 admin과 기존 승인 테스트 학생의 student claim이 각각 일치하고 두 계정은 활성 상태입니다. 두 계정의 Google 연결과 테스트 학생의 이메일 인증도 확인했습니다. 역할 변경이나 신규 계정 생성은 하지 않았습니다.
- Google 공급자 활성, localhost 승인 도메인을 실제 설정 읽기로 확인했습니다. 테스트 주소는 http://localhost:8888로 고정합니다. 현재 브라우저의 Google 로그인/새 ID 토큰은 아직 확인하지 않았습니다.
- 기존 서버는 verifyIdToken(token,true)와 student claim을 요구합니다. 브라우저 프로필/URL/localStorage 역할을 신뢰하지 않습니다. 최신 서버 역할을 확인해야 하는 운영자 기능과 학생 연구 검색을 구분합니다.
- 테스트 학생의 익명 이용량 상태를 읽었을 때 세 요청의 여유가 있었습니다. 실행 시점 상태는 다시 확인해야 합니다.

이번에 새로 실행한 실제 Netlify Dev offline + 실제 demo Auth Emulator 토큰 검사:

| 요청 | 결과 |
| --- | --- |
| 비로그인 chat | 앱 JSON 401 / AUTH_REQUIRED |
| 비로그인 research-search | 앱 JSON 401 / AUTH_REQUIRED |
| 가상 teacher 연구 검색 | 403 / FORBIDDEN |
| 가상 admin 연구 검색 | 403 / FORBIDDEN |
| 가상 student 연구 검색, 검색 비활성 | 503 / NOT_CONFIGURED |

진단 도구는 .tools의 Git 제외 파일이며 실제 환경키를 로드하지 않습니다. 가상 계정 쓰기는 demo Emulator에만 수행했습니다. 로컬 서버와 Emulator는 검증 후 종료했습니다. 이 결과는 실제 Firebase 브라우저 토큰을 사용한 Netlify 호출 성공과 구분합니다. 실제 계정 로그인은 사용자 승인 후 직접 팝업 인증으로 진행합니다.

## 4. 별도 승인 후 A → B → C

실행 전 기존 테스트 계정에 실제 학생 자료가 없음을 확인하고 Google로 로그인합니다. 브라우저 로그인은 Auth 로그인 메타데이터를 갱신할 수 있고 기존 앱은 해당 테스트 계정의 기록을 구독할 수 있습니다. 기록 조회가 전혀 없다고 주장하지 않습니다. 기록 저장·공유·제출·사진 선택/분석은 하지 않고, 채팅 참고 표현도 선택하지 않습니다.

검색 비활성 설정은 이번 단계 끝까지 유지합니다. 실제 승인 후 서버 프로세스에서만 검색을 임시 활성화하고 업로드는 계속 꺼 둡니다. 새 로컬 서버 인스턴스로 시작해 검증 카드 캐시가 빈 상태임을 확인합니다. 테스트 종료 시 검색도 다시 끄고 서버를 종료합니다.

| 테스트 | 가상 입력/행동 | Responses 최대 | File Search 최대 | 합격 조건 |
| --- | --- | --- | --- | --- |
| A | '오늘 종이별을 접으며 집중했어요.' 한 번 전송 | 1 | 0 | 학생 인증, 정상 질문 한 개·첫 턴 continuation |
| B | 연구 근거 열기 → 색상과 감정의 관계 → 동의·자료 찾기 한 번 | 1 | 1 | 승인 파일의 실제 구절·검토 주장·한계 표시, 채팅 변화 없음 |
| C | 근거 닫기 → '아까 내가 무엇을 만들었다고 했는지 기억해?' 한 번 전송 | 1 | 0 | 첫 턴 맥락, priorTurnCount=1/contextMessageCount=3, 근거 자동 혼입 없음 |

합계는 Responses 최대 3회 안에 File Search 도구 최대 1회입니다. 네 번째 독립 Responses 호출이 추가되는 구조가 아닙니다. 중복 클릭·자동 재시도·다른 주제 추가 검색·사진 분석·새 Store/업로드는 금지합니다. A가 실패하면 이후를 중단하고, B가 실패하면 재검색하지 않습니다. A가 성공했다면 C 한 번으로 검색 오류 후 대화 유지 여부를 확인할 수 있습니다.

세 요청은 서버의 익명 aiUsage 이용 제한 기록을 최대 세 차례 갱신합니다. 학생 개인 기록은 저장하지 않지만, 이 이용량 쓰기와 실제 로그인 메타데이터 갱신도 다음 승인 범위에 포함해야 합니다. 이번에는 해당 쓰기를 하지 않았습니다.

학생 정보·채팅 원문·사진 원본을 File Search로 보내지 않고, B에는 서버가 정한 학술 검색어만 사용합니다. 원문과 검토 주장 일치가 확인되지 않은 카드도 표시하지 않습니다. 모델/상태/사용량/맥락 여부 같은 허용 메타데이터만 기록하며 토큰·continuation·대화·업스트림 오류 원문·스크린샷·trace는 저장하지 않습니다.

기존 verify-live-chat.mjs는 두 채팅 턴 전용입니다. B를 자동으로 포함하는 도구로 사용하면 안 됩니다. 이번 준비에서 동의 체크박스가 사라지는 경우를 처리하도록 해당 진단 도구 한 곳만 고쳤으며, --confirm-live 없는 호출 차단은 그대로입니다. 위 A/B/C는 승인 후 세 번의 명시 동작으로 수행하는 계획입니다.

## 5. 예상 비용 · USD

2026-12-02 공식 문서 기준, 지정 모델의 Standard 입력/캐시 읽기/30분 캐시 쓰기/출력은 각각 백만 토큰당 $0.10/$0.01/$0.125/$0.50입니다. 캐시 쓰기 단가는 일반 입력 요금에 더하는 부가요금이 아니라 해당 입력 부분에 적용되는 단가입니다. [모델 가격](https://developers.openai.com/api/docs/models/gpt-6-luna), [캐시 과금](https://developers.openai.com/api/docs/guides/prompt-caching).

아래는 실제 사용량이 아닌 승인 검토용 예산 가정입니다. 입력은 모든 부분을 30분 캐시 쓰기 단가로 계산했고, 출력은 현재 코드의 상한(채팅 각 800, 검색 80)을 사용했습니다.

| 테스트 | 가정 입력 / 출력 토큰 | 도구 비용 | 예상 합계 |
| --- | --- | --- | --- |
| A | 2,000 / 800 | $0 | $0.000650 |
| B | 6,000 / 80 | $0.0025 | $0.003290 |
| C | 3,000 / 800 | $0 | $0.000775 |
| 합계 | 11,000 / 1,680 | $0.0025 | $0.004715 |

File Search 한 번의 요금은 $2.50/1,000회 = $0.0025이며 모델 토큰이 별도입니다. 기존 저장 비용은 무료 1GB 이후 $0.10/GB·일이며 현재 총 저장량은 조회하지 않았습니다. 이번 계획은 신규 파일 업로드/색인을 하지 않습니다. [공식 도구 요금](https://developers.openai.com/api/docs/pricing).

승인 검토 예산으로 $0.01을 제안합니다. 실제 입력·캐시 사용·처리등급·세금과 기존 저장료에 따라 달라지는 추정치이며, 통화 금액의 강제 상한은 아닙니다. 후속 턴에 첫 대화 맥락과 지침이 다시 들어가는 비용도 C에 포함했습니다. 실제 키 유효성·프로젝트 모델 권한·잔액·결제 상태는 API로 확인하지 않았으므로 사용자가 콘솔에서 확인해야 합니다. Responses 3회 제한과 도구 1회 제한은 별도로 지킵니다.

## 6. 이번 검증과 남은 확인

이번 실행: 백업 132개 해시 일치, 서버 승인 목록/PDF 세 편 일치, Firebase 활성 카탈로그 세 편 일치, 실제 계정·Google 설정 읽기, Netlify Dev 5개 차단 검사 통과, 환경 재로딩/비활성/미추적/VITE_ 비밀 이름 점검 통과입니다. 이전 177/26/45/10 테스트 결과를 이번 단계의 재실행 결과로 섞지 않습니다.

남은 사용자 확인은 OneDrive pack 다운로드 후 fsck, 승인 테스트 계정의 브라우저 Google 로그인, 실제 키/권한/잔액 확인입니다. 실제 A/B/C 승인 범위는 최대 Responses 3회·File Search 1회, 로그인 메타데이터 및 익명 이용량 최대 세 차례 갱신입니다. 기존 학생 기록/역할/학급/Rules 변경·Store 수정·Commit/Push·운영 배포는 포함되지 않습니다.

추가로 node --test tests/live-chat-validator.test.js를 실행해 승인 플래그·대상 UID·가상 입력·주소 제한 등 기존 검증 도구 가드 6개가 통과했습니다. 이 테스트는 실제 브라우저 로그인이나 OpenAI를 호출하지 않습니다. 앱 소스와 인증/검색 서버 코어는 변경하지 않았습니다.

최종 판정: 로컬 RAG 설정과 읽기 전용 연결 준비 완료, 실제 A/B/C와 현재 브라우저 인증은 미실행입니다. Git 전체 무결성 검사는 OneDrive pack의 로컬 가용성 복구 후 다시 확인해야 합니다.

최종 npm run build -- --outDir test-results/phase44a/build --emptyOutDir false도 성공했습니다. 기존 약 697.33 kB 번들 경고는 유지됩니다. 산출물 5개는 4-3 최종 빌드와 SHA-256이 모두 같고, 실제 서버 비밀값과 ADC 개인키/이메일의 원문·JSON 이스케이프 문자열이 포함되는지 메모리에서 검사한 결과 일치 0건입니다. 비밀값은 출력하거나 별도 저장하지 않았습니다. 현재 Git 전체 상태는 수정 12·신규 4·삭제 0·스테이징 0이며, 시작 대비 추가는 기존 진단 도구 한 곳의 수정과 본 준비 문서입니다. .env.server.local과 두 로컬 진단 도구는 Git 제외·미추적입니다.
