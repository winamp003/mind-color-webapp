# 1차 UI 개편 완성 기록 — 2026-12-06

첫 시안의 디자인 승인에 따라 Vanilla JavaScript의 COSS 스타일 어댑터를 전체 1차 화면에 적용한다. React·Tailwind·새 프레임워크를 추가하지 않는다. 학생이 원하는 활동만 이용하고 저장 또는 명시적 탭 보관을 마치면 홈으로 돌아가는 구조다.

## 독립 활동과 보존 정책

- 색·복수 감정·글은 각자 저장할 수 있다. 새 활동이 이미 저장한 다른 기록을 덮지 않는다. 기존 혼합 기록의 한 활동을 수정할 때는 나머지 원본 필드를 보존한다.
- 사진 원본과 확인한 설명은 탭 메모리에만 둔다. 실제 Firestore 저장 완료라고 표시하지 않고 ‘이 탭에 임시 보관’이라고 안내한다. 이미지 처리·EXIF/GPS 제거와 동의 정책은 유지한다.
- AI 대화는 별도 전송 동의를 요구하고 완료 시 원문·continuation을 지운다. 실제 대화가 있었을 때만 이 탭의 완료 표시를 남긴다. 대화 내용을 개인 기록이나 교사에게 자동 저장·공유하지 않는다.
- 완료 카드는 해당 활동의 기록 또는 탭 활동으로 다시 들어간다. 초안만으로 완료하지 않는다. 전체 진행률과 필수 순차 단계를 제거했다.
- 작성 중 홈·상단 메뉴·브라우저 이동에는 저장/버리기/계속 작성 확인을 제공한다. 저장·삭제 중에는 기존 inert·aria-busy·중복 요청·세션 버전 보호를 유지한다.

## 활동 중심 연구 근거

색은 `self-understanding`, 사진은 `communication`, 감정·글·대화는 `expression`이라는 기존 고정 연구 주제를 사용한다. 선택값·감정·사진·설명·글·학생 식별정보는 검색 요청에 넣지 않는다. 패널 열기와 동의만으로 검색하지 않으며 학생이 명시적으로 확인 버튼을 눌러야 한다.

기존 세 논문의 제목·저자·DOI·검토 인용문·연구 한계·판본을 재사용한다. 승인 인용은 색과 감정의 다대다 일반적 연관성을 뒷받침하지만 특정 색의 개별 감정을 확정하지 않는다. 따라서 임의의 색–감정 대응표를 만들지 않고 학생이 색의 뜻을 직접 쓰게 한다. 사진은 직접 적거나 확인한 장면 설명에서만 연구 패널이 활성화된다. 제안 질문은 앱이 마련한 자기표현 안내이며 논문 인용문·효과 보장·진단과 구분한다.

개발용 연구 체험은 기존 공개 서지·인용의 로컬 시연이다. 실제 검색·문서 등록·공급자 승인 검증을 완료한 결과라고 표시하지 않는다. 운영의 승인 매니페스트·File Search 검증·Vector Store는 그대로다.

## 교사·관리자와 체험 모드

기존 교사 공유/제출/피드백과 관리자 사용자·승인·계정·학급 기능에 같은 상단 메뉴·테이블·필터·버튼·Dialog 체계를 적용한다. 새로운 관찰 대시보드·위기 알림·맞춤 학습지는 구현하지 않는다. 일반 계정 안내는 하단에 두고 중요한 동의·오류·변경 경고는 해당 화면에서 표시한다.

`?demo=student`, `?demo=teacher`, `?demo=admin`은 DEV에서만 별도 모듈을 연다. 실제 Firebase 초기화나 역할 부여가 없고 모든 데이터와 변경은 가상 탭 메모리다. 교사 체험에는 공유·제출 사본만, 관리자 목록에는 최소 사용자 메타데이터만 제공한다. 운영 환경변수를 수정하지 않는다. 새로고침과 종료 시 체험 내용은 사라진다.

## 검증과 저장

변경 범위의 단위·기본 Chrome·기존 P1 및 독립 저장 Emulator·Production Build를 선택 실행한다. 순차 UI를 전제로 하던 기존 테스트는 실제 독립 동작을 검증하도록 갱신하되 데이터 격리·원본 보존·중복 요청·잠금 조건을 완화하지 않는다. 전체 회귀는 이번 범위로 오인하지 않는다. 실행 결과는 완료 시 인계와 WORK_STATUS에 기록한다.

