# v1.0 최종 배포 준비 — 2026-12-05

판정: **로컬 소스 기준 조건부 배포 가능**. 이번 필수 검토에서 새 치명적 개인정보 유출·권한 우회 결함을 발견하지 못했다. 아래 운영 전환 조건을 확인하기 전에는 즉시 배포 가능 또는 운영 검증 완료로 표시하지 않는다. 실제 운영 API 조회·AI 호출·데이터/Rules 변경·배포·Commit·Push는 하지 않았다.

추가 기능 개발·품질 개선·테스트 확대는 종료한다. AI 시간 초과, 추가 AI 품질 평가, 카메라 실기기 검증, 번들 최적화는 향후 개선 사항으로만 보존하며 이번 배포 절차의 선행 작업으로 요구하지 않는다.

## 현재 소스와 기존 검증

- HEAD: `a34a614de27d1a299338bb9e5d27c5aa47c196e8`. 기존 미커밋·신규 파일과 스테이징된 `.gitignore`를 보존했다. HEAD만 체크아웃하거나 현재 원격 main을 빌드하면 최신 개발본이 포함되지 않는다.
- 기존 앱 585개(단위394·기본Chrome10·Rules37·Emulator통합144), 별도 WebKit21개 결과를 활용했다. 해당 실행의 소스 지문과 현재 파일을 대조했고 차이는 F-1에서 수정한 백업 도구·백업 테스트 2개뿐이다. 앱·Rules·인덱스·Functions와 기존 앱 테스트는 일치한다. 백업 도구는 후속 13개 통과 결과가 있다. 이번에 새 테스트를 추가하거나 전체 회귀를 재실행하지 않았다.
- 최신 Production Build는 `test-results/f1-ai-quality/build-20261205T092439Z/site`다. 실행 성공·소스 지문과 모든 빌드 파일 해시를 확인했다. 메인 JS SHA-256은 `23facefc07052f436b6242e547d71dd849ace732f4c0e7e4d5f61ac4ba7d4af1`이다. 기존 780.38kB 경고는 배포 차단 항목으로 취급하지 않는다.
- 이전 F-1 최종 백업: `C:/Dev/mind-color-backups/mind-color-f1-ai-quality-completed-20261205-184638-585-KST-234293`, 소스·문서202개와 메타데이터2개. 자체 검증 및 현재 원본 해시 일치를 확인했다. 이번 준비 문서를 포함하는 새 최종 백업을 별도로 생성·독립 검증하며 기존 백업은 보존한다.

## Firebase 호환성과 보안

- 권한은 검증된 Custom Claim role만 사용한다. 서버는 폐기 검사를 포함한 토큰 검증, 현재 계정·관리자 권한, 접근 게이트를 확인한다. 학생 개인 원본은 본인 student만 접근하며 admin·teacher 읽기 예외를 추가하지 않았다.
- 기존 계정은 accountAccess 문서와 accessVersion claim이 모두 없는 경우 호환된다. 한쪽만 있거나 불일치·차단 상태이면 거부한다. 기존 학급의 누락된 status는 active, version·consentEpoch는0으로 해석한다. 레거시 공유·제출도 동의 버전0에서 호환된다. 따라서 일괄 데이터 변환이나 자동 역할 부여가 필수인 구조는 아니다.
- member/enrollment 불일치, 남은 공유·제출 동의와 충돌하는 이동은 안전하게 차단한다. 원본 기록·제출 사본·피드백을 삭제하거나 덮어쓰지 않는다. 담당 교사 변경 후 과거 사본은 새 동의 없이 자동 공개하지 않는다.
- 이번에는 운영 사용자·기록을 읽지 않았다. 실제 데이터의 게이트/claim·membership 정합성까지 확인한 것으로 표현하지 않는다. 배포 승인 후 허용된 최소 계정 메타데이터로 확인하고, 불일치 계정은 임의 수정하지 않고 중단한다.
- 현재 Rules SHA-256: `95a36f6768226e87078d7860e6529cc5533316b35e632c08d127270b94b074f9`. 과거 운영 기록의 Rules `50c30334…ba9476`과 다르며, 인덱스는 당시 IAM 부족으로 MISSING이었다. **현재 원격 Rules·인덱스 READY·운영 환경변수는 이번에 조회하지 않아 미확인**이다.
- 현재 인덱스는 복합3개(members role/status, classOperations classId/createdAt, submissions active/teacherEpoch)와 authorUid collection-group 설정2개(sharedRecords/submissions)를 포함한다. 운영의 다른 인덱스를 삭제하지 않는다.
- `.env*`, 인증정보, `.tools`, 테스트 결과, node_modules, dist 제외 규칙과 미해결 Git 충돌 없음을 확인했다. 운영 에뮬레이터 연결은 코드에서 거부한다. 관측 데이터는 허용한 수치·오류 코드만 사용하고 원문·비밀을 추가 저장하지 않는다. 운영 플랫폼의 모든 로그를 직접 점검한 결과는 아니다.

## 승인 후 실행할 배포 순서

