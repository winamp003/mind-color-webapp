# 개발 작업 보존과 복구

규칙은 프로젝트 루트 `AGENTS.md`의 최신 영구 지침을 따른다. 실제 파일 저장과 백업은 작업 경계에서 실행한다. OS 자동 저장 서비스나 15분 백그라운드 작업을 설치하지 않는다.

## 실행

```powershell
node scripts/backup-workspace.mjs --stage admin-2a --status before
node scripts/backup-workspace.mjs --stage admin-2a --status in-progress
node scripts/backup-workspace.mjs --stage admin-2a --status failed
node scripts/backup-workspace.mjs --stage admin-2a --status completed
node scripts/backup-workspace.mjs --verify C:/Dev/mind-color-backups/<백업폴더>
```

기본 위치는 `C:/Dev/mind-color-backups/`이고 단계·상태·KST 날짜/시각·밀리초·고유 접미사로 새 폴더를 만든다. 기존 백업을 덮어쓰거나 삭제하지 않는다. 완료 출력은 `verified:true`여야 한다. 실제 소스 개수 `files`와 매니페스트/체크섬 2개 `metadataFiles`를 구분한다.

## 보존 범위와 검증

- Git의 추적 파일과 무시되지 않은 신규 파일 중 허용된 소스·테스트·문서·설정만 수집한다. 수정·신규·삭제 상태는 매니페스트에 기록한다.
- `.env*`는 예시까지 제외한다. 인증·서비스 계정·키·토큰, 실제 학생 자료, CSV/PDF/사진/업로드, 원문 로그, Emulator/테스트 데이터, 의존성과 빌드 산출물은 제외한다. 새 파일을 전부 복사하는 방식은 사용하지 않는다.
- 소스에 실학생 자료를 넣지 않는다. 문서의 Firebase 계정 식별자와 비합성/마스킹 이메일은 사본에서 가린다. 기존 원본은 그대로 보존한다. 현재 과거 식별자 문서 3개의 사본은 원본과 다르며 두 해시와 비식별화 개수로 구분한다.
- 예약된 가상 도메인과 확인한 기존 합성 서비스 계정·잘못된 URL 검증 fixture만 허용한다. 테스트 폴더 전체를 비밀 검사 예외로 두지 않는다. 의심되는 키·토큰은 복사 전에 차단하고 값은 출력하지 않는다.
- 파일·부모의 symlink/junction, 경로 탈출, Windows ADS/예약명, 대소문자 충돌, 복사 중 원본 변경은 거부한다. 복사한 파일의 SHA-256과 크기를 다시 검사한다.
- `BACKUP_MANIFEST.json`은 단계·시각·Git HEAD·변경 파일·제외/개인정보 정책·원본/사본 해시·테스트 요약을 기록한다. `BACKUP_MANIFEST.sha256`은 매니페스트 checksum이다. 재검증은 예상하지 않은 추가 파일도 검사한다.
- 실패한 부분 백업을 자동 삭제하지 않는다. 최종 manifest/checksum과 검증 성공이 없는 폴더를 완료본으로 사용하지 않는다. 해시 검증은 무결성 검사이며 디지털 서명은 아니다.

## 진행 기록과 테스트

`docs/WORK_STATUS.json`에는 단계, 완료·진행·미완료, 마지막 안전한 오류/원인, 다음 작업과 테스트 결과 위치를 기록한다. `testEvidence`에는 `test-results/.../summary.json` 경로만 사용한다. 백업은 원문 로그를 복사하지 않고 허용된 실행 결과·기존 테스트 입력 파일의 해시 일치 여부만 추출한다.

실패/진행 백업은 과거 테스트 소스와 달라도 가능하며 `sourceMatches:false`로 남긴다. 이것을 최신 코드 통과로 해석하지 않는다. 새 백업 도구의 검증은 기존 2-A 322개 회귀와 별도로 기록한다.

순서는 시작 전 확인·백업 → 즉시 파일 저장 → 기능 완료/긴 테스트 전/약 15분 경계의 중간 저장·백업 → 안전한 실패 보존 → 최종 인계 저장 → 최종 백업 → 독립 재검증 → 종료다. 완료 백업 뒤 문서가 바뀌면 새 완료 백업을 만든다.

## 복구

현재 작업본과 Git 상태, `docs/DEMO_HANDOFF_20261202.md`, `docs/WORK_STATUS.json`, 최근 `BACKUP_MANIFEST.json`과 checksum을 먼저 읽는다. 마지막 테스트 결과와 원본 해시를 대조하고 미완료 부분부터 재개한다. 백업을 현재 소스 위에 자동으로 복원하거나 Git reset/restore/clean/강제 pull을 실행하지 않는다.

현재 개발 단계와 마지막 실행 결과는 `docs/WORK_STATUS.json`을 따른다. 다음 단계는 사용자 요청에 맞춰 진행한다. 이 도구의 작업 범위는 로컬 파일 읽기, 백업 사본 생성 및 해시 검증이다.
