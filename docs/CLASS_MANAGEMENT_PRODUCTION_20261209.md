# 학급 관리 운영 활성화 · 2026-12-09

운영 주소: https://mindcolorwebapp.netlify.app/#/admin

관리자 로그인 후 **사용자·학급 관리 → 학급과 구성원 관리**에서 새 학급 생성과 학생·교사 배정을 실제 확인했다. 새 가상 학급에 가상 학생1명·교사1명만 배정했으며 실제 계정의 역할이나 배정은 변경하지 않았다. 실제 계정 배정은 사용자가 지정하는 대상만 별도로 처리한다.

## 원인과 수정

운영 Production 환경에서 화면용 VITE_CLASS_MANAGEMENT_ENABLED와 서버용 CLASS_MANAGEMENT_ENABLED가 모두 미등록이었다. 두 값을 true로 등록하고 Builds/Functions 범위를 재조회했다. 일반 계정 관리 기능의 활성화 설정과 기존 비밀키는 변경하지 않았다.

실제 생성 미리보기 다음 단계에서 학급 확인 대화상자가 열리지 않았다. src/main.js의 대화상자 동기화가 accountManagementAvailable() 조건에 종속된 것이 원인이었다. 관리자·접근 차단 조건은 유지하고 각 기능의 활성화 조건을 독립 적용하는 두 줄만 수정했다. 실제 렌더링 블록의16가지 관리자/접근차단/기능설정 조합과 취소 콜백을 회귀 검사한다.

학급별 변경 이력용 복합 인덱스가 누락됐다. 기존 로컬 서비스 계정의 생성 권한403과 Firebase CLI 계정 부재를 확인한 뒤, 로그인된 기존 소유자의 Firebase Console로 classOperations(classId ASC, createdAt DESC)를 생성했다. 서버 재조회에서 __name__ DESC를 포함한 READY 상태를 확인했으며 로컬 firestore.indexes.json의 정의와 일치한다. IAM·관리자 키·Firestore Rules를 변경하지 않았다.

## 서버 권한과 실제 검증

서버는 verifyIdToken(token,true), 계정 접근 제한, 최신 Auth 계정의 활성 admin Custom Claim을 확인한다. 동일 출처 POST, 사유/미리보기/검토 해시/요청 ID, 변경 직전 재검사 및 Admin SDK 원자 트랜잭션을 유지한다. 교사·학생 배정은 membership과 enrollment를 함께 쓰며 교사 변경 시 consentEpoch가 증가한다.

- 기존 소유자 관리자 Chrome에서 학급 화면 표시 → 생성 미리보기 → 확인 대화상자 → 생성 → 가상 학생 배정 → 가상 교사 배정까지 실행했다.
- 검증 학급: **운영 기능 검증용 가상 학급**, 2026년·grade10·검증-1209반. grade10은 기존 고교 검증 약속이며 UI에는10학년으로 표시된다. 학년 표시 체계는 변경하지 않았다.
- 구성원2명, 각각 활성 student/teacher, enrollment 사본 일치, Auth 역할 유지, version3·consentEpoch1을 서버에서 읽기 확인했다. 생성1건과 배정2건의 완료 이력이 실제 관리자 화면에 표시됐다.
- 두 가상 계정의 운영 이메일 로그인과 배정 학급 선택 표시가 정상이다. 학생·교사 화면에는 학급 관리가 없으며 각각 관리자 API403/ADMIN_REQUIRED, 비로그인401/AUTH_REQUIRED를 확인했다.
- 학생·교사 화면360/768/1440px에서 가로 넘침과 페이지 스크립트 오류0건이다. 관리자 확인창은 기존 데스크톱 창에서 실제 확인했다. 관리자 세 화면 폭 재검증과 기존 전체765건은 반복하지 않았다.

## 테스트·배포

관련 단위/클라이언트/라우팅29건 모두 통과. npm run build 성공. 기존500kB 초과 번들 경고는 남아 있다.

수정 커밋: 7efa0a1dd642f1bf3243e70772b191f49b4b4ae2. Netlify Production 배포: 6b1901104f4cee44f4fbd98d, ready/Published. 운영 URL을 유지했다. 실제 브라우저 검증은 이 배포 후 수행했다. 추가 OpenAI 호출0회, 기존 감정·학습RAG 변경0건이다.

안전한 증거: test-results/class-management-production-20261209/summary.json, readback.json, role-browser.json, deployment-final.json. 키·토큰·암호·실제 사용자 명단은 인계 문서에 포함하지 않았다. 가상 계정 인증정보는 Git/백업 제외 로컬 파일에만 있다.

최종 백업은 문서 저장과 인계 커밋 후1회 생성하며, C:/Dev/mind-color-backups/mind-color-class-management-production-completed-* 중 최신 폴더를 사용한다. 복사본 전체·현재 원본·manifest SHA-256을 독립 검증하고 결과를 같은 검증 폴더의 independent-backup.json에 저장한다.
