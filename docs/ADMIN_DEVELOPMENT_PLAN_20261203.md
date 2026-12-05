# 관리자 기능 상세 개발 계획 — 2026-12-03

## 2-C 로컬 구현 정책 (2026-12-04)

최신 사용자 요청으로 학급과 구성원 관리의 로컬 구현을 추가했다. 기존 2-A·2-B 및 학생·교사 흐름을 보존한다. 운영 적용은 별도 요청과 검증이 필요하다.

- `classes/{classId}`의 `name`, `year`, `grade`, 문자열 `section`, `status`, `version`, `consentEpoch`를 사용한다. 레거시의 누락된 상태는 active, 버전과 동의 버전은 0으로 해석한다. 학년도·학년·반의 조합은 중복될 수 없다. 전체 학급은 서버가 최대 250개까지 확인해 검색·필터·정렬한 뒤 20개씩 반환한다. 각 학급의 활성 학생·교사 수를 구성원 메타데이터로 계산한다. 영구 삭제 API는 제공하지 않는다.
- `server/class-management-core.mjs`와 `server/class-management-firebase.mjs`를 공통으로 사용하고 Netlify/Vercel 진입점을 연결했다. action은 list, detail, candidates, preview, apply, recover, history로 제한한다. 동일 출처 JSON과 최신 활성 관리자, 토큰 폐기·접근 게이트 확인이 필요하다. 사유는 정해진 운영 사유를 선택한다. 사용자 입력·키·토큰·학생 원본·피드백 본문은 이력에 저장하지 않는다.
- 학급 생성·수정, 학생·교사 배정과 해제, 학생 이동은 서버 미리보기·전후 상태 해시와 학급 버전, 명시적 확인을 거친다. 학생은 하나의 활성 학급에 배정하며 교사는 여러 학급에 배정할 수 있다. 일괄 학생 처리는 요청당 최대 20명이다. 비활성 계정과 역할 불일치는 새 배정에서 거부하고, 기존 비활성 계정의 배정 해제는 허용한다. 양쪽 mirror와 실제 모든 학급 구성원의 활성 상태가 다르면 먼저 불일치를 해결해야 한다.
- 2-B의 `adminLocks/account-management` 예약을 공유한다. 예약이 유지되는 동안 역할·계정 변경과 새로운 가입 승인은 진행될 수 없다. 배정 대상 Auth 계정과 관리자 권한을 새로 확인한 뒤 Firestore 트랜잭션이 클래스 버전, 계정 게이트, 실제 member와 enrollment를 검사한다. member·enrollment·이동 전후 학급 버전·작업 결과를 한 번에 저장한다. 외부 콘솔·CLI와 동시에 Auth를 변경하는 운영 절차는 지원 범위 밖이다.
- 학생 이동과 배정 해제는 이전 학급의 활성 공유와 제출 동의가 없을 때만 허용한다. 동의가 남으면 `CONSENT_WITHDRAWAL_REQUIRED`로 차단한다. 이전 member와 enrollment는 inactive로 보존하고 새 학급에는 빈 동의 상태로 배정한다. 학생 개인 원본, 과거 제출 사본, 피드백을 삭제하거나 새 학급에 복사하지 않는다. 학생이 이동과 동시에 공유하면 트랜잭션의 사본 조회 및 Rules의 최신 membership 검사가 충돌을 감지한다.
- 교사의 배정·해제와 학급 재활성화는 `consentEpoch`를 증가시킨다. 이때 해당 학급의 모든 담당 교사에게 과거 사본의 열람을 차단한다. 레거시 0에서는 기존 쿼리를 유지하고 이후 교사 쿼리는 `teacherEpoch == consentEpoch` 조건을 사용한다. 학생이 공유 관리에서 명시적으로 저장한 공유 사본만 현재 버전을 받는다. 기존 제출 사본의 내용·버전을 덮어쓰거나 다시 활성화하지 않으며 새 활동에서 제출해야 한다. 공동 담당 교사가 한 명 바뀌어도 학급 전체의 재동의가 필요하다.
- 학급 비활성화는 학급 기반 조회·새 공유·제출·피드백을 차단하고 학생 개인 기록 접근과 본인의 동의 철회 경로를 유지한다. Rules가 최신 상태를 검사하므로 기존 토큰도 우회할 수 없다. repository는 서버 확인된 학급 문서·membership을 관찰해 기존 교사 기록과 구독을 정리한다. 동의 버전이 바뀌면 화면 선택 ID도 바뀌어 과거 피드백 초안을 재사용하지 않는다.
- `classOperations/{requestId}`는 최소 관리자 메타데이터, 서버 검증에 필요한 변경안·review·fingerprint와 처리 상태를 저장한다. 브라우저의 직접 읽기·쓰기를 거부하고 API는 허용된 필드만 반환한다. 최근 이력은 학급별 또는 전체 50개를 반환한다. 응답 유실·중단은 같은 요청 ID로 다시 조회·적용하며 원래 수행 관리자가 재로그인한 뒤 이력의 복구 버튼으로 이어갈 수 있다. 순수 Firestore 변경이므로 완료된 트랜잭션을 반복 적용하지 않는다. 불명확한 실패는 예약을 유지한다.
- 운영 기본값은 차단이다. `CLASS_MANAGEMENT_ENABLED=true`, `VITE_CLASS_MANAGEMENT_ENABLED=true`와 새 Rules·인덱스를 함께 검증해야 한다. 이번 작업은 loopback Emulator와 가상 사용자만 사용한다. 운영 Firebase·Rules, 실제 AI·Vector Store·논문·배포·Commit·Push, 사진 및 카메라의 다음 단계는 실행하지 않는다.

## 2-B 로컬 구현 정책 (2026-12-04)

이 절은 역할·계정 변경에 대한 이전 초안보다 우선한다. 사용자는 최신 요청에서 학생·교사·관리자 역할 변경과 승인 대기 전환을 승인했다. 역할은 Auth의 `role` Custom Claim이 근거다. 역할 철회는 이 키를 제거한다. 다른 claims는 유지하고 버전만 갱신한다. 알아볼 수 없는 역할이나 기존 관리자 별칭이 남은 계정은 별도 검토 대상으로 분류한다.

