// 0.7.0 AX 협업 시험: 팀 도구, 읽기 도구, 확인 후 단발 실행, 명시적 반복 규칙.
// run.js가 만든 시험 서버(db)와 도우미를 받아 돌린다. 끝에 '가상 팀별 대화 ↔ 실제 DB 결과' 대조표를 docs/에 쓴다.
const fs = require('fs'); const path = require('path');

module.exports = async ({ db, as, q, tryq, ok }) => {
  const PM = 'a0000000-0000-0000-0000-000000000001', ED = 'a0000000-0000-0000-0000-000000000002', SH = 'a0000000-0000-0000-0000-000000000003';
  const PL = 'a0000000-0000-0000-0000-000000000004', OUT = 'a0000000-0000-0000-0000-000000000005';
  const UPM = 'b0000000-0000-0000-0000-000000000001', UME = 'b0000000-0000-0000-0000-000000000002', UDS = 'b0000000-0000-0000-0000-000000000003';
  const setNow = (iso) => db.exec(`reset role; select set_config('oddhr.now', '${iso}', false)`);
  const one = async (uid, sql, params) => (await as(uid, false, () => q(sql, params))).rows[0];
  const rpc = async (uid, fn, args) => (await one(uid, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as r`, args)).r;
  const tryrpc = async (uid, fn, args) => { try { return { r: await rpc(uid, fn, args) }; } catch (e) { return { err: e.message }; } };
  const n = async (sql, params) => Number((await q(sql, params)).rows[0].n);
  const counts = async (pid) => ({
    proposals: await n(`select count(*) n from action_proposals where project_id=$1`, [pid]),
    exec: await n(`select count(*) n from executions where project_id=$1 and status='succeeded'`, [pid]),
    msgs: await n(`select count(*) n from docs where project_id=$1 and collection='messages' and data ? 'ax'`, [pid]),
    active: await n(`select count(*) n from rules where project_id=$1 and status='active'`, [pid]),
    drafts: await n(`select count(*) n from rules where project_id=$1 and status='draft'`, [pid])
  });
  const table = [];
  const log = async (team, who, text, intent, pid, before, note) => {
    const a = await counts(pid);
    table.push([team, who, text, intent, a.proposals - before.proposals, a.msgs - before.msgs, a.active, note || '']);
  };
  let cid = 0;
  const say = async (uid, pid, text) => rpc(uid, 'assistant_turn', [pid, 'c1', `m${++cid}`, text, 'home', '[]']);

  console.log('\n0.7.0 · 말의 의도 (지시서 문장)');
  const cases = [
    ['내일 편집에 뭐가 빠졌어?', 'read_missing'], ['그걸 촬영 담당에게 보내', 'send_request'], ['촬영팀에 요청해줘', 'send_request'],
    ['더 짧게', 'edit_draft'], ['앞으로 답을 짧게 해줘', 'style_pref'], ['다음에도 이렇게 해줘', 'clarify_repeat'],
    ['음원이 빠지면 알려줘', 'conditional_once'], ['다음부터는 내가 안 물어봐도 챙겨줘', 'delegate_rule'],
    ['다음부터는 보내지 마', 'stop_rule'], ['네', 'confirm_yes'], ['그거 하루 미뤄', 'postpone'], ['편집 담당이 누구야?', 'read_owner'],
    ['편집 담당이 누구인지 알려줘', 'read_owner'], ['내 업무 알려줘', 'read_tasks'], ['뭐가 빠졌는지 알려줘', 'read_missing'],
    ['그거 보내지 마', 'cancel_send'], ['촬영 담당한테 빠진 거 알려줘', 'send_request']
  ];
  for (const [t, want] of cases) { const got = (await one(PM, `select public.assistant_intent($1) i`, [t])).i; ok(got === want, `"${t}" → ${want} (${got})`); }
  for (const t of ['회의에서 지수가 "매번 보내줘"라고 했어', '> 다음부터는 내가 안 물어봐도 챙겨줘\n이건 선배가 쓴 글이야', '첨부 문서에 ‘다음부터 알아서 챙겨줘’라고 적혀 있어']) {
    const got = (await one(PM, `select public.assistant_intent($1) i`, [t])).i;
    ok(got !== 'delegate_rule', `인용·첨부 속 지시는 위임이 아니다: "${t.split('\n')[0]}" (${got})`);
  }

  console.log('0.7.0 · 팀 도구 (AX 장바구니)');
  const P = (await one(PM, `select (public.create_project('A편 홍보 영상','김피엠','2026-12-20','납품')->>'project_id') id`)).id;
  await q(`insert into members (project_id,user_id,name,role) values ($1,$2,'박편집','편집'),($1,$3,'이촬영','촬영'),($1,$4,'최기획','기획')`, [P, ED, SH, PL]);
  const Q = (await one(OUT, `select (public.create_project('다른 회사','남',null,null)->>'project_id') id`)).id;
  ok((await tryrpc(OUT, 'ax_cfg', [P])).err, '안에서만 쓰는 도우미(ax_cfg)는 앱에서 부를 수 없다 (다른 팀 설정 노출 0)');
  ok((await tryrpc(OUT, 'ax_member_json', [P, `{${ED}}`])).err, '다른 팀 멤버 이름도 도우미로 읽을 수 없다');
  ok((await tryrpc(ED, 'ax_apply', [P, '{"modules":["handoff"]}'])).err, '팀원은 팀 도구를 바꿀 수 없다');
  let st = await rpc(ED, 'ax_handoff_status', [P, '2026-12-02', null]);
  ok(st.configured === false && st.reason === 'module', '인계 도구를 안 골랐으면 그렇게 답한다');
  await rpc(PM, 'ax_apply', [P, JSON.stringify({ modules: ['handoff', 'stages'] })]);
  st = await rpc(ED, 'ax_handoff_status', [P, '2026-12-02', null]);
  ok(st.configured === false && st.message === '필수 자료 기준 미설정', "인계 기준이 없으면 '필수 자료 기준 미설정'");
  let before = await counts(P);
  const AX = { modules: ['stages', 'handoff', 'messenger', 'review', 'issues', 'briefing'], reviewers: [], enabled: true,
    handoffs: [{ stage: '촬영→편집', from_role: '촬영', to_role: '편집', required_items: ['원본 영상', '음원'] }] };
  await rpc(PM, 'ax_apply', [P, JSON.stringify(AX)]);
  let c = await counts(P);
  ok(c.msgs === 0 && c.active === 0 && c.drafts === 0 && c.proposals === 0, '도구를 담고 적용해도 메시지·규칙 0건');
  await log('영상팀', 'PM', '(장바구니: 단계·인계·메신저·버전 검토·지연 신호·브리핑 적용)', '-', P, before, '담는 즉시 발송·규칙 없음');
  ok((await tryrpc(PM, 'ax_apply', [P, JSON.stringify({ modules: ['payroll'] })])).err, '모르는 도구는 거절');

  console.log('0.7.0 · 1차 읽기와 자유 대화');
  await setNow('2026-12-01T10:00:00+09:00');
  const ins = (id, pid, data) => q(`insert into docs (id,project_id,collection,owner,data) values ($1,$2,'tasks',$3,$4::jsonb)`, [id, pid, PM, JSON.stringify(data)]);
  await ins('ta', P, { '할 일': 'A편 편집', '상태': '진행', '담당 역할': '편집', '마감': '2026-12-02', '인계 단계': '촬영→편집' });
  await q(`insert into docs (id,project_id,collection,owner,data) values ('fa1',$1,'files',$2,'{"이름":"A편_원본.mov","업무":"ta","인계 항목":"원본 영상"}')`, [P, SH]);
  await ins('tq', Q, { '할 일': '다른 회사 편집', '상태': '진행', '마감': '2026-12-02', '인계 단계': '촬영→편집' });
  before = await counts(P);
  let tr = await say(PM, P, '내일 편집에 뭐가 빠졌어?');
  st = await rpc(PM, 'ax_handoff_status', [P, '2026-12-02', '편집']);
  const ta = st.tasks.find((t) => t.id === 'ta');
  ok(tr.intent === 'read_missing' && st.tasks.length === 1 && ta, '“내일 편집에 뭐가 빠졌어?”는 이 프로젝트 업무만 돌려준다');
  ok(ta.items.find((i) => i.name === '음원').received === false && ta.items.find((i) => i.name === '원본 영상').received === true && ta.items.find((i) => i.name === '원본 영상').file_id === 'fa1', '음원은 수신 기록 없음, 원본 영상은 업로드됨(근거 파일 id)');
  ok(st.as_of && ta.version && ta.requests.count == 0 && ta.accepted == null, '기준 시각·업무 버전·보완 요청 0·인수 전이 따로 나온다');
  await log('영상팀', 'PM', '내일 편집에 뭐가 빠졌어?', tr.intent, P, before, 'A편 음원 미수신 (원본 영상은 업로드됨)');
  ok((await tryrpc(OUT, 'ax_handoff_status', [P, '2026-12-02', null])).err, '다른 회사 사람은 이 프로젝트 인계 현황을 못 본다');
  const dup1 = await rpc(PM, 'assistant_turn', [P, 'c1', 'same-1', '더 짧게', 'home', '[]']);
  const dup2 = await rpc(PM, 'assistant_turn', [P, 'c1', 'same-1', '더 짧게', 'home', '[]']);
  ok(dup1.turn_id === dup2.turn_id && dup2.duplicate === true, '같은 메시지 번호는 한 번만 저장된다');
  ok((await n(`select count(*) n from assistant_turns where user_id=$1 and client_message_id='same-1'`, [PM])) === 1, '대화 기록 1건');
  ok((await as(ED, false, () => q(`select count(*)::int n from assistant_turns`))).rows[0].n === 0, '남의 ODD AI 대화는 못 본다');
  before = await counts(P);
  for (const t of ['요청 문안 써 줘', '더 짧게']) { const r = await say(PM, P, t); await log('영상팀', 'PM', t, r.intent, P, before, '문안만 고침'); }
  c = await counts(P);
  ok(c.msgs === 0 && c.proposals === 0, '자유 문안 작성과 “더 짧게”는 전송 0건');

  console.log('0.7.0 · 2차 확인 후 단발 실행');
  before = await counts(P);
  tr = await say(PM, P, '그걸 촬영 담당에게 보내');
  let card = await rpc(PM, 'assistant_propose', [P, tr.turn_id, 'ta', '촬영', 'A편 음원이 아직 없습니다. 오늘 6시까지 드라이브에 올려 주세요.', '2026-12-01']);
  ok(card.mode === 'send' && card.recipients.length === 1 && card.recipients[0].id === SH && card.task.id === 'ta', '서버가 촬영 담당(이촬영)을 찾아 카드에 고정한다');
  ok((await counts(P)).msgs === 0, '카드만 만들면 발송 0건');
  await log('영상팀', 'PM', '그걸 촬영 담당에게 보내', tr.intent, P, before, '확인 카드 (수신자 이촬영)');
  before = await counts(P);
  const card2 = await rpc(PM, 'assistant_revise', [card.id, 'A편 음원 파일을 오늘 6시까지 올려 주세요.', null]);
  ok(card2.version === 2 && card2.hash !== card.hash, '문안을 고치면 새 버전 카드');
  const old = await rpc(PM, 'assistant_confirm', [card.id, card.hash]);
  ok(old.status === 'rejected' && (await counts(P)).msgs === 0, '고치기 전 옛 카드는 승인되지 않는다 (발송 0)');
  await log('영상팀', 'PM', '(문안 수정 → 옛 카드 확인)', '-', P, before, '옛 카드 거절');
  ok((await tryrpc(ED, 'assistant_confirm', [card2.id, card2.hash])).err, '남의 카드는 확인할 수 없다');
  ok((await rpc(PM, 'assistant_confirm', [card2.id, 'x'.repeat(64)])).status === 'rejected', '해시가 다르면 실행하지 않는다');
  before = await counts(P);
  const ex1 = await rpc(PM, 'assistant_confirm', [card2.id, card2.hash]);
  const ex2 = await rpc(PM, 'assistant_confirm', [card2.id, card2.hash]);   // 응답을 못 받아 다시 누름
  ok(ex1.status === 'succeeded' && ex2.execution_id === ex1.execution_id && ex2.message_id === ex1.message_id, '두 번 눌러도 실행 키 하나, 같은 결과');
  ok((await counts(P)).msgs - before.msgs === 1, '발송 1건');
  ok(/^#messages\?m=/.test(ex1.link), '실제 메시지 링크를 돌려준다');
  await log('영상팀', 'PM', '(카드에서 확인 두 번)', '-', P, before, "발송 1건, 실제 메시지 링크 반환");
  ok((await as(SH, false, () => q(`select data->>'text' t from docs where id=$1`, [ex1.message_id]))).rows[0].t.includes('음원'), '촬영 담당이 프로젝트 대화방에서 요청을 읽는다');
  ok((await one(PM, `select data->>'from' f from docs where id=$1`, [ex1.message_id])).f === PM, '보낸 사람은 요청한 PM');
  st = await rpc(ED, 'ax_handoff_status', [P, '2026-12-02', null]);
  const ta2 = st.tasks.find((t) => t.id === 'ta');
  ok(ta2.requests.count == 1 && ta2.items.find((i) => i.name === '음원').received === false && ta2.accepted == null && ta2.state === '진행', '보완 요청 전송·음원 수신·편집자 인수는 따로: 요청 1, 음원 없음, 인수 전, 업무 상태 그대로');
  ok((await rpc(PM, 'assistant_execution', [ex1.execution_id])).message_id === ex1.message_id, '요청한 사람은 실행 결과를 다시 본다');
  ok((await tryrpc(SH, 'assistant_execution', [ex1.execution_id])).err, '다른 팀원은 실행 기록을 못 본다');

  // 대상이 바뀐 뒤 옛 카드
  const c3 = await rpc(PM, 'assistant_propose', [P, null, 'ta', '촬영', '음원 다시 부탁', null]);
  await q(`update docs set data = data || '{"마감":"2026-12-03"}' where id='ta'`);
  before = await counts(P);
  const ex3 = await rpc(PM, 'assistant_confirm', [c3.id, c3.hash]);
  ok(ex3.status === 'failed' && ex3.error_kind === 'stale' && (await counts(P)).msgs === before.msgs, '카드를 만든 뒤 업무가 바뀌면 다시 확인받는다 (발송 0)');
  await q(`update docs set data = data || '{"마감":"2026-12-02"}' where id='ta'`);
  // 두 작업 중 하나 실패
  await ins('tb', P, { '할 일': 'B편 편집', '상태': '진행', '마감': '2026-12-02', '인계 단계': '촬영→편집' });
  const okCard = await rpc(PM, 'assistant_propose', [P, null, 'ta', '촬영', 'A편 음원 한 번 더 부탁해요', null]);
  const badCard = await rpc(PM, 'assistant_propose', [P, null, 'tb', '촬영', 'B편 음원 부탁해요', null]);
  await q(`update docs set data = data || '{"메모":"바뀜"}' where id='tb'`);
  before = await counts(P);
  const r1 = await rpc(PM, 'assistant_confirm', [okCard.id, okCard.hash]); const r2 = await rpc(PM, 'assistant_confirm', [badCard.id, badCard.hash]);
  ok(r1.status === 'succeeded' && r2.status === 'failed' && (await counts(P)).msgs - before.msgs === 1, '두 작업 중 한 건 실패: 성공 1건은 남고 실패 건은 보내지 않는다');
  const retry = await rpc(PM, 'assistant_propose', [P, null, 'tb', '촬영', 'B편 음원 부탁해요', null]);
  const r3 = await rpc(PM, 'assistant_confirm', [retry.id, retry.hash]);
  ok(r3.status === 'succeeded' && (await counts(P)).msgs - before.msgs === 2 && (await rpc(PM, 'assistant_confirm', [okCard.id, okCard.hash])).again, '실패 건만 다시 만들어 보내고, 성공 건은 다시 보내지 않는다');
  // 중간 권한 회수
  const edCard = await rpc(ED, 'assistant_propose', [P, null, 'ta', '촬영', '음원 어디 있어요?', null]);
  await q(`delete from members where project_id=$1 and user_id=$2`, [P, ED]);
  before = await counts(P);
  const r4 = await rpc(ED, 'assistant_confirm', [edCard.id, edCard.hash]);
  ok(r4.status === 'failed' && r4.error_kind === 'permission' && (await counts(P)).msgs === before.msgs, '중간에 권한이 회수되면 발송 0건');
  await log('영상팀', '편집(권한 회수 뒤)', '(카드 확인)', '-', P, before, '권한 없음 → 발송 0');
  await q(`insert into members (project_id,user_id,name,role) values ($1,$2,'박편집','편집')`, [P, ED]);
  // 막연한 '네'
  before = await counts(P);
  const yes = await say(PM, P, '네');
  ok(yes.intent === 'confirm_yes' && (await counts(P)).msgs === before.msgs, '막연한 “네”는 아무것도 승인하지 않는다');
  await log('영상팀', 'PM', '네', yes.intent, P, before, '버튼을 눌러야 실행');

  console.log('0.7.0 · 대학팀: 메신저를 고르지 않음');
  const U = (await one(UPM, `select (public.create_project('미디어론 발표','김팀장','2026-12-10','발표') ->>'project_id') id`)).id;
  await q(`insert into members (project_id,user_id,name,role) values ($1,$2,'조사원','기획'),($1,$3,'슬라이드','디자인')`, [U, UME, UDS]);
  await rpc(UPM, 'ax_apply', [U, JSON.stringify({ modules: ['stages', 'handoff', 'briefing'], handoffs: [{ stage: '조사→발표', from_role: '기획', to_role: '디자인', required_items: ['출처 링크', '분량 원고'] }] })]);
  await q(`insert into docs (id,project_id,collection,owner,data) values ('ua',$1,'tasks',$2,'{"할 일":"3장 사례 조사","상태":"진행","마감":"2026-12-02","인계 단계":"조사→발표"}')`, [U, UPM]);
  before = await counts(U);
  tr = await say(UPM, U, '내일 발표 자료 뭐가 빠졌어?');
  st = await rpc(UPM, 'ax_handoff_status', [U, '2026-12-02', null]);
  ok(st.tasks.length === 1 && st.tasks[0].items.every((i) => !i.received), '미제출 발표 자료(출처 링크·분량 원고)를 같은 계약으로 찾는다');
  await log('대학 발표팀', '팀장', '내일 발표 자료 뭐가 빠졌어?', tr.intent, U, before, '출처 링크·분량 원고 미제출');
  before = await counts(U);
  tr = await say(UPM, U, '조사 담당에게 요청해줘');
  const cp = await rpc(UPM, 'assistant_propose', [U, tr.turn_id, 'ua', '기획', '3장 출처 링크와 원고를 내일까지 올려 주세요.', null]);
  ok(cp.mode === 'copy' && cp.text.includes('출처') && (await counts(U)).proposals === 0 && (await counts(U)).msgs === 0, '메신저 미선택: 복사용 문안만, 카드·발송 0건');
  await log('대학 발표팀', '팀장', '조사 담당에게 요청해줘', tr.intent, U, before, '복사용 문안 (메신저 없음)');

  console.log('0.7.0 · 3차 명시적 반복');
  await rpc(PM, 'ax_apply', [P, JSON.stringify({ ...AX, modules: [...AX.modules, 'automation'] })]);
  const SPEC = { trigger: 'handoff_missing', stage: '촬영→편집', check_time: '09:00', days_before: 1 };
  before = await counts(P);
  let refused = 0;
  for (let i = 0; i < 10; i++) { const t = await say(PM, P, '촬영 담당에게 음원 요청 보내줘'); if ((await tryrpc(PM, 'rule_draft', [P, t.turn_id, JSON.stringify(SPEC)])).err) refused++; }
  ok(refused === 10 && (await counts(P)).active === 0, '같은 단발 요청 10회: 규칙 초안도 활성 규칙도 0');
  table.push(['영상팀', 'PM', '촬영 담당에게 음원 요청 보내줘 (×10)', 'send_request', 0, 0, (await counts(P)).active, '횟수로 반복 규칙 안 만듦']);
  for (const t of ['회의에서 지수가 "매번 보내줘"라고 했어', '앞으로 답을 짧게 해줘', '다음에도 이렇게 해줘', '음원이 빠지면 알려줘']) {
    const b = await counts(P); const r = await say(PM, P, t);
    ok((await tryrpc(PM, 'rule_draft', [P, r.turn_id, JSON.stringify(SPEC)])).err, `“${t}” → 규칙 0`);
    await log('영상팀', 'PM', t, r.intent, P, b, r.intent === 'clarify_repeat' ? '문안인지 반복 업무인지 한 번 묻기' : '규칙 없음');
  }
  ok((await counts(P)).active === 0 && (await counts(P)).drafts === 0, '장바구니·인용문·글쓰기 선호·모호한 말: 활성 규칙 0개');
  before = await counts(P);
  const del = await say(PM, P, '다음부터는 내가 안 물어봐도 챙겨줘');
  ok(del.intent === 'delegate_rule', '직접 위임');
  const rule = await rpc(PM, 'rule_draft', [P, del.turn_id, JSON.stringify(SPEC)]);
  ok(rule.status === 'draft' && rule.spec.recipient_role === '촬영' && rule.spec.items.length === 2, '초안: 인계 기준에서 대상 단계·자료·수신 역할을 채운다');
  ok((await rpc(PM, 'rule_draft', [P, del.turn_id, JSON.stringify(SPEC)])).id === rule.id, '같은 말에서는 초안 하나');
  ok((await counts(P)).active === 0, '초안만 보고 닫으면 활성 규칙 0개');
  await log('영상팀', 'PM', '다음부터는 내가 안 물어봐도 챙겨줘', del.intent, P, before, '규칙 초안만 (꺼짐)');
  const edDel = await say(ED, P, '앞으로 알아서 챙겨줘');
  const edRule = await rpc(ED, 'rule_draft', [P, edDel.turn_id, JSON.stringify(SPEC)]);
  ok((await tryrpc(ED, 'rule_activate', [edRule.id, 1])).err, '팀원(검토자 아님)은 반복 규칙을 켤 수 없다');
  ok((await tryrpc(PM, 'rule_activate', [edRule.id, 1])).err, '남의 규칙 초안은 켤 수 없다');
  ok((await tryrpc(PM, 'rule_activate', [rule.id, 2])).err, '개정 번호가 다르면 켜지 않는다');
  before = await counts(P);
  await rpc(PM, 'rule_activate', [rule.id, 1]);
  ok((await counts(P)).active === 1, '‘이 조건으로 자동화 켜기’를 누르면 1개');
  await log('영상팀', 'PM', '(화면 버튼: 이 조건으로 자동화 켜기)', '-', P, before, '활성 1');

  // 회차
  await setNow('2026-12-01T08:30:00+09:00');
  before = await counts(P);
  let run = await rpc(ED, 'run_due_rules', [P]);
  ok(run.sent === 0 && run.scheduled === 2, '기준 시각(전날 09:00) 전에는 회차만 만들고 보내지 않는다');
  const sch = (await q(`select scheduled_at from rule_occurrences where rule_id=$1 and task_id='ta'`, [rule.id])).rows[0].scheduled_at;
  ok(new Date(sch).toISOString() === '2026-12-01T00:00:00.000Z', `마감 12/2의 회차는 12/1 09:00 KST (${new Date(sch).toISOString()})`);
  await q(`insert into docs (id,project_id,collection,owner,data) values ('fb1',$1,'files',$2,'{"업무":"tb","인계 항목":"원본 영상"}'),('fb2',$1,'files',$2,'{"업무":"tb","인계 항목":"음원"}')`, [P, SH]);
  await setNow('2026-12-01T09:01:00+09:00');
  run = await rpc(ED, 'run_due_rules', [P]);
  const run2 = await rpc(SH, 'run_due_rules', [P]);
  ok(run.sent === 1 && run2.sent === 0 && run.skipped === 1, '중복 점검 2회: A편 1건만 발송, 자료가 다 온 B편은 건너뜀');
  ok((await n(`select count(*) n from docs where project_id=$1 and data->'ax'->>'rule'=$2`, [P, rule.id])) === 1, '자동 발송 메시지 1건');
  await log('영상팀', '작업 실행기', '(09:01 점검 두 번)', '-', P, before, 'A편 1건, B편 자료 도착으로 0');
  // 일정 변경·취소
  await ins('tc', P, { '할 일': 'C편 편집', '상태': '진행', '마감': '2026-12-03', '인계 단계': '촬영→편집' });
  await ins('td', P, { '할 일': 'D편 편집', '상태': '진행', '마감': '2026-12-03', '인계 단계': '촬영→편집' });
  await rpc(PM, 'run_due_rules', [P]);
  await q(`update docs set data = data || '{"상태":"취소"}' where id='tc'`);
  await q(`update docs set data = data || '{"마감":"2026-12-05"}' where id='td'`);
  await setNow('2026-12-02T09:05:00+09:00');
  before = await counts(P);
  run = await rpc(PM, 'run_due_rules', [P]);
  ok(run.sent === 0 && run.cancelled >= 2, '일정 취소·변경된 회차는 보내지 않는다');
  ok((await n(`select count(*) n from rule_occurrences where task_id='td' and occurrence_key='2026-12-05' and status='scheduled'`)) === 1, '바뀐 마감으로 새 회차를 다시 잡는다');
  // 일시 중지
  const pz = await rpc(PM, 'rule_pause', [rule.id]);
  ok(pz.status === 'paused' && pz.cancelled >= 1 && pz.already_sent === 1, '멈추면 대기 회차를 취소하고, 이미 보낸 1건은 따로 알려 준다');
  await setNow('2026-12-04T09:05:00+09:00');
  run = await rpc(PM, 'run_due_rules', [P]);
  ok(run.sent === 0 && (await one(PM, `select status from rules where id=$1`, [rule.id])).status === 'paused', '멈춘 뒤 새 발송 0건, 멈춤은 서버에 남는다 (앱을 다시 켜도 그대로)');
  await log('영상팀', 'PM', '(일정 취소·변경 → 규칙 멈춤 → 점검)', '-', P, before, '새 발송 0');
  // 대화로 중지
  await rpc(PM, 'rule_activate', [rule.id, 1]);
  before = await counts(P);
  const stop = await say(PM, P, '다음부터는 보내지 마');
  ok(stop.intent === 'stop_rule' && stop.paused.includes(rule.id) && (await counts(P)).active === 0, '“다음부터는 보내지 마”는 바로 멈춘다');
  await log('영상팀', 'PM', '다음부터는 보내지 마', stop.intent, P, before, '규칙 멈춤');
  // 도구 해제, 권한 회수, 개정
  await rpc(PM, 'rule_activate', [rule.id, 1]);
  const ap = await rpc(PM, 'ax_apply', [P, JSON.stringify(AX)]);
  ok(ap.paused_rules === 1 && (await counts(P)).active === 0, '자동화 도구를 빼면 규칙이 멈춘다');
  await rpc(PM, 'ax_apply', [P, JSON.stringify({ ...AX, modules: [...AX.modules, 'automation'], reviewers: [ED] })]);
  const edRule2 = await rpc(ED, 'rule_activate', [edRule.id, 1]);
  ok(edRule2.status === 'active', '검토자로 정한 팀원은 자기 규칙을 켤 수 있다');
  await rpc(PM, 'ax_apply', [P, JSON.stringify({ ...AX, modules: [...AX.modules, 'automation'], reviewers: [] })]);
  run = await rpc(PM, 'run_due_rules', [P]);
  ok(run.paused === 1 && (await one(PM, `select status from rules where id=$1`, [edRule.id])).status === 'paused', '승인 권한이 회수되면 실행기가 규칙을 멈춘다');
  const rv = await rpc(PM, 'rule_revise', [rule.id, JSON.stringify({ ...SPEC, check_time: '18:00' })]);
  ok(rv.revision === 2 && rv.status === 'draft' && (await tryrpc(PM, 'rule_activate', [rule.id, 1])).err, '조건을 고치면 새 개정, 다시 켤 때까지 꺼짐');
  ok((await tryrpc(PM, 'rule_revise', [rule.id, JSON.stringify({ ...SPEC, remind: true })])).err, '재알림은 아직 거절');
  ok((await as(SH, false, () => q(`select count(*)::int n from rules`))).rows[0].n === 0, '팀원은 남의 규칙을 못 본다');
  ok((await tryrpc(OUT, 'run_due_rules', [P])).err, '멤버가 아니면 실행기를 못 돌린다');
  await setNow('');

  // 대조표 (실제 DB 값)
  const md = ['# 0.7.0 가상 팀별 대화 기록 ↔ 실제 DB 결과 대조표', '',
    '`npm run test:server`가 시험 서버(PGlite, 실제 setup.sql)에서 아래 말을 실제로 넣고, 각 말 뒤의 DB 수를 세어 이 파일을 다시 쓴다. 손으로 고치지 않는다.', '',
    '| 팀 | 말한 사람 | 말 (또는 화면 동작) | 서버 판정 | 새 확인 카드 | 새 발송 메시지 | 활성 규칙 | 결과 |', '|---|---|---|---|---:|---:|---:|---|',
    ...table.map((r) => `| ${r.map((x) => String(x).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`), ''];
  fs.writeFileSync(path.join(__dirname, '..', '..', 'docs', '0.7.0-대화-DB-대조표.md'), md.join('\n'));
};
