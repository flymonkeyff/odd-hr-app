  // ======================================================================
  // 0.8.0 이어달리기 (앱 전용. build_ui.py가 desk.js 안에 넣는다)
  //   내 차례 · 캘린더 · 우리 팀 · 흐름 자세히
  //   흐름의 단계 하나 = tasks 문서 하나. 서버 구조는 그대로 두고 아래 칸만 더 쓴다.
  //     "흐름"(같은 흐름끼리 묶는 id) "흐름 이름" "순서"(0부터) "흐름 마감"(따로 정한 전체 마감. 없으면 프로젝트 마감)
  //     "할 일 목록" [{t, ok}]  "넘길 것" [이름]  "직접 전함" {이름: true}  "막힌 이유"  "고칠 것"
  //   지금 누구 차례인지는 저장하지 않고 계산한다: 앞에서부터 끝나지 않은 첫 단계가 지금 차례다.
  //   상태 "넘김" = 담당자가 끝내고 다음 사람에게 넘김 ("완료"는 지금처럼 PM만 쓴다)
  // ======================================================================
  const FL_IC = APP ? APP.icons : {}, FL_RC = APP ? APP.roleClass : {};
  const flIcon = (n, s) => APP.icon(n, s || 18);
  const flDone = (r) => ["완료", "넘김"].includes(statusOf(r));
  const flRole = (r) => h("span", { class: "fl-role " + (FL_RC[r] || ""), text: r || "미정" });
  const flNice = (iso) => prettyDate(iso);
  const flJosa = (w, a, b) => { const c = String(w).charCodeAt(String(w).length - 1) - 0xAC00; return w + (c >= 0 && c < 11172 ? (c % 28 ? a : b) : b); };
  const flLeft = (iso) => { const n = dday(iso); return n === null ? "기한 없음" : n < 0 ? `${-n}일 늦었어요` : n === 0 ? "오늘까지" : n === 1 ? "내일까지" : `${flNice(iso)}까지 · ${n}일 남았어요`; };
  const flLate = (r) => !flDone(r) && (dday(r["마감"]) ?? 1) < 0;
  const FL = S.fl = { pid: null, fin: null, why: null, miss: null, back: null, link: null, sel: null, day: null, mon: null, all: false, role: "", proj: "" };

  function flows() {
    const by = new Map();
    S.data.tasks.forEach((r) => { if (!r["흐름"] || statusOf(r) === "기각") return; if (!by.has(r["흐름"])) by.set(r["흐름"], []); by.get(r["흐름"]).push(r); });
    return [...by.entries()].map(([id, steps]) => {
      steps.sort((a, b) => (a["순서"] || 0) - (b["순서"] || 0));
      const a = steps[0], pname = a["프로젝트"];
      return { id, steps, project: pname, name: a["흐름 이름"] || pname, own: !!a["흐름 마감"], due: a["흐름 마감"] || (PROJECT_DEADLINES[pname] || [])[0] || "", cur: steps.findIndex((r) => !flDone(r)) };
    });
  }
  const flowOf = (r) => (r["흐름"] ? flows().find((f) => f.id === r["흐름"]) || null : null);
  const flNow = (r) => { const f = flowOf(r); return !f || f.steps[f.cur] === r; };      // 흐름에 든 일이면 지금 차례인지
  const flWho = (r) => r["담당자"] || membersOf(r["프로젝트"]).filter((m) => m.role === r["담당 역할"]).map((m) => m.name).join("·") || `${r["담당 역할"] || "미정"} 담당`;
  const flGives = (r) => (r["넘길 것"] || []).map((n) => { const file = S.files.find((f) => f["업무"] === r.url && f["인계 항목"] === n) || null; return { n, file, ok: !!file || !!(r["직접 전함"] || {})[n] }; });
  const flTodos = (r) => (Array.isArray(r["할 일 목록"]) ? r["할 일 목록"] : []);
  const byDue = (a, b) => String(a["마감"] || "9").localeCompare(String(b["마감"] || "9"));

  // 내가 지금 할 일 / 뒤에 올 일 / 답을 기다리는 일 / (PM) 도와줄 일과 확인할 일
  function flMine() {
    const mine = S.data.tasks.filter((r) => isMine(r) && flNow(r));
    const now = mine.filter((r) => ["대기", "진행"].includes(statusOf(r))).sort((a, b) => (a["흐름"] ? 0 : 1) - (b["흐름"] ? 0 : 1) || byDue(a, b)).sort(byDue);
    const later = flows().filter((f) => f.cur >= 0).flatMap((f) => f.steps.slice(f.cur + 1)).filter(isMine).sort(byDue);
    const waiting = S.data.tasks.filter((r) => isMine(r) && ["막힘", "검토 요청"].includes(statusOf(r)) && !isPMof(r["프로젝트"]));
    const stuck = S.data.tasks.filter((r) => statusOf(r) === "막힘" && isPMof(r["프로젝트"]));
    const check = S.data.tasks.filter((r) => statusOf(r) === "검토 요청" && isPMof(r["프로젝트"]));
    return { now, later, waiting, stuck, check };
  }
  const flCount = () => { const m = flMine(); return m.now.length + m.stuck.length + m.check.length + S.data.tasks.filter((r) => statusOf(r) === "제안" && isMine(r) && fromPerson(r)).length; };

  const flBtn = (id, text, on, cls = "", extra) => h("button", Object.assign({ id, type: "button", class: "btn " + cls, disabled: S.busy, onclick: on }, extra || {}), text);
  const flHead = (t, ...x) => h("div", { class: "fl-row fl-head" }, h("h1", { text: t }), x);
  function flRelay(f) {
    const out = [];
    f.steps.forEach((r, i) => {
      if (i) out.push(h("i"));
      const done = flDone(r), on = i === f.cur;
      out.push(h("div", { class: on ? "on" : "" }, h("div", { class: "c " + (FL_RC[r["담당 역할"]] || ""), role: "img", "aria-label": `${r["담당 역할"]} ${done ? "끝남" : on ? "지금 차례" : "아직"}` }, flIcon(done ? "ok" : r["담당 역할"], 16)), h("span", { text: r["담당 역할"] || "미정" })));
    });
    return h("div", { class: "fl-rel" }, out);
  }
  const flSave = (r, props, ok, undo) => run(() => updatePage(r, props), ok, undo);
  function flTodoList(r, can) {
    const list = flTodos(r); if (!list.length) return null;
    return h("div", { class: "fl-todos" }, h("strong", { class: "sm", text: `할 일 ${list.filter((x) => x.ok).length}/${list.length}` }),
      list.map((x, i) => h("label", { class: "fl-todo" + (x.ok ? " ck" : "") }, h("input", { type: "checkbox", "data-todo": `${r.url}-${i}`, checked: x.ok, disabled: !can || S.busy,
        onchange: (e) => { FL.miss = null; const ok = e.target.checked; e.target.blur(); flSave(r, { "할 일 목록": list.map((y, j) => (j === i ? { ...y, ok } : y)) }); } }), h("span", { text: x.t }))));
  }

  // ---------------------------------------------------------------- 넘기기
  async function flGiveFile(r, n, file) {
    try { toast(`${file.name} 올리는 중…`); const id = await putFile(r["프로젝트"], file, FOLDERS.includes(r["담당 역할"]) ? r["담당 역할"] : "기타", `${r["할 일"]} · ${n}`); await S.db.collection("files").doc(id).update({ "업무": r.url, "인계 항목": n }); FL.miss = null; toast(`${flJosa(n, "을", "를")} 넣었어요.`); render(); }
    catch (e) { toast(errText(e), null, true); }
  }
  function flGiveLink(r, n, url) {
    if (!/^https?:\/\/\S+$/.test(url)) { toast("링크는 https://로 시작해야 해요.", null, true); return; }
    FL.link = null; FL.miss = null;
    run(() => S.db.collection("files").doc(`f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`).set({ "이름": n, "종류": "링크", "주소": url.slice(0, 1000), "폴더": FOLDERS.includes(r["담당 역할"]) ? r["담당 역할"] : "기타", "메모": `${r["할 일"]} · ${n}`, "올린이": myNameFor(r["프로젝트"]), "업무": r.url, "인계 항목": n, at: new Date().toISOString(), "프로젝트": r["프로젝트"] }), `${flJosa(n, "을", "를")} 넣었어요.`);
  }
  const flMissing = (r) => [...flTodos(r).filter((x) => !x.ok).map((x) => x.t), ...flGives(r).filter((x) => !x.ok).map((x) => x.n)];
  function flFinish(r) {
    const miss = flMissing(r);
    if (miss.length) { FL.miss = r.url; render(); return; }
    const f = flowOf(r), prev = statusOf(r), note = r["고칠 것"] || "", pm = isPMof(r["프로젝트"]);
    const st = f ? "넘김" : pm ? "완료" : "검토 요청";
    const next = f ? f.steps[f.steps.indexOf(r) + 1] : null;
    const text = next ? `${flWho(next)}에게 넘어갔어요.` : f ? "모두 끝났어요!" : pm ? "끝냈어요." : "PM에게 확인을 부탁했어요.";
    const u = () => { FL.fin = null; FL.pid = r.url; return updatePage(r, { "상태": prev, "고칠 것": note }); };
    run(async () => { await updatePage(r, { "상태": st, "고칠 것": "", ...(st === "완료" ? { "완료 처리": "PM", "완료일": new Date().toISOString() } : {}) }); FL.miss = null; FL.pid = null; if (f) FL.fin = f.id; }, text, u);
  }
  function flReturn(r, prev, text) {
    const a = { "상태": statusOf(r) }, b = { "상태": statusOf(prev), "할 일 목록": flTodos(prev), "고칠 것": prev["고칠 것"] || "" };
    FL.back = null;
    run(async () => { await updatePage(prev, { "상태": "진행", "고칠 것": text, "할 일 목록": [...flTodos(prev), { t: `고치기: ${text}`, ok: false }] }); await updatePage(r, { "상태": "대기" }); }, `${flWho(prev)}에게 돌려보냈어요.`, async () => { await updatePage(prev, b); await updatePage(r, a); });
  }

  // ---------------------------------------------------------------- 내 차례
  function viewTurn() {
    if (!APP || !APP.projects.length) return [flHead("내 차례")];
    if (FL.fin) { const f = flows().find((x) => x.id === FL.fin); if (f) return flFinView(f); FL.fin = null; }
    const m = flMine(), x = m.now.find((r) => r.url === FL.pid) || m.now[0], rest = m.now.filter((r) => r !== x), help = m.stuck.length + m.check.length;
    if (FL.why && x && FL.why === x.url) return flWhy(x);
    const f = x && flowOf(x), inbox = incomingBox();
    const later = m.later.slice(0, 4), side = h("div", { class: "fl-col" },
      rest.length || later.length || m.waiting.length ? h("h2", { text: "그다음" }) : null,
      rest.slice(0, 6).map((r) => h("button", { class: "fl-card fl-mini", type: "button", "data-next": r.url, onclick: () => { FL.pid = r.url; FL.miss = null; render(); window.scrollTo(0, 0); } }, h("strong", { text: r["할 일"] }), h("span", { class: "mut sm", text: flowOf(r) ? flowOf(r).name : r["프로젝트"] }), h("span", { class: "sm " + (flLate(r) ? "red" : "mut"), text: flLeft(r["마감"]) }))),
      later.map((r) => { const g = flowOf(r); return h("button", { class: "fl-card fl-mini", type: "button", onclick: () => { FL.sel = g.id; go("team"); } }, h("strong", { text: r["할 일"] }), h("span", { class: "mut sm", text: g.name }), h("span", { class: "mut sm", text: `지금은 ${flWho(g.steps[g.cur])} 차례예요` })); }),
      m.waiting.map((r) => h("button", { class: "fl-card fl-mini", type: "button", onclick: () => openTask(r.url) }, h("strong", { text: r["할 일"] }), h("span", { class: "mut sm", text: statusOf(r) === "막힘" ? `PM의 답을 기다려요${r["막힌 이유"] ? ` (${r["막힌 이유"]})` : ""}` : "PM이 확인하는 중이에요" }))),
      f ? [h("h2", { style: "margin-top:8px", text: "지금 어디까지 왔나요?" }), flRelay(f)] : null);
    const title = m.stuck.length ? "도와줄 일이 있어요" : m.check.length ? "확인할 일이 있어요" : inbox ? "새 부탁이 왔어요" : x ? "내 차례예요" : "지금은 할 일이 없어요";
    const me = APP.myMember(x ? pidOf(x["프로젝트"]) : APP.currentProject) || {};
    return [flHead(title, flRole(me.role || "PM")), m.stuck.map(flHelp), m.check.map(flCheck), inbox,
      h("div", { class: "fl-two" }, x ? flCard(x, f) : flEmpty(), side)];
  }
  function flEmpty() {
    const pm = APP.isPM(APP.currentProject), any = flows().length;
    return h("section", { class: "fl-card" }, h("p", { text: any ? "차례가 오면 여기에 크게 보여요." : pm ? "누가 이어서 할지 정하면 시작돼요." : "PM이 일을 나누면 여기에 보여요." }),
      pm ? flBtn("fl-new", any ? "+ 새 일 나누기" : "일 나누기", () => APP.showNewWork({ pid: APP.currentProject }), "primary") : flBtn("fl-cal", "캘린더 보기", () => go("calendar")));
  }
  function flCard(r, f) {
    const i = f ? f.steps.indexOf(r) : 0, prev = f && i > 0 ? f.steps[i - 1] : null, st = statusOf(r), k = [], miss = FL.miss === r.url ? flMissing(r) : [];
    k.push(h("div", { class: "fl-col g2" }, h("button", { class: "fl-title linklike", type: "button", title: "자세히 열기", text: r["할 일"], onclick: () => openTask(r.url) }), h("span", { class: "mut", text: f ? f.name : r["프로젝트"] }), h("span", { class: flLate(r) ? "red b" : "mut", text: flLeft(r["마감"]) }), f && f.due ? h("span", { class: "mut sm", text: `프로젝트 전체 마감: ${flNice(f.due)}` }) : null));
    if (r["고칠 것"]) k.push(h("div", { class: "fl-it fix" }, h("strong", { class: "red", text: "고칠 것" }), h("span", { text: r["고칠 것"] })));
    if (prev && flGives(prev).length) k.push(h("div", { class: "fl-col" }, flGives(prev).map((g) => h("div", { class: "fl-it" }, h("span", { class: "okc" }, flIcon(g.ok ? "ok" : "기획", 16)), h("span", { class: "grow", text: g.n }), g.file ? h("button", { class: "btn small", type: "button", text: "열기", "aria-label": `${g.n} 열기`, onclick: () => openFile(g.file) }) : h("span", { class: "mut sm", text: g.ok ? "직접 받았어요" : "없음" })))));
    k.push(flTodoList(r, true));
    if (st === "대기") { k.push(flBtn("fl-begin", "시작하기", () => { const me = APP.myMember(pidOf(r["프로젝트"])); setStatus(r, "진행", me && !r["담당자"] ? { "담당자": me.name } : {}, "시작했어요."); }, "primary")); return h("section", { class: "fl-card now" }, k); }
    const gives = flGives(r);
    if (gives.length) k.push(h("strong", { class: "sm", text: "넘길 것을 넣어 주세요" }), h("div", { class: "fl-col" }, gives.map((g, j) => {
      if (g.ok) return h("div", { class: "fl-it" }, h("span", { class: "okc" }, flIcon("ok", 16)), h("span", { class: "grow" }, g.n, g.file ? h("span", { class: "mut sm", text: g.file["종류"] === "링크" ? " · 링크" : ` · ${g.file["이름"]}` }) : h("span", { class: "mut sm", text: " · 직접 줬어요" })),
        h("button", { class: "btn small", type: "button", text: "빼기", "aria-label": `${g.n} 빼기`, disabled: S.busy, onclick: () => (g.file ? run(() => S.db.collection("files").doc(g.file.url).update({ "인계 항목": "" }), "뺐어요. 파일은 자료에 남아 있어요.") : flSave(r, { "직접 전함": { ...(r["직접 전함"] || {}), [g.n]: false } })) }));
      const fin = h("input", { type: "file", hidden: true, "data-give": g.n, onchange: (e) => { const x = e.target.files && e.target.files[0]; if (x) flGiveFile(r, g.n, x); } });
      const key = `${r.url}|${g.n}`;
      return h("div", { class: "fl-it no" }, h("span", { class: "grow", text: g.n }),
        FL.link === key ? h("form", { class: "fl-row fl-link", onsubmit: (e) => { e.preventDefault(); flGiveLink(r, g.n, e.target.u.value.trim()); } }, h("input", { id: `fl-url-${j}`, name: "u", type: "url", placeholder: "https://", "aria-label": `${g.n} 링크`, "data-autofocus": "" }), h("button", { class: "btn small primary", type: "submit", text: "넣기" }), h("button", { class: "btn small", type: "button", text: "취소", onclick: () => { FL.link = null; render(); } }))
          : h("div", { class: "fl-row" }, h("button", { class: "btn small primary", type: "button", text: "파일 넣기", "aria-label": `${g.n} 파일 넣기`, onclick: () => fin.click() }), h("button", { class: "btn small", type: "button", text: "링크", "aria-label": `${g.n} 링크 넣기`, onclick: () => { FL.link = key; render(); const el = $(`fl-url-${j}`); if (el) el.focus(); } }), h("button", { class: "btn small", type: "button", text: "직접 줬어요", "aria-label": `${g.n} 직접 줬어요`, disabled: S.busy, onclick: () => { FL.miss = null; flSave(r, { "직접 전함": { ...(r["직접 전함"] || {}), [g.n]: true } }); } })), fin);
    })));
    if (miss.length) k.push(h("p", { class: "red b sm", role: "alert", text: `아직 안 됐어요: ${miss.join(", ")}` }));
    if (FL.back === r.url) k.push(h("form", { class: "fl-col", onsubmit: (e) => { e.preventDefault(); const t = e.target.w.value.trim(); if (t) flReturn(r, prev, t); } }, h("label", { class: "field" }, `무엇을 고칠까요? ${flWho(prev)}에게 가요.`, h("input", { id: "fl-fix", name: "w", maxlength: "120", placeholder: "예: 제목을 더 크게 해 주세요" })), h("div", { class: "fl-row" }, h("button", { class: "btn primary", type: "submit", text: "보내기" }), h("button", { class: "btn", type: "button", text: "취소", onclick: () => { FL.back = null; render(); } }))));
    else k.push(h("div", { class: "fl-row" }, flBtn("fl-done", "다 했어요", () => flFinish(r), "primary"), prev ? flBtn("fl-back", "고쳐 달라고 하기", () => { FL.back = r.url; render(); const el = $("fl-fix"); if (el) el.focus(); }) : null, flBtn("fl-cant", "못 하겠어요", () => { FL.why = r.url; FL.pid = r.url; render(); window.scrollTo(0, 0); })));
    return h("section", { class: "fl-card now" }, k);
  }
  function flWhy(r) {
    const f = (why) => { FL.why = null; FL.pid = null; setStatus(r, "막힘", { "막힌 이유": why }, "PM에게 알렸어요."); };
    return h("div", { class: "fl-narrow fl-col" }, h("h1", { text: "무엇 때문에 멈췄나요?" }), h("p", { class: "mut", text: "누르면 PM에게 바로 가요." }),
      ["자료가 모자라요", "어떻게 하는지 몰라요", "시간이 모자라요"].map((w, i) => flBtn(`fl-why${i}`, w, () => f(w))), flBtn("fl-whyx", "돌아가기", () => { FL.why = null; render(); }, "small ghost"));
  }
  // 멈춘 일: 시간은 이틀 더, 나머지는 답을 보내고 다시 진행으로
  function flHelp(r) {
    const f = flowOf(r), who = flWho(r), why = r["막힌 이유"] || "막혔다고 표시했어요", id = `fl-ans-${r.url}`;
    const head = h("div", { class: "fl-col g2" }, h("div", { class: "fl-row" }, h("h2", { text: `${flJosa(who, "이", "가")} 멈췄어요` }), flRole(r["담당 역할"])), h("strong", { class: "red", text: why }), h("span", { class: "mut", text: `${f ? f.name : r["프로젝트"]} · ${r["할 일"]}` }));
    const free = { "상태": "진행", "막힌 이유": "" };
    if (r["막힌 이유"] === "시간이 모자라요" && r["마감"]) {
      const rows = f ? f.steps.slice(f.steps.indexOf(r)).filter((x) => x["마감"]) : [r], old = rows.map((x) => x["마감"]);
      const plus = (iso) => { const d = fromIso(iso); d.setDate(d.getDate() + 2); return isoOf(d); };
      return h("section", { class: "fl-card bad", "data-help": r.url }, head, flBtn(`fl-more-${r.url}`, "이틀 더 주기", () => run(async () => { for (const x of rows) await updatePage(x, { "마감": plus(x["마감"]), ...(x === r ? free : {}) }); }, `${who}에게 이틀을 더 줬어요.`, async () => { for (let i = 0; i < rows.length; i++) await updatePage(rows[i], { "마감": old[i], ...(rows[i] === r ? { "상태": "막힘", "막힌 이유": why } : {}) }); }), "primary"));
    }
    return h("section", { class: "fl-card bad", "data-help": r.url }, head, h("form", { class: "fl-row fl-link", onsubmit: (e) => { e.preventDefault(); const t = $(id).value.trim(); if (!t) { toast("먼저 답을 적어 주세요.", null, true); return; }
      const m = membersOf(r["프로젝트"]).find((x) => x.name === r["담당자"] && x.user_id !== S.me), pid = pidOf(r["프로젝트"]);
      run(async () => { await sendMsg(m ? { uid: m.user_id, pid } : { pid }, t, null, r.url); await updatePage(r, free); }, `${who}에게 답을 보냈어요.`); } },
      h("input", { id, "aria-label": "답", placeholder: why === "자료가 모자라요" ? "예: 원본 영상을 다시 올렸어요" : "예: 지난번과 똑같이 하면 돼요", maxlength: "500" }), h("button", { class: "btn primary", type: "submit", disabled: S.busy, text: "답 보내기" })));
  }
  const flCheck = (r) => h("section", { class: "fl-card", "data-check": r.url }, h("div", { class: "fl-row" }, h("h2", { text: r["할 일"] }), flRole(r["담당 역할"])), h("span", { class: "mut", text: `${flJosa(flWho(r), "이", "가")} 다 했다고 알렸어요 · ${r["프로젝트"]}` }),
    h("div", { class: "fl-row" }, h("button", { class: "btn primary", type: "button", disabled: S.busy, text: "좋아요, 끝", onclick: () => setStatus(r, "완료", {}, "확인했어요.") }), h("button", { class: "btn", type: "button", disabled: S.busy, text: "다시 해 주세요", onclick: () => setStatus(r, "진행", {}, "다시 하도록 돌려보냈어요.") }), h("button", { class: "btn", type: "button", text: "열어 보기", onclick: () => openTask(r.url) })));
  function flFinView(f) {
    const n = f.steps[f.cur], x = flMine().now[0], close = (url) => { FL.fin = null; FL.pid = url || null; render(); window.scrollTo(0, 0); };
    return h("div", { class: "fl-narrow fl-col" }, h("h1", { text: n ? `다 했어요! ${flWho(n)}에게 넘어갔어요.` : "모두 끝났어요!" }), h("strong", { class: "mut", text: f.name }), flRelay(f),
      x ? h("section", { class: "fl-card now" }, h("span", { class: "mut", text: "다음 내 차례" }), h("h2", { style: "font-size:20px", text: x["할 일"] }), h("span", { class: "mut", text: flLeft(x["마감"]) }), flBtn("fl-next", "하러 가기", () => close(x.url), "primary"))
        : h("section", { class: "fl-card" }, h("p", { text: "지금 할 일은 모두 끝났어요. 차례가 오면 알려 줄게요." }), flBtn("fl-next", "내 차례로 돌아가기", () => close())));
  }

  // ---------------------------------------------------------------- 캘린더: 한 달을 창 높이에 맞춰 한 화면에
  const FL_HOL = { "1-1": "새해", "3-1": "삼일절", "5-5": "어린이날", "6-6": "현충일", "8-15": "광복절", "10-3": "개천절", "10-9": "한글날", "12-25": "성탄절" };
  function viewCalendar() {
    if (!APP) return [flHead("캘린더")];
    const today = isoOf(new Date()); FL.day = FL.day || today; FL.mon = FL.mon || today.slice(0, 8) + "01";
    const plus = (iso, n) => { const d = fromIso(iso); d.setDate(d.getDate() + n); return isoOf(d); };
    const ev = [];
    S.data.tasks.forEach((r) => { if (r["마감"] && !flDone(r) && !["기각", "제안"].includes(statusOf(r))) ev.push({ d: r["마감"].slice(0, 10), role: r["담당 역할"], t: r["할 일"], r, p: r["프로젝트"], mine: isMine(r) }); });
    APP.projects.forEach((p) => { if (p.deadline) ev.push({ d: p.deadline, dl: 1, t: `${p.name} ${p.deadline_label || "마감"}`, p: p.name, mine: true }); });
    flows().forEach((f) => { if (f.own && f.cur >= 0) ev.push({ d: f.due, dl: 1, t: `${f.name} 마감`, p: f.project, f, mine: f.steps.some(isMine) || isPMof(f.project) }); });
    S.data.meetings.forEach((m) => { if (m["일시"]) ev.push({ d: m["일시"].slice(0, 10), m, t: `${m["일시"].length > 10 ? m["일시"].slice(11, 16) + " " : ""}${m["제목"] || "회의"}`, p: m["프로젝트"], mine: true }); });
    const list = ev.filter((e) => (!FL.proj || e.p === FL.proj) && (FL.role ? e.role === FL.role : FL.all || e.mine)).sort((a, b) => (b.dl || 0) - (a.dl || 0));
    const m0 = fromIso(FL.mon), lead = (m0.getDay() + 6) % 7, st = plus(FL.mon, -lead), n = Math.ceil((lead + new Date(m0.getFullYear(), m0.getMonth() + 1, 0).getDate()) / 7) * 7;
    const mv = (k) => { const d = fromIso(FL.mon); d.setMonth(d.getMonth() + k); FL.mon = isoOf(d); render(); };
    const cls = (e) => (e.m ? "mt" : e.dl ? "dl" : FL_RC[e.role] || "mt");
    const day = list.filter((e) => e.d === FL.day), soon = list.filter((e) => e.d > FL.day && e.d >= today).sort((a, b) => a.d.localeCompare(b.d)).slice(0, 6);
    const seg = (id, on, t, fn) => h("button", { id, type: "button", "aria-pressed": String(on), text: t, onclick: fn });
    setTimeout(flFit, 0);
    return h("div", { class: "fl-calw", id: "fl-calw" },
      h("div", { class: "fl-row sp" }, h("div", { class: "fl-row" }, h("h1", { style: "font-size:22px", text: `${m0.getFullYear()}년 ${m0.getMonth() + 1}월` }), h("button", { id: "fl-pm", class: "btn small", type: "button", "aria-label": "지난달", text: "‹", onclick: () => mv(-1) }), h("button", { id: "fl-nm", class: "btn small", type: "button", "aria-label": "다음 달", text: "›", onclick: () => mv(1) }), flBtn("fl-td", "오늘", () => { FL.day = today; FL.mon = today.slice(0, 8) + "01"; render(); }, "small")),
        h("div", { class: "fl-row" }, PROJECTS.length > 1 ? h("select", { id: "fl-proj", "aria-label": "프로젝트", onchange: (e) => { FL.proj = e.target.value; e.target.blur(); render(); } }, h("option", { value: "", text: "모든 프로젝트" }), PROJECTS.map((p) => { const o = h("option", { value: p, text: p }); if (p === FL.proj) o.selected = true; return o; })) : null,
          h("div", { class: "fl-row g7" }, ["기획", "촬영", "디자인", "편집", "PM"].map((r) => h("button", { type: "button", class: "fl-tag " + FL_RC[r], "aria-pressed": String(FL.role === r), text: r, onclick: () => { FL.role = FL.role === r ? "" : r; FL.all = true; render(); } }))),
          h("div", { class: "fl-seg" }, seg("fl-me", !FL.all && !FL.role, "내 일", () => { FL.all = false; FL.role = ""; render(); }), seg("fl-all", FL.all && !FL.role, "우리 팀", () => { FL.all = true; FL.role = ""; render(); })))),
      h("div", { class: "fl-calb" }, h("div", { class: "fl-calg" }, h("div", { class: "fl-wk" }, WD_KO.map((w) => h("span", { text: w }))),
        h("div", { class: "fl-cal", id: "fl-calgrid" }, Array.from({ length: n }, (_, i) => { const k = plus(st, i), d = fromIso(k), its = list.filter((e) => e.d === k), hol = FL_HOL[`${d.getMonth() + 1}-${d.getDate()}`], out = d.getMonth() !== m0.getMonth();
          return h("button", { type: "button", "data-day": k, class: "fl-day" + (out ? " out" : "") + (k === today ? " td" : ""), "aria-pressed": String(k === FL.day), "aria-label": `${flNice(k)}${k === today ? " 오늘" : ""}${hol ? " " + hol : ""}, 일정 ${its.length}개`, onclick: () => { FL.day = k; render(); } },
            h("span", { class: "d" + (!out && (hol || d.getDay() === 0) ? " red" : "") }, h("i", { text: String(d.getDate()) }), hol ? h("small", { text: hol }) : null), h("span", { class: "dots" }, its.map((e) => h("em", { class: cls(e), title: e.t, text: e.t })))); }))),
        h("div", { class: "fl-dayp" }, h("div", { class: "fl-row sp" }, h("h2", { style: "font-size:16px", text: flNice(FL.day) }), FL.day === today ? h("span", { class: "mut sm", text: "오늘" }) : null),
          day.length ? day.map((e) => { const f = e.r && flowOf(e.r), now = e.r && e.mine && flNow(e.r) && ["대기", "진행"].includes(statusOf(e.r)), t = e.r ? flTodos(e.r) : [];
            return h("div", { class: "fl-ev" }, h("div", { class: "fl-row g7" }, e.m ? h("span", { class: "fl-role mt", text: "회의" }) : e.dl ? h("span", { class: "fl-role dl", text: "전체 마감" }) : flRole(e.role), h("strong", { text: e.dl ? (e.f ? e.f.name : e.p) : e.t })), e.r ? h("span", { class: "mut sm", text: `${f ? f.name : e.p} · ${flWho(e.r)}${t.length ? ` · 할 일 ${t.filter((x) => x.ok).length}/${t.length}` : ""}` }) : null,
              now ? h("button", { class: "btn small primary", type: "button", text: "하러 가기", onclick: () => { FL.fin = null; FL.pid = e.r.url; go("home"); } }) : h("button", { class: "btn small", type: "button", text: e.m ? "회의 보기" : "보기", onclick: () => { if (e.m) { S.sel.meeting = e.m.url; S.meetTab = "upcoming"; go("meetings"); } else if (f || e.f) { FL.sel = (f || e.f).id; go("team"); } else if (e.r) openTask(e.r.url); else { FL.sel = null; go("team"); } } })); }) : h("p", { class: "mut sm", text: "이날은 일정이 없어요." }),
          APP.isPM(APP.currentProject) ? flBtn("fl-newd", "+ 이날 마감으로 새 일", () => APP.showNewWork({ pid: APP.currentProject, due: FL.day }), "small") : flBtn("fl-newd", "+ 이날 할 일", () => openQuick({ kind: "할 일", due: FL.day }), "small"),
          soon.length ? [h("h2", { style: "font-size:14px;margin-top:10px", text: "다가오는 일정" }), h("div", {}, soon.map((e) => h("button", { type: "button", class: "fl-soon", onclick: () => { FL.day = e.d; FL.mon = e.d.slice(0, 8) + "01"; render(); } }, h("span", { class: "mut", text: `${Number(e.d.slice(5, 7))}/${Number(e.d.slice(8))} ${WD_KO[(fromIso(e.d).getDay() + 6) % 7]}` }), h("i", { class: cls(e) }), h("span", { text: e.t }))))] : null)));
  }
  function flFit() {
    const w = $("fl-calw"), g = $("fl-calgrid"); if (!w || !g) return;
    const wide = window.innerWidth > 1080;
    const main = $("main"), below = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
    w.style.height = wide ? `${Math.max(460, window.innerHeight - (w.getBoundingClientRect().top + window.scrollY) - below - 1)}px` : "";
    if (window.innerWidth <= 560) { g.querySelectorAll("u").forEach((u) => u.remove()); g.querySelectorAll("em").forEach((e) => { e.style.display = ""; }); return; }
    g.querySelectorAll(".fl-day").forEach((d) => { const u = d.querySelector("u"); if (u) u.remove(); const e = [...d.querySelectorAll("em")]; e.forEach((x) => { x.style.display = ""; }); const room = d.clientHeight - 32; if (e.length <= Math.floor((room + 2) / 20)) return; const show = Math.max(0, Math.floor((room - 15) / 20)); e.slice(show).forEach((x) => { x.style.display = "none"; }); d.appendChild(h("u", { text: `+${e.length - show}개` })); });
  }
  window.addEventListener("resize", () => { if (S.view === "calendar") flFit(); });

  // ---------------------------------------------------------------- 우리 팀: 지금 누구 차례인지
  function viewFlowTeam() {
    if (!APP || !APP.projects.length) return [flHead("우리 팀")];
    const all = flows();
    if (FL.sel) { const f = all.find((x) => x.id === FL.sel); if (f) return flDetail(f); FL.sel = null; }
    const pid = APP.currentProject, pm = APP.isPM(pid), on = all.filter((f) => f.cur >= 0), bad = (f) => statusOf(f.steps[f.cur]) === "막힘", sk = on.filter(bad).length;
    on.sort((a, b) => bad(b) - bad(a) || String(a.due || "9").localeCompare(String(b.due || "9")));
    const mem = APP.members.filter((m) => m.project_id === pid).sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role)), code = APP.codes[pid], done = all.length - on.length;
    return [flHead(sk ? `${sk}곳이 멈췄어요` : on.length ? "모두 잘 가고 있어요" : "우리 팀", h("span", { class: "grow" }), pm ? flBtn("fl-new", "+ 새 일 나누기", () => APP.showNewWork({ pid }), "primary") : null),
      on.length ? on.map((f) => { const r = f.steps[f.cur], b = bad(f), over = f.due && f.steps.some((x) => !flDone(x) && x["마감"] > f.due);
        return h("section", { class: "fl-card" + (b ? " bad" : ""), "data-flow": f.id }, h("div", { class: "fl-row sp" }, h("div", { class: "fl-col g2" }, h("h2", { text: f.name }), h("span", { class: "sm " + (over || dday(f.due) < 0 ? "red" : "mut"), text: `${f.name !== f.project ? `${f.project} · ` : ""}${f.due ? `전체 마감 ${flNice(f.due)}` : "전체 마감 없음"}${over ? " · 파트 기한이 마감보다 늦어요" : ""}` })), h("div", { class: "fl-row g7" }, h("strong", { text: `${flWho(r)} 차례` }), flRole(r["담당 역할"]))), flRelay(f), b ? h("strong", { class: "red", text: `${flJosa(flWho(r), "이", "가")} 멈췄어요${r["막힌 이유"] ? `: ${r["막힌 이유"]}` : ""}` }) : null,
          h("div", { class: "fl-row" }, b && isPMof(f.project) ? h("button", { class: "btn primary", type: "button", text: "도와주기", onclick: () => go("home") }) : null, h("button", { class: "btn", type: "button", text: "자세히 보기", "aria-label": `${f.name} 자세히 보기`, onclick: () => { FL.sel = f.id; render(); window.scrollTo(0, 0); } }))); })
        : h("section", { class: "fl-card" }, h("p", { text: pm ? "아직 나눈 일이 없어요. 누가 이어서 할지 정해 보세요." : "PM이 일을 나누면 여기에 보여요." })),
      on.length ? h("p", { class: "mut sm", text: `테두리가 있는 사람이 지금 할 차례예요.${done ? ` 끝난 일은 ${done}개예요.` : ""}` }) : null,
      done ? h("details", { class: "fl-old" }, h("summary", { text: `끝난 일 ${done}개 보기` }), h("div", { class: "fl-row", style: "margin-top:8px" }, all.filter((f) => f.cur < 0).map((f) => h("button", { class: "btn small", type: "button", text: f.name, onclick: () => { FL.sel = f.id; render(); window.scrollTo(0, 0); } })))) : null,
      h("div", { class: "fl-row sp", style: "margin-top:6px" }, h("h2", { text: `함께하는 사람${APP.projects.length > 1 ? ` · ${APP.projectName(pid)}` : ""}` }), h("a", { class: "btn small", href: "#members", text: pm ? "팀원·코드 관리" : "팀원 단계 보기" })),
      pm && code ? h("div", { class: "fl-row" }, h("span", { class: "mut", text: "팀원에게 알려 줄 코드" }), h("strong", { class: "fl-code", text: code }), h("button", { class: "btn small", type: "button", text: "복사", onclick: async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(code); b.textContent = "복사했어요"; } catch (x) { b.textContent = "길게 눌러 선택하세요"; } } })) : null,
      h("div", { class: "fl-mem" }, mem.map((m) => h("div", { class: "fl-card" }, h("span", { class: "c " + (FL_RC[m.role] || "") }, flIcon(m.role, 17)), h("span", { class: "fl-col g2" }, h("strong", { text: m.name }), h("span", { class: "mut sm", text: `${m.role}${m.user_id === S.me ? " · 나" : ""}` })))))];
  }
  // PM은 만든 뒤에도 기한, 할 일, 넘길 것을 고친다
  function flDetail(f) {
    const pm = isPMof(f.project), addTo = (key, ph, on) => h("form", { class: "fl-row fl-link", onsubmit: (e) => { e.preventDefault(); const t = e.target.x.value.trim(); if (t) { e.target.x.value = ""; e.target.x.blur(); S.clearDrafts = true; on(t.slice(0, 80)); } } }, h("input", { id: key, name: "x", "aria-label": ph, placeholder: ph, maxlength: "80" }), h("button", { class: "btn small", type: "submit", text: "더하기" }));
    const setDue = (v) => (f.own ? run(async () => { for (const r of f.steps) await updatePage(r, { "흐름 마감": v }); }, "전체 마감을 바꿨어요.") : run(() => APP.updateProject(pidOf(f.project), { deadline: v || null }), "전체 마감을 바꿨어요."));
    const over = f.due && f.steps.some((x) => !flDone(x) && x["마감"] > f.due);
    return [flBtn("fl-list", "‹ 우리 팀", () => { FL.sel = null; render(); }, "small"), h("div", { class: "fl-row sp" }, h("h1", { text: f.name }), pm && f.cur >= 0 ? h("div", { class: "fl-due" }, dateField("fl-pd", "전체 마감", { value: f.due, placeholder: "마감 없음", onchange: (v) => { if (v !== f.due && !(f.own && !v)) setTimeout(() => setDue(v), 0); } })) : h("span", { class: "mut", text: f.due ? `전체 마감 ${flNice(f.due)}` : "전체 마감 없음" })),
      over ? h("p", { class: "red sm b", text: "파트 기한이 전체 마감보다 늦은 곳이 있어요." }) : null, flRelay(f),
      h("div", { class: "fl-steps" }, f.steps.map((r, i) => { const ed = pm && !flDone(r), t = flTodos(r), g = flGives(r), st = statusOf(r);
        return h("section", { class: "fl-card" + (i === f.cur ? " now" : ""), "data-step": String(i) }, h("div", { class: "fl-row g7" }, flRole(r["담당 역할"]), h("button", { class: "linklike b", type: "button", text: r["할 일"], onclick: () => openTask(r.url) }), h("span", { class: "mut sm", text: flWho(r) })),
          h("span", { class: "sm " + (st === "막힘" || flLate(r) || (!flDone(r) && f.due && r["마감"] > f.due) ? "red b" : "mut"), text: flDone(r) ? "끝났어요" : st === "막힘" ? `멈췄어요${r["막힌 이유"] ? `: ${r["막힌 이유"]}` : ""}` : `${i === f.cur ? "지금 하는 중 · " : ""}${flLeft(r["마감"])}` }),
          ed ? dateField(`fl-sd${i}`, "기한", { value: r["마감"] || "", placeholder: "기한 없음", onchange: (v) => { if (v !== (r["마감"] || "")) setTimeout(() => flSave(r, { "마감": v }, "기한을 바꿨어요."), 0); } }) : null,
          ed ? h("div", { class: "fl-col g2" }, h("strong", { class: "sm", text: "할 일" }), t.map((x, j) => h("div", { class: "fl-line" }, x.ok ? flIcon("ok", 13) : "·", h("span", { class: "grow", text: x.t }), h("button", { class: "fl-x", type: "button", "aria-label": `${x.t} 없애기`, disabled: S.busy, text: "×", onclick: () => flSave(r, { "할 일 목록": t.filter((_, k) => k !== j) }) }))), addTo(`fl-ta${i}`, "할 일 더하기", (v) => flSave(r, { "할 일 목록": [...t, { t: v, ok: false }] }))) : flTodoList(r, false),
          g.length || ed ? h("div", { class: "fl-col g2" }, h("strong", { class: "sm", text: "넘길 것" }), h("div", { class: "fl-row g7" }, g.map((x) => h("span", { class: "fl-chip" }, x.ok ? flIcon("ok", 12) : null, x.file ? h("button", { class: "linklike", type: "button", text: x.n, title: "열기", onclick: () => openFile(x.file) }) : x.n, ed && !x.ok ? h("button", { class: "fl-x", type: "button", "aria-label": `${x.n} 없애기`, disabled: S.busy, text: "×", onclick: () => flSave(r, { "넘길 것": (r["넘길 것"] || []).filter((n) => n !== x.n) }) }) : null))), ed ? addTo(`fl-o${i}`, "넘길 것 더하기", (v) => { if (!(r["넘길 것"] || []).includes(v)) flSave(r, { "넘길 것": [...(r["넘길 것"] || []), v] }); }) : null) : null); })),
      h("div", { class: "fl-row" }, flBtn("fl-chat", "이 프로젝트 이야기하기", () => { S.chat.ch = `p:${pidOf(f.project)}`; S.chat.list = false; go("messages"); }))];
  }
  // 다음 사람에게 넘어왔을 때의 알림 (홈 알림과 운영체제 알림이 같이 쓴다)
  function flNotifs(push) {
    flows().forEach((f) => { const r = f.steps[f.cur], p = f.steps[f.cur - 1]; if (r && p && isMine(r) && p["상태 변경자"] && p["상태 변경자"] !== S.me) push(`t-${r.url}-${p["상태 변경"]}`, p["상태 변경"], "차례", "내 차례예요", `${r["할 일"]} · ${f.name}`, () => { FL.fin = null; FL.pid = r.url; go("home"); }); });
  }
  if (APP) APP.onFlowMade = (id) => { FL.sel = id; FL.fin = null; go("team"); };
