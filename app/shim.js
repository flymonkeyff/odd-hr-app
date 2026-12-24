/* ODD AX 앱 연결부
 *  - 팀 서버(Supabase) 연결, 첫 실행 코드 입력, PM 로그인과 프로젝트 만들기
 *  - 화면(desk.js)이 쓰는 저장소 인터페이스를 서버 위에 구현 (claude.use("db") 형태 유지)
 *  - PC 카톡 에이전트 연결 (Windows PM)
 *  - 화면 설정 (라이트/다크, 키 컬러)
 */
(() => {
  "use strict";
  const native = window.oddhr || {};
  // 데스크톱 앱은 메인 프로세스가, 웹(아이폰·아이패드)은 config.js가 서버 정보를 준다
  const cfg = (native.config && native.config()) || window.ODDHR_WEB_CONFIG || {};
  const ROLES_JOIN = ["기획", "디자인", "촬영", "편집", "PM"];

  // ---------------------------------------------------------------- 화면 설정
  const PREF_KEY = "oddhr.prefs";
  const PRESETS = [["ODD 주황", "#F15524"], ["블루", "#007AFF"], ["인디고", "#5856D6"], ["그린", "#34C759"], ["핑크", "#FF2D55"], ["틸", "#30B0C7"], ["그래파이트", "#636366"]];
  const readPrefs = () => { try { return { theme: "system", accent: "#F15524", ...(JSON.parse(localStorage.getItem(PREF_KEY) || "{}")) }; } catch (e) { return { theme: "system", accent: "#F15524" }; } };
  let prefs = readPrefs();
  const validHex = (v) => /^#[0-9a-fA-F]{6}$/.test(v || "");
  function luminance(hex) {
    const n = parseInt(hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function applyPrefs() {
    const root = document.documentElement;
    if (prefs.theme === "light" || prefs.theme === "dark") root.setAttribute("data-theme", prefs.theme); else root.removeAttribute("data-theme");
    const accent = validHex(prefs.accent) ? prefs.accent : "#F15524";
    root.style.setProperty("--blue", accent);
    // 강조색 위 글자: 밝은 색이면 검정, 어두우면 흰색
    root.style.setProperty("--on-accent", luminance(accent) > 0.45 ? "#111111" : "#ffffff");
    if (native.setTheme) native.setTheme(prefs.theme);
  }
  applyPrefs();
  // Mac 앱: 창 왼쪽 위 신호등 버튼(닫기·최소화·확대) 자리만큼 메뉴를 내리고, 위쪽을 잡아 끌 수 있게
  if (cfg.platform === "darwin") document.documentElement.classList.add("mac-app");

  // ---------------------------------------------------------------- 서버
  const hasSdk = typeof window.supabase !== "undefined" && window.supabase.createClient;
  const sb = cfg.url && cfg.anonKey && hasSdk ? window.supabase.createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "oddhr-auth", flowType: "pkce", detectSessionInUrl: true },
    realtime: { params: { eventsPerSecond: 10 } }
  }) : null;

  const App = {
    ready: null, session: null, uid: null, isAnon: false, email: null,
    projects: [], members: [], codes: {}, currentProject: null,
    listeners: new Set(),
    presets: PRESETS,
    get prefs() { return { ...prefs }; },
    setPrefs(p) { prefs = { ...prefs, ...p }; try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) {} applyPrefs(); App.emit(); },
    onChange(fn) { App.listeners.add(fn); return () => App.listeners.delete(fn); },
    emit() { App.listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); },
    platform: cfg.platform || "", version: cfg.version || "", serverUrl: cfg.url || "",
    agentAvailable: !!cfg.agentAvailable,
    webUrl: cfg.webUrl || "",
    openAtLogin: !!cfg.openAtLogin,
    setLoginItem: native.setLoginItem ? (on) => native.setLoginItem(on) : null
  };
  window.oddhrApp = App;
  // 역할 색과 그림 (첫 화면과 앱 화면이 같이 쓴다)
  App.roleClass = { "기획": "R1", "촬영": "R2", "디자인": "R3", "편집": "R4", PM: "R5" };
  App.icons = {
    "기획": "M10 6h20l8 8v28H10zM17 20h14M17 27h14M17 34h8", "촬영": "M9 14h19a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4zM32 21l11-6v20l-11-6",
    "디자인": "M24 6c-10 0-18 7-18 17s8 19 17 19c4 0 3-4 2-6-1-3 1-5 4-5h6c4 0 7-3 7-8C42 13 34 6 24 6zM16 20h.1M25 14h.1M33 20h.1", "편집": "M19 13a6 6 0 1 1-12 0a6 6 0 1 1 12 0M19 35a6 6 0 1 1-12 0a6 6 0 1 1 12 0M18 17l24 18M18 31L42 13",
    PM: "M12 44V6M12 8h26l-6 8 6 8H12", ok: "M8 26l11 11L40 13"
  };
  App.icon = (name, size) => {
    const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    Object.entries({ width: size, height: size, viewBox: "0 0 48 48", fill: "none", stroke: "currentColor", "stroke-width": name === "ok" ? 6 : 3.4, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }).forEach(([k, v]) => s.setAttribute(k, v));
    s.style.flex = "none"; p.setAttribute("d", App.icons[name] || "M24 24h.1"); s.appendChild(p); return s;
  };

  const friendly = (e) => {
    const msg = (e && (e.message || e.error_description || e.msg)) || String(e || "");
    if (/Failed to fetch|NetworkError|fetch failed|ENOTFOUND/i.test(msg)) return "서버에 닿지 않습니다. 인터넷 연결을 확인하세요.";
    if (/Invalid login credentials/i.test(msg)) return "이메일이나 비밀번호가 맞지 않습니다.";
    if (/Email not confirmed/i.test(msg)) return "메일함에서 확인 링크를 누른 뒤 다시 로그인하세요.";
    if (/Anonymous sign-ins are disabled/i.test(msg)) return "서버에서 '익명 로그인'이 꺼져 있습니다. PM에게 설정 안내의 2단계를 확인해 달라고 하세요.";
    if (/User already registered/i.test(msg)) return "이미 있는 계정입니다. 로그인을 누르세요.";
    if (/Password should be/i.test(msg)) return "비밀번호는 6자 이상이어야 합니다.";
    if (/delete_project/i.test(msg) && /Could not find|does not exist|schema cache/i.test(msg)) return "팀 서버에 '프로젝트 삭제'가 아직 없습니다. 서버 업데이트(update-0.6.0.sql)를 한 번 실행해야 합니다.";
    if (/(assistant_|rule_|ax_|run_due_rules)/i.test(msg) && /Could not find|does not exist|schema cache/i.test(msg)) return "팀 서버에 0.7.0 업데이트가 아직 없습니다. PM이 서버 업데이트(update-0.7.0.sql)를 한 번 실행해야 ODD AI와 팀 도구를 쓸 수 있습니다.";
    if (/docs_collection_check|Bucket not found/i.test(msg)) return "팀 서버가 예전 버전입니다. PM이 서버 업데이트를 한 번 실행해야 합니다 (설치 안내의 '서버 업데이트').";
    if (/maximum allowed size|Payload too large|too large/i.test(msg)) return "50MB가 넘는 파일은 올릴 수 없습니다. 구글 드라이브 등에 올리고 링크로 등록하세요.";
    if (/already been registered|already registered/i.test(msg)) return "이미 쓰는 이메일입니다.";
    if (/row-level security/i.test(msg)) return "권한이 없습니다.";
    return msg.replace(/^.*?:\s*/, "") || "알 수 없는 오류가 났습니다.";
  };
  const asErr = (e) => ({ code: "local", message: friendly(e) });
  const isPM = (pid) => App.members.some((m) => m.project_id === pid && m.user_id === App.uid && m.is_pm);
  App.isPM = isPM;
  App.isPMAny = () => App.members.some((m) => m.user_id === App.uid && m.is_pm);
  App.myMember = (pid) => App.members.find((m) => m.project_id === pid && m.user_id === App.uid) || null;
  App.projectName = (pid) => (App.projects.find((p) => p.id === pid) || {}).name || "";
  App.projectId = (name) => (App.projects.find((p) => p.name === name) || {}).id || null;

  async function loadProjects() {
    const [{ data: ps, error: e1 }, { data: ms, error: e2 }] = await Promise.all([
      sb.from("projects").select("*").order("created_at"),
      sb.from("members").select("*")
    ]);
    if (e1 || e2) throw e1 || e2;
    App.projects = (ps || []).filter((p) => !p.archived);
    App.archived = (ps || []).filter((p) => p.archived);        // 끝낸 프로젝트 (PM이 다시 열 수 있다)
    App.members = ms || [];
    const saved = localStorage.getItem("oddhr.project");
    App.currentProject = App.projects.some((p) => p.id === saved) ? saved : (App.projects[0] || {}).id || null;
    // 서버가 0.6.0 업데이트(팀별 대화방, 읽음 표시)를 했는지 한 번 확인
    if (App.features === undefined && App.projects.length) {
      const { error } = await sb.rpc("my_role", { p: App.projects[0].id });
      App.features = { teams: !error, ax: "ax" in App.projects[0] };
    }
    const pmProjects = App.projects.filter((p) => isPM(p.id));
    App.codes = {};
    if (pmProjects.length) {
      const { data: cs } = await sb.from("project_codes").select("*").eq("revoked", false);
      (cs || []).forEach((c) => { App.codes[c.project_id] = c.code; });
    }
  }
  App.setCurrentProject = (pid) => { App.currentProject = pid; try { localStorage.setItem("oddhr.project", pid); } catch (e) {} App.emit(); };

  // ---------------------------------------------------------------- 프로젝트·멤버 기능
  const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw asErr(error); return data; };
  // AX 분야: 프로젝트를 만들 때 고르는 추천 조합 (팀 화면의 '팀 도구 고르기'도 같은 것을 쓴다)
  // 역할은 서버가 아는 다섯 가지(PM·기획·디자인·촬영·편집) 안에서 정한다
  App.axPresets = {
    "영상 제작팀": { desc: "기획 → 촬영 → 편집 → 검토로 넘어가는 영상 제작", modules: ["stages", "handoff", "messenger", "review", "issues", "briefing"], flow: "편집본 등록 → 검토 요청 카드 → 같은 업무에 승인 이력",
      handoffs: [{ stage: "기획→촬영", from_role: "기획", to_role: "촬영", required_items: ["승인 콘티", "촬영 리스트"] },
                 { stage: "촬영→편집", from_role: "촬영", to_role: "편집", required_items: ["원본 영상", "음원", "촬영 노트"] },
                 { stage: "편집→검토", from_role: "편집", to_role: "PM", required_items: ["편집본", "자막 파일"] }] },
    "대학 팀플": { desc: "조사 분량을 모아 발표 자료로 합치는 학기 과제", modules: ["stages", "handoff", "meeting", "briefing"], flow: "조사 분량 올림 → 출처 링크 대조 → 팀장 제출 확인",
      handoffs: [{ stage: "조사→발표", from_role: "기획", to_role: "디자인", required_items: ["출처 링크", "분량 원고"] }] },
    "고객지원팀": { desc: "문의를 받아 담당을 정하고 답변까지 확인", modules: ["intake", "stages", "handoff", "messenger", "briefing"], flow: "문의 접수 → 중복 후보 검토 → 담당·기한 배정 → 답변 전송 확인",
      handoffs: [{ stage: "접수→처리", from_role: "PM", to_role: "기획", required_items: ["문의 원문", "고객 정보", "재현 방법"] }] },
    "캠페인팀": { desc: "브리프에서 시안, 승인, 게시까지", modules: ["stages", "handoff", "messenger", "review", "delivery"], flow: "브리프 → 시안 → 버전별 의견 → 브랜드 승인 → 게시 확인",
      handoffs: [{ stage: "브리프→시안", from_role: "기획", to_role: "디자인", required_items: ["브리프", "브랜드 가이드"] },
                 { stage: "시안→게시", from_role: "디자인", to_role: "PM", required_items: ["승인 시안", "게시 문구"] }] }
  };
  App.createProject = async ({ name, myName, deadline, label, field, ax }) => {
    const r = await rpc("create_project", { p_name: name, p_my_name: myName, p_deadline: deadline || null, p_label: label || null });
    const pre = ax || (field && App.axPresets[field]);
    if (pre) {
      // 고른 분야의 도구와 인계 기준만 담는다. 메시지를 보내거나 반복 규칙을 켜지는 않는다
      try { await rpc("ax_apply", { p_project: r.project_id, p_ax: { modules: pre.modules, handoffs: pre.handoffs, reviewers: [], enabled: true, tz: "Asia/Seoul" } }); r.field = field; }
      catch (e) { r.axError = e.message; }
    }
    await loadProjects(); App.setCurrentProject(r.project_id); return r;
  };
  App.joinProject = async ({ code, name, role }) => {
    const r = await rpc("join_project", { p_code: code, p_name: name, p_role: role });
    await loadProjects(); App.setCurrentProject(r.project_id); return r;
  };
  App.newCode = async (pid) => { const c = await rpc("new_project_code", { p_project: pid }); App.codes[pid] = c; App.emit(); return c; };
  App.closeCode = async (pid) => { await rpc("close_project_code", { p_project: pid }); delete App.codes[pid]; App.emit(); };
  App.removeMember = async (pid, uid) => { await rpc("remove_member", { p_project: pid, p_user: uid }); await loadProjects(); App.emit(); };
  // 0.7.0 AX: 팀 도구, ODD AI 대화·카드·규칙. 모든 판단(수신자, 권한, 실행)은 서버 함수가 한다
  App.ax = {
    apply: async (pid, ax) => { const r = await rpc("ax_apply", { p_project: pid, p_ax: ax }); await loadProjects(); App.emit(); return r; },
    turn: (pid, conv, cid, text, screen, refs) => rpc("assistant_turn", { p_project: pid, p_conversation: conv, p_client_id: cid, p_text: text, p_screen: screen || null, p_refs: refs || [] }),
    handoff: (pid, date, toRole) => rpc("ax_handoff_status", { p_project: pid, p_date: date || null, p_to_role: toRole || null }),
    propose: (pid, turn, task, role, text, due) => rpc("assistant_propose", { p_project: pid, p_turn: turn || null, p_task: task || null, p_role: role, p_text: text, p_due: due || null }),
    revise: (id, text, due) => rpc("assistant_revise", { p_proposal: id, p_text: text, p_due: due || null }),
    confirm: (id, hash) => rpc("assistant_confirm", { p_proposal: id, p_hash: hash }),
    cancel: (id) => rpc("assistant_cancel", { p_proposal: id }),
    execution: (id) => rpc("assistant_execution", { p_id: id }),
    ruleDraft: (pid, turn, spec) => rpc("rule_draft", { p_project: pid, p_turn: turn, p_spec: spec }),
    ruleActivate: (id, rev) => rpc("rule_activate", { p_rule: id, p_revision: rev }),
    rulePause: (id) => rpc("rule_pause", { p_rule: id }),
    runDue: (pid) => rpc("run_due_rules", { p_project: pid }),
    rules: async (pid) => { const { data, error } = await sb.from("rules").select("*").eq("project_id", pid).order("created_at"); if (error) throw asErr(error); return data || []; }
  };
  App.transferMember = async (pid, from, to) => { await rpc("transfer_member", { p_project: pid, p_from: from, p_to: to }); await loadProjects(); App.emit(); };
  App.updateMember = async (pid, uid, patch) => {
    const { data, error } = await sb.from("members").update(patch).eq("project_id", pid).eq("user_id", uid).select();
    if (error) throw asErr(error);
    if (!data || !data.length) throw { code: "local", message: "고칠 권한이 없습니다." };
    const i = App.members.findIndex((m) => m.project_id === pid && m.user_id === uid);
    if (i >= 0) App.members[i] = data[0];
    App.emit();
  };
  App.updateProject = async (pid, patch) => {
    const { data, error } = await sb.from("projects").update(patch).eq("id", pid).select();
    if (error) throw asErr(error);
    if (!data || !data.length) throw { code: "local", message: "PM만 프로젝트를 고칠 수 있습니다." };
    const i = App.projects.findIndex((p) => p.id === pid); if (i >= 0) App.projects[i] = data[0];
    App.emit();
  };
  App.signOut = async () => { await sb.auth.signOut(); try { localStorage.removeItem("oddhr.project"); } catch (e) {} location.reload(); };
  App.saveServer = (url, anonKey) => native.saveConfig ? native.saveConfig({ url, anonKey }) : false;
  // 서버 주소와 공개 키를 한 줄로 (설치 파일에 서버가 안 들어 있을 때 PM이 팀원에게 같이 준다)
  App.connectionString = () => cfg.url && cfg.anonKey ? "ODDHR1." + btoa(unescape(encodeURIComponent(JSON.stringify({ u: cfg.url, k: cfg.anonKey })))).replace(/=+$/, "") : "";
  const parseConnection = (s) => { try { const m = String(s || "").trim().match(/^ODDHR1\.([A-Za-z0-9+/_-]+)$/); if (!m) return null; const j = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, "+").replace(/_/g, "/"))))); return j.u && j.k ? { url: j.u, anonKey: j.k } : null; } catch (e) { return null; } };

  // ---------------------------------------------------------------- 저장소 (desk.js가 쓰는 모양)
  const rows = new Map();               // id → {id, project_id, collection, data, owner}
  const subs = [];                      // {collection, fn}
  const colName = (path) => (/^data\/users\//.test(path) ? "quick" : path);
  const ALL_COLS = ["tasks", "goals", "meetings", "flags", "quick", "messages", "files", "weekly", "forms", "reads"];
  const snap = (collection) => ({
    docs: [...rows.values()].filter((r) => r.collection === collection && App.projects.some((p) => p.id === r.project_id)).map((r) => ({
      id: r.id, exists: true, metadata: { fromCache: false },
      data: () => ({ ...r.data, "프로젝트": App.projectName(r.project_id) || r.data["프로젝트"] || "", _owner: r.owner, _pid: r.project_id, _at: r.created_at })
    })),
    metadata: { fromCache: false }
  });
  let emitTimer = null;
  const pending = new Set();
  function emitCol(collection) {
    pending.add(collection);
    clearTimeout(emitTimer);
    emitTimer = setTimeout(() => {
      const cols = [...pending]; pending.clear();
      subs.forEach((s) => { if (cols.includes(s.collection)) { try { s.fn(snap(s.collection)); } catch (e) { console.error(e); } } });
    }, 30);
  }
  const strip = (data) => { const d = { ...data }; delete d["프로젝트"]; delete d.url; Object.keys(d).forEach((k) => { if (k[0] === "_") delete d[k]; }); return d; };
  const pickProject = (data, fallback) => App.projectId(data && data["프로젝트"]) || fallback || App.currentProject || (App.projects[0] || {}).id;
  const newId = () => "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const cleanId = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 80);

  async function loadDocs() {
    rows.clear();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("docs").select("id,project_id,collection,data,owner,updated_at").range(from, from + 999);
      if (error) throw error;
      (data || []).forEach((r) => rows.set(r.id, r));
      if (!data || data.length < 1000) break;
    }
    ALL_COLS.forEach(emitCol);
  }
  let channel = null;
  function listen() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("oddhr-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "docs" }, (p) => {
        if (p.eventType === "DELETE") { const old = rows.get(p.old.id); rows.delete(p.old.id); if (old) emitCol(old.collection); return; }
        const r = p.new; if (!r || !r.id) return;
        if (!App.projects.some((x) => x.id === r.project_id)) return;
        rows.set(r.id, r); emitCol(r.collection);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "members" }, async () => { try { await loadProjects(); App.emit(); } catch (e) {} })
      .on("postgres_changes", { event: "*", schema: "public", table: "projects" }, async () => { try { await loadProjects(); App.emit(); } catch (e) {} })
      .subscribe((status) => { App.live = status === "SUBSCRIBED"; App.emit(); });
  }
  App.reload = async () => { await loadProjects(); await loadDocs(); App.emit(); };

  const db = {
    collection(path) {
      const collection = colName(path);
      return {
        onSnapshot(fn, onErr) {
          const s = { collection, fn }; subs.push(s);
          setTimeout(() => fn(snap(collection)), 0);
          return () => { const i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); };
        },
        async add(data) { const id = newId(); await this.doc(id).set(data); return { id }; },
        doc(rawId) {
          const id = cleanId(rawId);
          return {
            id,
            async get() { const r = rows.get(id); return { id, exists: !!r, data: () => (r ? { ...r.data } : undefined) }; },
            async set(data) {
              const existing = rows.get(id);
              if (existing) {
                const { error } = await sb.from("docs").update({ data: strip(data) }).eq("id", id);
                if (error) throw asErr(error);
                rows.set(id, { ...existing, data: strip(data) }); emitCol(collection);
                return;
              }
              const row = { id, project_id: pickProject(data), collection, data: strip(data) };
              if (!row.project_id) throw { code: "local", message: "들어간 프로젝트가 없습니다. 설정에서 프로젝트 코드를 넣으세요." };
              const { data: got, error } = await sb.from("docs").insert(row).select();
              if (error) throw asErr(/duplicate key/i.test(error.message) ? { message: "이미 있는 문서입니다." } : error);
              if (got && got[0]) { rows.set(id, got[0]); emitCol(collection); }
            },
            async update(patch) {
              const r = rows.get(id);
              if (!r) throw { code: "local", message: "문서를 찾지 못했습니다." };
              let moveTo = null;
              if (patch && patch["프로젝트"] !== undefined) { const pid = App.projectId(patch["프로젝트"]); if (pid && pid !== r.project_id) moveTo = pid; }
              const p = strip(patch || {});
              const { error } = await sb.rpc("patch_doc", { p_id: id, p_patch: p, p_project: moveTo });
              if (error) throw asErr(error);
              rows.set(id, { ...r, project_id: moveTo || r.project_id, data: { ...r.data, ...p } }); emitCol(collection);
            },
            async delete() {
              const r = rows.get(id);
              const { data, error } = await sb.from("docs").delete().eq("id", id).select("id");
              if (error) throw asErr(error);
              if (!data || !data.length) throw { code: "local", message: "지울 권한이 없습니다 (PM만 지울 수 있습니다)." };
              rows.delete(id); if (r) emitCol(r.collection);
            }
          };
        }
      };
    }
  };
  App.db = db;

  // ---------------------------------------------------------------- 드라이브 파일 (저장소 버킷 oddhr, 경로: <프로젝트>/<문서 id>.<확장자>)
  const BUCKET = "oddhr";
  App.files = {
    max: 50 * 1024 * 1024,
    async upload(pid, path, file) {
      const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
      if (error) throw asErr(error);
    },
    async blob(path) {
      const { data, error } = await sb.storage.from(BUCKET).download(path);
      if (error) throw asErr(error);
      return data;
    },
    async remove(path) {
      const { error } = await sb.storage.from(BUCKET).remove([path]);
      if (error) throw asErr(error);
    }
  };
  // ---------------------------------------------------------------- 프로젝트 끝내기 · 작업 과정 저장 (zip)
  // 서버의 기록은 지우지 않는다. 끝내면 목록에서 빠지고 코드로 못 들어오며, PM이 설정에서 다시 열 수 있다.
  App.finishProject = async (pid) => {
    const { data, error } = await sb.from("projects").update({ archived: true }).eq("id", pid).select();
    if (error) throw asErr(error);
    if (!data || !data.length) throw { code: "local", message: "PM만 프로젝트를 끝낼 수 있습니다." };
    await loadProjects(); ALL_COLS.forEach(emitCol); App.emit(); return App.projects.length;
  };
  // 프로젝트 영구 삭제 (PM, 이름을 똑같이 넣어야 함). 되돌릴 수 없다.
  //  1) 서버에 삭제 기능이 있는지 먼저 확인 (빈 이름으로 불러 '이름이 맞지 않습니다'가 오면 있는 것)
  //  2) 드라이브 파일(저장소)을 지운다  3) 프로젝트와 팀원·코드·기록을 지운다
  App.deleteProject = async (pid, typedName, onProgress) => {
    const say = (t) => { if (onProgress) onProgress(t); };
    const proj = [...App.projects, ...(App.archived || [])].find((p) => p.id === pid);
    if (!proj) throw { code: "local", message: "프로젝트를 찾지 못했습니다." };
    if (!isPM(pid)) throw { code: "local", message: "PM만 프로젝트를 삭제할 수 있습니다." };
    if (String(typedName || "").trim() !== String(proj.name).trim()) throw { code: "local", message: "프로젝트 이름이 맞지 않습니다." };
    const pre = await sb.rpc("delete_project", { p_project: pid, p_name: "" });
    if (pre.error && !/이름이 맞지 않습니다/.test(pre.error.message || "")) throw asErr(pre.error);
    say("드라이브 파일을 지우는 중");
    const paths = new Set();
    try {
      for (let off = 0; ; off += 1000) {
        const { data, error } = await sb.storage.from(BUCKET).list(pid, { limit: 1000, offset: off });
        if (error) break;
        (data || []).forEach((f) => { if (f && f.name && f.id !== null) paths.add(`${pid}/${f.name}`); });
        if (!data || data.length < 1000) break;
      }
    } catch (e) {}
    [...rows.values()].filter((r) => r.project_id === pid && r.collection === "files" && r.data && r.data["경로"]).forEach((r) => paths.add(r.data["경로"]));
    const all = [...paths];
    for (let i = 0; i < all.length; i += 100) {
      const { error } = await sb.storage.from(BUCKET).remove(all.slice(i, i + 100));
      if (error) throw asErr(error);
    }
    say("프로젝트를 지우는 중");
    const { error } = await sb.rpc("delete_project", { p_project: pid, p_name: proj.name });
    if (error) throw asErr(error);
    [...rows.keys()].forEach((k) => { if ((rows.get(k) || {}).project_id === pid) rows.delete(k); });
    await loadProjects(); ALL_COLS.forEach(emitCol); App.emit();
    return App.projects.length;
  };
  App.reopenProject = async (pid) => {
    const { data, error } = await sb.from("projects").update({ archived: false }).eq("id", pid).select();
    if (error) throw asErr(error);
    if (!data || !data.length) throw { code: "local", message: "PM만 다시 열 수 있습니다." };
    await loadProjects(); ALL_COLS.forEach(emitCol); App.setCurrentProject(pid);
  };

  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const enc = new TextEncoder();
  const NO_SQUEEZE = /\.(jpe?g|png|gif|webp|heic|mp4|mov|m4v|avi|mkv|mp3|m4a|aac|wav|zip|7z|rar|gz|pdf|psd|ai|prproj|aep|docx|xlsx|pptx|hwp)$/i;
  async function deflateRaw(u8) {
    if (typeof CompressionStream === "undefined") return null;
    try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()); } catch (e) { return null; }
  }
  // 파일 목록 [{name, data(Uint8Array|string), date}] → zip Blob (한글 파일 이름은 UTF-8 표시)
  async function makeZip(entries, onStep) {
    const parts = [], central = [];
    let offset = 0, i = 0;
    for (const e of entries) {
      const raw = typeof e.data === "string" ? enc.encode(e.data) : e.data;
      const name = enc.encode(e.name);
      let body = raw, method = 0;
      if (!NO_SQUEEZE.test(e.name) && raw.length > 256) { const z = await deflateRaw(raw); if (z && z.length < raw.length) { body = z; method = 8; } }
      const d = e.date instanceof Date && !isNaN(e.date) ? e.date : new Date();
      const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
      const dosDate = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const crc = crc32(raw);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, body.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(lh.buffer, name, body);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true); ch.setUint32(24, raw.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(ch.buffer, name);
      offset += 30 + name.length + body.length;
      if (onStep) onStep(++i, entries.length);
    }
    const cdSize = central.reduce((s, p) => s + (p.byteLength || p.length), 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
  }
  App._makeZip = makeZip;

  const safeName = (s, n) => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n || 60) || "이름 없음";
  const csvCell = (v) => { const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const toCsv = (list) => { const keys = []; list.forEach((r) => Object.keys(r).forEach((k) => { if (!keys.includes(k)) keys.push(k); })); return "﻿" + [keys.map(csvCell).join(","), ...list.map((r) => keys.map((k) => csvCell(r[k])).join(","))].join("\r\n"); };
  const fmt = (v) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v, null, 1) : String(v));
  const dt = (s) => { const d = new Date(s); return isNaN(d) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const LONG = ["노트", "내용", "본문", "회의록", "아젠다", "메모", "설명", "text"];
  const TITLE = ["제목", "할 일", "목표", "이름", "주차", "종류"];
  const docMd = (r, who) => {
    const d = r.data || {};
    const title = TITLE.map((k) => d[k]).find((x) => x && typeof x === "string") || r.id;
    const lines = [`# ${title}`, "", `- 만든 사람: ${who(r.owner)}`, `- 만든 때: ${dt(r.created_at)}`, `- 마지막 수정: ${dt(r.updated_at)}`];
    Object.entries(d).forEach(([k, v]) => { if (!LONG.includes(k) && v !== "" && v != null) lines.push(`- ${k}: ${fmt(v).replace(/\n/g, " ")}`); });
    LONG.forEach((k) => { if (d[k]) lines.push("", `## ${k}`, "", fmt(d[k])); });
    return lines.join("\n") + "\n";
  };

  // 프로젝트의 작업 과정 전체를 zip 하나로 (서버에서 새로 읽는다. 이 계정이 볼 수 있는 것만 담긴다)
  App.exportProject = async (pid, onProgress) => {
    const say = (t) => { if (onProgress) onProgress(t); };
    const proj = [...App.projects, ...(App.archived || [])].find((p) => p.id === pid);
    if (!proj) throw { code: "local", message: "프로젝트를 찾지 못했습니다." };
    say("기록을 읽는 중");
    const docs = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("docs").select("*").eq("project_id", pid).order("created_at").range(from, from + 999);
      if (error) throw asErr(error);
      docs.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const { data: mem, error: me } = await sb.from("members").select("*").eq("project_id", pid);
    if (me) throw asErr(me);
    const members = mem || [];
    const who = (uid) => { const m = members.find((x) => x.user_id === uid); return m ? `${m.name}(${m.role})` : "나간 사람"; };
    const by = (c) => docs.filter((r) => r.collection === c);
    const root = safeName(proj.name) + "/";
    const out = [];
    const put = (name, data, date) => out.push({ name: root + name, data, date: date ? new Date(date) : new Date() });

    const NAMES = { tasks: "할 일", goals: "목표", meetings: "미팅", flags: "확인할 것", quick: "내 메모", messages: "메시지", files: "드라이브", weekly: "주간 업데이트", forms: "양식" };
    const cnt = Object.keys(NAMES).map((c) => [NAMES[c], by(c).length]).filter(([, n]) => n);
    put("읽어 보기.txt", [
      `ODD AX 작업 과정 · ${proj.name}`, "",
      `저장한 때: ${dt(new Date())}`, `저장한 사람: ${who(App.uid)}`,
      `프로젝트 시작: ${dt(proj.created_at)}`, proj.deadline ? `마감: ${proj.deadline}${proj.deadline_label ? " (" + proj.deadline_label + ")" : ""}` : "", "",
      "팀원", ...members.map((m) => `- ${m.name} · ${m.role}${m.is_pm && m.role !== "PM" ? " · PM" : ""}${m.stage ? " · 마지막 단계: " + m.stage : ""}`), "",
      "담긴 것", ...cnt.map(([n, c]) => `- ${n}: ${c}개`), "",
      "폴더 안내",
      "- 할 일.csv, 목표.csv: 엑셀이나 구글 시트로 열 수 있습니다",
      "- 미팅, 주간 업데이트, 양식: 문서마다 .md 파일 (메모장으로 열립니다)",
      "- 메시지: 대화방과 1:1 대화를 시간순으로",
      "- 드라이브: 올린 파일 원본과 링크 목록",
      "- 원본 데이터: 모든 기록을 그대로 (JSON)", "",
      "1:1 메시지는 저장한 사람이 주고받은 것만 담깁니다."
    ].filter((x) => x !== null).join("\r\n"));

    put("팀원.csv", toCsv(members.map((m) => ({ "이름": m.name, "역할": m.role, PM: m.is_pm ? "예" : "", "단계": m.stage || "", "단계 메모": m.stage_note || "", "들어온 때": dt(m.joined_at) }))));
    ["tasks", "goals", "flags"].forEach((c) => { const l = by(c); if (l.length) put(`${NAMES[c]}.csv`, toCsv(l.map((r) => ({ ...r.data, "만든 사람": who(r.owner), "만든 때": dt(r.created_at), "마지막 수정": dt(r.updated_at) })))); });
    ["meetings", "weekly", "forms"].forEach((c) => {
      const used = new Set();
      by(c).forEach((r) => {
        const d = r.data || {};
        let base = safeName(`${(d["일시"] || r.created_at || "").slice(0, 10)} ${TITLE.map((k) => d[k]).find((x) => x && typeof x === "string") || r.id}`, 70);
        let n = base, k = 2; while (used.has(n)) n = `${base} (${k++})`; used.add(n);
        put(`${NAMES[c]}/${n}.md`, docMd(r, who), r.updated_at);
      });
    });
    const msgs = by("messages");
    if (msgs.length) {
      const line = (r) => `[${dt(r.created_at)}] ${who(r.owner)}: ${fmt((r.data || {}).text)}`;
      const room = msgs.filter((r) => !(r.data || {}).to);
      if (room.length) put("메시지/프로젝트 대화방.txt", room.map(line).join("\r\n"));
      const pairs = {};
      msgs.filter((r) => (r.data || {}).to).forEach((r) => { const other = r.owner === App.uid ? r.data.to : r.owner; (pairs[other] = pairs[other] || []).push(r); });
      Object.entries(pairs).forEach(([uid, l]) => put(`메시지/1대1 - ${safeName(who(uid), 40)}.txt`, l.map(line).join("\r\n")));
    }
    const files = by("files");
    const links = files.filter((r) => (r.data || {})["종류"] === "링크");
    if (links.length) put("드라이브/링크 목록.txt", links.map((r) => `${r.data["이름"] || ""}\t${r.data["주소"] || ""}\t${r.data["폴더"] || ""}\t${r.data["메모"] || ""}`).join("\r\n"));
    const real = files.filter((r) => (r.data || {})["경로"]);
    const missed = [];
    const usedF = new Set();
    for (let i = 0; i < real.length; i++) {
      const d = real[i].data;
      say(`드라이브 파일 받는 중 ${i + 1}/${real.length}`);
      try {
        const b = await App.files.blob(d["경로"]);
        let n = `드라이브/${safeName(d["폴더"] || "기타", 30)}/${safeName(d["이름"], 120)}`, k = 2;
        const dot = n.lastIndexOf("."); while (usedF.has(n)) { n = dot > 0 ? `${n.slice(0, dot)} (${k})${n.slice(dot)}` : `${n} (${k})`; k++; }
        usedF.add(n);
        put(n, new Uint8Array(await b.arrayBuffer()), d.at || real[i].created_at);
      } catch (e) { missed.push(d["이름"] || d["경로"]); }
    }
    if (missed.length) put("드라이브/받지 못한 파일.txt", missed.join("\r\n"));
    Object.keys(NAMES).forEach((c) => { const l = by(c); if (l.length) put(`원본 데이터/${c}.json`, JSON.stringify(l.map((r) => ({ id: r.id, collection: r.collection, data: r.data, owner: who(r.owner), created_at: r.created_at, updated_at: r.updated_at })), null, 1)); });
    put("원본 데이터/project.json", JSON.stringify({ project: proj, members: members.map((m) => ({ ...m, user_id: undefined })) }, null, 1));

    say("압축하는 중");
    const blob = await makeZip(out, (i, n) => say(`압축하는 중 ${i}/${n}`));
    const d = new Date();
    const fileName = `${safeName(proj.name, 50)} 작업 과정 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.zip`;
    return { blob, fileName, count: out.length, missed: missed.length };
  };

  // 기기에 저장: 데스크톱은 저장 위치를 묻는 창, 웹은 내려받기 (아이폰은 '파일' 앱)
  App.saveLocal = async (blob, fileName) => {
    if (native.saveFile) {
      const r = await native.saveFile(fileName, new Uint8Array(await blob.arrayBuffer()));
      if (!r || r.canceled) return { ok: false, canceled: true };
      if (!r.ok) throw { code: "local", message: r.error || "저장하지 못했습니다." };
      return { ok: true, path: r.path };
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = fileName; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    return { ok: true, web: true };
  };
  App.showSaved = (p) => (native.showItem ? native.showItem(p) : null);

  // 알림 (데스크톱 앱은 운영체제 알림, 웹은 화면 안 알림만)
  App.notify = (title, body) => {
    try {
      if (native.notify) { native.notify(title, body); return; }
      // 웹: 브라우저가 알림을 허용했을 때만 (아이폰 Safari는 화면 안 배지와 알림 칸으로만 보인다)
      if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState === "hidden") new Notification(title, { body, icon: "icons/icon-192.png" });
    } catch (e) {}
  };
  // ---------------------------------------------------------------- 구글 로그인과 Gmail (읽기 전용)
  // Supabase에 Google 로그인이 켜져 있어야 한다 (설치-안내.md의 'Google 연결'). 돌아올 주소는 웹 앱 주소.
  const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
  const back = () => (cfg.webUrl || (location.protocol === "https:" ? location.origin + location.pathname : "")).replace(/#.*$/, "");
  App.gmailAvailable = !!(cfg.url && (cfg.webUrl || location.protocol === "https:"));
  const GKEY = "oddhr.gmail";
  const keepToken = (session) => {
    if (!session || !session.provider_token) return;
    const exp = Date.now() + 55 * 60 * 1000;
    const ids = (session.user && session.user.identities) || [];
    const g = ids.find((i) => i.provider === "google");
    try { localStorage.setItem(GKEY, JSON.stringify({ t: session.provider_token, exp, email: (g && g.identity_data && g.identity_data.email) || "" })); } catch (e) {}
  };
  const readG = () => { try { const g = JSON.parse(localStorage.getItem(GKEY) || "null"); return g && g.exp > Date.now() ? g : null; } catch (e) { return null; } };
  App.gmailToken = () => (readG() || {}).t || "";
  App.gmailEmail = () => (readG() || {}).email || "";
  App.gmailForget = () => { try { localStorage.removeItem(GKEY); } catch (e) {} App.emit(); };
  async function oauthRun(getUrl) {
    const redirectTo = back();
    if (!redirectTo) throw { code: "local", message: "돌아올 웹 주소가 설정되지 않았습니다." };
    const { data, error } = await getUrl(redirectTo);
    if (error) throw asErr(/not enabled|Unsupported provider/i.test(error.message || "") ? { message: "팀 서버에서 Google 로그인이 아직 꺼져 있습니다. PM이 설치 안내의 'Google 연결'을 한 번 해야 합니다." } : /Manual linking is disabled/i.test(error.message || "") ? { message: "팀 서버에서 계정 연결(Manual linking)이 꺼져 있습니다. 설치 안내의 'Google 연결' 3단계를 확인하세요." } : error);
    if (!native.oauth) { location.href = data.url; return new Promise(() => {}); }        // 웹: 구글로 갔다가 돌아오면 아래 onAuthStateChange가 이어 받는다
    const r = await native.oauth(data.url, redirectTo);
    if (!r || !r.ok) throw { code: "local", message: (r && r.error) || "로그인하지 못했습니다." };
    const u = new URL(r.url), code = u.searchParams.get("code"), err = u.searchParams.get("error_description") || new URLSearchParams(u.hash.slice(1)).get("error_description");
    if (err) throw { code: "local", message: friendly({ message: err }) };
    if (!code) throw { code: "local", message: "구글에서 돌아온 값이 없습니다. 다시 시도하세요." };
    const { data: d2, error: e2 } = await sb.auth.exchangeCodeForSession(code);
    if (e2) throw asErr(e2);
    keepToken(d2.session);
    return d2.session;
  }
  App.gmailConnect = async () => {
    const opts = (redirectTo) => ({ provider: "google", options: { redirectTo, scopes: GMAIL_SCOPE, skipBrowserRedirect: true, queryParams: { access_type: "offline", prompt: "consent" } } });
    const ids = ((App.session && App.session.user && App.session.user.identities) || []).map((i) => i.provider);
    // 이미 구글로 들어온 계정이면 다시 로그인만, 아니면 지금 계정에 구글을 연결한다 (같은 사람으로 남는다)
    await oauthRun((redirectTo) => ids.includes("google") ? sb.auth.signInWithOAuth(opts(redirectTo)) : sb.auth.linkIdentity(opts(redirectTo)));
    App.emit();
  };
  App.googleLogin = async () => {
    const s2 = await oauthRun((redirectTo) => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo, scopes: GMAIL_SCOPE, skipBrowserRedirect: true } }));
    if (s2) { App.session = s2; await start(); }
  };
  if (sb && sb.auth.onAuthStateChange) sb.auth.onAuthStateChange((ev, session) => { if (session && session.provider_token) { keepToken(session); App.emit(); } });
  App.askNotify = async () => { try { if (typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission(); } catch (e) {} };
  // 코드로 들어온 계정에 이메일을 연결하면 다른 기기(아이폰, 아이패드, 다른 PC)에서 같은 사람으로 로그인할 수 있다
  App.linkEmail = async (email, password) => {
    const { data, error } = await sb.auth.updateUser({ email, password });
    if (error) throw asErr(error);
    const u = (data && data.user) || {};
    App.email = u.email || email; App.isAnon = false; App.emit();
  };

  // ---------------------------------------------------------------- claude.use 모양 (desk.js 호환)
  const user = {
    async id() { return App.uid; },
    async me() { return { id: App.uid, name: (App.myMember(App.currentProject) || {}).name || "" }; },
    async isOwner() { return App.isPMAny() && App.agentAvailable; },   // PC 에이전트를 쓰는 PM
    async canEdit() { return App.isPMAny(); },
    async can() { return true; },
    async profiles(ids) { const o = {}; ids.forEach((i) => { const m = App.members.find((x) => x.user_id === i); o[i] = { name: m ? m.name : "" }; }); return o; }
  };
  const mcp = App.agentAvailable ? {
    async callTool(server, tool, args) {
      const map = { odd_hr_status: ["status"], odd_hr_pending: ["pending", String((args && args.limit) || 200)], odd_hr_mark_synced: ["mark-synced", ...((args && args.ids) || [])], odd_hr_scan_now: ["scan", "앱"] };
      const cmd = map[tool]; if (!cmd) throw { code: "tool_error", message: "모르는 명령" };
      const out = await native.agent(cmd);
      if (!out || !out.ok) throw { code: "tool_error", message: (out && out.error) || "에이전트 오류" };
      return { payload: out.result };
    }
  } : null;
  App.agent = async (cmd) => { if (!App.agentAvailable) throw { code: "local", message: "이 PC에는 카톡 에이전트가 없습니다 (Windows PM 전용)." }; const out = await native.agent(cmd); if (!out || !out.ok) throw { code: "local", message: (out && out.error) || "에이전트 오류" }; return out.result; };

  let resolveReady;
  App.ready = new Promise((r) => { resolveReady = r; });
  window.claude = {
    use: async (name) => {
      if (name === "sample") return null;            // 앱에서는 Claude를 부르지 않는다
      await App.ready;
      if (name === "db") return db;
      if (name === "user") return user;
      if (name === "mcp") return mcp;
      return null;
    }
  };

  // ---------------------------------------------------------------- 첫 화면 (게이트)
  const gate = document.createElement("div");
  gate.className = "gate";
  gate.setAttribute("role", "dialog");
  gate.setAttribute("aria-modal", "true");
  gate.setAttribute("aria-label", "ODD AX 시작");
  const el = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => { if (v == null || v === false) return; if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v); });
    kids.flat().forEach((c) => c != null && c !== false && e.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
    return e;
  };
  const LOGO = App.logo = '<svg viewBox="0 0 201 128" aria-hidden="true"><circle cx="64" cy="64" r="64"/><path d="M106 0A64 64 0 0 1 106 128Z"/><path d="M169 8.57A64 64 0 0 1 169 119.43Z"/></svg>';
  function frame(title, sub, ...body) {
    gate.textContent = "";
    const logo = el("div", { class: "gate-logo" }); logo.innerHTML = LOGO + '<span>AX</span>';
    gate.appendChild(el("div", { class: "gate-card" }, logo, el("h1", { text: title }), sub ? el("p", { class: "gate-sub", text: sub }) : null, ...body));
    if (!gate.isConnected) document.body.appendChild(gate);
    const f = gate.querySelector("input, select, button"); if (f) f.focus();
  }
  const field = (label, input) => el("label", { class: "gate-field" }, el("span", { text: label }), input);
  const msgBox = () => el("p", { class: "gate-msg", role: "status", "aria-live": "polite" });
  const busy = (btn, on, text) => { btn.disabled = on; if (text) btn.textContent = text; };
  const roleSelect = (id) => el("select", { id }, ROLES_JOIN.map((r) => el("option", { value: r, text: r === "PM" ? "PM (보조)" : r })));

  function screenServer(note) {
    const url = el("input", { id: "g-url", placeholder: "https://abcd1234.supabase.co 또는 ODDHR1.로 시작하는 연결 문자열", value: cfg.url || "", autocomplete: "off", spellcheck: "false" });
    const key = el("input", { id: "g-key", placeholder: "eyJhbGciOi... (anon public 키)", value: cfg.anonKey || "", autocomplete: "off", spellcheck: "false" });
    const m = msgBox();
    const save = el("button", { class: "btn primary", type: "submit", text: "연결하기" });
    frame("팀 서버 연결", note || "PM에게 받은 연결 문자열(ODDHR1.…)을 첫 칸에 붙여 넣으세요. PM이라면 Supabase의 주소와 공개 키를 넣습니다. 설치 파일에 서버가 들어 있으면 이 화면은 나오지 않습니다.",
      el("form", { class: "gate-form", onsubmit: async (e) => {
        e.preventDefault();
        const conn = parseConnection(url.value);
        const u = conn ? conn.url : url.value.trim().replace(/\/+$/, ""), k = conn ? conn.anonKey : key.value.trim();
        if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/.test(u) && !/^https:\/\/[^\s/]+$/.test(u)) { m.textContent = "주소는 https://로 시작해야 합니다."; return; }
        if (k.length < 40) { m.textContent = "공개 키가 너무 짧습니다. Supabase의 Project Settings → API의 anon public 키를 붙여 넣으세요."; return; }
        busy(save, true, "확인 중");
        try {
          const r = await fetch(u + "/auth/v1/settings", { headers: { apikey: k } });
          if (!r.ok) throw new Error(`서버가 응답하지 않습니다 (${r.status})`);
          App.saveServer(u, k); location.reload();
        } catch (err) { m.textContent = friendly(err); busy(save, false, "연결하기"); }
      } }, field("연결 문자열 또는 서버 주소", url), field("공개 키 (연결 문자열을 넣었으면 비워 두세요)", key), m, el("div", { class: "gate-actions" }, save)));
  }

  function screenWelcome() {
    const code = el("input", { id: "g-code", placeholder: "ODD-XXXX-XXXX", autocomplete: "off", spellcheck: "false", maxlength: "20" });
    code.addEventListener("input", () => { const raw = code.value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^ODD/, "").slice(0, 8); code.value = raw ? "ODD-" + raw.slice(0, 4) + (raw.length > 4 ? "-" + raw.slice(4) : "") : ""; });
    const name = el("input", { id: "g-name", placeholder: "예: 홍길동", autocomplete: "name", maxlength: "40" });
    const role = roleSelect("g-role");
    const m = msgBox();
    const go = el("button", { class: "btn primary", type: "submit", text: "들어가기" });
    frame("반가워요!", "PM에게 받은 프로젝트 코드와 내 이름을 입력해 팀에 참여하세요.",
      el("form", { class: "gate-form", onsubmit: async (e) => {
        e.preventDefault();
        if (code.value.replace(/[^A-Z0-9]/g, "").length < 11) { m.textContent = "코드 8자리를 모두 넣으세요 (ODD-XXXX-XXXX)."; return; }
        if (!name.value.trim()) { m.textContent = "이름을 넣으세요. 팀원 탭과 할 일에 이 이름이 보입니다."; return; }
        busy(go, true, "들어가는 중");
        try {
          if (!App.session) {
            const { data, error } = await sb.auth.signInAnonymously();
            if (error) throw error;
            App.session = data.session;
          }
          await App.joinProject({ code: code.value, name: name.value.trim(), role: role.value });
          await start();
        } catch (err) { m.textContent = (err && err.message) ? friendly(err) : "들어가지 못했습니다."; busy(go, false, "들어가기"); }
      } }, field("프로젝트 코드", code), field("내 이름", name), field("내 역할", role), m, el("div", { class: "gate-actions" }, go)),
      el("div", { class: "gate-alt" }, el("span", { text: "PM이거나 이미 계정이 있나요?" }), el("button", { class: "linkish", type: "button", text: "이메일로 로그인", onclick: screenPmLogin })));
  }

  function screenPmLogin() {
    const email = el("input", { id: "g-email", type: "email", placeholder: "pm@example.com", autocomplete: "email" });
    const pw = el("input", { id: "g-pw", type: "password", placeholder: "6자 이상", autocomplete: "current-password" });
    const m = msgBox();
    const login = el("button", { class: "btn primary", type: "submit", text: "로그인" });
    const signup = el("button", { class: "btn", type: "button", text: "PM 계정 만들기" });
    signup.addEventListener("click", async () => {
      if (!email.value || pw.value.length < 6) { m.textContent = "이메일과 6자 이상 비밀번호를 넣으세요."; return; }
      busy(signup, true, "만드는 중");
      try {
        const { data, error } = await sb.auth.signUp({ email: email.value.trim(), password: pw.value });
        if (error) throw error;
        if (!data.session) { m.textContent = "확인 메일을 보냈습니다. 메일의 링크를 누른 뒤 여기서 로그인하세요."; busy(signup, false, "PM 계정 만들기"); return; }
        App.session = data.session; await start();
      } catch (err) { m.textContent = friendly(err); busy(signup, false, "PM 계정 만들기"); }
    });
    frame("이메일로 로그인", "PM 계정이거나, 설정에서 이메일을 연결해 둔 팀원 계정으로 들어갑니다. 처음인 팀원은 이메일 없이 코드로 들어오면 됩니다.",
      el("form", { class: "gate-form", onsubmit: async (e) => {
        e.preventDefault();
        busy(login, true, "로그인 중");
        try {
          const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
          if (error) throw error;
          App.session = data.session; await start();
        } catch (err) { m.textContent = friendly(err); busy(login, false, "로그인"); }
      } }, field("이메일", email), field("비밀번호", pw), m, el("div", { class: "gate-actions" }, login, signup)),
      App.gmailAvailable ? el("div", { class: "gate-actions" }, el("button", { class: "btn google", type: "button", text: "Google로 계속", onclick: async (e) => { const b = e.currentTarget; busy(b, true, "구글 로그인 중"); try { await App.googleLogin(); } catch (err) { m.textContent = (err && err.message) || "로그인하지 못했습니다."; busy(b, false, "Google로 계속"); } } })) : null,
      el("div", { class: "gate-alt" }, el("button", { class: "linkish", type: "button", text: "← 코드로 시작하기", onclick: screenWelcome })));
  }

  // ---------------------------------------------------------------- 첫 실행 인트로 (PM이 처음 프로젝트를 만들 때 한 번만)
  // 흰 화면에 유리 원이 생겨 옆으로 늘어나 캡슐이 되고, 질문이 타이핑됐다 지워지며 이어진다. 답은 아래 유리 채팅 바에 쓰고 Enter.
  const INTRO_KEY = "oddax.intro.v1";
  const introPending = () => { try { return !localStorage.getItem(INTRO_KEY); } catch (e) { return false; } };
  const introDone = () => { try { localStorage.setItem(INTRO_KEY, String(Date.now())); } catch (e) {} };
  // 반가워요 → 어떻게 시작할까요? → 코드로 참여(코드·이름·역할) / 새 프로젝트(screenNewWork)
  function screenIntro() {
    const reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, reduced ? 0 : ms));
    let step = -1, epoch = 0;
    gate.textContent = ""; gate.classList.add("intro-gate");
    const line = el("h1", { class: "intro-line", "aria-hidden": "true" });
    const capsule = el("div", { class: "intro-capsule" + (reduced ? "" : " grow") }, line);
    const say = el("span", { class: "sr-only", role: "status", "aria-live": "polite" });
    const err = el("p", { class: "intro-err", role: "alert" });
    const chips = el("div", { class: "intro-chips" });
    const input = el("input", { id: "intro-in", autocomplete: "off", maxlength: "80" });
    const send = el("button", { class: "intro-send", type: "submit", text: "입력" });
    let composing = false;
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; });
    const bar = el("form", { class: "intro-bar", onsubmit: (e) => { e.preventDefault(); if (!composing) answer(input.value); } }, input, send);
    const controls = el("div", { class: "intro-controls", hidden: true }, chips, bar, err);
    const leave = () => { ++epoch; gate.classList.remove("intro-gate"); };
    const skip = el("button", { class: "intro-skip", type: "button", text: "건너뛰기", onclick: () => { leave(); introDone(); screenWelcome(); } });
    // 이미 쓰는 사람이 앱 안에서 연 경우(새 프로젝트, 인트로 다시 보기)는 닫고 돌아갈 수 있다
    const cancel = App.projects.length ? el("button", { class: "intro-cancel", type: "button", text: "닫기", onclick: () => { leave(); gate.textContent = ""; gate.remove(); App.emit(); } }) : null;
    gate.append(skip, cancel || "", el("div", { class: "intro-stage" }, capsule, controls), say);
    if (!gate.isConnected) document.body.appendChild(gate);
    // 0 인사 · 1 시작 방법 · 2 코드 · 3 이름 · 4 역할
    const Q = ["반가워요!", "어떻게 시작할까요?", "PM에게 받은 프로젝트 코드를 적어 주세요.", "팀원들에게 보일 내 이름은요?", "내 역할을 골라 주세요."];
    const HINT = ["", "", "ODD-XXXX-XXXX", "예: 홍길동", ""];
    const join = { code: "", name: "", role: "" };
    const fmtCode = (v) => { const raw = String(v).toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^ODD/, "").slice(0, 8); return raw ? "ODD-" + raw.slice(0, 4) + (raw.length > 4 ? "-" + raw.slice(4) : "") : ""; };
    input.addEventListener("input", () => { if (step === 2) input.value = fmtCode(input.value); });
    async function typeOut(text, id) {
      while (line.textContent && !reduced) { line.textContent = [...line.textContent].slice(0, -1).join(""); await sleep(18); if (id !== epoch) return false; }
      line.textContent = reduced ? text : "";
      if (!reduced) for (const ch of text) { await sleep(45); if (id !== epoch) return false; line.textContent += ch; }
      return true;
    }
    function drawChips() {
      chips.textContent = "";
      if (step === 1) [["코드로 참여", () => go(2)], ["새 프로젝트 만들기", () => { introDone(); leave(); if (App.session && !App.isAnon) screenNewWork(); else screenPmLogin(); }]].forEach(([l, fn]) => chips.appendChild(el("button", { type: "button", class: "big", text: l, onclick: fn })));
      if (step === 4) ROLES_JOIN.forEach((r) => chips.appendChild(el("button", { type: "button", class: App.roleClass[r], "aria-pressed": String(join.role === r), "aria-label": r === "PM" ? "PM (보조)" : r, onclick: () => joinNow(r) }, App.icon(r, 17), r === "PM" ? "PM (보조)" : r)));
    }
    async function joinNow(role) {
      join.role = role; drawChips(); err.textContent = "";
      chips.querySelectorAll("button").forEach((b) => { b.disabled = true; });
      try {
        if (!App.session) { const { data, error } = await sb.auth.signInAnonymously(); if (error) throw error; App.session = data.session; }
        await App.joinProject({ code: join.code, name: join.name, role });
        introDone(); leave(); await start();
      } catch (e) {
        err.textContent = (e && e.message) ? friendly(e) : "들어가지 못했습니다.";
        if (/코드/.test(err.textContent)) { const m = err.textContent; await go(2); err.textContent = m; } else drawChips();
      }
    }
    async function go(i) {
      const id = ++epoch; step = i; controls.hidden = true; err.textContent = "";
      if (i === 0 && !reduced) await sleep(1000);   // 0~0.3초 원이 생기고, 0.3~1초 옆으로 늘어난 뒤 타이핑
      if (!(await typeOut(Q[i], id))) return;
      say.textContent = Q[i];
      if (i === 0) { await sleep(900); if (id === epoch) go(1); return; }
      // 직접 쓰는 답(코드·이름)만 채팅 바를 보이고, 고르는 단계는 버튼만 둔다
      const typing = i === 2 || i === 3;
      bar.hidden = !typing; chips.hidden = typing;
      if (typing) { input.value = i === 2 ? join.code : join.name; input.placeholder = HINT[i]; input.setAttribute("aria-label", Q[i]); input.maxLength = i === 2 ? 20 : 40; }
      drawChips(); controls.hidden = false;
      const f = typing ? input : chips.querySelector("button"); if (f) f.focus();
    }
    function answer(raw) {
      const t = String(raw || "").trim();
      if (!t) { err.textContent = "답을 입력해 주세요."; return; }
      if (step === 2) { if (t.replace(/[^A-Z0-9]/g, "").length < 11) { err.textContent = "코드 8자리를 모두 넣어 주세요 (ODD-XXXX-XXXX)."; return; } join.code = t; go(3); return; }
      if (step === 3) { join.name = t.slice(0, 40); go(4); }
    }
    go(0);
  }
  App.replayIntro = () => { try { localStorage.removeItem(INTRO_KEY); } catch (e) {} screenIntro(); };

  // ---------------------------------------------------------------- 새 프로젝트 · 새 일 나누기 (0.8.0)
  // 전체 마감을 정하고, 누른 순서대로 파트를 이은 뒤, 파트마다 맡은 일·기한·할 일·넘길 것을 적는다. 처음에는 아무도 골라져 있지 않다.
  // opts.pid가 있으면 그 프로젝트 안에 새 일을 나누고, 없으면 프로젝트를 새로 만든다.
  const PART_TASK = { "기획": "글 쓰기", "촬영": "찍기", "디자인": "그림 그리기", "편집": "편집하기", PM: "손님에게 보내고 확인받기" };
  const PART_GIVE = { "기획": ["대본", "촬영 계획"], "촬영": ["원본 영상", "촬영 노트", "현장 음원"], "디자인": ["완성 그림"], "편집": ["완성 영상", "자막 파일"], PM: [] };
  const PART_ORDER = ["기획", "촬영", "디자인", "편집", "PM"];
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  function screenNewWork(opts) {
    const o = opts || {}, inside = o.pid && App.projects.find((p) => p.id === o.pid), first = !App.projects.length, today = isoDay(new Date());
    const M = { name: "", me: "", due: o.due || "", ord: [], part: {}, err: {}, draft: {}, busy: false, made: null, id: "fl" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) };
    const part = (r) => (M.part[r] = M.part[r] || { task: PART_TASK[r], due: "", todos: [], give: null });
    const gives = (r) => part(r).give || (M.ord[M.ord.length - 1] === r ? [] : PART_GIVE[r]);   // 마지막 사람은 넘길 것이 없다 (직접 적으면 그대로 쓴다)
    const opener = document.activeElement;
    const close = () => { gate.classList.remove("fl-gate"); gate.textContent = ""; gate.remove(); App.emit(); if (opener && opener.isConnected && opener.focus) opener.focus(); };
    const errEl = (k) => (M.err[k] ? el("span", { class: "fl-err", role: "alert", text: M.err[k] }) : null);
    const inp = (id, label, val, on, props) => el("label", { class: "gate-field" }, el("span", { text: label }), (() => { const i = el("input", { id, autocomplete: "off", ...(props || {}) }); i.value = val; i.addEventListener("input", () => on(i.value)); return i; })());
    const listEdit = (key, label, items, ph, set) => {
      const input = el("input", { id: `g-${key}`, "aria-label": label, placeholder: ph, maxlength: "80", autocomplete: "off" }); input.value = M.draft[key] || "";
      input.addEventListener("input", () => { M.draft[key] = input.value; });
      return el("div", { class: "gate-field" }, el("span", { text: `${label}${items.length ? ` ${items.length}` : ""}` }),
        ...items.map((t, i) => el("div", { class: "fl-line" }, "·", el("span", { class: "grow", text: t, style: "color:var(--ink)" }), el("button", { class: "fl-x", type: "button", "aria-label": `${t} 없애기`, text: "×", onclick: () => { set(items.filter((_, k) => k !== i)); draw(); } }))),
        el("form", { class: "fl-row fl-link", onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (!v || items.includes(v)) return; M.draft[key] = ""; set([...items, v]); draw(`g-${key}`); } }, input, el("button", { class: "btn small", type: "submit", text: "더하기" })));
    };
    const flush = () => M.ord.forEach((r) => { const a = (M.draft[`todo-${r}`] || "").trim(), b = (M.draft[`give-${r}`] || "").trim(); if (a) part(r).todos = [...part(r).todos, a]; if (b && !gives(r).includes(b)) part(r).give = [...gives(r), b]; M.draft[`todo-${r}`] = ""; M.draft[`give-${r}`] = ""; });
    const check = () => {
      const e = {};
      if (!M.name.trim()) e["g-pname"] = "이름을 적어 주세요.";
      else if (!inside && !M.made && [...App.projects, ...(App.archived || [])].some((p) => p.name === M.name.trim())) e["g-pname"] = "같은 이름의 프로젝트가 있어요.";
      if (!inside && !M.me.trim()) e["g-me"] = "팀원에게 보일 이름을 적어 주세요.";
      if (!M.due) e["g-due"] = "전체 마감을 골라 주세요."; else if (M.due < today) e["g-due"] = "오늘이나 오늘보다 뒤의 날을 골라 주세요.";
      if (!M.ord.length) e.who = "함께할 파트를 골라 주세요.";
      M.ord.forEach((r, i) => { const d = part(r).due, b = M.ord[i - 1], k = `g-due-${r}`; if (!d) e[k] = "기한을 골라 주세요."; else if (d < today) e[k] = "오늘보다 앞이에요."; else if (M.due && d > M.due) e[k] = "전체 마감보다 늦어요."; else if (b && part(b).due && d < part(b).due) e[k] = `앞 차례인 ${b}보다 빨라요.`; });
      M.err = e; return !Object.keys(e).length;
    };
    async function submit() {
      if (M.busy) return;
      if (!check()) { const k = Object.keys(M.err)[0]; draw(k === "who" ? "g-who-기획" : k); return; }
      flush(); M.busy = true; draw();
      try {
        // 중간에 끊겨 다시 눌러도 프로젝트가 두 개 생기지 않게, 만든 프로젝트와 단계 id를 기억한다
        if (!inside && !M.made) M.made = await App.createProject({ name: M.name.trim(), myName: M.me.trim(), deadline: M.due });
        const pname = inside ? inside.name : M.name.trim(), me = App.myMember(inside ? inside.id : M.made.project_id) || {}, now = new Date().toISOString();
        for (let i = 0; i < M.ord.length; i++) {
          const r = M.ord[i], p = part(r);
          await db.collection("tasks").doc(`${M.id}-${i}`).set({ "할 일": p.task.trim() || PART_TASK[r], "상태": "대기", "프로젝트": pname, "담당 역할": r, "마감": p.due, "출처": "이어달리기", "작성": "사람 작성", "생성": now, "만든 사람": App.uid, "만든이": me.name || "",
            "흐름": M.id, "흐름 이름": M.name.trim(), "순서": i, ...(inside ? { "흐름 마감": M.due } : {}), "할 일 목록": p.todos.map((t) => ({ t, ok: false })), "넘길 것": gives(r) });
        }
        gate.classList.remove("fl-gate");
        if (inside) { close(); if (App.onFlowMade) App.onFlowMade(M.id); }
        else { introDone(); screenCode(M.made.code, pname, {}); }
      } catch (e) { M.busy = false; M.err = { all: (e && e.message) || "만들지 못했습니다. 다시 눌러 주세요." }; draw(); }
    }
    function draw(focus) {
      const act = focus || (document.activeElement && gate.contains(document.activeElement) ? document.activeElement.id : ""), top = gate.scrollTop;
      const logo = el("div", { class: "gate-logo" }); logo.innerHTML = LOGO + "<span>AX</span>";
      const known = (r) => (inside ? App.members.filter((m) => m.project_id === inside.id && m.role === r).map((m) => m.name).join("·") : "");
      const ended = first && !M.made ? (App.archived || []).filter((p) => isPM(p.id)) : [];
      gate.textContent = ""; gate.classList.add("fl-gate");
      gate.appendChild(el("div", { class: "gate-card fl-form" }, el("div", { class: "fl-row sp" }, logo, first ? null : el("button", { class: "btn small", type: "button", id: "g-close", text: "닫기", onclick: close })),
        el("h1", { text: inside ? "새 일 나누기" : "새 프로젝트" }),
        el("div", { class: "fl-part" }, el("div", null, inp("g-pname", inside ? "무슨 일인가요?" : "프로젝트 이름", M.name, (v) => { M.name = v; }, { placeholder: "예: 새해 인사 영상", maxlength: "80", disabled: !!M.made }), errEl("g-pname")),
          el("div", null, inp("g-due", inside ? "이 일의 전체 마감" : "프로젝트 전체 마감", M.due, (v) => { M.due = v; }, { type: "date", min: today }), errEl("g-due"))),
        inside ? null : el("div", null, inp("g-me", "내 이름 (PM)", M.me, (v) => { M.me = v; }, { placeholder: "팀원에게 보일 이름", maxlength: "40", autocomplete: "name", disabled: !!M.made }), errEl("g-me")),
        el("div", { class: "fl-col" }, el("h2", { text: "누가 함께하나요?" }), el("span", { class: "mut sm", text: "누른 순서대로 일이 이어져요. 다시 누르면 빠져요." }),
          el("div", { class: "fl-who" }, PART_ORDER.map((r) => { const k = M.ord.indexOf(r), n = known(r); return el("button", { type: "button", id: `g-who-${r}`, "aria-pressed": String(k >= 0), "aria-label": `${r}${n ? ` ${n}` : ""}${k >= 0 ? `, ${k + 1}번째` : ""}`, onclick: () => { flush(); M.ord = k >= 0 ? M.ord.filter((x) => x !== r) : [...M.ord, r]; M.err = {}; draw(`g-who-${r}`); } },
            k >= 0 ? el("span", { class: "k", text: String(k + 1) }) : null, el("span", { class: "c " + App.roleClass[r] }, App.icon(r, 17)), el("span", { text: r }), n ? el("span", { class: "mut", style: "font-size:12px;font-weight:400", text: n }) : null); })), errEl("who")),
        M.ord.length ? el("div", { class: "fl-row sp" }, el("h2", { text: "파트별 기한과 할 일" }), el("button", { class: "btn small", type: "button", id: "g-spread", text: "기한 고르게 나누기", onclick: () => {
          if (!M.due || M.due < today) { M.err = { "g-due": "먼저 전체 마감을 골라 주세요." }; draw("g-due"); return; }
          const a = new Date(today + "T00:00:00"), days = Math.round((new Date(M.due + "T00:00:00") - a) / 864e5);
          M.ord.forEach((r, i) => { const d = new Date(a); d.setDate(d.getDate() + Math.round(days * (i + 1) / M.ord.length)); part(r).due = isoDay(d); }); M.err = {}; draw("g-spread"); } })) : null,
        ...M.ord.map((r, i) => { const p = part(r); return el("section", { class: "fl-card", "aria-label": `${r} 파트` }, el("div", { class: "fl-row g7" }, el("strong", { text: String(i + 1) }), el("span", { class: "fl-role " + App.roleClass[r], text: r }), el("span", { class: "mut sm", text: known(r) })),
          el("div", { class: "fl-part" }, inp(`g-task-${r}`, "맡은 일", p.task, (v) => { p.task = v; }, { maxlength: "80" }), el("div", null, inp(`g-due-${r}`, `${r} 기한`, p.due, (v) => { p.due = v; }, { type: "date", min: today, max: M.due || null }), errEl(`g-due-${r}`))),
          listEdit(`todo-${r}`, "할 일", p.todos, "할 일을 적고 Enter", (v) => { p.todos = v; }), listEdit(`give-${r}`, "다음 사람에게 넘길 것", gives(r), "예: 원본 영상", (v) => { p.give = v; })); }),
        errEl("all"), el("div", { class: "gate-actions" }, el("button", { class: "btn primary", type: "button", id: "g-make", disabled: M.busy, text: M.busy ? "만드는 중" : inside ? "시작! 팀에 알리기" : "프로젝트 만들기", onclick: submit })),
        ended.length ? el("div", { class: "gate-alt", style: "display:grid;gap:6px;text-align:left" }, el("span", { text: "끝낸 프로젝트 다시 열기" }), ...ended.map((p) => el("button", { class: "btn", type: "button", text: `${p.name} 다시 열기`, onclick: async (e) => { busy(e.target, true, "여는 중"); try { await App.reopenProject(p.id); await start(); } catch (err) { M.err = { all: (err && err.message) || "열지 못했습니다." }; draw(); } } }))) : null,
        first ? el("div", { class: "gate-alt" }, el("button", { class: "linkish", type: "button", text: "로그아웃", onclick: () => App.signOut() })) : null));
      if (!gate.isConnected) document.body.appendChild(gate);
      gate.scrollTop = top;
      const f = act && document.getElementById(act); if (f) { f.focus({ preventScroll: !focus }); if (focus && M.err[focus]) f.scrollIntoView({ block: "center" }); } else if (!top) { const n = document.getElementById("g-pname"); if (n) n.focus(); }
    }
    draw();
  }

  function screenCode(code, pname, r) {
    const copy = el("button", { class: "btn", type: "button", text: "코드 복사" });
    copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(code); copy.textContent = "복사했습니다"; } catch (e) { copy.textContent = "길게 눌러 선택하세요"; } });
    frame("팀원에게 코드를 나눠 주세요", `${pname} 입장 코드입니다. 팀원은 ODD AX를 열고 이 코드를 넣으면 들어옵니다. 우리 팀 화면에서 언제든 다시 볼 수 있습니다.`,
      el("div", { class: "gate-code", text: code }),
      el("div", { class: "gate-actions" }, copy, el("button", { class: "btn primary", type: "button", text: "시작하기", onclick: () => start() })));
  }

  function screenError(text) {
    frame("연결하지 못했습니다", text, el("div", { class: "gate-actions" },
      el("button", { class: "btn primary", type: "button", text: "다시 시도", onclick: () => location.reload() }),
      el("button", { class: "btn", type: "button", text: "서버 바꾸기", onclick: () => screenServer() })));
  }

  async function start() {
    const { data: { session } } = await sb.auth.getSession();
    App.session = session;
    if (!session) { if (introPending()) screenIntro(); else screenWelcome(); return; }
    App.uid = session.user.id;
    App.isAnon = !!session.user.is_anonymous;
    App.email = session.user.email || null;
    try { await loadProjects(); } catch (e) { screenError(friendly(e)); return; }
    if (!App.projects.length) {
      if (App.isAnon) { if (introPending()) screenIntro(); else screenWelcome(); }
      else screenNewWork();
      return;
    }
    try { await loadDocs(); } catch (e) { screenError(friendly(e)); return; }
    listen();
    gate.remove();
    resolveReady();
    App.emit();
  }
  App.showCreateProject = () => screenNewWork();
  App.showNewWork = (o) => screenNewWork(o);
  App.showCode = screenCode;

  // 처음 실행
  if (!hasSdk) { document.addEventListener("DOMContentLoaded", () => screenError("앱 파일 일부가 빠졌습니다. 다시 설치하세요.")); return; }
  const boot = () => { if (!sb) screenServer(); else start().catch((e) => screenError(friendly(e))); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
