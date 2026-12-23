# 7단계 학생 화면: 마음 달력과 마음 돌아보기 (2026-12-19, 로컬)

요구사항: [ROADMAP_7_10_20261219.md](ROADMAP_7_10_20261219.md) "7단계 → 1. 학생 개인 화면".
병렬 작업 중 학생 담당 에이전트가 만든 부분입니다. 운영 배포, 커밋, Emulator·브라우저·빌드 실행은 하지 않았습니다(코디네이터가 실행). 실제 학생 정보는 쓰지 않았고 가상 데이터만 썼습니다.

## 1. 만든 것

### 1.1 새 화면 `#/student/history` "마음 달력"

- 들어가는 길: "나의 기록" 위의 보기 전환(`기록 목록` | `마음 달력`)과 학생 홈 "이번 주 나의 마음색" 아래 링크 "마음 달력에서 돌아보기". 하단 탭·위 메뉴에 새 항목을 만들지 않았고, 이 화면에서는 기존 "나의 기록" 메뉴가 켜진 상태로 보입니다.
- 보기 단위 `하루 | 한 주 | 한 달`(같은 기록을 다르게 묶어 보여 줌, 처음은 한 달). 이전·다음·오늘 버튼. 오늘보다 뒤 기간으로는 가지 않습니다(`aria-disabled`).
- 월별 마음색 달력: 월요일부터 시작하는 7칸 격자. 날마다 학생이 직접 고른 색만 작은 점으로 최대 3개, 더 있으면 `+n`. 색 없이 감정·글만 남긴 날은 테두리만 있는 점. 기록이 없는 날은 배경 없이 조용하게 두고 "빠짐" 표시를 하지 않습니다. 아직 오지 않은 날은 버튼이 아닌 흐린 숫자입니다.
- 날짜를 누르면(또는 키보드 Enter·Space) 아래 "그날 기록"에 그날 남긴 기록이 최신순(`compareRecordsNewestFirst`)으로 나옵니다. 각 줄은 기존 기록 상세 `#/student/record/{id}`로 가는 링크이므로 수정·삭제·공유 설정은 기존 화면 그대로 씁니다.
- 달력에서 연 기록의 "뒤로"(2026-12-20 사용자 승인): 그날 기록·마음 정리의 링크(`data-history-record`)로 연 기록 상세는 위 링크가 "마음 달력"(`#/student/history`)이 되고, 돌아가면 보던 기간(하루·한 주·한 달, 같은 날짜 범위)과 고른 날이 그대로입니다. 보기 상태는 컨트롤러 메모리에 있어 주소에 넣지 않았습니다. 기록 목록에서 연 기록은 전처럼 "나의 기록"으로 돌아갑니다. 달력 출처는 그 기록의 상세·공유·제출 관리 화면과 달력에 있는 동안만 기억하고, 다른 화면으로 가면 잊습니다(`visit`). 새 세션(로그아웃·계정·학급 변경)으로는 넘어가지 않습니다. 새로고침하면 잊으므로 그때는 "나의 기록"으로 돌아갑니다.
- 내가 표현한 마음: 선택한 기간의 감정 카드·직접 쓴 감정 횟수("편안해요 3번")와 고른 색 횟수. 많이 나온 순서로 늘어놓을 뿐 점수·순위·좋고 나쁨 표현은 없습니다. 안내: "내가 직접 고른 감정과 색만 세어요. 많고 적음에 좋고 나쁨은 없어요."
- 나란히 보기: 이번 기간과 바로 전 기간(어제와 오늘, 지난주와 이번 주, 지난달과 이번 달)의 기록 수·색·감정을 두 칸에 나란히. 두 기간 모두에 나온 감정만 따로 적습니다. 안내: "그때와 지금의 표현을 나란히 놓아 볼 뿐, 변화를 평가하지 않아요." "늘었다·줄었다·좋아졌다" 같은 말은 쓰지 않습니다.
- 내가 확인한 마음 정리: 선택한 기간의 기록 중 `mindSummary`(6단계에서 학생이 확인·수정·직접 쓴 정리)가 있는 것만 모아 감정 낱말과 요약(없으면 상황·바람) 한 줄, "기록 열기" 링크로 보여 줍니다. 정리를 새로 만들거나 AI를 부르지 않습니다.
- 마음 돌아보기(한 주·한 달 보기에서만): 학생이 그 주·그 달을 돌아보며 직접 쓰는 글(1,000자). 안내는 "나와 담임 선생님만 볼 수 있어요. 공유나 제출에는 들어가지 않아요."이고, 저장 버튼은 "나와 담임 선생님만 보게 저장", 저장 알림은 "마음 돌아보기를 저장했어요. 나와 담임 선생님만 볼 수 있어요."입니다(2.1절). 저장·고치기·지우기(지우기 전 확인). 기본 기록 저장 동의(`studentConsents`의 service)가 없으면 쓰기와 고치기는 잠기고 읽기·지우기는 됩니다. 하루 보기에는 돌아보기가 없습니다.
- 떠날 때 확인(2026-12-20 사용자 승인, AGENTS.md §6의 떠날 때 머무르기·버리기 확인과 같은 방식): 저장한 글과 다르게 쓴 돌아보기가 있으면(어느 주·달이든, 앞뒤 공백만 다른 것은 제외) 다른 화면 링크, 메뉴, 브라우저 뒤로 가기·주소 입력에서 활동 편집기와 같은 모양의 확인 창(`dialog` + `.dialog-actions`)을 띄웁니다. 버튼은 "계속 쓰기"(첫 번째, primary)와 "저장하지 않고 나가기" 두 개입니다. 계속 쓰기나 Escape를 누르면 저장하지 않은 그 주·달을 다시 보여 주고 입력칸에 커서를 둡니다. 저장하지 않고 나가기를 누르면 저장하지 않은 초안을 모두 버리고 고른 곳으로 갑니다. 저장된 글은 그대로 남습니다. 탭을 닫거나 새로고침할 때는 브라우저 기본 경고(`beforeunload`)를 띄웁니다. 학급을 바꾸면 새 세션 저장소가 되어 초안이 사라지므로, 작성 중인 활동이 있을 때처럼 학급 전환을 막고 "쓰고 있는 마음 돌아보기가 있어요. 저장하거나 정리한 뒤 학급을 바꿔 주세요."라고 알립니다. 달력 안에서 기간을 옮기는 것은 묻지 않습니다(초안은 탭 메모리에 남음). 로그아웃은 기존 활동 초안처럼 막지 않고 지웁니다.
- 휴대폰(760px 이하)은 한 열, 1081px 이상은 달력·그날 기록(왼쪽)과 횟수·돌아보기(오른쪽) 두 열입니다. 아래에 고정되는 요소가 없어 하단 탭·Netlify 배지에 가리지 않습니다.

