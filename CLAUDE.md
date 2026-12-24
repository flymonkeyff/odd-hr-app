# ODD HR — Claude Code 작업 안내 (이어받기용)

이 파일은 claude.ai의 이전 작업 세션에서 Claude Code로 넘어오며 남긴 인계 노트다. 새 세션은 이 파일부터 읽고 이어서 작업한다.

## 사용자와 대화 규칙
- **항상 한국어로 답한다.** (영어로 답하면 바로 "한국어로" 하고 바로잡음)
- 사용자: 준희, 동아방송예술대 뉴미디어콘텐츠과, 팀플·크랙비디오필름 PM. 팀 역할은 기획·디자인·촬영·편집·PM.
- 작업 방식 지시: **"생각(설계·판단)은 Claude(Opus)가, 단순 행동(기계적 수정·시험 실행·탐색)은 Sonnet이 한다."** → 서브에이전트를 쓸 때 단순 작업은 `model: sonnet`으로 맡긴다. 같은 파일을 여러 에이전트가 동시에 고치지 않게 순서대로 맡긴다.

## 0.8.0 이어달리기 (2026-12-24)
- 첫 화면이 '내 차례'. 새 화면 코드는 `tools/ui-flow.js`(앱 전용, build_ui.py가 desk.js에 넣음), 모양은 `tools/workspace.css` 끝, 새 프로젝트 화면은 `app/shim.js`의 `screenNewWork`.
- **서버 SQL은 바꾸지 않았다.** 흐름의 단계는 tasks 문서의 추가 칸("흐름", "순서", "할 일 목록", "넘길 것" 등, ui-flow.js 맨 위 설명)이고, 지금 차례는 계산한다. 담당자가 끝낸 상태는 "넘김"(“완료”는 서버가 PM만 허용).
- 서버의 반복 규칙(run_due_rules)은 "넘김"을 끝난 일로 모른다. 다음에 서버를 고칠 때 `not in ('완료','취소')`에 '넘김'을 더한다.
- 사용자 결정: 에이전트 기능을 더 넣지 않는다. ODD AI 버튼은 숨김(시험만 localStorage `oddax.oddai`=1로 켬), 메뉴 이름은 '달력'이 아니라 '캘린더', 새 프로젝트는 아무 파트도 고르지 않은 채 시작.

## 0.8.1 카톡 기능 제거 (2026-12-24)
- 사용자 결정으로 카카오톡 점검을 모두 뺐다 (agent/, 설정, 에이전트 화면, 설치 파일, CI). 다시 넣지 않는다. 서버에 남은 예전 제안(출처 "카카오톡")은 그대로 처리할 수 있고, flags 기록은 화면에 띄우지 않는다.
- 무료 Supabase는 7일 동안 쓰지 않으면 멈춘다. 전에는 카톡 점검이 3분마다 접속해 깨워 두었지만 이제는 아니다.

## 팀플 유형 테스트 (2026-12-24)
- 홍보용 정적 페이지. 원본은 `tools/team-test/`, 주소는 `/odd-hr-app/team/`, 시험은 `npm run test:team`. 서버를 쓰지 않고 답을 저장하지 않는다. 바깥 요청을 넣지 않는다.
- 유튜브 채널 팀 소개는 `tools/channel-page/`, 주소는 `/odd-hr-app/channel/`. 두 페이지만 바꿨으면 버전을 올리지 말고 `gh workflow run pages.yml --ref main`으로 웹만 올린다 (앱 코드가 배포된 버전과 다르면 스스로 멈춘다).

## 0.7.0 진행 상황 (2026-12-01)
- 브랜치 `feat/0.7.0-ax-platform`에 서버(`server/update-0.7.0.sql`)·화면(`tools/ui-ax.js` 등)·시험·문서(`docs/0.7.0-설계-검수.md`, `docs/0.7.0-대화-DB-대조표.md`)까지 구현하고 시험 통과. **운영 Supabase 적용, main 병합, 배포는 아직** (사용자 확인 필요).
- ODD AI·팀 도구 화면 코드는 `tools/ui-ax.js`(앱 전용, build_ui.py가 desk.js에 넣음).