실제 OpenAI API, 운영 Firebase·Rules·인덱스·Vector Store, Netlify 배포, Commit·Push는 실행하지 않는다. 시작·중간·실패·최종 백업을 보존하고 최종 사본·원본·매니페스트를 독립 SHA-256으로 검증한다.

## 1차 UI 완료 검증 결과 — 2026-12-06

- 현재 수정본: 단위92개, 기본 Chrome29개, Auth/Firestore Emulator 선택8개(P1잠금5+독립활동3), 합계129개 통과. Production Build 성공. 네 실행의 전체 소스 지문과 현재 파일이 일치한다. 전체585개·독립 Rules suite·WebKit21개를 이번 재실행으로 보고하지 않는다.
-360/768/1440px와 키보드를 확인했고 학생·교사·관리자 가상 캡처15개에서 가로넘침·페이지오류·외부/API요청0건이다. 시각 근거: test-results/ui-refresh-1-complete/visual-20261206T045722Z.
- 검증 중 AI 재진입·체험 목록 필터 누락·관리자 보조라벨 넘침을 발견해 실패 백업을 보존하고 최소 수정했다. 잠금·권한·동의·원본 보존 조건은 유지했다. 현재 미해결 자동 실패는 없다.
- 서버/Functions/API·Firebase권한 코어·Rules/인덱스·잠금 파일·비밀 제외 규칙·백업 도구 등54개가 시작 전과 동일하고 의존성도 같다. 운영 빌드에 DEV가상계정·모의토큰·체험모듈 표식이 없다.
- 체험: 학생 http://127.0.0.1:5187/?demo=student · 교사 http://127.0.0.1:5187/?demo=teacher · 관리자 http://127.0.0.1:5187/?demo=admin · 로그인 http://127.0.0.1:5187/?demo=login. 각 시작 버튼을 누르며 가상 데이터는 새로고침 시 사라진다. 서버 재시작은 node .tools/ui-preview-local.local.mjs serve 를 사용한다.
- 실제 AI 품질·실기기 카메라는 이번 미검증으로 유지한다. 기존500kB 번들 경고도 남는다. 실제 OpenAI·운영 Firebase·Vector Store·배포·Commit/Push는0회다.2차·3차는 시작하지 않는다.
- 최신 문서를 포함한 새 completed 백업 후 사본/현재 원본/manifest SHA-256과 과거F1 안전 보고서 원본 해시를 독립 재검증한다. 정확한 폴더·파일수·체크섬은 완료 매니페스트와 종료 보고가 근거다.

### 이번 단계 변경 파일

- 수정: `AGENTS.md`
- 수정: `docs/DEMO_HANDOFF_20261202.md`
- 수정: `docs/WORK_STATUS.json`
- 수정: `package.json`
- 수정: `src/demo-main.js`
- 수정: `src/demo-repository.js`
- 수정: `src/entry.js`
- 수정: `src/main.js`
- 수정: `src/photo-analysis.js`
- 수정: `src/views/chat.js`
- 수정: `src/views/research.js`
- 수정: `src/views/student.js`
- 수정: `tests/e2e/student-flow.spec.js`
- 수정: `tests/firebase-e2e/mutation-lock.spec.js`
- 수정: `docs/UI_REFRESH_PLAN_20261205.md`
- 수정: `src/ui-preview.css`
- 수정: `src/views/student-home.js`
- 수정: `tests/e2e/ui-preview.spec.js`
- 수정: `tests/student-home.test.js`
- 신규: `docs/UI_REFRESH_COMPLETION_20261206.md`
- 신규: `src/activity-research.js`
- 신규: `src/demo-activities-main.js`
- 신규: `src/demo-research-catalog.js`
- 신규: `src/demo-research.js`
- 신규: `src/demo-role-data.js`
- 신규: `src/demo-role-views.js`
- 신규: `src/student-activities.js`
- 신규: `tests/activity-research.test.js`
- 신규: `tests/e2e/activity-research.spec.js`
- 신규: `tests/e2e/helpers/local-preview.js`
- 신규: `tests/e2e/role-preview.spec.js`
- 신규: `tests/firebase-e2e/ui-activities.spec.js`
- 신규: `tests/student-activities.test.js`