### 1.2 새 Firestore 읽기를 만들지 않음

달력·횟수·나란히 보기·마음 정리는 이미 `appState.repository.records`에 있는 학생 본인 기록으로만 계산합니다(`savedOwnRecords`: 본인 `studentId`, 저장 확정된 기록만, 탭 메모리 임시 사진 기록 제외). 새로 읽는 것은 화면에 보이는 기간의 돌아보기 문서 하나뿐이며, 기간마다 한 번만 읽고(`getDocFromServer`) 실패해도 자동으로 다시 읽지 않습니다(다시 불러오기 버튼).

### 1.3 DEV 체험 `?demo=student`

체험은 처음엔 기록이 비어 있습니다(기존 e2e의 기록 개수 검사를 그대로 두기 위해). 마음 달력에서 "체험용 가상 기록 채우기"를 누르면 가상 기록 14개(오늘 제외 지난 38일, 같은 날 두 개인 날 하나, 마음 정리가 있는 기록 두 개)와 한 달 전 돌아보기 하나가 메모리에 들어갑니다(`src/demo-history-samples.js`). 체험 돌아보기도 메모리 전용 저장소(`createReflectionStore`)를 써서 Firebase·HTTP·localStorage를 쓰지 않습니다.

## 2. 데이터 모델과 Rules