## 0.7.0 원래 지시 (참고)
- 지시서 전문: `docs/지시서-0.7.0-AX-협업-플랫폼.md` (반드시 먼저 읽기)
- 사용자 결정 (확정):
  1. **언어 모델 없이 먼저** 만든다. ODD AI는 규칙 기반 의도 해석 + 읽기 도구 + 실행 카드로 동작하고, 모델 호출부는 나중에 교체할 수 있는 인터페이스 하나로 둔다. (모델 키를 클라이언트에 두지 않는다)
  2. 이번에 **1차·2차·3차 전부** 만든다: 읽기·자유 대화 → 확인 후 단발 실행 → 명시적 반복 자동화.
- 이전 세션에서 세운 설계 초안 (따르되 더 나은 게 있으면 바꿔도 됨):
  - 서버 API = Supabase RPC(plpgsql, security definer). 새 SQL은 `server/update-0.7.0.sql`로 만들고 `server/setup.sql` 끝에도 붙인다(여러 번 실행해도 안전하게).
  - 새 테이블: `assistant_turns`(본인만, client_message_id로 중복 방지), `action_proposals`(정규화 내용·해시·버전·만료), `executions`(고유 실행 키, 실제 메시지 id), `rules`(draft/active/paused, revision, 위임한 사용자 발화 id), `rule_occurrences`(규칙·버전·대상·회차 unique).
  - `projects.ax jsonb`: 선택한 AX 모듈, 검토자, 인계 기준 `[{stage, from_role, to_role, required_items[]}]`.
  - RPC: `assistant_propose`(서버가 수신자를 역할→멤버로 resolve, 해시 계산), `assistant_confirm`(소유자·버전·만료·권한·모듈 재검사 후 메시지 docs 삽입과 execution 기록을 한 트랜잭션, 두 번 눌러도 같은 결과), `rule_activate`(화면 버튼 전용, 모델 도구 없음), `rule_pause`, `run_due_rules`(열린 앱이 1분마다 호출하는 작업 실행기, 회차 unique로 중복 0건, 발송 직전 재검사).
  - 반복 규칙은 사용자의 **직접 위임 문장**("다음부터는 내가 안 물어봐도 챙겨줘")에서만 초안. 횟수·장바구니·인용문·"다음에도 이렇게"(→ 한 번 되묻기)·"~하면 알려줘"(모호)는 규칙 0개. "다음부터는 보내지 마"는 중지.
  - 메신저가 같은 DB(docs의 messages 컬렉션)라서 발송과 영수증을 한 트랜잭션으로 커밋할 수 있다.
- 이전 세션의 코드 조사 결과 (지시서의 UX 결함 4건 위치):
  1. **후보 2건 중 1건 제외가 미리보기 뒤 되돌아옴**: 회의록 자동 정리 후보 체크박스가 상태 없이 `checked: true`로 매번 다시 그려짐 (`tools/desk-source.html`의 회의 화면, `act-${i}` 체크박스, `saveSummary`가 DOM을 읽음). render()의 초안 보존이 checkbox를 건너뜀. → `S.ai.actions[i].keep` 상태로 바꾸기 (voiceBox가 이미 이렇게 함).
  2. **"담당은 다음 회의에서 정한다"에 PM이 붙음**: 직접 만들기 폼의 역할 select 기본값이 ROLES 첫 항목 "PM", 빠른 추가는 `"담당 역할": "PM"` 하드코딩, startTask/acceptTask가 빈 담당에 현재 사용자를 넣음. → 미정·보류 상태 분리, 기본 미선택, 확정 전 배정·알림 0건.
  3. **작업(tasks: 제안만)과 할 일(todo: 진행 중)의 차이를 열어봐야 앎**: → "업무" 아래 내 업무·받은 제안·팀 전체 탭, 배지에 "검토 요청 1"처럼 대상 표기.
  4. **1366×768에서 PM 홈의 승인 대기·불씨가 아래로 밀림**: viewHome 순서가 알림→업무 요청→시작하기→빠른 추가→음성→주간→통계→(승인 대기·불씨). → 판단 요청을 먼저.
