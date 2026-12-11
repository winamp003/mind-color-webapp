# 운영 배포 기록 (2026-12-11)

사용자 요청 "응 푸시해서 운영에 배포해줘"(2026-12-11)에 따라 로컬 커밋 다섯 개를 GitHub `main`에 푸시하고 기존 Netlify 사이트에 운영 배포했습니다.

- 운영 주소: https://mindcolorwebapp.netlify.app (그대로)
- 운영 코드: `2788380` (배포용 빈 커밋. 파일 내용은 `6bc48f5`와 같음)
- Netlify 배포: `6b1b8329d12df7ba55847e06`, context `production`, 상태 `ready`, 게시 2026-12-11 05:00:08 UTC(14:00:08 KST)
- 직전 운영 배포: `6b195fe01c230e46d79a7765`(코드 `eafb519`, 2026-12-09). 되돌려야 하면 Netlify Deploys에서 이 배포를 다시 게시(Publish deploy)할 수 있습니다. 이는 운영 변경이므로 따로 승인을 받습니다.

## 이번에 운영에 들어간 커밋
| 커밋 | 내용 | 문서 |
| --- | --- | --- |
| `b5e9cc7` | UI v3 개편(학생 화면, 관리자 메뉴, 빈 학급 삭제), 같은 날 기록 순서 | [UI_V3_REDESIGN_20261210.md](UI_V3_REDESIGN_20261210.md) |
| `33ec832` | 코드 가독성 정리(Prettier 서식, 긴 HTML 분할, 동작 변화 없음) | [CODE_READABILITY_20261210.md](CODE_READABILITY_20261210.md) |
| `6aa811f` | `src/main.js`를 `src/app/` 13개 파일로 나눔(동작 변화 없음) | [MAIN_JS_SPLIT_PLAN_20261210.md](MAIN_JS_SPLIT_PLAN_20261210.md) |
| `7158fc1` | 코드 검토 정리(실제 앱 버그 5개, 서버 정리 4개 등) | [CODE_REVIEW_20261210.md](CODE_REVIEW_20261210.md) |
| `6bc48f5` | UI v4(휴대폰 하단 탭, 고정 저장 바, 대화 순서, 교사 현황) | [UI_V4_DESIGN_20261211.md](UI_V4_DESIGN_20261211.md) |
| `2788380` | 배포용 빈 커밋 | 이 문서 |

## 배포 전 점검 (실제 실행)
- 원격: `git fetch` 뒤 `origin/main` = `f9e6181`, 로컬이 5개 앞서고 뒤처진 커밋 없음. 작업 트리 깨끗함.
- 환경변수: 소스가 참조하는 `process.env`·`import.meta.env` 이름 목록이 직전 운영 코드 `eafb519`와 같음 → 새로 등록할 변수 없음. Netlify 환경변수는 보거나 바꾸지 않았습니다.
- 바뀌지 않음: `firestore.rules`(SHA-256 `88a25058…a323`), `firestore.indexes.json`, `netlify.toml`. 서버 함수 진입 파일은 서식만 바뀜.
- 의존성 추가: `@fontsource-variable/noto-sans-kr` 5.3.2, `@fontsource/gowun-dodum` 5.3.1, `prettier` 3.10.2(개발용).
- 로컬 검증은 배포한 파일 내용과 같은 작업본에서 실행: `npm test` 697, `test:e2e` 50, Rules 41, Emulator+Chrome 172, `test:production` 1 모두 통과, 빌드 성공([UI_V4_DESIGN_20261211.md](UI_V4_DESIGN_20261211.md)).

## 배포 과정과 실수 (숨기지 않음)
1. 맨 위 커밋 `6bc48f5`에 `[skip netlify]`가 있어 그대로 푸시하면 빌드가 건너뛰어지므로, 코드 변경 없는 커밋 `2788380`을 얹어 푸시했습니다(`f9e6181..2788380`).
2. 그런데 이 커밋의 **본문**에 설명하려고 `[skip netlify]` 문자열을 적었고, Netlify가 이 푸시의 빌드를 건너뛰었습니다. 15분 동안 운영 파일이 바뀌지 않았고, Netlify 배포 목록에도 새 항목이 없었습니다. 자동 빌드 중지 설정은 꺼져 있었습니다(`stop_builds: false`).
3. 커밋을 더 만들지 않고, Netlify API의 빌드 요청(`createSiteBuild`, 관리 화면의 Trigger deploy와 같음)을 **한 번** 보내 `main`의 최신 커밋 `2788380`을 빌드했습니다. 약 45초 뒤 `ready`·게시. 재시도는 없었습니다.
4. 재발 방지: AGENTS.md §2에 "배포할 커밋은 본문에도 이 문자열을 쓰지 않는다"를 적었습니다.

Netlify 조회·요청은 기존 로컬 도구 `.tools/netlify-api-helper.mjs`(설치된 netlify-cli의 `api` 명령)를 썼고, 배포 ID·상태·커밋·시각·오류 요약만 출력했습니다. 토큰·계정 정보·환경변수 값은 출력하지 않았습니다.

## 배포 후 확인 (실제 실행, 로그인하지 않은 공개 범위)
| 확인 | 결과 |
| --- | --- |
| Netlify 사이트 | 게시 배포 = `6b1b8329d12df7ba55847e06`, 커밋 `2788380` |
| 운영 CSS | `main-D-dgqWdj.css` SHA-256 `612497e2…876a`, 로컬 빌드와 바이트 단위로 같음 |
| 새 화면 코드 | 운영 `main-x7eHqvho.js`에 `nav-text`, `nav-icon`, `stat-card-link`, "피드백 쓰러 가기", `is-empty`, `help-contacts--compact`가 있음 |
| 서버 함수 | 같은 출처 헤더·토큰 없이 `student-start`, `class-management` → 401 `AUTH_REQUIRED`. 출처 헤더가 없으면 403(직전 운영 코드와 같은 출처 검사) |
| 공개 화면(Chrome, 360·1440px) | `/`와 `/?demo=student#/student/home` 모두 로그인 화면, 메뉴 0, 체험 안내 없음, 페이지 오류 0, 가로 넘침 0, localStorage 0. 화면 캡처·콘솔 내용은 저장하지 않음 |

운영 진입 파일은 `index-DU_ng72W.js` → `index-BNdR5RhB.js`로 바뀌었습니다. 운영 코드 안의 `?demo=` 문자열은 로그인 화면의 개발용 체험 링크(DEV 조건일 때만 표시)이며, 위 확인과 `test:production`에서 체험이 열리지 않음을 확인했습니다.

## 확인하지 못한 것
- 로그인한 실제 흐름(학생 기록 저장·공유, 교사 현황, 관리자 화면)을 운영에서 다시 확인하지 않았습니다. 가상 계정으로 운영 확인을 하려면 따로 승인이 필요합니다.
- 실제 스마트폰에서 하단 탭 메뉴와 고정 저장 바.
- 실제 OpenAI 호출 0회, 운영 Firebase(Rules·인덱스·계정·데이터) 변경 0건, Netlify 환경변수·설정 변경 0건.