```
studentReflections/{uid}/periods/{pid}
  pid       = 'week_' + 그 주 월요일(YYYY-MM-DD) | 'month_' + YYYY-MM
  authorUid = uid (string)
  period    = 'week' | 'month'
  periodKey = 'YYYY-MM-DD'(주, 월요일) | 'YYYY-MM'(달)
  text      = string, 1~1000자 (브라우저는 앞뒤 공백을 지우고 빈 글을 막음)
  createdAt = 처음 저장한 서버 시각 (이후 바뀌지 않음)
  updatedAt = 마지막 저장 서버 시각
```

`firestore.rules`에 `reflectionShape(pid, d)` 함수와 `match /studentReflections/{uid}/periods/{pid}` 블록을 `privateRecords` 블록 바로 뒤에 넣었습니다(CRLF 유지).

- 읽기(get, list): `student()`이고 본인 UID만.
- 만들기: 본인 + `canSaveRecord(false)`(현재 학년도 기본 기록 저장 동의) + 모양 검사(허용 키 6개만, 문서 ID = period + '_' + periodKey, 달 01~12, 주 키 날짜 형식, 글 1~1000자) + authorUid = uid + createdAt·updatedAt = 서버 시각.
- 고치기: 위와 같은 동의·모양 검사 + 기존·새 authorUid = uid + createdAt 불변 + updatedAt = 서버 시각.
- 지우기: 본인 + 기존 authorUid = uid. 동의를 철회한 뒤에도 지울 수 있습니다(사본이 없는 개인 글이므로).
- 교사·관리자·다른 학생·역할 없는 같은 UID·비로그인은 모두 거부됩니다. 공유·제출·자동 사본에는 돌아보기 필드가 들어갈 길이 없습니다(사본 규칙의 허용 키·`source()`·`autoFields`를 바꾸지 않음).
- 주 키가 월요일인지는 Rules가 아니라 브라우저(`parseReflectionId`)가 확인합니다. Rules에서 요일 계산은 하지 않았습니다.

브라우저 쪽:

- `src/firebase/reflections.js`: 위 경로를 읽고 쓰고 지우는 Firestore 어댑터. 저장 전에 기존 문서를 읽어 createdAt을 유지합니다.
- `src/reflection-store.js`: 읽은 글·작성 중 초안(탭 메모리)을 들고 있는 저장소. `stop()` 뒤에는 모두 지우고 늦게 온 응답을 버립니다(`REFLECTIONS_STOPPED`).
- `src/firebase/repository.js`: 학생 역할 저장소에만 `reflections`를 만들고, 저장소 `stop()`(로그아웃·계정·역할 변경)에서 함께 멈춥니다. 학급 전환으로 저장소가 바뀌면 화면 상태도 처음(이번 달)으로 돌아갑니다(`src/student-history-controller.js`의 저장소 동일성 확인).
- 작성 중 초안은 저장하지 않으며 Firestore·localStorage에 남기지 않습니다.

### 2.1 담임 열람(사용자 결정 D1)과 보이는 범위 안내

사용자 결정 D1(2026-12-19)은 담임과 임시 관리자가 종이 동의 아래 비공개 기록까지 열람하는 것입니다. 담임 열람 경로는 서버 쪽이며 다른 담당이 만듭니다. 이 작업에서는 Rules를 바꾸지 않았습니다.

돌아보기 문서는 일부러 단순하게 두었습니다. 학생 UID가 경로에 있고(`studentReflections/{uid}`), 다른 문서를 참조하지 않으며, 학급 ID를 담지 않습니다. 그래서 담임 열람은 서버(Admin SDK)가 열람 시점의 담임 관계를 확인한 뒤 이 경로를 읽으면 되고, 데이터를 옮길 필요가 없습니다. 브라우저에서 직접 읽게 하려면 Rules에 읽기 조건 한 줄(예: `allow get, list: if homeroomOf(uid);`)을 더하면 됩니다. 담당 학급은 학생 이동 때 바뀌므로 문서에 넣지 않았습니다.