- 탐색 개편: 데스크톱 오늘·업무·팀·회의·자료(+메시지는 유지: 사용자가 메시지 탭이 사라지는 걸 싫어함), 모바일 오늘·내 업무·(메시지)·팀·더보기.
- ODD AI 버튼: 우측 하단 원형, 공식 ODD 로고(`app/shim.js`의 `LOGO` SVG 재사용), 접근성 이름 "ODD AI 채팅 열기", Esc·초점 복귀, 모바일 하단 탐색과 안 겹치게, 임의로 열리지 않게.
- 제출물: 현행 스키마↔기능 대응표, 데이터 변경·되돌리기 절차, 상태 전이·권한표, 가상 팀별 대화 기록↔DB 결과 대조표, 미연결 외부 기능 목록 (`docs/`에 문서로).

## 구조
- Electron 31 데스크톱 앱 + 같은 화면의 아이폰 웹 앱(PWA, GitHub Pages) + Supabase(Postgres+RLS+Storage).
- 화면 원본: `tools/desk-source.html` + `tools/build_ui.py`(덧붙이는 JS/CSS) → `python3 tools/build_ui.py`가 `app/index.html`, `app/desk.js`를 만든다. **생성 파일(app/index.html, app/desk.js, web/)은 직접 고치지 않는다.**
- `app/shim.js`: 화면↔Supabase 어댑터 (S.db.collection(...).doc().set/update/add, 프로젝트·멤버·드라이브·내보내기·삭제).
- `main.js`/`preload.js`: 창, 트레이, 자동 확대(창 크기 기준), 저장 창, 자동 업데이트(`updater.js`, SHA-256 검증).
- 서버: `server/setup.sql`(전체), `server/update-0.6.0.sql`(마지막으로 운영 서버에 실행한 업데이트), `server/update-0.7.0.sql`(아직 운영 미적용).
- Supabase 프로젝트 ref: `hpckcoylspoxjgnmsyzl`. 운영 서버에는 0.6.0까지 적용됨(2026-11-30).

## 빌드·시험
- `npm install` 후
- `npm run ui` (화면 빌드), `npm run web` (웹 앱 빌드)
- `npm run test:server` (서버 권한 시험, pglite, 175개), `npm run test:e2e` (Playwright 앱 흐름, 175개. 먼저 `npm run vendor`), `npm run test:updater`
- 기능을 바꾸면 시험을 함께 추가하고 둘 다 통과시킨 뒤 커밋한다. 시험용 서버(test/fake-supabase.js)에는 실시간 전달이 없어 새로 열어 확인한다.

## 배포
- `package.json` 버전 올리기 + `tools/desk-source.html`의 `CHANGES` 맨 앞에 새 버전 안내 + `사용-가이드.md` 갱신.
- main에 push 후 GitHub Actions `build.yml`을 workflow_dispatch로 실행(`gh workflow run build.yml --ref main`) → 시험 → Windows/Mac 설치 파일 → Releases(vN) → 웹 앱(Pages).
- Pages 배포가 "artifact" 오류로 실패하면 그 실행의 `github-pages` artifact를 지우고 실패한 잡만 다시 돌린다.
- 커밋 메시지 끝: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## 지켜야 할 것
- Supabase **service_role 키는 절대 쓰거나 입력하지 않는다**. 앱에는 anon 키만.
- **운영 Supabase에 SQL을 실행하기 전에는 사용자에게 명시적으로 확인받는다.** (SQL Editor에서 사용자가 로그인한 브라우저로 실행해 왔음. 비밀번호·인증 코드는 사용자가 직접 입력)
- 비밀번호·API 키·토큰을 웹 입력란에 넣지 않는다. 서명 인증서·비밀 값은 사용자가 GitHub Secrets에 직접 넣는다.
- 영구 삭제는 확인받는다.
- 레포는 공개(public)다. 비밀 값을 커밋하지 않는다.