- 운영자는 사용자 목록에서 본인 이외의 대상을 선택하고 한 가지 변경과 관리 사유를 고른다. 서버가 읽은 전후 상태를 미리 본 뒤 Dialog에서 확인한다. 사유는 개인 기록이나 인증정보가 저장되지 않도록 정해진 운영 사유 중 선택한다.
- 본인 변경을 차단한다. 활성 관리자를 낮추거나 비활성화할 때 요청자 자신이 대상과 다른 현재 활성 관리자인지 다시 확인한다. 전역 Firestore 예약이 2-B 변경을 직렬화하므로 동일한 두 관리자가 동시에 서로의 권한을 회수할 수 없다. 이 경계는 2-B API를 통한 변경에 적용한다.
- 기존 가입 승인은 예약 시 수행자의 게이트와 전역 잠금을 검사한다. 다른 가입을 승인 중인 관리자의 자격을 바꾸려는 2-B 작업은 이 승인 예약을 트랜잭션에서 확인해 차단한다.
- 활성 학급 배정이 확인되거나 지정된 한도 안에 완전하게 확인할 수 없으면 역할 변경을 차단한다. 학생이 역할을 떠날 때 활성 공유·제출이 남아 있으면 선행 철회를 요구한다. 계정 비활성화는 대상의 접근을 막고 기존 기록, 동의 사본과 피드백을 보존한다. 기존에 공유한 사본은 이미 부여한 동의의 규칙을 계속 따른다.
- `accountAccess/{uid}`를 차단 상태로 먼저 저장한다. 새 토큰은 최종 게이트의 버전 및 역할과 맞고, 최종 완료 시각보다 뒤에 인증돼야 한다. 동일 초에 다시 로그인한 경우 다음 초에 재로그인이 필요할 수 있다. 기존 관리 전 계정은 게이트와 접근 버전이 모두 없을 때 호환 경로를 사용한다.
- 작업과 이력은 `accountOperations`, 단일 쓰기 예약은 `adminLocks/account-management`에 저장한다. UI에는 관리자·대상 UID, 변경 종류, 전후 역할·계정 상태, 서버 시각, 사유, 결과만 표시한다. 이력 원문과 예약은 브라우저에서 직접 읽거나 쓸 수 없다.
- Auth 쓰기, 계정 상태 쓰기와 세션 취소는 각각 기록한 단계에서 한 작업자만 호출한다. 서버는 결과를 다시 읽고 확인된 단계부터 복구한다. 이미 적용한 Auth 쓰기를 반복하지 않는다. 완료 확인 이전에는 대상 접근과 새 계정 변경을 차단한다.
- 원격 Auth 요청의 정착 여부가 확인되지 않는 강제 종료·전송 실패는 관리 화면에서 자동 해제할 수 없다. 재확인 결과와 상태를 보존하고 신뢰된 운영자 환경에서 SDK·Auth·잠금 상태를 대조한다. 강제 시간 만료나 무조건 롤백으로 잠금을 해제하지 않는다.
- 로컬 Emulator는 별도 기능 설정 없이 사용한다. 운영 도입은 승인된 Rules·인덱스와 Firestore 게이트 관찰·서버 기능 설정의 공동 전환이 필요하다. 이 단계에서는 적용하지 않는다. 기존 Admin SDK CLI나 콘솔을 같은 계정에 동시에 사용하지 않는 절차가 향후 운영 전환에 필요하다.

이 문서는 **설계안과 단계별 구현 기록**이다. 위 절은 2-B의 역할·계정 상태와 접근 게이트 구현을 설명한다. 아래 0절은 2-A의 읽기 전용 사용자 조회를 설명한다. 학급 배정과 데이터 마이그레이션은 후속 단계다. 학생 삭제 기능과 P1 잠금 수정의 기존 작업본은 보존한다.

## 0. 2-A 구현 범위 — 읽기 전용 사용자 관리

이번 단계는 전체 사용자 목록, 이름·이메일 부분 검색, 역할·계정 상태 필터, 전역 집계, 정렬·페이지, 현재 소속 학급 확인, 빈 결과·로딩·오류 화면만 구현한다. 기존 최초 승인 절차로 이동할 수 있지만 디렉터리가 역할을 부여하거나 계정을 활성·비활성화하지 않는다. 2-B는 시작하지 않는다.

### 구현 경계

- `server/admin-directory-core.mjs` / `server/admin-directory-firebase.mjs`: 읽기 전용 코어·어댑터. 새 진입점은 `netlify/functions/admin-directory.mjs`, `api/admin-directory.mjs`다.
- 요청은 같은 출처 POST JSON의 `action:'list'`만 허용한다. 검색·필터·정렬·페이지 이외 UID·경로·actor·변경 action은 받지 않는다. `role` 입력은 목록 필터이며 권한 근거가 아니다.
- `verifyIdToken(token,true)`와 최신 Auth admin·활성 상태를 조회 전후 모두 확인한다. 조회 중 역할 철회·계정 중지·토큰 취소도 응답 전에 차단한다. 사용자 조회·기존 승인·기존 연구 관리의 권한 거부와 토큰 취득 실패는 사용자 목록을 포함한 열린 관리자 데이터를 숨긴다. 연구 관리 기능이나 공급자 호출을 확장한 것은 아니다.
- UI는 `src/admin-directory.js`, `src/views/admin-directory.js`로 분리하고 기존 디자인·컨트롤러 흐름에 연결한다. 검색어·목록·토큰을 URL·localStorage에 저장하지 않는다. 계정 전환·로그아웃·권한 오류와 늦은 응답을 구분해 정리한다.
- 사용자 행은 UID·Auth 표시 이름·이메일·역할 분류·disabled·승인 가능 여부·검증한 학급 이름만 보유한다. 전체 claims, providers, 비밀번호 hash/salt, 사진·감정·개인 기록·대화·피드백은 캐시·응답에 넣지 않는다. Auth SDK의 전체 record는 수집 즉시 허용 필드로 축소한다.
- 승인 연결은 기존 `admin-users`에 읽기 전용 `lookup`을 추가해 정확한 대상의 새 review를 얻는다. 첫 가입 대기 페이지 밖의 대상도 선택할 수 있지만 기존 확인 체크·학생/교사 최초 승인·예약·readback 절차는 그대로 필요하다.

### 전역 검색·집계와 수집 제한

사용자가 이름·이메일 검색과 전역 역할·상태 필터를 요청했으므로 초기 4.1의 정확 조회보다 검색 범위를 확장했다. 이번에는 운영 디렉터리·인덱스 쓰기를 추가하지 않기 위해 **전체 Auth 최소 메타데이터를 제한된 서버 메모리 목록으로 수집한 뒤 필터 → 안정 정렬 → 페이지 분할**한다. 4.2의 영구 디렉터리·backfill은 구현하지 않았다.