보이는 범위 안내(2026-12-20 사용자 승인으로 변경): 누가 보는지는 `src/student-history.js`의 상수 하나로 정합니다.

- `REFLECTION_AUDIENCE = '나와 담임 선생님'`
- `REFLECTION_VISIBILITY = '나와 담임 선생님만 볼 수 있어요.'`(위 상수로 만듦)

세 곳 모두 이 상수를 씁니다. 화면 안내(`renderReflection`: `${REFLECTION_VISIBILITY} 공유나 제출에는 들어가지 않아요.`), 저장 버튼(`${REFLECTION_AUDIENCE}만 보게 저장`), 저장 알림(`마음 돌아보기를 저장했어요. ${REFLECTION_VISIBILITY}`)입니다. 다시 바꿀 때는 이 상수만 고치면 됩니다. `tests/student-history.test.js`가 상수 값을 고정하고, 화면·컨트롤러 소스에 예전 "나만 볼/나만 보기"나 상수 밖의 같은 문구가 없는지 확인합니다.

알아 둘 점이 둘 있습니다.

- 지금 Rules에서는 아직 학생 본인만 읽을 수 있습니다. 담임 열람 경로가 만들어질 때까지는 안내가 실제보다 넓은 범위를 말합니다. 좁게 말하는 쪽보다는 안전한 방향입니다.
- D1에는 임시 관리자의 전체 학생 열람도 있습니다. 임시 관리자도 돌아보기를 읽게 된다면 "나와 담임 선생님만"은 틀린 말이 되므로, 그 범위를 정할 때 상수를 함께 바꿔야 합니다(7절).

## 3. 버그 수정: 임시 사진만 남기면 저장이 멈춤

### 원인

이미 저장한 기록(`draft.id`가 있고 임시가 아님)에서 색·감정·글 중 마지막 내용을 지우면, 남은 것은 탭 메모리의 사진 미리보기(`photoPreviews`)뿐입니다. 이때

1. `validateActivity` → `validateDraft`의 내용 검사는 사진도 내용으로 세므로 통과했고,
2. `src/app/record-mutations.js`의 저장 경로가 `!hasPersistentContent(savedDraft)`(사진은 저장 대상이 아님)에서 `if (savedDraft.id && !savedDraft.temporary) return;`으로 아무 말 없이 끝났습니다.

잠금은 `finally`에서 풀렸지만 안내·이동·오류가 하나도 없어 "저장이 멈춘" 것처럼 보였습니다. 떠날 때 확인 창의 "저장하고 나가기"도 같은 경로라 아무 일도 일어나지 않았습니다.

### 수정

- `src/student-activities.js`: `SAVED_RECORD_NEEDS_CONTENT` 문구를 만들고, `validateActivity`가 저장한 기록(사진 활동 제외)에 저장 가능한 내용(`hasPersistentContent`)이 하나도 없으면 이 문구를 돌려주게 했습니다. "저장한 기록에는 색, 감정, 글 중 하나를 남겨 주세요. 사진은 이 탭에만 보관돼요. 기록을 지우고 싶다면 나의 기록에서 삭제할 수 있어요."
- `src/app/record-mutations.js`: 이 문구는 편집기 위 오류와 함께 토스트로도 보여 줍니다(휴대폰은 저장 바가 아래에 있어 위 오류가 안 보일 수 있음). 혹시 이 검사를 지나 말없이 끝나던 자리에도 같은 오류·토스트를 넣었습니다.
- 바뀌지 않은 것: 새 기록·임시 기록·사진 활동의 사진 저장(탭 메모리), 기존 기록에서 사진만 빼는 저장, 다른 내용이 하나라도 남은 기록의 부분 삭제 저장.

### 회귀 테스트

`tests/student-activities.test.js` "a saved record cannot be emptied down to a tab-only photo and says why": 수정 전 실행 12 통과 / 1 실패(새 테스트, 실제 값 `''`), 수정 후 13/13 통과.

