  // ======================================================================
  // 0.7.0 AX 협업 (앱 전용. build_ui.py가 desk.js 안에 넣는다)
  //   팀 도구(AX 장바구니) · 인계 기준 · ODD AI 채팅 · 확인 카드 · 반복 규칙 · 작업 실행기
  //   화면은 묻고 보여 주기만 한다. 수신자 찾기, 권한, 실행, 반복 예약은 모두 서버 함수가 한다.
  // ======================================================================
  const AX_CARDS = [
    ["intake", "요청 접수·분류", "같은 요청이 여러 방에서 와서 누가 받았는지 다시 물어요", "메시지·요청서", "유형·중복 후보와 접수함"],
    ["stages", "단계·역할·마감", "이번 편 담당이 누구고 다음은 누구 차례인지 다시 물어요", "팀 공정과 담당", "단계별 상태판, 미배정 건과 다음 담당"],
    ["handoff", "자료·업무 인계", "자료를 넘길 때 빠진 것을 다시 물어요", "필수 자료와 인수자", "누락 검사, 보완 요청 또는 인수 기록"],
    ["schedule", "일정·자원 조율", "촬영 날짜와 장비 예약이 겹치는지 일일이 확인해요", "사람·시간대·장비 예약", "충돌 후보와 조정 가능 시간"],
    ["messenger", "프로젝트 메신저", "카톡 대화가 업무와 따로 놀아 결정이 묻혀요", "채널·스레드·공개 범위", "대화를 업무에 연결, ODD AI 보완 요청은 확인 후 프로젝트 대화방으로"],
    ["review", "파일·버전 검토", "두 사람이 서로 다른 버전에 피드백해요", "결과물·버전·검토자", "버전별 의견, 승인본과 변경 이력"],
    ["meeting", "회의·결정 정리", "회의에서 정한 일을 다시 받아 적어요", "허용된 원문", "결정·보류·업무 후보를 나누고 고른 것만 등록"],
    ["issues", "이슈·지연 신호", "왜 늦어지는지 기억에 의존해 정리해요", "마감·상태·선행 조건", "막힌 이유, 영향과 다음 조치"],
    ["briefing", "진행 브리핑", "PM이 전원에게 진행률을 물어봐요", "업무·인수·승인 기록", "PM의 결정 대기와 팀원의 오늘 할 일"],
    ["automation", "반복 업무 자동화", "매번 같은 독촉을 직접 보내요", "시작 조건·행동·예외", "직접 맡기고 버튼으로 켠 규칙만 실행, 예외에서 멈춤"],
    ["delivery", "납품·제출 확인", "최종본을 어디로 보냈는지 다시 찾아요", "승인본·수신처·제출 증빙", "보낼 자료 묶기와 접수 결과 보관"],
    ["insight", "운영 비효율 분석", "같은 단계에서 매번 막히는데 원인을 몰라요", "누적 단계 이력", "반복 대기·재작업 구간과 원인 후보"],
    ["knowledge", "팀 지식 검색", "지난 결정이 어느 회의였는지 찾느라 시간을 써요", "권한 있는 문서·결정 기록", "출처·버전과 함께 답변"]
  ];
  // 이번 버전에서 실제로 돌아가는 도구 (나머지는 선택은 되지만 '준비 중'으로 보인다)
  const AX_LIVE = ["stages", "handoff", "messenger", "meeting", "issues", "briefing", "automation"];
  const AX_PRESETS = (APP && APP.axPresets) || {};   // AX 분야 추천 조합 (shim.js에 있음: 프로젝트 만들 때와 같은 것)
  const AX_ROLES = ["PM", "기획", "디자인", "촬영", "편집"];
  const axName = (k) => (AX_CARDS.find((c) => c[0] === k) || [k, k])[1];
  const md = (iso) => (iso ? `${Number(String(iso).slice(5, 7))}/${Number(String(iso).slice(8, 10))}` : "");
  const WD = "일월화수목금토";
  const longDate = (iso) => { if (!iso) return "없음"; const d = new Date(String(iso).slice(0, 10) + "T00:00:00"); return `${String(iso).slice(0, 10)} (${WD[d.getDay()]})`; };
  const addDays = (iso, n) => { const d = new Date(String(iso).slice(0, 10) + "T00:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
  S.axEdit = null; S.axRules = {};

  // ---------------------------------------------------------------- 팀 화면: 팀 도구와 인계 기준
  function axBox(proj, pm) {
    if (!APP.features || APP.features.ax === false) return h("section", { class: "box" }, h("h2", {}, "팀 도구 (AX)"), h("div", { class: "notice", text: "팀 서버가 0.7.0 업데이트 전입니다. PM이 서버 업데이트(update-0.7.0.sql)를 한 번 실행하면 팀 도구와 ODD AI 실행이 열립니다." }));
    const ax = proj.ax || {};
    const E = S.axEdit && S.axEdit.pid === proj.id ? S.axEdit : null;
    if (E) return axEditor(proj, E);
    if (S.axRules[proj.id] === undefined) { S.axRules[proj.id] = null; APP.ax.rules(proj.id).then((r) => { S.axRules[proj.id] = r; render(); }).catch(() => { S.axRules[proj.id] = []; }); }
    const rules = S.axRules[proj.id] || [];
    const mods = ax.modules || [];
    return h("section", { class: "box ax-box", "aria-label": "팀 도구" },
      h("h2", {}, "팀 도구 (AX)", h("span", { class: "n", text: mods.length ? `${mods.length}개` : "고르지 않음" })),
      h("p", { class: "sub", text: "이 팀이 줄이고 싶은 일을 고른 결과입니다. ODD AI가 할 수 있는 일은 고른 도구와 내 권한 안으로 정해집니다." }),
      mods.length ? h("div", { class: "m", style: "display:flex;gap:6px;flex-wrap:wrap" }, mods.map((k) => h("span", { class: "pill" + (AX_LIVE.includes(k) ? " ok" : ""), text: axName(k) + (AX_LIVE.includes(k) ? "" : " (준비 중)") }))) : h("div", { class: "empty", text: pm ? "아직 고르지 않았습니다. 줄이고 싶은 일을 고르면 역할·수신자·인계 기준을 미리 보여 줍니다." : "PM이 아직 팀 도구를 고르지 않았습니다." }),
      (ax.handoffs || []).length ? h("div", { class: "field" }, "인계 기준 (단계 · 넘기는 역할 → 받는 역할 · 필수 자료)", h("div", { class: "rows" }, ax.handoffs.map((x) => h("div", { class: "row" }, h("span", { class: "pill", text: x.stage }), h("div", {}, h("div", { class: "t", text: `${x.from_role} → ${x.to_role}` }), h("div", { class: "m", text: (x.required_items || []).join(", ") })), h("span"))))) : null,
      h("div", { class: "m", text: `ODD AI 실행: ${ax.enabled ? "켜짐 (확인 카드를 눌러야 보냄)" : "꺼짐 (읽기와 문안만)"}${(ax.reviewers || []).length ? ` · 검토자 ${ax.reviewers.map((u) => (APP.members.find((m) => m.user_id === u && m.project_id === proj.id) || {}).name || "?").join(", ")}` : ""}` }),
      h("div", { class: "field" }, "반복 규칙", rules.length ? h("div", { class: "rows" }, rules.map((r) => ruleRow(r, proj))) : h("div", { class: "msg", style: "color:var(--muted)", text: "없습니다. 반복은 ODD AI에게 \"다음부터는 내가 안 물어봐도 챙겨줘\"처럼 직접 맡기고, 조건을 본 뒤 버튼으로 켤 때만 생깁니다." })),
      pm ? h("div", { class: "actions" }, h("button", { class: "btn primary", type: "button", text: mods.length ? "팀 도구 바꾸기" : "팀 도구 고르기", onclick: () => { S.axEdit = { pid: proj.id, step: 1, modules: [...mods], handoffs: JSON.parse(JSON.stringify(ax.handoffs || [])), reviewers: [...(ax.reviewers || [])], enabled: ax.enabled !== false, preset: null }; render(); } })) : null,
      flashEl("ax"));
  }
  const RULE_ST = { draft: ["초안 (꺼짐)", ""], active: ["켜짐", "ok"], paused: ["멈춤", "warn"], stopped: ["끝남", ""] };
  const ruleText = (sp, proj) => `${sp.stage} · 마감 ${sp.days_before}일 전 ${sp.check_time} (${(proj.ax || {}).tz || "Asia/Seoul"}) · ${(sp.items || []).join(", ")} 중 빠진 것이 있을 때만 · ${sp.recipient_role} 담당에게 프로젝트 대화방으로 · 재알림 없음 · 프로젝트 마감${proj.deadline ? ` ${md(proj.deadline)}` : ""}에 끝남`;
  function ruleRow(r, proj) {
    const [lab, cls] = RULE_ST[r.status] || [r.status, ""];
    const mine = r.owner === APP.uid;
    return h("div", { class: "row" }, h("span", { class: "pill " + cls, text: lab }),
      h("div", {}, h("div", { class: "t", text: `${r.spec.stage} 인계 자료 점검 (개정 ${r.revision})` }), h("div", { class: "m", text: ruleText(r.spec, proj) + (r.pause_reason ? ` · ${r.pause_reason}` : "") })),
      h("div", { class: "actions" },
        mine && ["draft", "paused"].includes(r.status) ? h("button", { class: "btn small primary", type: "button", disabled: S.busy, text: "이 조건으로 자동화 켜기", onclick: () => appAct("ax", async () => { await APP.ax.ruleActivate(r.id, r.revision); S.axRules[proj.id] = undefined; }, "켰습니다. 조건에 맞을 때만 보냅니다.") }) : null,
        r.status === "active" ? h("button", { class: "btn small", type: "button", disabled: S.busy, text: "멈추기", onclick: () => appAct("ax", async () => { const x = await APP.ax.rulePause(r.id); S.axRules[proj.id] = undefined; return x; }, "멈췄습니다. 보내기 전 대기 건은 취소했습니다.") }) : null));
  }
  function axEditor(proj, E) {
    const set = (patch) => { Object.assign(E, patch); render(); };
    const toggle = (k) => set({ modules: E.modules.includes(k) ? E.modules.filter((x) => x !== k) : [...E.modules, k] });
    const steps = h("div", { class: "seg", role: "group", "aria-label": "단계" }, ["1 줄일 일 고르기", "2 조합 미리보기", "3 역할·수신자·기준"].map((t, i) => h("button", { type: "button", "aria-pressed": String(E.step === i + 1), text: t, onclick: () => set({ step: i + 1 }) })));
    let body;
    if (E.step === 1) body = [
      h("div", { class: "actions" }, h("span", { class: "msg", style: "color:var(--muted)", text: "추천 조합:" }), Object.keys(AX_PRESETS).map((k) => h("button", { class: "chip", type: "button", "aria-pressed": String(E.preset === k), text: k, onclick: () => set({ preset: k, modules: [...AX_PRESETS[k].modules], handoffs: E.handoffs.length ? E.handoffs : JSON.parse(JSON.stringify(AX_PRESETS[k].handoffs)) }) }))),
      h("div", { class: "ax-cards" }, AX_CARDS.map(([k, name, pain, inp, out]) => h("button", { class: "ax-card", type: "button", "aria-pressed": String(E.modules.includes(k)), onclick: () => toggle(k) },
        h("strong", { text: name }), h("span", { class: "pain", text: `“${pain}”` }), h("span", { class: "io", text: `${inp} → ${out}` }), AX_LIVE.includes(k) ? null : h("span", { class: "pill", text: "준비 중" })))),
      h("div", { class: "msg", style: "color:var(--muted)", text: "담는 것만으로는 아무 메시지도 보내지 않고 반복 규칙도 켜지지 않습니다." })];
    else if (E.step === 2) {
      const mem = APP.members.filter((m) => m.project_id === proj.id);
      body = [h("div", { class: "rows" }, E.modules.map((k) => { const c = AX_CARDS.find((x) => x[0] === k); return h("div", { class: "row" }, h("span", { class: "pill" + (AX_LIVE.includes(k) ? " ok" : ""), text: c[1] }),
          h("div", {}, h("div", { class: "t", text: `${c[3]} → ${c[4]}` }), h("div", { class: "m", text: k === "messenger" ? `받는 곳: ${proj.name} 전체 대화방 (멤버 ${mem.length}명), 역할을 말하면 서버가 그 역할 팀원을 찾습니다` : k === "handoff" ? `넘길 때 대조할 목록: ${(E.handoffs || []).map((x) => x.stage).join(", ") || "다음 단계에서 정함"}` : k === "automation" ? "직접 맡긴 말 + '이 조건으로 자동화 켜기' 버튼이 있어야만 돎" : k === "briefing" ? "PM 홈: 판단 요청 · 팀원 홈: 지금 할 일과 다음 인수 건" : "" })), h("span")); })),
        E.preset && AX_PRESETS[E.preset].flow ? h("div", { class: "quote", text: `예: ${AX_PRESETS[E.preset].flow}. 자동 발송은 따로 켠 규칙이 있을 때만 합니다.` }) : null,
        !E.modules.length ? h("div", { class: "empty", text: "고른 도구가 없습니다. 1단계에서 고르세요." }) : null];
    } else {
      const mem = APP.members.filter((m) => m.project_id === proj.id && !m.is_pm);
      const hs = E.handoffs;
      const roleSel = (val, on, label) => h("select", { "aria-label": label, onchange: (e) => on(e.target.value) }, AX_ROLES.map((r) => { const o = h("option", { value: r, text: r }); if (r === val) o.selected = true; return o; }));
      body = [
        h("div", { class: "field" }, "인계 기준 (단계마다 넘길 때 꼭 있어야 하는 자료)",
          h("div", { class: "rows" }, hs.map((x, i) => h("div", { class: "row ax-ho" },
            h("input", { "aria-label": "단계 이름", value: x.stage, placeholder: "예: 촬영→편집", oninput: (e) => { x.stage = e.target.value; } }),
            h("div", { class: "ax-ho-roles" }, roleSel(x.from_role, (v) => { x.from_role = v; }, "넘기는 역할"), h("span", { text: "→" }), roleSel(x.to_role, (v) => { x.to_role = v; }, "받는 역할")),
            h("input", { "aria-label": "필수 자료 (쉼표로 구분)", value: (x.required_items || []).join(", "), placeholder: "원본 영상, 음원", oninput: (e) => { x.required_items = e.target.value.split(/[,，]/).map((t) => t.trim()).filter(Boolean); } }),
            h("button", { class: "btn small danger", type: "button", text: "빼기", onclick: () => set({ handoffs: hs.filter((_, j) => j !== i) }) })))),
          h("div", { class: "actions" }, h("button", { class: "btn small", type: "button", text: "+ 단계 더하기", onclick: () => set({ handoffs: [...hs, { stage: "", from_role: "촬영", to_role: "편집", required_items: [] }] }) }))),
        h("div", { class: "field" }, "검토자 (PM 말고 반복 규칙을 켤 수 있는 사람)", mem.length ? h("div", { class: "actions" }, mem.map((m) => h("label", { class: "chip" }, h("input", { type: "checkbox", checked: E.reviewers.includes(m.user_id), onchange: (e) => { E.reviewers = e.target.checked ? [...E.reviewers, m.user_id] : E.reviewers.filter((u) => u !== m.user_id); } }), ` ${m.name} (${m.role})`))) : h("div", { class: "msg", style: "color:var(--muted)", text: "아직 팀원이 없습니다." })),
        h("label", { class: "field" }, h("span", { text: "ODD AI 실행" }), h("span", { style: "display:flex;gap:8px;align-items:center;color:var(--ink);font-size:14px" }, h("input", { class: "toggle", type: "checkbox", id: "ax-enabled", checked: E.enabled, onchange: (e) => { E.enabled = e.target.checked; } }), "확인 카드를 누르면 보내기 (끄면 읽기와 복사용 문안만)"))];
    }
    const apply = () => {
      const handoffs = E.handoffs.filter((x) => x.stage.trim()).map((x) => ({ stage: x.stage.trim(), from_role: x.from_role, to_role: x.to_role, required_items: x.required_items }));
      appAct("ax", async () => { await APP.ax.apply(proj.id, { modules: E.modules, handoffs, reviewers: E.reviewers, enabled: E.enabled, tz: "Asia/Seoul" }); S.axEdit = null; S.axRules[proj.id] = undefined; }, "팀 도구를 적용했습니다. 메시지를 보내거나 규칙을 켜지는 않았습니다.");
    };
    return h("section", { class: "box ax-box", "aria-label": "팀 도구 고르기" },
      h("h2", {}, "팀 도구 고르기", h("span", { class: "n", text: `${E.modules.length}개 담음` })), steps, body,
      h("div", { class: "actions" },
        E.step > 1 ? h("button", { class: "btn", type: "button", text: "이전", onclick: () => set({ step: E.step - 1 }) }) : null,
        E.step < 3 ? h("button", { class: "btn primary", type: "button", text: "다음", onclick: () => set({ step: E.step + 1 }) }) : h("button", { class: "btn primary", type: "button", disabled: S.busy, text: "적용", onclick: apply }),
        h("button", { class: "btn", type: "button", text: "취소", onclick: () => { S.axEdit = null; render(); } })),
      flashEl("ax"));
  }

  // ---------------------------------------------------------------- 옆 패널: 인계 자료와 인수
  function handoffBlock(r) {
    const pname = r["프로젝트"] || "미분류";
    const ax = axOf(pname); if (!(ax.modules || []).includes("handoff") || !(ax.handoffs || []).length) return null;
    const pm = isPMof(pname), me = APP.myMember(pidOf(pname)) || {};
    const canEdit = pm || isMine(r) || r["만든 사람"] === S.me;
    const ho = handoffOf(r);
    const sel = h("label", { class: "field" }, "인계 단계", h("select", { id: "dwstage", disabled: !canEdit, onchange: (e) => run(() => updatePage(r, { "인계 단계": e.target.value }), e.target.value ? `인계 단계를 ${e.target.value}로 정했습니다.` : "인계 단계를 비웠습니다.") },
      h("option", { value: "", text: "없음" }), ax.handoffs.map((x) => { const o = h("option", { value: x.stage, text: `${x.stage} (${x.from_role} → ${x.to_role})` }); if (x.stage === r["인계 단계"]) o.selected = true; return o; })));
    if (!ho) return h("div", { class: "dw-ho" }, h("div", { class: "group-title", text: "인계" }), sel);
    const asks = S.msgs.filter((m) => m.task === r.url && m.ax).length;
    const giver = pm || me.role === ho.from_role, taker = pm || me.role === ho.to_role;
    const up = (item) => { const fin = h("input", { type: "file", hidden: true, onchange: async (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; try { toast(`${f.name} 올리는 중…`); const id = await putFile(pname, f, "인계", `${r["할 일"]} · ${item}`); await S.db.collection("files").doc(id).update({ "업무": r.url, "인계 항목": item }); toast(`${item}을(를) 올렸습니다.`); } catch (err) { toast(errText(err), null, true); } } });
      return [h("button", { class: "btn small", type: "button", text: "올리기", "aria-label": `${item} 올리기`, onclick: () => fin.click() }), fin]; };
    const acc = r["인수"];
    return h("div", { class: "dw-ho" },
      h("div", { class: "group-title" }, "인계", h("span", { text: `${ho.from_role} → ${ho.to_role}` })), sel,
      ho.items.length ? h("div", { class: "handoff-progress" },
        h("span", { text: `인계 자료 ${ho.items.filter(i => i.file).length} / ${ho.items.length} 도착` }),
        h("div", { class: "handoff-track", "aria-hidden": "true" }, ho.items.map(i =>
          h("span", { class: i.file ? "received" : "missing" })))) : null,
      h("div", { class: "rows" }, ho.items.map((i) => h("div", { class: "row" },
        h("span", { class: "pill " + (i.file ? "ok" : "warn"), text: i.file ? "업로드됨" : "수신 기록 없음" }),
        h("div", {}, h("div", { class: "t", text: i.name }), i.file ? h("div", { class: "m", text: `${i.file["이름"] || ""} · ${i.file["올린이"] || nameOf(i.file.from)}` }) : null),
        !i.file && giver ? h("div", { class: "actions" }, up(i.name)) : h("span")))),
      h("div", { class: "m", text: [`보완 요청 ${asks}회 전송`, acc ? `${acc["상태"]} · ${acc["이름"] || ""}${acc["사유"] ? ` · 사유: ${acc["사유"]}` : ""}` : "담당자 인수 전"].join(" · ") }),
      !acc && taker ? (S.drawer.partial ? h("form", { class: "quick-bar", onsubmit: (e) => { e.preventDefault(); const v = e.target.pr.value.trim(); if (!v) return; S.drawer.partial = false; run(() => updatePage(r, { "인수": { "상태": "부분 인수", "사유": v, "이름": myNameFor(pname), at: new Date().toISOString() } }), "부분 인수로 기록했습니다."); } },
          h("input", { name: "pr", id: "dwpartial", class: "quick-in", placeholder: "빠진 것과 그래도 받는 이유 (예: 음원은 임시 음원으로 시작)", "data-autofocus": "" }), h("button", { class: "btn", type: "submit", text: "부분 인수" }))
        : h("div", { class: "actions" },
          h("button", { class: "btn small primary", type: "button", disabled: S.busy || ho.missing.length > 0, title: ho.missing.length ? "빠진 자료가 있습니다. 부분 인수로 이유를 남기세요" : "", text: "인수", onclick: () => run(() => updatePage(r, { "인수": { "상태": "인수", "이름": myNameFor(pname), at: new Date().toISOString() } }), "인수로 기록했습니다.") }),
          ho.missing.length ? h("button", { class: "btn small", type: "button", text: "이유 남기고 부분 인수", onclick: () => { S.drawer.partial = true; renderDrawer(); } }) : null,
          ho.missing.length ? h("button", { class: "btn small", type: "button", text: "ODD AI로 보완 요청", onclick: () => openAI(`${r["할 일"]}에 빠진 ${ho.missing.join(", ")} ${ho.from_role} 담당에게 요청해줘`, r.url) }) : null)) : null);
  }

  // ---------------------------------------------------------------- ODD AI
  // 모델 호출부: 공급자를 바꿀 수 있는 인터페이스 하나. 기본은 규칙 기반(언어 모델 없음).
  // 모델을 붙일 때도 키는 서버에만 두고, 여기서는 그 서버를 부르는 공급자로 바꾼다. 실행·규칙 켜기 도구는 공급자에게 주지 않는다.
  const ruleProvider = {
    name: "규칙 기반 (언어 모델 없음)",
    // 말에서 역할·날짜·업무를 찾는다 (의도 판정은 서버가 한다)
    slots(text, ctx) {
      const t = String(text);
      let role = null;
      (ctx.handoffs || []).forEach((x) => { const [a, b] = String(x.stage).split("→"); if (a && t.includes(a.trim()) && /담당|팀|에게|한테/.test(t)) role = x.from_role; if (b && t.includes(b.trim())) role = role || x.to_role; });
      const rm = t.match(/(PM|기획|디자인|촬영|편집)/); if (rm) role = rm[1];
      let date = null;
      if (/오늘/.test(t)) date = todayTz(); else date = dueOf(t, todayTz());
      const tasks = ctx.tasks.filter((r) => r["할 일"] && t.includes(r["할 일"]));
      return { role, date, tasks };
    },
    // 보완 요청 문안
    write(task, missing, due, style) {
      const items = missing.join(", ");
      if (style === "short") return `${task}: ${items} ${md(due)}까지 올려 주실 수 있을까요?`;
      if (style === "polite") return `안녕하세요! ${task}에 필요한 ${items}이(가) 아직 안 보여서요. 바쁘시겠지만 ${md(due)}까지 업무에 올려 주시면 정말 감사하겠습니다.`;
      return `${task}에 필요한 ${items}이(가) 아직 안 보여요. ${md(due)}까지 업무에 올려 주실 수 있을까요?`;
    },
    rewrite(draft, how, ctx) {
      if (!ctx.lastTask || !ctx.lastMissing) return draft;
      const style = /짧|간단/.test(how) ? "short" : /정중|부드럽|공손|길|자세/.test(how) ? "polite" : null;
      return style ? this.write(ctx.lastTask["할 일"], ctx.lastMissing, ctx.reqDue, style) : draft;
    }
  };
  // "오늘·내일"은 기기 시간대가 아니라 팀 시간대(ax.tz) 기준
  const todayTz = () => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: axOf(APP.projectName(AI.pid || APP.currentProject)).tz || "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); } catch (e) { return ymd(new Date()); } };
  const provider = () => (window.oddhrModel && typeof window.oddhrModel.slots === "function" ? window.oddhrModel : ruleProvider);
  const AI = S.oddai = { open: false, pid: null, conv: null, log: [], input: "", busy: "", short: false, lastTask: null, lastMissing: null, lastRole: null, reqDue: null, draft: "", opener: null };
  const rid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const aiCtx = () => ({ handoffs: axOf(APP.projectName(AI.pid)).handoffs || [], tasks: S.data.tasks.filter((r) => pidOf(r["프로젝트"]) === AI.pid), lastTask: AI.lastTask, lastMissing: AI.lastMissing, reqDue: AI.reqDue });
  const say = (text, card) => { AI.log.push({ who: "ai", text, card: card || null, at: Date.now() }); };
  function resetAI(why) {
    AI.log.forEach((e) => { if (e.card) e.card.dead = true; });
    AI.pid = APP.currentProject; AI.conv = `c${rid()}`; AI.lastTask = AI.lastMissing = AI.lastRole = AI.reqDue = null; AI.draft = ""; AI.goal = null;
    if (why) AI.log.push({ who: "sys", text: why });
  }
  function openAI(prefill, taskId) {
    if (!APP || !S.me) return;
    AI.opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : $("oddai-fab");
    if (AI.pid !== APP.currentProject) resetAI(AI.pid ? `프로젝트가 ${APP.projectName(APP.currentProject)}(으)로 바뀌어서 이전 카드는 이제 못 써요.` : "");
    if (taskId) { const r = S.data.tasks.find((x) => x.url === taskId); if (r) { AI.lastTask = r; const ho = handoffOf(r); if (ho) { AI.lastMissing = ho.missing; AI.lastRole = ho.from_role; } } }
    if (prefill) AI.input = prefill;
    AI.open = true; renderAI(true);
  }
  function closeAI() {
    AI.open = false; renderAI();
    const back = AI.opener && document.contains(AI.opener) ? AI.opener : $("oddai-fab"); if (back) back.focus();
  }
  async function aiSend() {
    const text = AI.input.trim(); if (!text || AI.busy) return;
    const pid = AI.pid; AI.input = ""; AI.log.push({ who: "me", text }); AI.busy = "답을 만드는 중"; renderAI(true);
    const refs = [S.drawer && S.drawer.type === "task" ? S.drawer.id : null, AI.lastTask && AI.lastTask.url].filter(Boolean);
    try {
      const turn = await APP.ax.turn(pid, AI.conv, `m${rid()}`, text, S.view, refs);
      if (pid !== AI.pid) return;
      await handleTurn(turn, text);
    } catch (e) { say(`앗, 지금은 답을 못 드렸어요. ${errText(e)} 업무 화면이랑 직접 보내기는 그대로 쓰실 수 있어요.`); }
    AI.busy = ""; renderAI(true);
  }
  const pname = () => APP.projectName(AI.pid);
  async function readMissing(text, once) {
    const sl = provider().slots(text, aiCtx());
    const date = sl.date, toRole = sl.role && sl.role !== AI.lastRole ? sl.role : sl.role;
    const st = await APP.ax.handoff(AI.pid, date, toRole);
    if (!st.configured) { say(`${st.message}. ${st.reason === "criteria" ? "PM님이 팀 화면 › 팀 도구에서 단계별 필수 자료를 정해 주시면 바로 대조해 드릴게요." : "PM님이 팀 화면에서 '자료·업무 인계'를 골라 주시면 쓸 수 있어요."}`); return; }
    const tasks = st.tasks || [];
    const withMiss = tasks.filter((t) => t.items.some((i) => !i.received));
    if (withMiss[0]) {
      const r = S.data.tasks.find((x) => x.url === withMiss[0].id);
      AI.lastTask = r || { url: withMiss[0].id, "할 일": withMiss[0].title, "마감": withMiss[0].due };
      AI.lastMissing = withMiss[0].items.filter((i) => !i.received).map((i) => i.name); AI.lastRole = withMiss[0].from_role;
      const today = todayTz(); AI.reqDue = withMiss[0].due && addDays(withMiss[0].due, -1) >= today ? addDays(withMiss[0].due, -1) : today;
      AI.draft = provider().write(AI.lastTask["할 일"], AI.lastMissing, AI.reqDue, AI.short ? "short" : null);
    }
    say(tasks.length ? `${date ? `${longDate(date)} 마감` : "열린"} 인계 업무 ${tasks.length}건 찾아봤어요. ${withMiss.length ? `그중 ${withMiss.length}건에 빠진 자료가 있어요.` : "빠진 자료는 없어요. 잘 챙겨졌네요!"}` : `${date ? `${longDate(date)} 마감인` : ""} 인계 업무가 ${pname()}에는 없어요.`,
      { type: "handoff", st, once });
  }
  async function handleTurn(turn, text) {
    const it = turn.intent;
    if (turn.duplicate) { say("이 말은 이미 처리했어요. 한 번 더 보내지는 않았어요."); return; }
    // 목표: "목표: 캠페인 영상 납품" → 완수까지의 과업을 묻고, 답을 과업 목록으로 정리해 확인받는다
    if (AI.goal && AI.goal.stage === "steps" && ["free", "read_tasks", "edit_draft"].includes(it)) {
      const steps = String(text).split(/\s*(?:,|，|→|->|\/|그리고|다음에|그 다음|\n|·)\s*/).map((x) => x.replace(/^\d+[.)]\s*/, "").trim()).filter((x) => x.length >= 1).slice(0, 12);
      if (steps.length < 2) { say("과업을 두 개 이상 순서대로 알려 주세요. 예: 기획, 촬영, 편집, 납품"); return; }
      AI.goal = { stage: "confirm", title: AI.goal.title, steps };
      say(`'${AI.goal.title}'을(를) 이렇게 ${steps.length}개 과업으로 나눌게요. 맞으면 아래 버튼을 눌러 주세요.`, { type: "goal", title: AI.goal.title, steps }); return;
    }
    const gm = String(text).match(/^\s*목표\s*[:：]?\s*(.+)$/) || String(text).match(/^(.+?)(?:을|를)?\s*목표로\s*(?:세워|잡아|정해|할게|하자|해)/);
    if (gm && !["stop_rule", "delegate_rule", "send_request"].includes(it)) {
      AI.goal = { stage: "steps", title: gm[1].replace(/(?:으로|로)?\s*(?:세워|잡아|정해)\s*줘?\.?$/, "").trim().slice(0, 60) };
      say(`좋아요, 목표는 '${AI.goal.title}'이에요. 이 목표를 완료하려면 어떤 일을 어떤 순서로 해야 하나요? 쉼표로 이어서 말씀해 주세요. (예: 기획, 촬영, 편집, 납품)`); return;
    }
    if (it === "read_missing") return readMissing(text);
    if (it === "conditional_once") { await readMissing(text, true); say("이번 건만 지금 확인해 봤어요. 앞으로도 계속 챙겨 드릴까요? 그렇다면 \"다음부터는 내가 안 물어봐도 챙겨줘\"라고 말씀해 주세요. 반복 규칙은 아직 안 만들었어요."); return; }
    if (it === "send_request") return proposeSend(turn, text);
    if (it === "edit_draft") {
      const open = [...AI.log].reverse().find((e) => e.card && e.card.type === "send" && e.card.status === "proposed" && !e.card.dead);
      const base = open ? open.card.data.text : AI.draft;
      if (!base) { say("아직 고칠 문안이 없어요. 먼저 \"뭐가 빠졌어?\"라고 물어봐 주세요."); return; }
      const next = provider().rewrite(base, text, aiCtx());
      AI.draft = next;
      if (open) { await reviseCard(open.card, next); return; }
      say(`이렇게 고쳐 봤어요. 아직 보내진 않았어요.\n${next}`); return;
    }
    if (it === "cancel_send") {
      const open = AI.log.filter((e) => e.card && e.card.type === "send" && e.card.status === "proposed" && !e.card.dead);
      open.forEach((e) => { e.card.status = "cancelled"; APP.ax.cancel(e.card.data.id).catch(() => {}); });
      say(open.length ? `알겠어요, 열려 있던 카드 ${open.length}개를 취소했어요. 아무것도 안 보냈어요.` : "보낼 카드가 없어요. 아무것도 안 보냈으니 걱정 마세요."); return;
    }
    if (it === "style_pref") { AI.short = true; say("좋아요, 앞으로는 짧게 말씀드릴게요. (말투만 바꾼 거라 반복 규칙은 안 만들었어요.)"); return; }
    if (it === "clarify_repeat") { say("하나만 여쭤볼게요! 다음에도 이렇게 쓰라는 '문안' 말씀이세요, 아니면 같은 요청을 '반복해서 보내는 일'이세요?", { type: "choice", options: [["문안만 기억", "알겠어요, 다음 요청 문안도 이 말투로 쓸게요. 반복해서 보내지는 않아요."], ["반복 업무", "반복을 맡기시려면 \"다음부터는 내가 안 물어봐도 챙겨줘\"라고 말씀해 주세요. 조건을 먼저 보여 드리고, 버튼을 누르셔야 켜져요."]] }); return; }
    if (it === "delegate_rule") return draftRule(turn);
    if (it === "stop_rule") { const n = (turn.paused || []).length; S.axRules[AI.pid] = undefined; say(n ? `네, 반복 규칙 ${n}개를 멈췄습니다. 보내려고 기다리던 건은 취소했고, 이미 보낸 기록은 그대로 남겨 뒀어요.` : "멈출 반복 규칙이 없어요. 지금 켜져 있는 자동 발송도 없어요."); return; }
    if (it === "confirm_yes") { say("헷갈리지 않게 말씀드리면, 보내기는 카드의 '보내기' 버튼으로만, 반복 규칙은 '이 조건으로 자동화 켜기' 버튼으로만 해요. 그래서 방금 '네'로는 아무것도 보내거나 켜지 않았습니다."); return; }
    if (it === "postpone") { say("기한 바꾸기는 아직 제가 못 해요. 업무를 열어서 마감을 바꿔 주세요.", AI.lastTask ? { type: "open", task: AI.lastTask.url } : null); return; }
    if (it === "read_owner") {
      const sl = provider().slots(text, aiCtx()); const mem = APP.members.filter((m) => m.project_id === AI.pid && (!sl.role || m.role === sl.role));
      say(mem.length ? `${pname()} ${sl.role ? sl.role + " 담당" : "멤버"}: ${mem.map((m) => `${m.name}(${m.role}${m.is_pm ? "·PM" : ""})`).join(", ")}` : `${sl.role || ""} 담당 팀원이 아직 없어요.`); return;
    }
    if (it === "read_tasks") {
      const mine = S.data.tasks.filter((r) => pidOf(r["프로젝트"]) === AI.pid && isMine(r) && ["대기", "진행", "막힘", "검토 요청"].includes(statusOf(r))).sort((a, b) => (dday(a["마감"]) ?? 999) - (dday(b["마감"]) ?? 999));
      say(mine.length ? `맡고 계신 업무 ${mine.length}건이에요 (마감 순): ${mine.slice(0, 6).map((r) => `${r["할 일"]}${r["마감"] ? `(${md(r["마감"])})` : ""} · ${statusOf(r)}`).join(" / ")}` : "지금 맡고 계신 업무가 없어요. 여유 있는 날이네요!"); return;
    }
    // 자유 대화
    if (/(문안|초안|써\s?줘|적어\s?줘|작성)/.test(text)) {
      if (!AI.lastTask || !AI.lastMissing) { say("어떤 업무 문안인지 먼저 알려 주세요. 예를 들면 \"내일 편집에 뭐가 빠졌어?\"처럼요."); return; }
      AI.draft = provider().write(AI.lastTask["할 일"], AI.lastMissing, AI.reqDue, AI.short ? "short" : null);
      say(`문안 써 봤어요. 아직 보내진 않았어요. 보내시려면 "그걸 ${AI.lastRole || "촬영"} 담당에게 보내"라고 해 주세요.\n${AI.draft}`); return;
    }
    if (/(회의|원온원|미팅|결정)/.test(text)) { say("회의 기록 찾기는 아직 제가 못 해요. 회의 화면에서 직접 봐 주세요. (원온원 노트는 제가 읽지 않아요.)"); return; }
    say(AI.short ? "빠진 자료 찾기, 보완 요청, 담당자·내 업무 보기, 반복 맡기기를 도와드려요." : "이런 걸 도와드릴 수 있어요. \"내일 편집에 뭐가 빠졌어?\", \"그걸 촬영 담당에게 보내\", \"더 짧게\", \"편집 담당이 누구야?\", \"내 업무 뭐 있어?\". 반복해서 챙길 일은 \"다음부터는 내가 안 물어봐도 챙겨줘\"처럼 맡겨 주세요.");
  }
  async function proposeSend(turn, text) {
    const sl = provider().slots(text, aiCtx());
    if (sl.tasks.length > 1) { say("같은 이름의 업무가 여러 개 있어요. 어떤 건지 골라 주실래요?", { type: "pick", tasks: sl.tasks.map((r) => r.url) }); return; }
    if (sl.tasks.length === 1) { AI.lastTask = sl.tasks[0]; const ho = handoffOf(sl.tasks[0]); if (ho) { AI.lastMissing = ho.missing; AI.lastRole = ho.from_role; } }
    const role = sl.role || AI.lastRole;
    if (!role) { say("누구에게 보낼까요? 예를 들면 \"촬영 담당에게 보내\"처럼 말씀해 주세요."); return; }
    if (!AI.draft && AI.lastTask && AI.lastMissing) { const today = todayTz(); AI.reqDue = AI.reqDue || today; AI.draft = provider().write(AI.lastTask["할 일"], AI.lastMissing, AI.reqDue, AI.short ? "short" : null); }
    if (!AI.draft) { say("보낼 내용이 아직 없어요. 먼저 \"뭐가 빠졌어?\"라고 물어보시거나 문안을 적어 주세요."); return; }
    const card = await APP.ax.propose(AI.pid, turn.turn_id, AI.lastTask && AI.lastTask.url, role, AI.draft, AI.reqDue);
    if (card.mode === "copy") { say(`${card.reason}. 그래서 보내지는 않고, 복사해서 쓰실 수 있게 문안만 드릴게요.`, { type: "copy", data: card }); return; }
    say(`확인 카드를 만들었어요. '보내기'를 누르시기 전에는 아무한테도 안 가요.`, { type: "send", status: "proposed", data: card });
  }
  async function reviseCard(c, text) {
    try {
      const next = await APP.ax.revise(c.data.id, text, c.data.due);
      c.status = "superseded";
      if (next.mode === "copy") { say(`${next.reason}. 복사해서 쓰실 수 있게 문안만 드릴게요.`, { type: "copy", data: next }); return; }
      say(`문안 고쳐서 새 카드(버전 ${next.version})로 바꿨어요. 이전 카드는 이제 못 써요.`, { type: "send", status: "proposed", data: next });
    } catch (e) { say(errText(e)); }
  }
  async function confirmCard(c) {
    if (c.status === "executing") return;
    c.status = "executing"; renderAI();
    try {
      const r = await APP.ax.confirm(c.data.id, c.data.hash);
      c.result = r;
      c.status = r.status === "succeeded" ? "succeeded" : r.status === "rejected" ? "rejected" : "failed";
      if (c.status === "succeeded") APP.reload().catch(() => {});   // 보낸 메시지를 바로 대화방에 (실시간이 늦어도)
    } catch (e) { c.status = "checking"; c.result = { reason: "서버 답을 못 받았어요. '결과 확인'을 누르시면 확인해 드릴게요. 이미 보냈다면 두 번 보내지 않아요." }; }
    renderAI();
  }
  async function draftRule(turn) {
    const ax = axOf(pname());
    const stage = (AI.lastTask && AI.lastTask["인계 단계"]) || ((ax.handoffs || [])[0] || {}).stage;
    if (!stage) { say("어떤 인계를 챙길지 아직 모르겠어요. PM님이 팀 화면에서 인계 기준을 먼저 정해 주셔야 해요."); return; }
    try {
      const rule = await APP.ax.ruleDraft(AI.pid, turn.turn_id, { trigger: "handoff_missing", stage, check_time: "09:00", days_before: 1 });
      S.axRules[AI.pid] = undefined;
      say("이 조건으로 챙길까요? 아래 버튼을 누르셔야 켜져요. 그냥 닫으시면 켜지지 않아요.", { type: "rule", data: rule });
    } catch (e) { say(errText(e)); }
  }
  function cardEl(e) {
    const c = e.card; if (!c) return null;
    const dead = c.dead ? h("div", { class: "msg err", text: "프로젝트가 바뀌어서 이 카드는 이제 못 써요." }) : null;
    if (c.type === "handoff") return h("div", { class: "ai-card" }, h("div", { class: "m", text: `기준 시각 ${hm(c.st.as_of)} · ${pname()} · 근거: 업무 기록과 드라이브` }),
      (c.st.tasks || []).map((t) => h("div", { class: "ai-ho" }, h("button", { class: "t linklike", type: "button", text: `${t.title} (${md(t.due)} · ${t.stage})`, onclick: () => openTask(t.id) }),
        h("div", { class: "m" }, t.items.map((i) => h("span", { class: "pill " + (i.received ? "ok" : "warn"), text: `${i.name} ${i.received ? "업로드됨" : "수신 기록 없음"}` })),
          h("span", { class: "pill", text: `보완 요청 ${(t.requests || {}).count || 0}회` }), h("span", { class: "pill", text: t.accepted ? `${t.accepted["상태"]}` : "인수 전" })))), dead);
    if (c.type === "goal") return h("div", { class: "ai-card" },
      h("ol", { style: "margin:0;padding-left:20px" }, c.steps.map((x) => h("li", { text: x }))),
      c.made ? h("div", { class: "msg ok", text: "목표와 과업을 만들었어요. 목표 화면에서 진행률을 볼 수 있어요." }) : null, c.err ? h("div", { class: "msg err", text: c.err }) : null, c.dead ? h("div", { class: "msg err", text: "프로젝트가 바뀌어서 이 카드는 이제 못 써요." }) : null,
      !c.made && !c.dead ? h("div", { class: "actions" },
        h("button", { class: "btn small primary", type: "button", text: "이 과업으로 목표 만들기", onclick: async () => { try { await makeGoal(c.title, c.steps); c.made = true; AI.goal = null; } catch (x) { c.err = errText(x); } renderAI(); } }),
        h("button", { class: "btn small", type: "button", text: "다시 말하기", onclick: () => { AI.goal = { stage: "steps", title: c.title }; c.dead = true; say("다시 순서대로 말씀해 주세요."); renderAI(true); } })) : h("div", { class: "actions" }, c.made ? h("button", { class: "btn small", type: "button", text: "목표 화면 열기", onclick: () => { closeAI(); go("goals"); } }) : null));
    if (c.type === "copy") return h("div", { class: "ai-card" }, h("div", { class: "quote", text: c.data.text }),
      h("div", { class: "m", text: `받을 사람: ${(c.data.recipients || []).map((x) => x.name).join(", ") || "-"} · 발송 0건` }),
      h("div", { class: "actions" }, h("button", { class: "btn small", type: "button", text: "문안 복사", onclick: async (ev) => { try { await navigator.clipboard.writeText(c.data.text); ev.target.textContent = "복사했습니다"; } catch (x) { ev.target.textContent = "길게 눌러 복사하세요"; } } })));
    if (c.type === "choice") return h("div", { class: "actions" }, c.options.map(([l, reply]) => h("button", { class: "btn small", type: "button", disabled: c.picked, text: l, onclick: () => { c.picked = true; say(reply); renderAI(); } })));
    if (c.type === "open") return h("div", { class: "actions" }, h("button", { class: "btn small", type: "button", text: "업무 열기", onclick: () => openTask(c.task) }));
    if (c.type === "pick") return h("div", { class: "rows" }, c.tasks.map((id) => { const r = S.data.tasks.find((x) => x.url === id) || {}; return h("button", { class: "row", type: "button", onclick: () => { AI.lastTask = r; const ho = handoffOf(r); if (ho) { AI.lastMissing = ho.missing; AI.lastRole = ho.from_role; } say(`${r["할 일"]} (${r["프로젝트"]}, ${md(r["마감"]) || "마감 없음"})로 할게요. 다시 "보내"라고 해 주세요.`); renderAI(); } }, h("span", { class: "pill", text: md(r["마감"]) || "-" }), h("div", {}, h("div", { class: "t", text: r["할 일"] }), h("div", { class: "m", text: r["프로젝트"] })), h("span")); }));
    if (c.type === "rule") {
      const r = c.data, proj = APP.projects.find((p) => p.id === r.project_id) || {};
      const canOn = !c.dead && r.status === "draft" && !c.activated;
      return h("div", { class: "ai-card rule" },
        h("dl", { class: "kv" },
          h("dt", { text: "적용 프로젝트" }), h("dd", { text: proj.name || "-" }),
          h("dt", { text: "대상" }), h("dd", { text: `${r.spec.stage} 인계 업무 (${(r.spec.items || []).join(", ")})` }),
          h("dt", { text: "시점·시간대" }), h("dd", { text: `마감 ${r.spec.days_before}일 전 ${r.spec.check_time} · ${r.tz}` }),
          h("dt", { text: "조건" }), h("dd", { text: "필수 자료 중 빠진 것이 있을 때만 (다 오면 건너뜀)" }),
          h("dt", { text: "수신자" }), h("dd", { text: `${r.spec.recipient_role} 담당 (${APP.members.filter((m) => m.project_id === r.project_id && m.role === r.spec.recipient_role).map((m) => m.name).join(", ") || "없음"}) · 프로젝트 대화방` }),
          h("dt", { text: "재알림" }), h("dd", { text: "없음 (한 회차에 한 번)" }),
          h("dt", { text: "종료" }), h("dd", { text: proj.deadline ? `프로젝트 마감 ${longDate(proj.deadline)}` : "프로젝트를 끝낼 때" })),
        c.activated ? h("div", { class: "msg ok", text: "켜졌어요! 멈추고 싶으시면 \"다음부터는 보내지 마\"라고 하시거나 팀 화면에서 '멈추기'를 눌러 주세요." }) : null,
        c.err ? h("div", { class: "msg err", text: c.err }) : null, dead,
        canOn ? h("div", { class: "actions" }, h("button", { class: "btn small primary", type: "button", text: "이 조건으로 자동화 켜기", onclick: async () => { try { await APP.ax.ruleActivate(r.id, r.revision); c.activated = true; c.err = null; S.axRules[r.project_id] = undefined; } catch (x) { c.err = errText(x); } renderAI(); } })) : null);
    }
    if (c.type === "send") {
      const d = c.data, st = c.dead ? "dead" : c.status;
      const res = c.result || {};
      return h("div", { class: "ai-card send", "data-card": d.id },
        h("div", { class: "m" }, h("strong", { text: `보완 요청 확인 카드 · 버전 ${d.version}` })),
        h("dl", { class: "kv" },
          h("dt", { text: "받는 사람" }), h("dd", { text: (d.recipients || []).map((x) => `${x.name} (${x.role})`).join(", ") }),
          h("dt", { text: "보낼 곳" }), h("dd", { text: `${pname()} ${d.channel}` }),
          h("dt", { text: "관련 업무" }), h("dd", { text: d.task ? d.task.title : "없음" }),
          h("dt", { text: "요청 기한" }), h("dd", { text: longDate(d.due) }),
          h("dt", { text: "카드 만료" }), h("dd", { text: hm(d.expires_at) })),
        c.editing ? h("textarea", { id: `ai-edit-${d.id}`, class: "quick-in", rows: 3, value: d.text, "aria-label": "문안 고치기" }) : h("div", { class: "quote", text: d.text }),
        st === "proposed" ? h("div", { class: "actions" },
          c.editing ? h("button", { class: "btn small primary", type: "button", text: "고친 문안으로 새 카드", onclick: () => { const v = ($(`ai-edit-${d.id}`) || {}).value || ""; c.editing = false; if (v.trim() && v.trim() !== d.text) reviseCard(c, v.trim()).then(renderAI); else renderAI(); } })
            : h("button", { class: "btn small primary", type: "button", text: "보내기", onclick: () => confirmCard(c) }),
          c.editing ? null : h("button", { class: "btn small", type: "button", text: "문안 고치기", onclick: () => { c.editing = true; renderAI(); } }),
          h("button", { class: "btn small", type: "button", text: "취소", onclick: () => { c.status = "cancelled"; APP.ax.cancel(d.id).catch(() => {}); renderAI(); } })) : null,
        st === "executing" ? h("div", { class: "msg", text: "보내는 중이에요…" }) : null,
        st === "succeeded" ? h("div", { class: "msg ok" }, `보냈어요! (발송 1건, 실행 기록 ${String(res.execution_id || "").slice(0, 8)}) `, h("a", { href: res.link || "#messages", text: "보낸 메시지 열기" })) : null,
        st === "checking" ? h("div", {}, h("div", { class: "msg", text: res.reason }), h("button", { class: "btn small", type: "button", text: "결과 확인", onclick: () => { c.status = "proposed"; confirmCard(c); } })) : null,
        ["failed", "rejected"].includes(st) ? h("div", { class: "msg err", text: `안 보냈어요. ${res.reason || ""}` }) : null,
        st === "superseded" ? h("div", { class: "msg", style: "color:var(--muted)", text: "고친 새 카드로 바뀌었어요." }) : null,
        st === "cancelled" ? h("div", { class: "msg", style: "color:var(--muted)", text: "취소했어요. 안 보냈어요." }) : null, dead);
    }
    return null;
  }
  function ensureFab() {
    let fab = $("oddai-fab");
    if (APP.features && APP.features.ax === false) { if (fab) fab.remove(); return null; }   // 서버가 0.7.0 전이면 버튼을 띄우지 않는다
    if (!fab) {
      fab = h("button", { id: "oddai-fab", class: "oddai-fab", type: "button", "aria-label": "ODD AI 채팅 열기", title: "ODD AI", onclick: () => (AI.open ? closeAI() : openAI()) });
      fab.innerHTML = APP.logo || "";
      document.body.appendChild(fab);
    }
    fab.setAttribute("aria-expanded", String(AI.open));
    return fab;
  }
  function renderAI(focus) {
    if (!APP || !S.me || !ensureFab()) return;
    const host = layer("oddai");
    const sc = host.querySelector(".ai-log"), top = sc ? sc.scrollTop : null;
    host.textContent = ""; host.className = AI.open ? "open" : "";
    if (!AI.open) return;
    const panel = h("aside", { class: "ai-panel", role: "dialog", "aria-label": "ODD AI", "aria-modal": "false" },
      h("div", { class: "sheet-head" }, h("strong", { text: "ODD AI" }), h("span", { class: "pill", text: pname() || "프로젝트 없음" }), h("span", { class: "kbd", text: "Esc" }), h("button", { class: "x", type: "button", "aria-label": "ODD AI 닫기", text: "×", onclick: closeAI })),
      h("div", { class: "m ai-scope", text: `${provider().name} · 읽기와 문안은 바로, 보내기는 카드 확인 후, 반복은 직접 맡기고 버튼으로 켤 때만${AI.lastTask ? ` · 참조 업무: ${AI.lastTask["할 일"]}` : ""}` }),
      h("div", { class: "ai-log", "aria-live": "polite" }, AI.log.length ? AI.log.map((e) => e.who === "sys" ? h("div", { class: "msg", style: "color:var(--muted);text-align:center", text: e.text }) :
        h("div", { class: "bubble-row" + (e.who === "me" ? " mine" : "") }, h("div", { class: "bubble" }, h("div", { class: "txt", text: e.text, style: "white-space:pre-wrap" }), cardEl(e)))) :
        h("div", { class: "actions" }, ["내 업무 뭐 있어?", "내일 인계에 뭐가 빠졌어?"].map(question =>
          h("button", { type: "button", class: "chip", text: question, onclick: () => { AI.input = question; renderAI(true); } }))),

        AI.busy ? h("div", { class: "msg", style: "color:var(--muted)", text: `${AI.busy}…` }) : null),
      h("form", { class: "quick-bar ai-input", onsubmit: (ev) => { ev.preventDefault(); aiSend(); } },
        h("textarea", { id: "oddai-in", class: "quick-in", rows: 1, "aria-label": "ODD AI에게 보낼 말", placeholder: "메시지 (Enter 보내기, Esc 닫기)", value: AI.input, oninput: (ev) => { AI.input = ev.target.value; }, onkeydown: (ev) => { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); aiSend(); } } }),
        h("button", { class: "btn primary", type: "submit", disabled: !!AI.busy, text: "보내기" })));
    host.appendChild(panel);
    const lg = host.querySelector(".ai-log"); if (lg) lg.scrollTop = focus || top === null ? lg.scrollHeight : top;
    if (focus) { const t = $("oddai-in"); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
  }
  // Esc: 패널 안에서 누르면 닫기만 한다 (보내거나 승인하지 않음). 다른 층(옆 패널 등)보다 먼저 처리
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !AI.open) return;
    const a = document.activeElement;
    if (a && a.closest && a.closest("#oddai")) { e.preventDefault(); e.stopImmediatePropagation(); closeAI(); }
  }, true);
  // 모바일: 키보드가 올라오면 버튼을 숨겨 입력란·하단 탐색과 겹치지 않게
  if (window.visualViewport) window.visualViewport.addEventListener("resize", () => { const f = $("oddai-fab"); if (f) f.classList.toggle("kb", window.visualViewport.height < window.innerHeight * 0.75 && !AI.open); });

  // 메시지 링크 (#messages?m=<id>): 그 메시지가 있는 대화방을 연다
  function focusMessage(id) {
    const m = S.msgs.find((x) => x.url === id);
    if (!m) { S.chat.pendingMsg = id; return; }
    const pid = pidOf(m["프로젝트"]);
    S.chat.ch = m.to ? `d:${m.to === S.me ? m.from : m.to}` : m.team ? `t:${pid}:${m.team}` : `p:${pid}`;
    S.chat.list = false;
  }

  // ---------------------------------------------------------------- 목표와 진행률
  // 목표 하나에 과업 여러 개 (과업은 tasks에 '목표 id'와 '목표 순서'로 묶인다). 진행률 = 과업 진행률의 평균
  async function makeGoal(title, steps) {
    const pn = APP.projectName(AI.pid), gid = `g${rid()}`, ids = steps.map(() => `t${rid()}`);
    for (let i = 0; i < steps.length; i++)
      await S.db.collection("tasks").doc(ids[i]).set({ "할 일": steps[i], "상태": "대기", "프로젝트": pn, "담당 역할": "미정", "출처": "목표", "작성": "사람 작성", "목표 id": gid, "목표 순서": i + 1, "긴급도": "보통" });
    // 목표 화면의 기존 '연결 과업' 평균 계산과 같은 방식으로 묶는다 (진행률 확인 질문에서도 빠진다)
    await S.db.collection("goals").doc(gid).set({ "목표": title, "프로젝트": pn, "상태": "진행 중", "진행률": 0, "연결 과업": ids, "만든 곳": "ODD AI" });
  }
  const taskPct = (r) => { const st = statusOf(r); return st === "완료" ? 100 : st === "진행" || st === "검토 요청" || st === "막힘" ? Math.max(0, Math.min(100, Number(r["작업 진척"]) || 0)) : 0; };
  const fmtPct = (v) => `${Math.round(v * 10) / 10}%`;
  function goalProgressBox() {
    if (!APP) return null;
    const linked = (g) => S.data.tasks.filter((r) => r["목표 id"] === g.url || (Array.isArray(g["연결 과업"]) && g["연결 과업"].includes(r.url)));
    const goals = S.data.goals.filter((g) => linked(g).length);
    if (!goals.length) return h("section", { class: "box", "aria-label": "목표 진행률" }, h("h2", {}, "목표 진행률"),
      h("p", { class: "sub", text: "ODD AI에게 \"목표: 캠페인 영상 납품\"처럼 말하면 완수까지의 과업을 물어보고, 과업이 진행될 때마다 진행률을 %로 보여 드려요." }),
      h("div", { class: "actions" }, h("button", { class: "btn small", type: "button", text: "ODD AI로 목표 세우기", onclick: () => openAI("목표: ") })));
    return h("section", { class: "box", "aria-label": "목표 진행률" }, h("h2", {}, "목표 진행률", h("span", { class: "n", text: `${goals.length}개` })),
      goals.map((g) => {
        const ts = linked(g).sort((a, b) => (a["목표 순서"] || 0) - (b["목표 순서"] || 0));
        const pct = ts.reduce((n, r) => n + taskPct(r), 0) / ts.length, done = ts.filter((r) => statusOf(r) === "완료").length;
        const next = ts.find((r) => statusOf(r) !== "완료");
        return h("div", { class: "goal-prog" },
          h("div", { class: "goal-head" }, h("strong", { text: g["목표"] || "(목표)" }), h("span", { class: "goal-pct", text: fmtPct(pct) })),
          h("div", { class: "goal-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(pct)), "aria-label": `${g["목표"]} 진행률` }, h("span", { style: `width:${pct}%` })),
          h("div", { class: "m", text: `${ts.length}개 과업 중 ${done}개 완료${next ? ` · 다음 행동: ${next["할 일"]} ${statusOf(next) === "대기" ? "시작하기" : "이어서 하기"}` : " · 모두 끝났어요"}` }),
          h("div", { class: "rows" }, ts.map((r) => h("button", { class: "row", type: "button", onclick: () => openTask(r.url) },
            h("span", { class: "pill" + (statusOf(r) === "완료" ? " ok" : ""), text: fmtPct(taskPct(r)) }), h("div", {}, h("div", { class: "t", text: r["할 일"] }), h("div", { class: "m", text: statusOf(r) })), h("span")))));
      }));
  }

  // 작업 실행기: 앱이 열려 있으면 1분마다 서버의 run_due_rules를 부른다 (보낼지, 몇 번인지는 서버가 정한다)
  let runTimer = null;
  function startRunner() {
    if (runTimer || !APP) return;
    const tick = () => {
      if (!S.me || !APP.features || APP.features.ax === false) return;
      APP.projects.filter((p) => p.ax && p.ax.enabled && (p.ax.modules || []).includes("automation")).forEach((p) => APP.ax.runDue(p.id).then((r) => { if (r && (r.sent || r.paused)) S.axRules[p.id] = undefined; }).catch(() => {}));
    };
    setTimeout(tick, 1500); runTimer = setInterval(tick, 60000);
  }
  if (APP) APP.onChange(() => {
    if (AI.pid && AI.pid !== APP.currentProject) { resetAI(`프로젝트가 ${APP.projectName(APP.currentProject)}(으)로 바뀌어서 이전 카드와 자료는 이제 못 써요.`); if (AI.open) renderAI(); }
    if (S.chat.pendingMsg) { const id = S.chat.pendingMsg; S.chat.pendingMsg = null; focusMessage(id); }
    if (S.me && APP.projects.length) { ensureFab(); startRunner(); }   // 패널은 다시 그리지 않는다 (입력 중 초점 유지)
  });