- 이름·이메일은 NFC·대소문자 정규화 후 부분 일치한다. 표시 이름은 최대 256자, 검색어는 최대 120자다. 동률은 UID로 안정 정렬한다.
- 역할은 student/teacher/admin/pending/other로 분류한다. role 키가 없고 이메일이 있으며 legacy admin 표시도 없는 계정만 pending이다. disabled는 독립 상태이고 비활성 대기는 승인 버튼을 제공하지 않는다.
- 전역 `counts`는 필터 전 전체 목록, `filteredTotal`은 조건 적용 후 전체 일치 수다. 현재 페이지에만 조건을 적용해 전역 검색·집계라고 표시하지 않는다. 페이지 크기는 10/20/50명이다.
- 전체 수집은 최대 10,000명·10 Auth 페이지·최소 메타데이터 4 MiB·8초로 제한한다. 중간 실패·상한 초과·중복 UID·순환 cursor는 전체 요청 실패로 처리하며 부분 목록이나 부분 집계를 반환하지 않는다.
- 서버 인스턴스별 캐시는 한 목록·60초이며 동시 조회는 진행 중 수집 하나를 공유한다. 매 검색마다 전체 재수집하지 않는다. 수집 timeout 후 늦은 결과가 새 캐시를 덮어쓰지 못한다.
- `snapshotId`는 UID 정렬과 허용 필드에서 만든 데이터 revision이며 권한 토큰이 아니다. 캐시 만료·인스턴스 변경 시 재수집한 revision이 같으면 페이지를 이어가고, 달라졌으면 409로 수동 새 조회를 안내한다. 반복 자동 재조회는 하지 않는다.
- Auth 전체 페이지 수집은 원자적 데이터베이스 snapshot이 아니다. `asOf`는 수집 완료 시각이고 UI는 “조회 목록 기준”으로 표시한다. 새로 조회하면 목록·집계를 갱신한다.

### 학급 정보와 보존

현재 페이지 사용자만 `users/{uid}/enrollments`의 classId/role/status를 읽고, member와 class의 제한된 필드를 교차 확인한다. 프로필 원문이나 privateRecords·공유·제출·피드백은 읽지 않는다. 사용자당 enrollment는 최대 50개, 동시 사용자 메타데이터 조회는 5개로 제한한다. 미배정과 문서 불일치를 구분하고 불일치는 “학급 배정 확인 필요”로 표시한다. 조회 실패를 미배정으로 바꾸지 않는다.

학급 정보는 페이지 조회 시 확인한 현재 활성 배정이다. Auth 집계의 revision과 별도 읽기이며 학급별 전역 필터·집계·정렬은 제공하지 않는다. inactive enrollment와 이전 동의·제출·피드백은 변경하지 않는다.

이번 기능은 Auth·Firestore 쓰기, Rules·인덱스·권한 claim 변경, 새 환경변수 없이 기존 서버 Firebase 설정을 사용한다. 운영 반영·실제 사용자 조회·계정 변경은 이번 작업에서 수행하지 않는다. 실제 실행 결과와 남은 제한은 `DEMO_HANDOFF_20261202.md`의 2-A 절을 따른다.

## 1. 범위와 개발 순서

이번 계획의 대상은 전체 계정 목록·검색, 기존 student/teacher 역할 변경·철회, 계정 활성·비활성, 학급 생성·수정, 교사·학생 배정·해제·학급 이동, 감사 이력이다. 기존 학생·교사 화면과 Vanilla JavaScript 구조를 유지한다. admin 역할 부여·변경, 계정 물리 삭제, 학급 물리 삭제, 활동·과제 관리, COSS UI, 맞춤형 학습지, 사진 AI, 새 RAG 기능은 범위에 넣지 않는다.

재개 순서는 다음과 같다.

1. 현재 P1 삭제 잠금 수정과 전체 회귀 결과를 확정한다.
2. 이 설계의 정책 결정 사항과 구현 범위를 검토한다.
3. 별도 구현 요청 후 가상 계정·로컬 Emulator에서 공통 권한·예약·감사 기반을 만든다.
4. 계정 조회, 역할·상태 관리, 학급·배정을 단계별로 구현·검증한다.
5. 전체 회귀와 빌드, 인계 기록을 완료한 뒤 운영 적용 여부를 별도로 판단한다.

이 문서 작성은 이후 구현·실제 OpenAI 호출·운영 Firebase 변경·Netlify 배포·Git Commit·Push를 시작할 승인이 아니다. 실제 학생 계정·기록은 사용하지 않는다.

## 2. 현재 구현과 재사용할 경계

| 현재 경로 | 확인한 동작 | 계획에 반영할 사항 |
| --- | --- | --- |
| `src/views/auth.js:14`, `src/admin.js:14` | 가입 대기 목록, 대상 선택, 최초 student/teacher 승인, 결과 재확인 | 기존 승인을 유지하고 새 계정 관리와 구분한다. |
| `server/user-approval-core.mjs:12` | 토큰 admin과 최신 Auth 계정 admin·disabled 상태 확인 | 모든 관리 요청과 실행 직전 재검사에 재사용한다. |
| `server/user-approval-core.mjs:40` | 대상 리뷰 해시, 다른 claims 보존, 예약, 쓰기 직전 재검사, readback, 부분 실패 상태 | 일반 작업 상태 기계로 확장한다. |
| `server/user-approval-firebase.mjs:4` | `roleApprovals/{sha256(uid)}`의 UID별 `create()` 예약 | 영구 최초 승인 이력을 유지한다. 반복 변경용 잠금으로 그대로 사용하지 않는다. |
| `src/firebase/auth.js:27` | 토큰 이벤트 합치기, epoch, 강제 갱신, 이전 응답 폐기 | 서버 접근차단 관찰·재로그인 흐름을 결합한다. |
| `src/main.js`의 `clearSessionData()` | 계정 전환 시 구독·초안·사진·대화·피드백·관리자 상태 정리 | 역할 철회·비활성·접근 확인 실패에도 적용한다. |
| `src/firebase/repository.js:78`, `:215` | 승인 학급 선택, inactive 학생의 이전 학급 접근, membership 철회 관찰 | mirror 원자성·이전 동의 철회·화면 초기화와 함께 유지한다. |
| `firestore.rules:78`, `:95` | 브라우저의 profile/class/member/enrollment 직접 쓰기 금지 | 새 관리자 UI도 서버 API만 사용한다. |
| `scripts/seed-emulator.mjs:15` | class/member/enrollment 가상 데이터 형태 | 새 가상 fixture에 version·접근 상태·경합 사례를 추가한다. |
| `scripts/provision-user.mjs:23` | 이전 배정 inactive, 새 배정, claims 보존, 세션 취소 | 보존 정책의 참고 자료다. Auth/Firestore 부분 실패를 해결한 일반 서버 구현으로 복사하지 않는다. |