### 브라우저 재현(코디네이터 확인용, Emulator 학생)

1. 기본 기록 저장에 동의한 학생으로 오늘 날짜에 글(또는 색) 하나만 있는 기록을 저장합니다.
2. 홈의 사진 카드(같은 날 가장 최근 기록을 엶)에서 그 기록에 사진을 고르고 "보관"합니다(탭 메모리).
3. 같은 기록의 글 수정(또는 색 수정)을 열고 마지막 내용을 지운 뒤 "저장하고 홈으로"를 누릅니다. 휴대폰 폭에서는 하단 저장 바로 누릅니다.
4. 수정 전: 아무 일도 일어나지 않음. 수정 후: 편집기 위 오류와 토스트에 위 문구가 보이고, 편집기는 잠기지 않으며, 다시 내용을 넣으면 저장됩니다.
5. 같은 상태에서 다른 메뉴로 나가 확인 창의 "저장하고 나가기"를 눌러도 같은 안내가 나오고, "저장하지 않고 나가기"는 그대로 나갑니다.

## 4. 바꾼 파일

새 파일

- `src/student-history.js`: 날짜 계산, 기간, 횟수, 나란히 보기, 돌아보기 ID·검사(순수 함수), 보이는 범위 상수 `REFLECTION_AUDIENCE`·`REFLECTION_VISIBILITY`, `HISTORY_HASH`.
- `src/student-history-controller.js`: 화면 상태, 클릭(`history-` 접두사), 입력·한글 조합, 저장 처리, 떠날 때 확인(`hasUnsaved`·`followLink`·`holdHash`·`dismiss`, `history-leave-stay`·`history-leave-discard`), 달력에서 연 기록의 뒤로 가기(`visit`·`cameFromCalendar`).
- `src/views/student-history.js`: 마음 달력 화면, 보기 전환, 떠날 때 확인 창(`#history-leave-dialog`).
- `src/reflection-store.js`, `src/firebase/reflections.js`: 돌아보기 저장소(저장하지 않은 초안 `unsaved()`·`discardDrafts()` 포함)와 Firestore 어댑터.
- `src/demo-history-samples.js`: 체험용 가상 기록.
- `tests/student-history.test.js`: 24개 테스트.

고친 파일(공유 파일은 작은 추가만)

- `src/student-activities.js`, `src/app/record-mutations.js`: 버그 수정.
- `src/views/student.js`: `history` 페이지 분기, 기록 목록 위 보기 전환, 기록 상세의 뒤로 링크(`fromHistory` 속성, 두 곳). 피드백 부분은 건드리지 않았습니다.
- `src/views/student-home.js`: 마음 달력 링크.
- `src/app/routes.js`: 학생 경로 `history`, 메뉴 강조는 `records`.
- `src/app/controllers.js`: `studentHistory` 컨트롤러 생성.
- `src/app/render.js`: `ensureLoaded()`, 화면 상태 전달, 돌아보기 한글 조합 보호(`// <student-reflection-composition>`), 학생 화면마다 `studentHistory.visit(page, id)`, `fromHistory` 전달, `#history-leave-dialog` 열기 한 줄.
- `src/app/events-student.js`: `history-` 클릭 위임.
- `src/app/events.js`: 기존 리스너 안에만 추가했습니다. 입력·compositionend·submit 위임, 링크 capture 클릭의 `followLink(link)`, 확인 창 Escape(`cancel`)의 `dismiss(event)`, `beforeunload`의 `hasUnsaved()`, 학급 전환 막기, `hashchange`의 `holdHash` 되돌리기입니다. 새 리스너는 없습니다.
- `src/firebase/repository.js`: 학생 저장소의 `reflections`와 `stop()`.
- `src/demo-repository.js`(CRLF+BOM 유지), `src/demo-activities-main.js`: 체험 연결(떠날 때 확인과 달력으로 돌아가기 포함).
- `firestore.rules`: 돌아보기 블록. `tests/rules/firestore.test.js`: Rules 테스트 2개.
- `tests/student-activities.test.js`: 회귀 테스트 1개.
- `tests/fixtures/app-handler-inventory.js`: `{ kind: 'action-prefix', name: 'history-', count: 1 }` 한 줄.
- `src/theme.css`: 끝의 `/* ===== stage7-student-history ===== */` 블록 하나.

