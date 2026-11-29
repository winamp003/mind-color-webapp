# Firestore 실제 배포 결과

2026-11-29 사용자가 프로젝트 `mind-color-webapp`의 검증된 보안 규칙·인덱스 배포를 승인했습니다.

## 완료한 작업

- 현재 폴더와 웹 설정/관리자 대상/관리자 인증의 프로젝트 일치를 확인했습니다. 기존 운영자 계정의 현재 admin 역할과 대상 이메일 일치도 읽기 전용으로 확인했습니다.
- 승인한 `firestore.rules` SHA-256은 `50c30334b4ce2db0da91df30f1a9c18ad9e0358c82667f79b73fc7b0b6ba9476`입니다. 검증 당시와 파일이 동일해 앞서 통과한 Rules 테스트 25개와 통합 테스트 31개의 대상 소스를 유지했습니다.
- Firebase CLI의 프로그램 방식 deploy를 `only: firestore:rules,firestore:indexes`, 프로젝트 명시, 비대화형, `force: false`로 실행했습니다. 로컬 인증의 IAM 권한 부족으로 HTTP 403이 발생해 CLI 배포 성공으로 보고하지 않습니다.
- IAM 조회 결과 기존 인증에는 규칙 생성·활성 release 갱신 권한이 있으나 인덱스 생성 권한과 서비스 사용 조회 권한이 없습니다. 다른 인증의 권한을 확대하거나 관리자 계정을 바꾸지 않았습니다.
- 현재 인증으로 허용된 **Firebase Rules REST API**를 사용해 승인된 규칙을 생성하고 기존 `cloud.firestore` release를 새 규칙으로 갱신했습니다.
- 활성 release가 가리키는 서버 소스를 다시 읽어 **원본 SHA와 줄바꿈 정규화 비교가 모두 일치**함을 확인했습니다. 별도 프로세스의 `inspect-deployed-rules`에서도 로컬 규칙 일치, role claim/학생 개인 기록 경로/교사 학급 확인/기본 거부 유지, 전체 허용 없음이 확인됐습니다.
- 실제 웹 설정으로 `npm.cmd run firebase:check`를 실행했습니다. Auth·Firestore 초기화 성공, 로그인 상태 signed-out, SDK 익명 읽기 permission-denied, REST 익명 읽기 HTTP 403/PERMISSION_DENIED였습니다. 이 명령 자체는 배포 규칙 조회를 하지 않으므로 결과의 deployedRulesVerified:false는 별도 Rules API 검증 결과와 구분합니다.
- 실제 사용자 역할, 학생 기록, 학급 정보는 변경하지 않았습니다. 비밀값/서비스 계정 JSON/토큰/전체 claims/오류 원문은 출력하지 않았습니다.

## 미완료: 인덱스

현재 인증에는 `datastore.indexes.create`/`update` 권한이 없어 인덱스를 생성하지 못했습니다. 읽기 검증에서 원격 복합 인덱스는 0개이며 요구 인덱스는 **MISSING**입니다. READY라고 보고하지 않습니다.

필요한 인덱스는 `firestore.indexes.json`의 컬렉션 `members`, 쿼리 범위 COLLECTION, 필드 `role ASCENDING`, `status ASCENDING`입니다. 교사 학급 구성원 조회에 사용하는 정의이며 학생 본인의 개인 기록 경로와 별개입니다. 기존 인덱스 삭제나 강제 배포는 실행하지 않았습니다.

프로젝트 소유자 또는 인덱스 배포 권한을 가진 Google 계정으로 PC 터미널에서 다음을 실행합니다. 비밀번호·인증 코드·토큰은 채팅에 보내지 않습니다.

```powershell
npx.cmd firebase login
npx.cmd firebase deploy --only firestore:indexes --project mind-color-webapp
```

로그인만 완료한 뒤 알려주면 이미 승인한 범위 내에서 인덱스 배포를 이어서 실행할 수 있습니다. 서비스 계정 IAM 권한을 무조건 확대하는 작업은 하지 않습니다. 배포 후 정의 일치와 **READY** 상태를 별도로 확인해야 합니다.

## 실행한 로컬 명령

```powershell
node .tools/deploy-approved-firestore.mjs
node .tools/check-deploy-permissions.mjs
node .tools/deploy-approved-rules-api.mjs
node .tools/inspect-deployed-rules.mjs
npm.cmd run firebase:check
```

첫 배포 보조 도구의 인덱스 사전 조회는 잘못된 pageSize 인자로 400을 받았고, Firebase CLI와 같은 조회 형식으로 수정한 후 사전 검증이 통과했습니다. 이후 CLI 배포의 403은 실제 IAM 부족입니다. API 배포 도구는 규칙 배포 성공 후에도 인덱스 미생성을 표시하기 위해 종료코드 1을 반환했습니다. 규칙 적용 완료와 인덱스 미완료를 구분합니다.

`.tools`에는 배포 전 규칙 메타데이터와 비밀이 없는 검증 요약만 보관하며 Git에서 제외됩니다. Firebase CLI의 디버그 파일 로거를 켜지 않고 실제 키/토큰을 로그에 남기지 않도록 실행했습니다.

## 사용자 확인

개발 서버를 재시작하고 `http://localhost:5173`에서 Google 로그인 → 학생으로 시작 → 학급 미배정 안내 확인 → 테스트 글 저장 → 새로고침 후 유지 여부를 확인합니다. 이미 학생 역할이 있으면 학생 공간으로 바로 들어갑니다. 교사/운영자는 기존 공간을 유지합니다.

실제 Google 계정으로 학생 시작·클라우드 기록 저장, 학생 A/B의 실제 클라우드 격리, 교사 실제 학급 조회, Netlify 배포는 이번 배포 작업에서 실행하지 않았습니다. 테스트 계정과 가상 데이터만 사용합니다. 기존 에뮬레이터·빌드 결과와 실제 서비스 검증을 혼동하지 않습니다.

참고: [Firebase Rules 생성 API](https://firebase.google.com/docs/reference/rules/rest/v1/projects.rulesets/create), [활성 release 갱신 API](https://firebase.google.com/docs/reference/rules/rest/v1/projects.releases/patch).