현재 관리자 목록은 전체 사용자 디렉터리가 아니다. `listPendingUsers()`는 Auth 페이지를 읽은 뒤 승인 대기·검증 필요 사용자만 남긴다. 기존 역할 변경·회수·계정 비활성·class/membership 관리 API는 없다. 이 차이를 기능 고장으로 표시하지 않고 미구현 범위로 기록한다.

Admin SDK는 Firestore Rules를 우회하므로 브라우저 Rules가 서버의 권한 검사를 대신하지 않는다. 새 관리 서버는 허용한 메타데이터 경로만 접근한다. [Firebase Rules의 서버 SDK 적용 범위](https://firebase.google.com/docs/firestore/security/rules-conditions)

## 3. 구현 전 확정할 정책

| 항목 | 권고 기본값 | 구현 전 결정할 내용 |
| --- | --- | --- |
| 최초 승인 | 기존 `admin-users` 유지 | 새 공통 UID 잠금과 기존 승인 예약의 연결 방식 |
| 변경 가능한 역할 | 기존 student ↔ teacher, student/teacher → 역할 없음 | role 없음에서 재승인을 기존 승인과 새 작업 중 어느 경로로 처리할지 |
| admin·unknown·legacy 표시 계정 | 일반 관리 API로 변경 금지 | 운영자 전용 수동 복구 절차와 안내 범위 |
| 자기 계정 | 역할 변경·비활성·배정 변경 금지 | 별도 운영 복구 절차 |
| 계정 비활성 | 즉시 접근차단 우선, 원본·사본·이력 보존 | 비활성 중 기존 교사의 동의 사본 열람을 유지할지 여부 |
| 계정 재활성 | 새 로그인 필수, 과거 배정 자동 재활성 금지 | 계정 복구와 배정 복구를 별도 작업으로 유지할지 |
| teacher 배정 | 여러 담당 학급 허용 | 공동 담임 등 동시 담당 정책·표시 이름·번호 관리 주체 |
| student 이동 | 명시한 이전 학급만 inactive, 새 학급 active | 학생의 동시 active 학급을 하나로 제한할지 여부 |
| 이전 학급 동의 | 사본 보존, 학생의 이전 학급 철회 경로 유지, 새 학급 자동 공유 금지 | 이동 시 이전 교사 열람도 중단해야 하는지 |
| student 역할 전환·철회 | 기존 공유·active 제출의 선행 철회 필요 | 긴급 차단 시 남은 동의를 복구·철회하는 별도 절차 |
| 학급 수정 | 이름 등 운영 메타데이터만, 물리 삭제 제외 | archive를 이번 구현에 넣을지 여부 |
| 감사 이력 | 최소 변경 메타데이터, 서버 전용·추가 기록 | 보존 기간, 조회 담당자, 내보내기·삭제 정책 |
| 검색 | 전체 목록 페이지 이동 + UID/email 정확 검색부터 | 이름 접두어·role·disabled 글로벌 검색을 다음 단계로 포함할지 |

역할은 검증된 Auth Custom Claim `role`만 사용한다. URL, localStorage, `users/{uid}.role`, 디렉터리의 role 사본, membership만으로 역할을 승격하지 않는다. 새 접근 버전 claim을 도입하더라도 이는 토큰 신선도를 확인하는 조건이며 역할을 부여하는 근거가 아니다.

## 4. 사용자 목록과 검색

### 4.1 전체 목록·정확 조회

관리 서버가 `listUsers(pageSize, pageToken)`으로 전체 Auth 계정 페이지를 조회하고 허용한 메타데이터만 반환한다. 페이지 크기는 서버가 제한하고 cursor는 검증·상한을 둔다. 대상 상세는 정확한 UID 또는 정확한 이메일 중 하나로 조회한다. Firebase Admin의 목록 API는 페이지 기반이며 정확 이메일 조회 API를 제공한다. [Firebase Admin 사용자 관리](https://firebase.google.com/docs/auth/admin/manage-users)

반환 항목은 `uid`, 표시 이름, 이메일, 허용된 provider 이름, role의 안전한 분류, disabled, 계정 생성 시각, 대상 변경 검사용 review, 접근 마이그레이션 상태로 제한한다. 전체 customClaims, provider credential, 비밀번호 해시, 토큰·개인키, 학생 글·사진·감정·피드백·AI 대화는 반환하지 않는다.

1차 목록 API는 global role/status/name 필터를 받지 않는다. Auth 페이지 한 장만 거른 결과를 전체 검색으로 표시하지 않는다. 빈 페이지와 목록 종료를 구분하고 다음 cursor가 있으면 계속 이동할 수 있게 한다. 조회값을 로그·URL query·localStorage에 남기지 않는다.

### 4.2 글로벌 이름·역할·상태 검색을 추가하는 경우

이 기능이 요구되면 서버 전용 `adminDirectory/{uid}`에 계정 메타데이터 인덱스를 만들고 별도 단계로 검증한다. 권고 스키마는 `displayName`, 정규화 이름, 정규화 이메일, 검색용 role 분류, disabled, Auth 계정 생성 식별 해시, 동기화 시각·version이다. 한글은 NFC 정규화 후 접두어 검색을 기본으로 삼고 임의 부분문자열·외부 검색 서비스는 범위에서 제외한다. 디렉터리 값으로 실제 권한을 부여하지 않는다.

구현 단계는 다음과 같다.

1. query 종류를 `uidExact`, `emailExact`, `namePrefix`, 선택 role/status 조건으로 제한하고 입력 길이·정규화·빈 검색 정책을 고정한다.
2. 이름 정렬과 안정적인 UID 보조 정렬, 페이지 cursor, 복합 조건별 필요한 Firestore 인덱스를 설계한다. 정렬·필터 조합과 SDK 제약은 구현 전에 공식 문서로 확인한다.
3. 신뢰된 서버 도구가 명시적으로 허용된 계정 메타데이터만 backfill한다. backfill은 이번 문서 작업에서 실행하지 않는다.
4. 새 승인·role·disabled 변경의 완료 단계에서 디렉터리 상태를 갱신한다. 별도 서버 조정 작업이 Auth와 불일치를 찾아 `sync-required`로 표시한다. 기존 승인·CLI 경로도 동기화 대상 목록에 넣는다.
5. 검색 결과에는 동기화 기준을 표시하고, 대상 preview/apply 때 최신 Auth를 다시 읽는다. 검색 결과가 최신 계정 사실을 보장한다고 설명하지 않는다.
6. 한글 이름·동명이인·이메일 변경·복수 페이지·빈 일치·role/status 조합·동기화 실패·uid 재사용·권한 없는 디렉터리 접근을 Emulator에서 검증한다.

직접 Auth 전체 스캔을 매 검색마다 반복하거나 클라이언트에 전체 계정 목록을 무제한 내려주는 방식은 기본값으로 선택하지 않는다. 글로벌 검색의 추가 저장·조회·인덱스 비용과 운영 동기화는 구현 범위 검토에 포함한다.

## 5. 서버 API와 입력 계약

권고 구조는 기존 최초 승인 API를 보존하고 `admin-management` 진입점을 추가하는 것이다. 서버 코어·Firebase 어댑터·Netlify/Vercel 진입점과 브라우저 컨트롤러를 분리한다. 다음 파일명은 미래 구현 제안이며 현재 존재하거나 구현됐다는 뜻이 아니다.

- `server/admin-management-core.mjs`: 입력·대상 정책, preview, 예약, 작업 상태, 안전한 응답
- `server/admin-management-firebase.mjs`: 제한된 Auth·Firestore 메타데이터 접근과 readback
- `netlify/functions/admin-management.mjs`, `api/admin-management.mjs`: 공통 코어 호출
- `src/admin-management.js`, 관리자 view: 요청 취소·epoch·대상 확인·결과 재확인

모든 action은 같은 출처 POST, JSON Content-Type, 크기 상한, 허용 키만 받는다. `verifyIdToken(token,true)` 후 최신 Auth admin·disabled 상태를 확인하고, 변경 직전 다시 확인한다. 읽기 목록도 fresh-admin을 요구한다. 모델·임의 collection/path·역할 근거·서비스 계정 정보를 클라이언트에서 받지 않는다.

| action | 입력 개요 | 응답 개요 |
| --- | --- | --- |
| `users.list` | cursor, pageSize | users, nextCursor, 검색/동기화 기준 |
| `users.lookup` | uid 또는 정확 email 중 하나 | 최신 계정 요약, review |
| `users.search` | directory 단계 승인 후 namePrefix/role/disabled/cursor | 검색 요약, nextCursor, syncedAt |
| `users.preview` | uid, 현재 review, 역할 또는 disabled 변경안 | previewId, review, expiresAt, 영향 요약, 적용 가능 여부 |
| `users.apply` | previewId, review, confirmedUid, idempotencyKey | operationId, state, verified, 재로그인 필요 여부 |
| `classes.list/get` | cursor 또는 classId | 학급 메타데이터·version |
| `classes.preview` | 생성/수정 유형, name, 수정 시 classId·version | preview와 변경 영향 |
| `classes.apply` | previewId, review, idempotencyKey | classId, version, operation 상태 |
| `memberships.preview` | uid, classId, assign/remove/move, 이동 시 fromClassId, 현재 review | member/mirror의 현재 version과 변경 경로 |
| `memberships.apply` | previewId, review, confirmedUid, idempotencyKey | 원자 처리 결과, operation 상태 |
| `operations.get/verify` | operationId | 단계별 상태·확인된 결과·재검증 필요 여부 |
| `audit.list` | 기간, action, 최소 대상 식별자, cursor | 최소 감사 이벤트와 nextCursor |

preview는 서버가 발급하고 actor·target·변경안·현재 review·만료 시각에 결합한다. apply에서 대상 UID를 바꾸거나 preview 내용을 재정의할 수 없다. 목록을 새로 읽거나 역할·대상을 바꾸면 브라우저 확인 체크를 해제한다. preview 만료 시간의 권고값은 5분이며 최종 값은 구현 전에 확정한다.

idempotencyKey는 한 변경안에만 결합한다. 같은 키·같은 변경은 기존 operation 상태를 반환하고, 같은 키·다른 변경은 거부한다. 결과 불명은 성공으로 표시하지 않고 `operations.verify`를 안내한다. 안전 코드의 예는 `ADMIN_REQUIRED`, `TARGET_CHANGED`, `PREVIEW_EXPIRED`, `OPERATION_LOCKED`, `OUTCOME_UNKNOWN`, `APPLIED_AUDIT_PENDING`, `CONSENT_WITHDRAWAL_REQUIRED`다. 원문 SDK·업스트림 오류는 응답·로그에 포함하지 않는다.

## 6. 데이터 경로와 개인정보 경계

| 경로 | 역할·보존 |
| --- | --- |
| `classes/{cid}` | 이름·version·시각 등 학급 메타데이터. ID 서버 발급, 물리 삭제 제외 |
| `classes/{cid}/members/{uid}` | 서버가 관리하는 학급 role·status·표시 이름·번호·version |
| `users/{uid}/enrollments/{cid}` | 같은 트랜잭션에서 관리하는 mirror. 이전 학생 문서는 inactive로 보존 |
| `roleApprovals/{uidHash}` | 기존 최초 승인 예약·이력 보존 |
| `adminOperations/{operationId}` | 변경안 해시·단계·readback·부분 실패·확인된 시각 |
| `adminLocks/{resourceKey}` | UID/class 리소스와 현재 operation 연결, version·상태 |
| `adminAudit/{eventId}` | 추가 기록 방식의 최소 변경 메타데이터 |
| `adminDirectory/{uid}` | 선택 단계의 서버 전용 검색 인덱스. 권한 근거 아님 |
| `accountAccess/{uid}` | 서버 관리 접근차단·토큰 신선도 정보. 역할 부여 근거 아님 |

operations/locks/audit/directory는 모든 브라우저의 직접 읽기·쓰기를 기본 거부하고 API만 이용한다. `accountAccess`는 본인 세션 차단을 관찰하는 최소 필드에 한해서만 본인 get을 별도 허용할 수 있다. 문서에 이메일·actor·원문 사유 등 불필요한 항목을 넣지 않는다. 이 예외가 다른 사용자의 접근 상태 조회로 확대되지 않도록 검증한다.

감사 이벤트는 operation/action, actor·target의 제한된 식별자, 변경 필드명, 이전·다음 role/disabled/status/version, 결과 코드·서버 시각만 기록한다. 이메일·표시 이름을 운영 로그나 감사 이력에 복제하지 않는다. 재식별이 필요한 관리자 조회는 인증된 API에서 최신 Auth와 대조한다. 구체적 식별자 해시 방식·감사 보존 기간은 구현 전에 확정한다.

학생 `privateRecords` 원본을 관리자 목록·상세·영향 계산에서 읽지 않는다. 공유·제출·피드백의 본문·색·감정·사진·제목도 관리자 응답이나 감사에 넣지 않는다. 선행 동의 철회 검사는 authorUid·recordId·active·학급 경로 같은 최소 메타데이터만 조회하는 방식으로 설계한다. SDK의 필드 선택 조회와 트랜잭션 지원은 구현 전에 확인하며, 불가하면 전용 동의 메타데이터 인덱스를 설계한다. 본문 전체를 읽는 것으로 대체하지 않는다.

## 7. 예약·부분 실패·readback

Auth 쓰기와 Firestore 쓰기는 하나의 원자 트랜잭션으로 묶는다고 가정하지 않는다. 최초 승인에서 사용한 리뷰 해시·예약·readback 정책을 다음과 같이 일반화한다.

1. preview에서 최신 actor·target Auth, 계정 생성 식별 해시, claims 해시, disabled, 관련 member/mirror/class version을 읽고 변경 영향을 계산한다.
2. apply에서 만료·대상·리뷰·actor를 다시 검사한다. UID와 관련 class 잠금을 정해진 순서로 예약하고 idempotency를 기록한다.
3. 역할·disabled 변경은 접근 게이트를 먼저 pending/blocked로 바꿔 불완전한 변경 동안 기존 접근을 차단한다.
4. 필요한 기존 배정을 inactive로 변경한다. Auth와 membership 변경 범위가 확정되지 않았거나 선행 동의 철회가 필요하면 Auth 쓰기 전 중단한다.
5. 최신 claims를 재조회하고 다른 claims를 보존한 변경을 Auth에 적용한다. 역할 철회는 role 키 제거이며 임의 문자열 역할을 만들지 않는다.
6. refresh token 취소를 수행하고 Auth readback으로 UID·계정 생성 식별·role·disabled·최종 claims 해시를 확인한다.
7. Firestore 상태와 member/mirror, 잠금 소유권·version, 디렉터리 동기화 필요 상태, 감사 상태를 확인한다.
8. 완료 조건을 모두 충족한 경우에만 접근 게이트와 operation을 최종 상태로 전환한다. disabled 계정은 blocked를 유지한다. 활성 계정도 새 로그인·새 토큰 신선도 조건을 충족해야 접근한다.

권고 상태는 `previewed → reserved → access-blocked → membership-updated → auth-written → sessions-revoked → readback-verified → audit-verified → completed`다. 모든 작업이 모든 단계를 쓰는 것은 아니며 작업별 필수 단계 표를 구현 전에 확정한다.

타임아웃이나 네트워크 오류는 쓰기 미실행의 증거가 아니다. `needs-verification`으로 남기고 실제 Auth/Firestore readback을 수행한다. Auth 변경은 확인됐지만 감사 저장이 실패하면 `applied-audit-pending`으로 표시하고 중복 변경을 금지한다. 이전 claims로 무조건 롤백하거나 apply를 무조건 반복하지 않는다. 결과가 불명확한 동안 접근 게이트·예약을 보존한다.

`operations.verify`는 바꾸려던 결과와 실제 상태를 비교하고 확인된 단계만 복구한다. 유효기간이 지났다는 이유만으로 불명 작업의 잠금을 다른 변경에 넘기지 않는다. 같은 UID가 삭제 후 재생성된 경우 계정 생성 식별 해시가 달라지므로 중단한다. 이미 시작된 최초 승인과 새 변경의 동시 실행을 막기 위해 기존 승인도 공통 UID 잠금에 참여해야 한다.

Custom Claims 설정은 기존 claims를 대체하므로 서버가 최신 값을 다시 읽고 다른 claims를 명시적으로 보존해야 한다. 새 claim은 다음 토큰 발급·강제 갱신 시 전파된다는 점과 서버 readback 성공·브라우저 새 토큰 확인을 구분한다. [Firebase Custom Claims](https://firebase.google.com/docs/auth/admin/custom-claims)

## 8. 역할 철회·비활성·토큰 신선도

### 8.1 현재 경계와 새 접근 게이트

현재 Rules의 `role()`은 토큰 role만 확인하고 Auth 최신 role·disabled·세션 취소 상태를 직접 조회하지 않는다(`firestore.rules:4–10`). Auth 관리 API의 변경과 이미 발급된 토큰의 Firestore 접근 종료를 같은 사건으로 취급하지 않는다. `verifyIdToken(token,true)`를 사용하는 서버 경로와 클라이언트 Rules 경로를 각각 검증한다.

권고 게이트 초안은 `accountAccess/{uid}`의 `schemaVersion`, `state:'active'|'pending'|'blocked'`, `accessVersion`, 필요 시 `minAuthTime`, `updatedAt`이다. role은 넣지 않는다. token의 별도 `accessVersion`과 서버 문서 version 일치를 추가로 검사한다. 문서·필드·claim이 없거나 타입이 맞지 않으면 enforcement 단계에서는 거부한다. accessVersion만 맞는 학생이 교사·관리자 권한을 얻는 일은 없어야 한다.

세션 취소 시각과 token의 `auth_time` 비교를 도입할 경우 초 단위 경계·비교 연산·같은 초 재로그인·강제 갱신만으로는 auth_time이 바뀌지 않는 상황을 확인해야 한다. Firebase 공식 세션 문서의 Rules 예제는 Realtime Database 예제이므로 Firestore 규칙으로 그대로 검증됐다고 보고하지 않는다. 이 문서의 Firestore 게이트는 구현·Emulator 검증이 필요한 설계다. [Firebase 세션 관리와 취소 확인](https://firebase.google.com/docs/auth/admin/manage-sessions)

### 8.2 게이트가 없는 기존 계정의 rollout

fail-closed 규칙을 먼저 배포해 기존 계정을 모두 차단하거나, 문서가 없으면 무조건 허용하는 규칙으로 결과 불명 작업을 통과시키지 않는다. 권고 전환 순서는 다음과 같다.

1. 로컬 가상 계정으로 신규 문서·claim·서버 검증·클라이언트 관찰·Rules를 한 세트로 검증한다.
2. 운영 전환 계획에서 허용 계정의 최소 게이트·claim 준비, 미승인 계정의 로그인 안내, 서버/Rules/브라우저 배포 순서와 되돌림 조건을 작성한다. 실제 작업은 별도 승인 후 수행한다.
3. 서버 공통 검증을 준비하되 과거 토큰이 통과하는 과도기와 실제 enforcement 완료를 구분한다. 과도기에 역할 변경·비활성 관리 기능을 먼저 열지 않는다.
4. 대상 계정의 gate·accessVersion·새 로그인 준비와 각 경로 호환성을 readback한다. 누락 계정은 자동 승격하지 않고 migration-required로 분류한다.
5. 승인된 전환 때 서버와 Rules enforcement를 활성화한다. 이후 missing gate/claim/version 불일치는 거부한다. role/계정/학급을 되돌리는 자동 복구를 만들지 않는다.

규칙의 get/exists 추가는 읽기 비용과 요청별 문서 접근 한도를 바꾼다. 본인 개인 기록 쿼리, 교사 공유·제출 쿼리, 피드백, batch, class 전환의 기존 허용/거부를 실제 Emulator에서 모두 검사한다. 단일 쿼리·batch 내 중복 참조와 캐시를 근거 없이 가정하지 않는다. [Rules 조건·문서 접근과 한도](https://firebase.google.com/docs/firestore/security/rules-conditions)

### 8.3 서버 우회 경로와 record-delete 경합

모든 Admin SDK 우회 경로가 같은 게이트와 현재 계정 상태를 확인해야 한다. 적용 대상 목록에는 관리자 관리·최초 승인·연구 관리뿐 아니라 `record-delete`, chat, research-search, student-start 호환 경로를 넣고 각 경로의 권한 목적에 맞게 검증한다. 서버 검증을 공통화해도 학생 데이터를 관리자 API에 노출하지 않는다.

특히 `server/record-delete.mjs:29–34`는 요청 시작의 student 토큰 검사 후 Admin SDK 트랜잭션에서 원본을 삭제한다(`:45–60`). `verifyIdToken(token,true)`가 성공한 직후 role 변경·disable이 시작되면 진행 중 트랜잭션과 경합할 수 있다. 단순히 getUser를 한 번 더 호출하는 것으로 Auth/Firestore 경합이 모두 사라졌다고 주장하지 않는다.

삭제 트랜잭션이 같은 UID 게이트·operation fence를 읽도록 설계해 관리자 접근차단 트랜잭션과 충돌하게 한다. 삭제가 먼저 커밋되거나 차단이 먼저 커밋되는 순서를 정하고, 차단 후 재시도되는 삭제는 거부한다. 토큰 검증 후 지연·트랜잭션 read 후 지연·동시 role 변경·disable·재활성의 순서를 Emulator에서 제어해 검사한다. 학생의 전용 삭제 권한을 관리자에게 위임하는 API는 만들지 않는다.

이미 시작된 외부 AI 요청을 토큰 취소가 원격에서 취소한다고 가정하지 않는다. 새 요청 차단, 가능한 로컬 취소, 늦은 응답 폐기를 분리한다. 이 회귀 검증은 모의 공급자만 사용한다.

## 9. 학급·membership·enrollment

학급 생성·수정은 name 등 제한된 메타데이터와 version만 관리한다. 수정을 요청할 때 expectedVersion을 받고 서버 트랜잭션으로 충돌을 거부한다. class 문서·member·enrollment에 클라이언트 직접 쓰기를 허용하지 않는다. 서버 시각·createdAt 보존·허용 필드·ID 검증을 적용한다.

assign/remove/move는 class와 최신 Auth role, 현재 member/mirror, 자기·admin 보호, expectedVersion을 검증한다. member와 enrollment mirror는 같은 Firestore 트랜잭션에서 변경한다. 양쪽 status·role이 불일치하면 성공으로 반환하지 않고 조정 필요 상태로 표시한다.

- 학생 배정 해제: 이전 member와 enrollment를 inactive로 남긴다. 개인 기록과 동의 사본은 삭제하지 않는다.
- 학생 학급 이동: 명시한 fromClass만 inactive로 바꾸고 대상 class의 양쪽 문서를 active로 만든다. 기존 학급 전체를 묵시적으로 정리하지 않는다. 새 학급에 공유·제출·피드백을 복사하지 않는다.
- 교사 배정: 다른 담당 학급을 유지한다. 해제한 학급의 membership와 mirror만 inactive로 바꾸고 열린 상세·피드백 대상을 즉시 숨긴다.
- 이름 변경: 현재 repository는 class 문서 이름을 우선 사용하지만 enrollment에 className 사본도 있다(`repository.js:89`). authoritative 이름과 mirror 갱신·오류 복구 정책을 확정한다.
- 대규모 구성원 변경: 한 트랜잭션 크기로 처리 가능하다고 가정하지 않는다. 1차는 단일 사용자·명시한 학급 범위로 제한하고 초과는 계획 단계에서 거부한다. 일괄 배정은 별도 작업이다.

class archive를 포함한다면 현재 Rules가 class.status를 검사하지 않는 점을 함께 해결해야 한다. class 문서에 archived만 쓴다고 기존 교사 접근이 끝나는 것은 아니다. archive 범위를 확정하기 전 UI/API에 작동하는 기능으로 추가하지 않는다.

## 10. 기존 동의와 역할 전환의 충돌

현재 Rules에서 교사의 공유·제출 읽기는 교사 본인의 활성 membership와 사본 상태를 확인한다(`firestore.rules:102`, `:112`). 저자 학생의 이전 membership가 inactive가 됐다는 이유만으로 기존 동의 사본을 숨기지는 않는다. 따라서 학급 이동·배정 해제를 동의 철회와 같은 의미로 표시하지 않는다.

권고 기본값은 이전 동의 이력 보존, inactive 학생 enrollment 보존, 학생의 이전 학급 철회 가능, 이전 학급 새 공유·제출 재활성화 금지다. 새 학급으로 동의를 자동 전송하지 않는다. 이동 시 이전 교사 열람까지 즉시 중단해야 한다면 별도 접근 정책·사본 메타데이터·쿼리·Rules 개편을 먼저 설계하고 승인한다.

student 역할을 teacher 또는 role 없음으로 바꾸면 본인의 기존 학생 철회 UI와 Rules 접근이 사라질 수 있다. 기본 정책은 활성 공유·제출의 학생 선행 철회를 preview의 필수 조건으로 삼는 것이다. 긴급 disable은 즉시 차단을 우선하고 이력을 보존하되, 남은 동의를 확인·복구·철회하는 별도 승인 절차를 마련한다. 관리자가 학생 원본이나 제출 최초 내용을 고치거나 삭제하는 방식으로 해결하지 않는다.

inactive 제출 사본과 피드백 이력은 유지하고 최초 내용·생성 시각을 덮어쓰지 않는다. 권한 복원·배정 복원이 곧 공유·제출 재활성화가 되지 않게 분리한다.

## 11. 브라우저 상태와 기존 UI 유지

기존 관리자 디자인 안에서 사용자 목록·대상 상세·변경 확인·진행 결과를 추가한다. 내부 operation 단계나 기술 경로를 사용자 선택 화면에 나열하지 않고, 대상·변경 결과·재로그인·재확인 필요 여부만 전달한다. 감사 상세는 허용된 관리자에게 최소 정보만 표시한다.

새 컨트롤러는 기존 `src/admin.js`의 AbortController·version과 대상 변경 시 확인 초기화를 재사용한다. 같은 UID·role 토큰 갱신에서 작업 중 DOM이 교체돼도 잠금 상태를 새 DOM에 적용한다. 로그아웃·계정 변경·역할 변경·접근 실패에서는 진행 요청을 폐기하고 늦은 응답을 버린다.

`onIdTokenChanged`만으로 원격 role 철회가 즉시 브라우저에 전파된다고 가정하지 않는다. 본인 gate의 최소 상태 관찰과 탭 복귀 시 서버 재확인을 결합한다. 차단·확인 불가·401/403에서 이전 관리자 목록, 학생 원본, 교사 상세·피드백 대상을 남기지 않는다. 구독 중지·session epoch 증가·초안·사진·AI 상태·선택 상세 정리는 `clearSessionData()` 기반으로 수행한다.

오프라인 또는 서버 미확인 상태에서는 교사 기록을 숨기는 기존 정책을 유지한다. 역할 변경 이후 예전 캐시가 다시 나타나지 않는지 확인한다. 이미 사람이 확인·복사한 정보를 원격에서 회수할 수 있다고 안내하지 않는다.

키보드 포커스·Dialog·busy 안내와 360/768/1440px를 확인한다. 권한을 클라이언트 표시만으로 제한하지 않고 직접 HTTP 요청·Rules 요청도 거부하는지 검증한다.

## 12. 검증 계획과 완료 조건

| 단계 | 핵심 검증 | 완료 조건 |
| --- | --- | --- |
| 정책·기반 | 역할 전환 표, self/admin/legacy 보호, preview 변조·만료, idempotency, 공통 예약 | 허용·거부·부분 실패 상태가 문서와 테스트에서 일치 |
| 계정 조회 | 전체 페이지, 빈 페이지, 정확 UID/email, 최소 반환, 권한 거부 | 대기 목록과 전체 목록을 혼동하지 않음 |
| 선택 글로벌 검색 | 한글·동명이인·role/status·정렬·cursor·동기화 실패 | 페이지 내 필터를 전체 검색으로 표시하지 않음 |
| role·disabled | 최신 admin, 대상 변경, 다른 claims 보존, 자기/admin 금지, 재활성 | Auth readback·새 토큰·UI 확인을 분리 |
| 접근 게이트 | missing/타입/version 불일치, 옛 token, 취소·disable, 초 경계 | Rules·API 둘 다 거부하고 열린 화면 정리 |
| UID 경합 | 최초 승인과 역할 변경, role/disable과 record-delete, timeout 뒤 verify | 중복 쓰기·차단 후 삭제·불명 결과 성공 표시 없음 |
| 학급·배정 | class version, 양쪽 mirror, teacher 복수 학급, inactive 학생 철회 | 원자성·동의 보존·새 공유 금지 유지 |
| 개인정보 | 응답·감사·로그·번들·trace 점검 | 원본·사진·대화·토큰·비밀·전체 claims 유출 없음 |
| UI | keyboard, 360/768/1440, 재렌더 잠금, logout/late response/offline | 기존 학생·교사 흐름과 디자인 유지 |
| 전체 회귀 | 단위, UI, Rules, Auth/Firestore+Chrome, 최종 build | 실제 실행 결과·미검증·실패를 구분해 인계 |

부분 실패는 Auth 쓰기 전·후, 세션 취소 전·후, member/mirror commit 전·후, 감사 저장 전·후, 게이트 완료 전·후에 주입한다. 신규 관리자 API에서 학생 privateRecords·공유/제출/피드백 본문을 읽지 않는지 의존성 호출 경로로 검사한다. Emulator의 허용과 거부를 모두 확인하고 mock만으로 Rules 통과라고 보고하지 않는다.

전체 회귀는 기존 테스트 서버 잠금 충돌을 피하도록 순차 실행한다. 예상 순서는 `npm test` → `npm run test:e2e` → `npm run test:firebase` → `npm run build`다. `test:firebase`에 Rules 실행이 포함돼 있으면 같은 결과를 중복 합산하지 않는다. 별도 `test:rules` 실행 여부는 그 시점 package 스크립트와 Rules 변경 범위에 맞춰 판단한다. 가상 loopback Emulator만 사용하고 Auth trace에 비밀번호·provider credential을 저장하지 않는다.

이 계획의 완료는 문서 작성까지다. 기능 완료 판정에는 이후 구현, 의미 있는 경합·권한·부분 실패 테스트, 전체 회귀와 실제 최종 빌드가 필요하다. 운영 role 변경·계정 비활성·Rules/인덱스 배포·디렉터리 backfill·Netlify 배포는 별도 승인된 작업으로 남긴다.

## 13. 확인한 공식 제약과 구현 전 추가 검증

설계 작성 중 공식 문서에서 다음 제약을 확인했다. 전체 Auth 목록은 한 번에 최대 1,000명과 다음 pageToken을 반환하므로, 이 앱은 기본 50명·상한 100명 페이지를 권고한다. 전체 사용자 record를 직렬화하지 않고 허용 필드만 고른다. [사용자 관리](https://firebase.google.com/docs/auth/admin/manage-users)

Custom Claims는 전체 대체 방식이며 1,000 bytes 상한을 가진다. 접근 버전 claim을 추가할 때도 다른 claims 보존과 전체 크기 검사를 수행한다. [Custom Claims](https://firebase.google.com/docs/auth/admin/custom-claims)

Rules의 get/exists 접근 한도는 단일 문서·쿼리 요청 10회이며, 다중 읽기·트랜잭션·batch는 전체 20회와 각 작업의 10회 한도를 함께 고려한다. 게이트 추가 뒤 실제 쿼리와 batch의 통과 여부는 별도 Emulator 검증 대상이다. [Rules 조건과 문서 접근 한도](https://firebase.google.com/docs/firestore/security/rules-conditions)

아래 항목은 구현 환경의 SDK·IAM·새 쿼리에 맞춰 다시 확인한다.

- Auth 사용자 목록 페이지 상한·cursor와 정확 email/UID 조회, 필요한 IAM 범위: [사용자 관리](https://firebase.google.com/docs/auth/admin/manage-users)
- claims 전체 대체·용량 제한·기존 claims 보존·새 ID 토큰 전파: [Custom Claims](https://firebase.google.com/docs/auth/admin/custom-claims)
- refresh token 취소, checkRevoked, disabled, auth_time·취소 시각 비교와 재로그인: [세션 관리](https://firebase.google.com/docs/auth/admin/manage-sessions)
- 서버 SDK의 Rules 우회, get/exists 문서 접근 한도·요금, batch·query 적용: [Rules 조건](https://firebase.google.com/docs/firestore/security/rules-conditions)

필드 선택 query의 Admin SDK 트랜잭션 지원, Firestore 정렬·복합 인덱스·transaction 제한, 보안 게이트를 추가한 기존 쿼리의 허용 동작은 이 네 문서만으로 모두 확인됐다고 간주하지 않는다. 구현 단계에서 해당 공식 SDK 문서를 확인하고 Emulator로 검증한다.