## 5. 실행한 검사와 결과 (2026-12-19~20, 이 작업에서 실제 실행)

2026-12-20 후속 변경(떠날 때 확인, 달력으로 돌아가기, 보이는 범위 상수) 뒤 결과:

- `node --test tests/student-history.test.js tests/student-activities.test.js tests/student-home.test.js`: 54개 중 54 통과(각각 24, 13, 17). `tests/student-history.test.js`에 새 테스트 4개를 더했습니다(보이는 범위 상수, 저장하지 않은 초안 판정, 떠날 때 확인, 달력에서 연 기록의 뒤로). 기존 2개는 문구 검사를 상수 기준으로 바꿨습니다.
- `npm test`(단위 전체): 898개 중 898 통과. 처리 이름 목록 테스트도 통과합니다(교사 담당이 기준을 정리함, 이번 후속 변경은 이름 목록을 바꾸지 않음).
- `npx prettier --check`(후속 변경으로 고친 JS 9개): 통과.

처음 작업(2026-12-19) 때 결과(참고, 위 결과와 섞지 않음):

- 같은 세 파일 50개 중 50 통과(20, 13, 17).
- `npm test`(단위 전체): 871개 중 870 통과, 1 실패. 실패는 "the real app dispatches on the same names, each checked the same number of times"이며, 차이는 모두 교사 피드백 담당 작업의 코드입니다(`attribute data-feedback-sticker` 1, `dataset composing` 4 대 기준 2, `dataset renderDeferred` 2, `id teacher-feedback` 3 대 기준 1; `src/app/events.js` 260~293행, `src/app/render.js` teacher-feedback 부분). 이 작업이 더한 `history-` 접두사는 기준과 맞습니다. 교사 담당이 기준 파일을 고친 뒤 다시 실행해야 합니다.
- `npx prettier --check`(이 작업이 만든·고친 JS 22개): 통과. 공유 파일인 `tests/rules/firestore.test.js`는 다른 담당이 편집하던 중 한 번 경고가 났고, 다시 실행하니 통과했습니다.
- 실행하지 않음(규칙상 코디네이터 담당): `npm run test:rules`, `test:e2e`, `test:firebase`, `test:production`, `npm run build`, 데모 DOM 스냅샷, 실제 브라우저 확인. 그래서 Rules 테스트 2개와 화면 배치(360·768·1440px)는 아직 검증되지 않았습니다.

## 6. 코디네이터가 확인할 것