1. 대상 Firebase 프로젝트·Netlify 사이트를 확인하고 현재 활성 Rules release/원본, 인덱스 정의·상태, Netlify 배포 ID와 환경 설정 이력을 안전한 운영 위치에 보존한다. 일반 소스 백업에 학생 데이터나 비밀을 넣지 않는다. 배포 IAM·Netlify 권한/크레딧과 소유자 접근도 확인한다. 과거403 또는 인덱스 MISSING을 해결된 것으로 가정하지 않는다.
2. 두 관리 기능을 아직 비활성 상태로 유지한다. `ACCOUNT_MANAGEMENT_ENABLED`, `CLASS_MANAGEMENT_ENABLED` 서버 설정과 대응 `VITE_ACCOUNT_MANAGEMENT_ENABLED`, `VITE_CLASS_MANAGEMENT_ENABLED` 빌드 설정을 함께 관리한다. 관리 변경 중 구 CLI·콘솔로 동일 계정을 병행 변경하지 않는다.
3. 기존 인덱스를 대조·보존하며 필요한 정의만 배포하고 전부 READY가 될 때까지 기다린다. 대상 확인 후 `firebase deploy --only firestore:indexes --project mind-color-webapp`을 사용하되 기존 인덱스 삭제·강제 적용은 승인 범위로 취급하지 않는다. 권한 부족이나 삭제 요청이면 중단한다. [공식 인덱스 관리](https://firebase.google.com/docs/firestore/query-data/indexing)
4. 검증된 최신 Rules를 적용하고 활성 release의 서버 원본 SHA-256을 위 현재 소스와 대조한다. 예: `firebase deploy --only firestore:rules --project mind-color-webapp`. 기본 거부·개인 원본 격리·계정 게이트·동의 버전 보호를 유지한다. 실패하면 다음 단계로 넘어가지 않는다.
5. Netlify의 Firebase 웹 설정과 서버 Firebase 프로젝트 일치, Firebase 승인 도메인, Production/Functions 비밀 범위, 기존 AI/RAG 서버 설정을 확인한다. VITE_API_PROVIDER는 netlify로 맞추고 비밀에 VITE 접두사를 붙이지 않는다. 비밀값을 출력하지 않으며 운영 Emulator·DEBUG 설정을 사용하지 않는다. 환경변수 변경에는 새 배포가 필요하다. [Functions 환경변수](https://docs.netlify.com/build/functions/environment-variables/)
6. 최신 미커밋 작업을 포함한 검증본으로 프런트와 **전체10개 Netlify Functions**를 함께 배포한다. dist 폴더만 올리는 정적 배포로 완료 처리하지 않는다. 새 API가 운영에 연결되고 구버전 함수가 관리 변경 경로로 사용되지 않는지 확인한다. Node22.12+·잠금 파일·postinstall 호환 패치를 유지한다. Git 배포는 별도 Commit·Push 승인 후에만 사용한다.
7. 최신 Rules·인덱스·전체 Functions가 확인된 뒤 두 관리 기능의 서버/빌드 플래그4개를 공동 활성화하고 그 설정으로 재빌드·배포한다. 계정 게이트 관찰이 활성인 프런트를 사용한다. 별도 승인된 가상 검증 계정으로 로그인·역할별 차단·최소 기록 동작만 확인한다. AI·RAG·사진 분석을 자동 호출하지 않는다. 권한 검사 실패나 데이터 불일치가 있으면 활성화를 중단한다.

## 실패 시 복구

- 인덱스 생성 또는 Rules 적용 실패: 기존 서비스와 정의를 보존하고 다음 단계로 진행하지 않는다. 보안 규칙을 완화하거나 강제 삭제하지 않는다.
- Netlify 배포 실패: 기존 활성 배포를 유지한다. 잘못된 배포가 게시됐으면 관리 변경을 중지하고 보존한 배포 ID의 호환 버전을 다시 게시한다. 필요하면 자동 게시도 중지한다. [공식 배포 복구](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/)
- **계정·학급 변경이 한 번이라도 실행됐다면 과거 Rules·과거 Functions·이전 데이터 전체로 되돌리지 않는다.** 접근 버전·동의 버전 검사를 잃으면 권한 차단이 무력화될 수 있다. 최신 보안 Rules·게이트·이력을 유지하고 새 관리 요청을 막은 상태에서 같은 보호를 지원하는 프런트/Functions로 복구한다. 적합한 호환 배포가 없으면 관련 기능을 중단 상태로 유지한다.
- Auth/Firestore 부분 실패: 작업 ID와 감사 단계·readback으로 기존 recover 절차를 사용한다. 결과가 불명확하면 차단·예약을 보존한다. 잠금 삭제, 역할 강제 롤백, 무조건 재시도, 학생 기록 덮어쓰기로 복구하지 않는다.
- Netlify 배포 복구는 외부 Firebase Rules·데이터·Auth 변경을 되돌리는 작업이 아니다. 별도로 보존한 설정 이력과 현재 상태를 대조한다.

이번 결과는 배포 준비 절차까지다. 운영 실행은 별도 승인을 기다리며 추가 개발 계획을 만들지 않는다. 자동 저장·시작/중간/실패/최종 백업과 SHA-256 독립 확인 규칙은 계속 적용한다.