1. `npm run test:rules`: 새 테스트 "a student reflection is owner-only, shape-checked and server-timed", "a reflection follows record-saving consent and never rides on a share or submission copy". 둘 다 허용과 거부를 함께 검사합니다.
2. `tests/app-handler-inventory.test.js`: 위 교사 담당 차이가 정리된 뒤 통과해야 합니다. 이 작업 몫은 `history-` 한 줄입니다.
3. `tests/firebase-e2e/listener-order.spec.js`: 새 리스너를 등록하지 않았으므로 그대로여야 합니다.
4. `tests/firebase-e2e/app-dom-snapshot.spec.js` → `scripts/readability/compare-dom-snapshots.mjs`: 의도한 변화는 학생 홈(마음 달력 링크 한 줄)과 학생 기록 목록(제목 아래 보기 전환 `nav.record-view-switch`)입니다. 기록 상세의 뒤로 링크는 목록에서 열면 전과 같은 HTML입니다. 새 `history` 화면은 기존 스냅샷 목록에 없습니다.
5. `scripts/readability/demo-dom-snapshot.mjs`: 체험 학생 홈과 기록 목록에서 같은 두 변화.
6. `npm run test:e2e`: 체험은 빈 상태로 시작하고 그날 기록 목록은 `.record-card`가 아닌 `.history-record`를 쓰므로 기존 기록 개수 검사는 그대로여야 합니다.
7. 추가하면 좋은 브라우저 테스트(새 spec 제안, 예: `tests/firebase-e2e/student-history.spec.js`와 `tests/e2e/student-history.spec.js`)
   - 360·768·1440px에서 가로 넘침 없음, 날짜 칸 터치 크기(360px에서 칸 약 40px), 하단 탭·배지 재현(`ui-preview.spec.js` 방식)에 가리지 않음.
   - 키보드: 보기 단위 버튼 → 이전·다음·오늘 → 날짜 칸 → 그날 기록 링크 순서, 다음 기간 막힘(`aria-disabled`) 때 포커스 유지.
   - Emulator: 돌아보기 저장·다시 읽기·고치기·지우기, 동의(service) 철회 뒤 쓰기 잠김·지우기 가능, 다른 학생 계정에서 보이지 않음, 로그아웃·계정 변경·학급 전환 뒤 이전 글·초안이 남지 않음.
   - 한글 조합 중 늦은 스냅샷이 와도 돌아보기 입력이 끊기지 않음(`#history-reflection-text`의 `data-composing`).
   - 떠날 때 확인: 돌아보기를 쓰다가 메뉴·"기록 목록" 전환·그날 기록 링크·브라우저 뒤로 가기를 누르면 확인 창이 뜸. 처음 포커스는 "계속 쓰기"이고, Escape와 계속 쓰기는 글이 그대로인 입력칸으로 돌아감. "저장하지 않고 나가기"는 고른 곳으로 가고 다시 와도 초안이 없음(저장된 글은 그대로). 탭 닫기·새로고침 때 브라우저 경고. 고치기만 열고 바꾸지 않았거나 달력 안에서 기간만 옮길 때는 묻지 않음. 초안이 있을 때 학급 전환을 막고 안내함. 체험(`?demo=student`)에서도 같은 확인.
   - 달력으로 돌아가기: 한 주 보기에서 지난주의 날짜를 고른 뒤 그날 기록을 열면 뒤로 링크가 "마음 달력"이고, 누르면 같은 주·같은 날이 선택된 채로 돌아감. 공유·제출 관리에 다녀와도 유지됨. 기록 목록에서 연 기록은 "나의 기록". 브라우저 뒤로 가기도 같은 보기로 돌아감.
   - 3절의 버그 재현 절차.
8. 마지막에 `npm run format:check`, `npm run build`.

## 7. 사용자 결정이 필요한 것

2026-12-20 사용자가 세 가지를 정했습니다. 돌아보기를 담임도 봄(안내 문구 변경), 떠날 때 확인, 달력에서 연 기록은 달력으로 돌아감입니다. 모두 반영했습니다. 남은 것은 다음과 같습니다.

1. D1의 임시 관리자도 돌아보기를 읽는지. 읽는다면 `REFLECTION_AUDIENCE`를 바꿔야 합니다(예: "나와 담임 선생님, 학교가 정한 관리자"). 학생·보호자 안내와 동의 문구도 함께 맞춰야 합니다.
2. 하루 보기에도 돌아보기를 둘지. 지금은 한 주·한 달만 있습니다.
3. 첫 기록보다 앞 기간으로도 이동할 수 있습니다(빈 달력). 첫 기록 이전을 막을지.
4. 떠날 때 확인 창에 "저장하고 나가기"도 둘지. 지금은 요청대로 계속 쓰기와 저장하지 않고 나가기 두 개입니다. 여러 주·달에 초안이 있을 수 있어 한 번에 저장하는 동작은 넣지 않았습니다.

## 8. 하지 않은 것

- 교사 화면, 피드백, 학습지 영역(다른 담당).
- 담임·임시 관리자 열람(D1), 종이 동의 기록(별도 담당). Rules도 바꾸지 않았습니다.
- AI 호출, 운영 Firebase·Netlify 변경, 커밋·푸시, 백업 실행, `AGENTS.md`·`docs/WORK_STATUS.json` 수정.
