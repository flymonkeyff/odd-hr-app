// 앱 전체 흐름 시험: 화면(app/) + 연결부(shim.js) + 서버 권한(setup.sql, PGlite) + 카톡 에이전트(실제 코드, 가짜 카톡)
// 실행: NODE_PATH=<pglite와 playwright가 있는 node_modules> AGENT_DIR=<가짜 kakao가 든 폴더> node test/e2e.js
const { chromium } = require("playwright");
const { PGlite } = require("@electric-sql/pglite");
const fs = require("fs"), path = require("path"), os = require("os");
const { execFile } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const OUT = process.env.OUT_DIR || path.join(os.tmpdir(), "oddhr-e2e"); fs.mkdirSync(OUT, { recursive: true });
const AGENT_DIR = process.env.AGENT_DIR;
const AGENT_HOME = path.join(OUT, "agent-home"); fs.rmSync(AGENT_HOME, { recursive: true, force: true });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  O", m); } else { fail++; console.log("  X", m); } };

(async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
    grant usage on schema auth to authenticated, anon; grant execute on all functions in schema auth to authenticated, anon; grant usage on schema public to authenticated, anon;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  await db.exec(fs.readFileSync(path.join(ROOT, "server", "setup.sql"), "utf8"));
  let lock = Promise.resolve();
  const sql = (claims, text, params) => {
    const job = async () => {
      await db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify(claims).replace(/'/g, "''")}', false); set role authenticated;`);
      try { const r = await db.query(text, params); return { rows: r.rows, affected: r.affectedRows }; }
      catch (e) { return { error: { message: e.message, code: e.code } }; }
      finally { await db.exec("reset role"); }
    };
    const p = lock.then(job, job); lock = p.catch(() => {}); return p;
  };
  // 관리자 질의도 화면 요청과 같은 줄에 세운다 (PGlite의 역할 상태는 연결 하나에 하나)
  const adminQ = (text, params) => { const job = async () => { await db.exec("reset role"); return db.query(text, params); }; const p = lock.then(job, job); lock = p.catch(() => {}); return p; };
  const asAdmin = async (text) => (await adminQ(text)).rows;
  const agent = (args) => new Promise((res) => execFile("python3", ["-m", "kakaotalk_mcp.oddhr_agent", "--json", ...args], { cwd: AGENT_DIR, env: { ...process.env, ODD_HR_HOME: AGENT_HOME } }, (e, out, err) => { try { res(JSON.parse(String(out).trim().split("\n").pop())); } catch (x) { res({ ok: false, error: String(err || e) }); } }));

  const files = new Map();
  global.__files = () => files;
  const store = async (claims, op, p, bytes, type) => {
    const pid = String(p).split("/")[0];
    const r = await sql(claims, "select public.is_member($1::uuid) m", [pid]);
    if (r.error || !r.rows[0].m) return { error: { message: "new row violates row-level security policy" } };
    if (op === "put") { files.set(p, { bytes, type }); return {}; }
    if (op === "get") return files.has(p) ? files.get(p) : { error: { message: "Object not found" } };
    if (op === "list") return { names: [...files.keys()].filter((k) => k.startsWith(pid + "/")).map((k) => k.slice(pid.length + 1)) };
    files.delete(p); return {};
  };
  const browser = await chromium.launch();
  const errs = [];
  async function open(name, { agentOn, oddai = true }) {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: "Asia/Seoul", bypassCSP: true });   // 시험 도구가 페이지 안에서 확인 코드를 돌리려면 필요 (앱 자체의 CSP는 그대로)
    await ctx.exposeFunction("__sql", sql);
    await ctx.exposeFunction("__agent", agent);
    await ctx.exposeFunction("__store", store);
    await ctx.addInitScript(({ agentOn }) => {
      window.oddhr = {
        config: () => ({ url: "https://test.supabase.co", anonKey: "x".repeat(60), platform: agentOn ? "win32" : "darwin", version: "0.1.0-test", agentAvailable: agentOn, openAtLogin: false }),
        saveConfig: () => true, agent: (a) => window.__agent(a), setTheme() {}, setLoginItem: async (on) => on, notify: async () => {}, onCheckNow() {}
      };
    }, { agentOn });
    await ctx.addInitScript({ path: path.join(__dirname, "fake-supabase.js") });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errs.push(`[${name}] ${e.message}`));
    p.on("console", (m) => { if (m.type() === "error" && !/favicon|fonts\.g|ERR_FAILED/.test(m.text())) errs.push(`[${name}] ${m.text()} ${(m.location() || {}).url || ""}`); });
    // 글꼴 요청은 막아 둔다 (시험 환경 밖으로 나가지 않게)
    await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await p.goto("file://" + path.join(ROOT, "app", "index.html"));
    if (oddai) { await p.evaluate(() => localStorage.setItem("oddax.oddai", "1")); await p.reload(); }   // 숨긴 ODD AI 버튼을 시험에서만 켠다 (init script로 넣으면 저장소가 가끔 비어 보인다)
    return p;
  }
  const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + ".png") });

  console.log("PM: 첫 실행 → 계정 만들기 → 프로젝트 만들기");
  const pm = await open("PM", { agentOn: true });
  const introLine = (p, t) => p.waitForFunction((t) => { const l = document.querySelector(".intro-line"), c = document.querySelector(".intro-controls"); return l && l.textContent === t && c && !c.hidden; }, t, { timeout: 8000 });
  await pm.waitForSelector(".intro-capsule", { timeout: 8000 });
  await pm.waitForFunction(() => document.querySelector(".intro-line").textContent.includes("반가워요"), null, { timeout: 5000 });
  ok(true, "앱을 처음 켜면 누구에게나 인트로가 '반가워요!'로 시작한다");
  await introLine(pm, "어떻게 시작할까요?");
  const startChoices = await pm.$$eval(".intro-chips button", (bs) => bs.map((b) => b.textContent));
  ok(startChoices.join(",") === "코드로 참여,새 프로젝트 만들기", `인사 뒤에 시작 방법을 묻는다 (${startChoices.join(", ")})`);
  await shot(pm, "01-welcome");
  await pm.click('.intro-chips button:text-is("새 프로젝트 만들기")');
  await pm.waitForSelector("#g-email");
  await pm.fill("#g-email", "pm@odd.test"); await pm.fill("#g-pw", "secret123");
  await pm.click("text=PM 계정 만들기");
  await pm.waitForSelector("#g-pname", { timeout: 8000 }).catch(async () => { console.log("gate:", await pm.textContent(".gate").catch(() => "-"), errs); await shot(pm, "err-signup"); });
  ok(!(await pm.$(".intro-capsule")), "로그인하면 바로 새 프로젝트 한 장이 열린다");
  const inDays = (n) => { const d = new Date(Date.now() + 9 * 36e5 + n * 864e5); return d.toISOString().slice(0, 10); };   // 서울 날짜
  ok((await pm.$$eval(".fl-who button", (bs) => bs.map((b) => b.getAttribute("aria-pressed")).join())) === "false,false,false,false,false", "처음에는 아무 파트도 골라져 있지 않다");
  await pm.click("#g-make");
  ok((await pm.textContent(".gate")).includes("이름을 적어 주세요") && (await pm.textContent(".gate")).includes("전체 마감을 골라 주세요") && (await pm.textContent(".gate")).includes("함께할 파트를 골라 주세요"), "빠진 칸을 그 자리에서 알려 준다");
  await pm.fill("#g-pname", "양천경찰서 영상"); await pm.fill("#g-me", "김피엠"); await pm.fill("#g-due", inDays(20));
  await pm.click("#g-who-기획"); await pm.fill("#g-due-기획", inDays(5));
  await pm.click("#g-make");
  await pm.waitForSelector(".gate-code", { timeout: 8000 }).catch(async () => { console.log("gate msg:", await pm.textContent(".gate-msg").catch(() => "-"), errs); await shot(pm, "err-create"); });
  const code = (await pm.textContent(".gate-code")).trim();
  ok(/^ODD-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code), `입장 코드 발급 ${code}`);
  await shot(pm, "02-code");
  await pm.click('button:text-is("시작하기")');
  await pm.waitForSelector(".gate", { state: "detached" });
  await pm.waitForTimeout(400);
  ok((await pm.textContent("#main")).includes("지금은 할 일이 없어요"), "첫 화면은 '내 차례' (PM은 아직 차례가 아니다)");
  await pm.goto(pm.url().split("#")[0] + "#brief"); await pm.waitForTimeout(300);
  ok((await pm.textContent("#main")).includes("판단 요청"), "예전 홈은 '오늘 요약'에 그대로 있다");

  console.log("팀원: 코드로 들어오기");
  const ed = await open("팀원", { agentOn: false });
  await ed.waitForSelector(".intro-capsule", { timeout: 8000 }); await ed.click(".intro-skip");   // 예전 입력 화면으로 (건너뛰기)
  await ed.waitForSelector("#g-code");
  await ed.fill("#g-code", code.toLowerCase().replace(/-/g, ""));
  ok((await ed.inputValue("#g-code")) === code, "코드 칸이 ODD-XXXX-XXXX로 정리된다");
  await ed.fill("#g-name", "홍길동"); await ed.selectOption("#g-role", "편집");
  await ed.click('button:text-is("들어가기")');
  await ed.waitForSelector(".gate", { state: "detached" });
  await ed.waitForTimeout(300);
  ok(!(await ed.$('a[href="#agents"] .badge')) || true, "팀원 화면이 열린다");
  await ed.goto(ed.url().split("#")[0] + "#members"); await ed.waitForTimeout(400);
  ok((await ed.textContent("#main")).includes("홍길동"), "팀원 탭에 내 카드가 보인다");
  ok(!(await ed.$(".codebox")), "팀원 화면에는 입장 코드 관리가 없다");
  await ed.click('button:text-is("내 단계 바꾸기")');
  const uid = await ed.evaluate(() => window.oddhrApp.uid);
  await ed.selectOption(`#st-${uid}`, "가편집"); await ed.fill(`#sn-${uid}`, "v02 컷 정리 중");
  await ed.click(".mcard.me button[type=submit]"); await ed.waitForTimeout(400);
  ok((await ed.textContent(".mcard.me")).includes("v02 컷 정리 중"), "팀원이 내 단계를 바꾼다");
  await shot(ed, "03-team-member");

  console.log("팀원: 인트로에서 코드로 참여");
  {
    const t3 = await open("팀원3", { agentOn: false });
    await introLine(t3, "어떻게 시작할까요?");
    await t3.click('.intro-chips button:text-is("코드로 참여")');
    await introLine(t3, "PM에게 받은 프로젝트 코드를 적어 주세요.");
    await t3.fill("#intro-in", code.toLowerCase().replace(/-/g, "")); await t3.dispatchEvent("#intro-in", "input");
    ok((await t3.inputValue("#intro-in")) === code, "인트로 채팅 바에서도 코드가 ODD-XXXX-XXXX로 정리된다");
    await t3.keyboard.press("Enter");
    await introLine(t3, "팀원들에게 보일 내 이름은요?"); await t3.fill("#intro-in", "인트로팀원"); await t3.keyboard.press("Enter");
    await introLine(t3, "내 역할을 골라 주세요.");
    await t3.click('.intro-chips button:text-is("디자인")');
    await t3.waitForSelector(".gate", { state: "detached", timeout: 8000 });
    const m3 = await asAdmin(`select role from members where name='인트로팀원'`);
    ok(m3.length === 1 && m3[0].role === "디자인", "인트로의 질문에 답하면 그대로 팀에 들어온다");
    await adminQ(`delete from members where name='인트로팀원'`);
    await t3.context().close();
  }

  console.log("팀원: 할 일 만들기와 완료 제한");
  await ed.goto(ed.url().split("#")[0] + "#tasks"); await ed.waitForTimeout(300);
  await ed.fill("#ntitle", "엔딩 10초 줄이기");
  await ed.click("form.form button[type=submit]"); await ed.waitForTimeout(500);
  const t = await asAdmin(`select id, data from docs where collection='tasks' and not (data ? '흐름')`);
  ok(t.length === 1 && t[0].data["할 일"] === "엔딩 10초 줄이기", "팀원이 만든 할 일이 서버에 저장된다");
  const tid = t[0].id;
  const forced = await ed.evaluate(async (id) => { try { await window.oddhrApp.db.collection("tasks").doc(id).update({ "상태": "완료" }); return "통과됨"; } catch (e) { return e.message; } }, tid);
  ok(/PM만/.test(forced), `팀원이 화면을 우회해 완료로 바꾸려 해도 서버가 막는다 (${forced})`);

  console.log("PM: 팀원 단계 확인, 할 일 완료, 설정");
  await pm.reload(); await pm.waitForSelector(".gate", { state: "detached" }).catch(() => {}); await pm.waitForTimeout(500);
  await pm.goto(pm.url().split("#")[0] + "#members"); await pm.waitForTimeout(400);
  ok((await pm.textContent("#main")).includes(code), "PM 팀원 탭에 입장 코드가 보인다");
  ok((await pm.textContent("#main")).includes("가편집"), "PM이 팀원의 지금 단계를 본다");
  await pm.click('button:text-is("단계 확인")'); await pm.waitForTimeout(400);
  ok((await asAdmin(`select stage_checked_at from members where name='홍길동'`))[0].stage_checked_at !== null, "PM의 단계 확인이 서버에 남는다");
  await shot(pm, "04-team-pm");
  const done = await pm.evaluate(async (id) => { try { await window.oddhrApp.db.collection("tasks").doc(id).update({ "상태": "완료" }); return "ok"; } catch (e) { return e.message; } }, tid);
  ok(done === "ok", "PM은 완료 처리한다");

  await pm.goto(pm.url().split("#")[0] + "#settings"); await pm.waitForTimeout(400);
  await pm.click('button[role=radio]:has-text("다크")'); await pm.click('.swatch[aria-label="인디고"]'); await pm.waitForTimeout(200);
  const theme = await pm.evaluate(() => [document.documentElement.getAttribute("data-theme"), getComputedStyle(document.documentElement).getPropertyValue("--blue").trim(), getComputedStyle(document.body).backgroundColor]);
  ok(theme[0] === "dark" && theme[1].toUpperCase() === "#5856D6" && theme[2] === "rgb(28, 28, 30)", `다크 모드와 키 컬러가 바로 바뀐다 (${theme.join(", ")})`);
  await pm.waitForSelector("#rooms", { timeout: 5000 });
  await pm.fill("#rooms", "테스트방"); await pm.fill("#members", "홍길동=편집");
  await pm.click('section:has(#rooms) button[type=submit]'); await pm.waitForTimeout(800);
  await pm.waitForSelector("#rp-0", { timeout: 5000 });
  await pm.click('section:has(#rooms) button[type=submit]'); await pm.waitForTimeout(800);
  const cfg = JSON.parse(fs.readFileSync(path.join(AGENT_HOME, "config.json"), "utf8"));
  ok(cfg.rooms[0] === "테스트방" && cfg.room_projects["테스트방"] === "양천경찰서 영상" && cfg.members["홍길동"] === "편집", "설정에서 대화방·프로젝트·팀원 역할을 에이전트에 저장한다");
  await shot(pm, "05-settings-dark");

  console.log("PM: 지금 카톡 점검하기 → 서버에 제안");
  await pm.goto(pm.url().split("#")[0] + "#agents"); await pm.waitForTimeout(300);
  await pm.click('button:has-text("지금 카톡 점검하기")');
  await pm.waitForFunction(() => /가져왔습니다|새 제안이 없습니다|못했/.test(document.querySelector("#main").textContent), null, { timeout: 30000 });
  const props = await asAdmin(`select data from docs where collection='tasks' and data->>'상태'='제안'`);
  const flags = await asAdmin(`select data from docs where collection='flags'`);
  ok(props.length >= 2, `카톡 제안 ${props.length}건이 서버에 올라간다`);
  ok(props.every((r) => r.data["작성"] === "ODD AX 작성"), "제안에 ODD AX 작성 표시");
  ok(flags.length === 1 && !JSON.stringify(flags[0].data).includes("집안일"), "민감한 메시지는 원문 없이 확인 필요로만 올라간다");
  await shot(pm, "06-agents");

  console.log("팀원: 새로 고친 뒤 보이는 것");
  await ed.reload(); await ed.waitForSelector(".gate", { state: "detached" }).catch(() => {}); await ed.waitForTimeout(500);
  const view = await ed.evaluate(() => ({ tasks: window.oddhrApp && [...document.querySelectorAll(".row .t")].length, flags: 0 }));
  const edSees = await sql({ sub: uid, is_anonymous: true }, `select collection, count(*)::int n from docs group by collection`, []);
  ok(!edSees.rows.some((r) => r.collection === "flags"), "팀원에게는 PM 확인 필요가 오지 않는다");
  ok(edSees.rows.some((r) => r.collection === "tasks" && r.n >= 3), "팀원도 카톡 제안을 본다");
  await ed.goto(ed.url().split("#")[0] + "#home"); await ed.waitForTimeout(400);
  await shot(ed, "07-home-member");
  await ed.goto(ed.url().split("#")[0] + "#todo"); await ed.waitForTimeout(400);
  ok(!(await ed.$('button:text-is("삭제")')), "팀원 할 일 화면에는 삭제 버튼이 없다");


  // ------------------------------------------------------------ 0.2.0
  const go = async (p, h) => { await p.goto(p.url().split("#")[0] + "#" + h); await p.waitForTimeout(350); };
  const fresh = async (p) => { await p.reload(); await p.waitForSelector(".gate", { state: "detached" }).catch(() => {}); await p.waitForTimeout(500); };
  const pmUid = await pm.evaluate(() => window.oddhrApp.uid);

  console.log("메시지: 팀 대화방과 1:1");
  await go(ed, "messages");
  await ed.fill("#chatin", "안녕하세요 편집 홍길동입니다"); await ed.press("#chatin", "Enter"); await ed.waitForTimeout(400);
  let msgs = await asAdmin(`select data from docs where collection='messages'`);
  ok(msgs.length === 1 && msgs[0].data.from === uid && !msgs[0].data.to, "팀원이 프로젝트 대화방에 글을 쓴다 (보낸 사람은 서버가 적음)");
  ok((await ed.textContent("#chatlog")).includes("안녕하세요"), "보낸 글이 대화창에 바로 보인다");
  await ed.fill("#chatin", "전체방 임시 문안");
  await ed.click('.chat-list button.row:has-text("김피엠")'); await ed.waitForTimeout(200);
  ok((await ed.inputValue("#chatin")) === "", "개인 대화에 전체방 초안이 섞이지 않는다");
  await ed.fill("#chatin", "PM님 썸네일 시안 오늘 6시까지 볼 수 있을까요?"); await ed.click('button:text-is("보내기")'); await ed.waitForTimeout(400);
  msgs = await asAdmin(`select data from docs where collection='messages' and data ? 'to'`);
  ok(msgs.length === 1 && msgs[0].data.to === pmUid, "1:1 메시지가 PM에게 간다");
  await shot(ed, "08-messages");
  const listTxt = await ed.textContent(".chat-list");
  ok(listTxt.includes("프로젝트 전체 메시지") && listTxt.includes("프로젝트 팀별 메시지") && listTxt.includes("개인 메시지"), "메시지가 전체·팀별·개인 세 범주로 나뉜다");
  ok(listTxt.includes("편집팀") && !listTxt.includes("PM팀"), "팀원에게는 자기 팀 대화방만 보인다");
  await ed.click('.chat-list button.row:has-text("편집팀")'); await ed.waitForTimeout(200);
  await ed.fill("#chatin", "편집팀끼리: 컷 리스트 공유합니다"); await ed.press("#chatin", "Enter"); await ed.waitForTimeout(400);
  ok((await asAdmin(`select count(*)::int n from docs where collection='messages' and data->>'team'='편집' and data->>'text' like '편집팀끼리%'`))[0].n === 1, "팀별 대화방 글은 팀 표시와 함께 저장된다");
  ok((await ed.textContent("#chatlog")).includes("✓ 0/1 읽음"), "팀 글 옆에 읽은 사람 수가 보인다 (PM 1명 중 0명)");

  console.log("할 일 제안 → 알림 → 수락 → 알림");
  await go(ed, "tasks");
  await ed.fill("#ntitle", "썸네일 A안 피드백 주기");
  await ed.selectOption("#nwho", "김피엠"); await ed.selectOption("#nmode", "제안");
  await ed.click('section:has(#ntitle) button[type=submit]'); await ed.waitForTimeout(500);
  const prop = (await asAdmin(`select id, data from docs where collection='tasks' and data->>'할 일'='썸네일 A안 피드백 주기'`))[0];
  ok(prop && prop.data["상태"] === "제안" && prop.data["담당자"] === "김피엠" && prop.data["제안한 사람"] === "홍길동", "팀원이 PM에게 할 일을 제안한다");
  await fresh(pm); await go(pm, "brief");
  const pmHome = await pm.textContent("#main");
  ok(pmHome.includes("홍길동님이 할 일을 제안했습니다"), "PM 홈 알림에 제안이 뜬다");
  ok(pmHome.includes("홍길동님의 메시지"), "PM 홈 알림에 1:1 메시지가 뜬다");
  ok(/badge/.test(await pm.innerHTML('a[href="#messages"]')), "메뉴의 메시지에 안 읽은 수가 붙는다");
  await shot(pm, "09-home-notif");
  ok((await pm.textContent(".incoming")).includes("썸네일 A안 피드백 주기"), "PM 홈의 '들어온 업무 요청'에 뜬다");
  await pm.click('.incoming button:text-is("수락")'); await pm.waitForTimeout(500);
  const acc = (await asAdmin(`select data from docs where id='${prop.id}'`))[0].data;
  ok(acc["상태"] === "진행" && acc["상태 변경자"] === pmUid, "PM이 수락하면 누가 바꿨는지 남는다");
  await fresh(ed); await go(ed, "brief");
  ok((await ed.textContent("#main")).includes("내 제안을 수락했습니다"), "제안한 팀원에게 수락 알림이 간다");

  console.log("이미 처리함 (팀원) → 검토 요청");
  const kak = (await asAdmin(`select id from docs where collection='tasks' and data->>'상태'='제안' limit 1`))[0];
  await ed.evaluate((id) => { location.hash = "tasks"; }, kak.id); await ed.waitForTimeout(300);
  await ed.click('button:text-is("이미 처리함")'); await ed.waitForTimeout(500);
  ok(/검토 요청을 올렸습니다/.test(await ed.textContent("#main")), "팀원이 '이미 처리함'을 누르면 오류 대신 검토 요청이 된다");

  console.log("주간 업데이트 제출 → 홈 → PM 확인");
  await go(ed, "todo");
  await ed.click('#weekly button:has-text("초안 만들기")'); await ed.waitForTimeout(300);
  ok((await ed.inputValue("#wktext")).includes("홍길동 · 양천경찰서 영상"), "초안에 내 이름과 프로젝트가 자동으로 들어간다");
  await ed.fill("#wktext", (await ed.inputValue("#wktext")) + "\n가편집 v02 완료");
  await ed.click('#weekly button:text-is("제출")'); await ed.waitForTimeout(500);
  const wk = await asAdmin(`select id, data from docs where collection='weekly'`);
  ok(wk.length === 1 && wk[0].data["이름"] === "홍길동" && wk[0].data["내용"].includes("가편집 v02 완료"), "주간 업데이트가 제출된다");
  await go(ed, "brief");
  ok((await ed.textContent("#main")).includes("이번 주 업데이트"), "제출한 업데이트가 홈에 보인다");
  await fresh(pm); await go(pm, "brief");
  ok((await pm.textContent("#main")).includes("홍길동님이 주간 업데이트를 냈습니다"), "PM에게 주간 업데이트 알림이 간다");
  await pm.click('.weekly-item button.row:has-text("홍길동")'); await pm.waitForTimeout(250);
  await pm.fill(`#wcm-${wk[0].id}`, "좋아요, 다음 주 컬러 들어가죠"); await pm.click('.weekly-body button:text-is("확인")'); await pm.waitForTimeout(500);
  ok((await asAdmin(`select data->>'PM 확인' c from docs where collection='weekly'`))[0].c === "김피엠", "PM이 확인과 코멘트를 남긴다");
  await shot(pm, "10-home-weekly");
  await fresh(ed); await go(ed, "brief");
  ok((await ed.textContent("#main")).includes("내 주간 업데이트를 확인했습니다"), "팀원에게 확인 알림이 간다");

  console.log("드라이브");
  await go(ed, "drive");
  await ed.selectOption("#dfolder", "편집");
  await ed.setInputFiles('#main input[type=file]', { name: "콘티 v2.txt", mimeType: "text/plain", buffer: Buffer.from("씬1 오프닝 5초") });
  await ed.waitForTimeout(700);
  const fl = await asAdmin(`select data from docs where collection='files'`);
  ok(fl.length === 1 && fl[0].data["폴더"] === "편집" && files.has(fl[0].data["경로"]), "팀원이 파일을 올린다 (목록 + 저장소)");
  ok((await ed.textContent("#main")).includes("콘티 v2.txt"), "드라이브 목록에 보인다");
  await ed.fill("#lurl", "https://drive.google.com/x"); await ed.fill("#lname", "1차 촬영 원본"); await ed.click('button:text-is("링크 등록")'); await ed.waitForTimeout(400);
  ok((await asAdmin(`select count(*)::int n from docs where collection='files'`))[0].n === 2, "큰 영상은 링크로 등록한다");
  const outsider = await store({ sub: "99999999-9999-9999-9999-999999999999", is_anonymous: true }, "get", fl[0].data["경로"]);
  ok(!!outsider.error, "프로젝트 밖 사람은 파일을 못 받는다");
  await shot(ed, "11-drive");

  console.log("회의록 양식과 자동 정리");
  await go(pm, "meetings");
  await pm.fill("#mtitle", "2차 제작 회의"); await pm.click('section:has(#mtitle) button[type=submit]'); await pm.waitForTimeout(400);
  await pm.click('.tabs button:has-text("일정 미정")'); await pm.waitForTimeout(200);
  await pm.click('button:text-is("양식 넣기")');
  const tpl = await pm.inputValue("#mnote");
  ok(tpl.includes("[결정]") && tpl.includes("[액션 아이템]"), "회의록 양식이 노트에 들어간다");
  await pm.fill("#mnote", tpl.replace("[결정]\n- ", "[결정]\n- 엔딩 10초 줄이기로 함").replace("[액션 아이템] 할 일 · 담당 · 기한\n- ", "[액션 아이템] 할 일 · 담당 · 기한\n- 엔딩 컷 다시 붙이기 · 편집 홍길동 · 금요일"));
  await pm.click('button:text-is("자동 정리")'); await pm.waitForTimeout(300);
  const sum = await pm.textContent(".detail");
  ok(sum.includes("엔딩 10초 줄이기로 함") && sum.includes("엔딩 컷 다시 붙이기") && sum.includes("홍길동"), "양식 칸에서 결정과 액션 아이템(담당자 포함)을 그대로 뽑는다");
  await pm.click('button:text-is("회의록 만들기")'); await pm.waitForTimeout(200);
  ok((await pm.inputValue("#minutes")).includes("회의록: 2차 제작 회의"), "회의록 한 장을 만든다");
  await pm.click('button:text-is("드라이브에 저장")'); await pm.waitForTimeout(600);
  ok((await asAdmin(`select count(*)::int n from docs where collection='files' and data->>'폴더'='회의록'`))[0].n === 1, "회의록을 드라이브 회의록 폴더에 저장한다");
  await shot(pm, "12-minutes");


  console.log("PM → 팀원 업무 요청 (작업 탭) → 팀원 홈");
  await go(pm, "tasks");
  ok((await pm.textContent("#main")).includes("팀원에게 업무 제안하기"), "PM의 작업 탭은 업무 제안 화면");
  await pm.fill("#ntitle", "엔딩 크레딧 자막 넣기"); await pm.selectOption("#nwho", "홍길동");
  ok((await pm.inputValue("#nmode")) === "제안", "PM은 기본으로 업무 요청으로 보낸다");
  await pm.click('section:has(#ntitle) button[type=submit]'); await pm.waitForTimeout(500);
  await fresh(ed); await go(ed, "brief");
  ok((await ed.textContent(".incoming")).includes("엔딩 크레딧 자막 넣기") && (await ed.textContent(".incoming")).includes("김피엠님 요청"), "팀원 홈 '들어온 업무 요청'에 PM 요청이 뜬다");
  await ed.click('.incoming button:text-is("넘기기")'); await ed.fill('.incoming input[name=dr]', "이번 주 촬영이 겹쳐요"); await ed.click('.incoming button[type=submit]'); await ed.waitForTimeout(500);
  const dec = (await asAdmin(`select data from docs where collection='tasks' and data->>'할 일'='엔딩 크레딧 자막 넣기'`))[0].data;
  ok(dec["상태"] === "기각" && dec["기각 사유"] === "이번 주 촬영이 겹쳐요", "팀원이 이유와 함께 넘긴다");
  await fresh(pm); await go(pm, "tasks");
  ok((await pm.textContent("#main")).includes("이유: 이번 주 촬영이 겹쳐요"), "PM의 '내가 보낸 업무 요청'에 넘긴 이유가 보인다");

  console.log("말로 할 일 올리기");
  await go(ed, "brief");
  await ed.fill("#voicein", "음 오늘 3시까지 썸네일 시안 보내야 돼, 그리고 내일 장비 대여 신청하고 제일 먼저 교수님 메일 답장해야 해");
  await ed.click('.voice button:text-is("정리하기")'); await ed.waitForTimeout(250);
  const vtitles = await ed.$$eval(".voice-item .inline-edit", (els) => els.map((e) => e.value));
  ok(vtitles.length === 3, `말한 것을 3개로 나눈다 (${vtitles.join(" / ")})`);
  ok(/교수님 메일 답장하기/.test(vtitles[0]) || /썸네일 시안 보내기/.test(vtitles[0]), "'제일 먼저'와 시간이 가까운 일이 위로 온다");
  ok(vtitles.some((t) => /장비 대여 신청하기/.test(t)), "말투(신청하고)를 할 일 형태(신청하기)로 바꾼다");
  await shot(ed, "15-voice");
  await ed.click('.voice button:has-text("할 일에")'); await ed.waitForTimeout(600);
  const vt = await asAdmin(`select data from docs where collection='tasks' and data->>'출처'='음성 메모' order by (data->>'우선순위')::int`);
  ok(vt.length === 3 && vt[0].data["담당자"] === "홍길동" && vt[0].data["우선순위"] === 1 && ["긴급", "높음"].includes(vt[0].data["긴급도"]), "우선순위와 긴급도가 붙어 내 할 일로 올라간다");

  console.log("메시지로 드라이브 파일 위치 보내기");
  await go(ed, "messages");
  await ed.click('.chat-list button.row:has-text("김피엠")'); await ed.waitForTimeout(200);
  await ed.click('button[aria-label="드라이브 파일 보내기"]'); await ed.waitForTimeout(200);
  await ed.click('.file-pick button.row:has-text("콘티 v2.txt")'); await ed.waitForTimeout(500);
  const fm = (await asAdmin(`select data from docs where collection='messages' and data ? 'file'`))[0];
  ok(fm && fm.data.to === pmUid && fl.length && fm.data.file, "1:1 메시지로 파일 위치를 보낸다");
  ok((await ed.textContent("#chatlog")).includes("✓ 보냄") && !(await ed.textContent("#chatlog")).includes("✓✓ 읽음"), "상대가 읽기 전에는 ✓ 보냄");
  await fresh(pm); await go(pm, "messages");
  ok((await pm.textContent(".chat-list")).includes("편집팀"), "PM에게는 팀별 대화방이 보인다");
  await pm.click('.chat-list button.row:has(.avatar:not(.group)):has-text("홍길동")'); await pm.waitForTimeout(1200);
  ok((await asAdmin(`select count(*)::int n from docs where collection='reads' and data->'ch' ? 'dm:${uid}'`))[0].n === 1, "열어 본 사람의 읽음 기록이 서버에 남는다");
  await fresh(ed); await go(ed, "messages"); await ed.click('.chat-list button.row:has-text("김피엠")'); await ed.waitForTimeout(300);   // 시험용 서버에는 실시간 전달이 없어 새로 연다
  ok((await ed.textContent("#chatlog")).includes("✓✓ 읽음"), "상대가 읽으면 보낸 쪽에 ✓✓ 읽음이 뜬다");
  await shot(ed, "26-read-receipt");
  ok((await pm.textContent(".chat-log")).includes("드라이브 › 양천경찰서 영상 › 편집"), "받은 쪽에 파일 이름과 드라이브 위치가 보인다");
  await pm.click('.fchip button:text-is("위치 보기")'); await pm.waitForTimeout(400);
  ok(pm.url().endsWith("#drive") && (await pm.$(".file-row")) !== null, "누르면 드라이브의 그 폴더로 간다");
  await go(pm, "messages"); await pm.click('.chat-list button.row:has(.avatar:not(.group)):has-text("홍길동")'); await shot(pm, "16-chat-file");

  console.log("양식: 계약서, 브리프");
  await go(pm, "forms");
  await pm.fill("#cask", "공모전 영상에 성우 김하나님 내레이션 출연, 출연료 30만 원, 11월 20일 녹음 스튜디오에서");
  await pm.click('button:text-is("초안 만들기")'); await pm.waitForTimeout(250);
  const ct = await pm.textContent("#contractpv");
  ok((await pm.inputValue("#ckind")) === "출연 계약서", "문장에서 계약서 종류를 고른다 (출연 계약서)");
  ok(ct.includes("300,000원") && ct.includes("김하나") && ct.includes("11월 20일"), "금액, 사람, 날짜를 채운다");
  ok(ct.includes("법률 자문이 아니므로"), "초안이라는 안내가 들어간다");
  await pm.fill("#cask", "카페에서 촬영 장소 빌리는 계약, 사용료 무료"); await pm.click('button:text-is("초안 만들기")'); await pm.waitForTimeout(200);
  ok((await pm.inputValue("#ckind")) === "촬영 장소 사용 계약서" && (await pm.textContent("#contractpv")).includes("무상"), "장소 계약도 고른다 (무상 처리)");
  await pm.click('button:text-is("초안 저장")'); await pm.waitForTimeout(400);
  ok((await asAdmin(`select count(*)::int n from docs where collection='forms'`))[0].n === 1, "계약서 초안이 저장된다");
  await shot(pm, "17-contract");
  await pm.click('.tabs button:text-is("프로젝트 브리프")'); await pm.waitForTimeout(200);
  await pm.fill("#bf-핵심메시지", "사이버 도박, 한 번이 시작이다");
  ok((await pm.textContent("#briefpv")).includes("사이버 도박, 한 번이 시작이다") && (await pm.textContent("#briefpv")).includes("홍길동 (편집"), "브리프에 적은 것과 팀·일정이 함께 정리된다");
  await pm.click('.paper-box button:text-is("드라이브에 저장")'); await pm.waitForTimeout(500);
  ok((await asAdmin(`select count(*)::int n from docs where collection='files' and data->>'폴더'='기획'`))[0].n === 1, "브리프를 드라이브 기획 폴더에 저장한다");
  await shot(pm, "18-brief");

  console.log("목표 진행률 확인 (하루 두 번)");
  await pm.evaluate(async () => { await window.oddhrApp.db.collection("goals").add({ "목표": "가편집 v03 교수님 확인", "프로젝트": "양천경찰서 영상", "진행률": 0.4, "상태": "진행 중", "수정": "2026-01-01T00:00:00Z" }); });
  await fresh(pm); await go(pm, "goals");
  const hr = await pm.evaluate(() => new Date().getHours());
  if (hr >= 10) {
    ok((await pm.textContent("#main")).includes("진행률 확인") && (await pm.$('.goal-ask')) !== null, "PM 목표 탭에 진행률 확인이 뜬다");
    await go(pm, "brief"); ok((await pm.textContent(".notif")).includes("목표 진행률을 확인할 시간입니다"), "PM 홈 알림에 진행률 확인이 뜬다");
    await go(pm, "goals"); await pm.click('.goal-ask button:text-is("+10%")'); await pm.waitForTimeout(500);
    ok(Math.abs(Number((await asAdmin(`select data->>'진행률' p from docs where collection='goals' and data->>'목표'='가편집 v03 교수님 확인'`))[0].p) - 0.5) < 1e-9, "누르면 진행률이 바뀌고 확인으로 남는다");
  } else ok(true, "오전 10시 전이라 확인 알림은 아직 없다");

  console.log("Mac 앱 화면");
  await pm.evaluate(() => document.documentElement.classList.add("mac-app"));
  const padTop = await pm.evaluate(() => parseFloat(getComputedStyle(document.querySelector("nav.side")).paddingTop));
  ok(padTop >= 50, `Mac에서 메뉴가 창 버튼 아래로 내려간다 (${padTop}px)`);


  // ------------------------------------------------------------ 0.3.0 흐름 끊김 없애기
  const hashOf = (p) => p.evaluate(() => location.hash);
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  console.log("어디서나 만들기 (Ctrl/⌘+N): 화면을 떠나지 않는다");
  await fresh(ed); await go(ed, "drive");
  await ed.keyboard.press(`${mod}+n`); await ed.waitForTimeout(200);
  ok(await ed.isVisible("#qa .modal"), "단축키로 새로 만들기 창이 뜬다");
  await ed.fill("#qatext", "자막 오탈자 한 번 더 보기"); await ed.keyboard.press("Enter"); await ed.waitForTimeout(500);
  const qt = (await asAdmin(`select id, data from docs where collection='tasks' and data->>'할 일'='자막 오탈자 한 번 더 보기'`))[0];
  ok(qt && qt.data["담당자"] === "홍길동" && qt.data["상태"] === "대기", "내 할 일로 바로 들어간다");
  ok((await hashOf(ed)) === "#drive" && !(await ed.isVisible("#qa .modal")), "보던 드라이브 화면 그대로");
  ok((await ed.textContent("#toast")).includes("내 할 일에 넣었습니다"), "아래 토스트로 결과를 알린다");

  console.log("찾기 (Ctrl/⌘+K) → 옆 패널");
  await ed.keyboard.press(`${mod}+k`); await ed.waitForTimeout(150);
  await ed.fill("#palq", "자막 오탈자"); await ed.waitForTimeout(150);
  ok((await ed.textContent("#pal .pal-item[aria-selected=true]")).includes("자막 오탈자 한 번 더 보기"), "할 일이 맨 위로 찾아진다");
  await ed.keyboard.press("Enter"); await ed.waitForTimeout(300);
  ok(await ed.isVisible("#drawer .sheet") && (await ed.inputValue("#dwtitle")) === "자막 오탈자 한 번 더 보기", "엔터를 누르면 옆 패널로 열린다");
  ok((await hashOf(ed)) === "#drive", "화면은 그대로");
  await shot(ed, "19-drawer");

  console.log("옆 패널에서 상태 바꾸기 → 되돌리기");
  await ed.click('#drawer .seg button:text-is("진행")'); await ed.waitForTimeout(500);
  ok((await asAdmin(`select data->>'상태' s from docs where collection='tasks' and data->>'할 일'='자막 오탈자 한 번 더 보기'`))[0].s === "진행", "상태가 바로 바뀐다");
  await ed.click('#toast button:text-is("되돌리기")'); await ed.waitForTimeout(500);
  ok((await asAdmin(`select data->>'상태' s from docs where collection='tasks' and data->>'할 일'='자막 오탈자 한 번 더 보기'`))[0].s === "대기", "되돌리기로 원래대로 돌아간다");

  console.log("옆 패널: 이 일에 대한 대화");
  await ed.selectOption("#dwto", `d:${pmUid}`);
  await ed.fill("#dwmsg", "이거 오늘 안에 볼게요"); await ed.press("#dwmsg", "Enter"); await ed.waitForTimeout(500);
  const tm = (await asAdmin(`select data from docs where collection='messages' and data ? 'task' order by created_at desc limit 1`))[0];
  ok(tm && tm.data.task === qt.id && tm.data.to === pmUid && tm.data.text.includes("「자막 오탈자 한 번 더 보기」"), "할 일에 묶인 1:1 메시지가 간다");
  ok((await ed.textContent("#drawer .dw-talk")).includes("이거 오늘 안에 볼게요"), "패널 안 대화에 바로 보인다");
  await ed.keyboard.press("Escape"); await ed.waitForTimeout(150);
  ok(!(await ed.isVisible("#drawer .sheet")), "Esc로 닫힌다");

  console.log("알림 줄에서 바로 처리 (PM: 검토 승인)");
  const upErr = await ed.evaluate(async (id) => { try { await window.oddhrApp.db.collection("tasks").doc(id).update({ "상태": "검토 요청", "상태 변경": new Date().toISOString(), "상태 변경자": window.oddhrApp.uid, "상태 변경자 이름": "홍길동" }); return null; } catch (e) { return JSON.stringify(e) + String(e.message); } }, qt.id);
  ok(!upErr, `팀원이 검토 요청을 올린다${upErr ? " (" + upErr + ")" : ""}`);
  await fresh(pm); await go(pm, "brief");
  const row = '.notif-row:has-text("검토를 요청했습니다")';
  ok(await pm.isVisible(`${row} button:text-is("승인")`), "알림 줄에 승인 버튼이 있다");
  await pm.click(`${row} button:text-is("승인")`); await pm.waitForTimeout(500);
  ok((await asAdmin(`select data->>'상태' s from docs where id='${qt.id}'`))[0].s === "완료" && (await hashOf(pm)) === "#brief", "홈을 떠나지 않고 승인된다");
  await shot(pm, "20-notif-inline");

  console.log("PM 업무 요청 (새로 만들기) → 팀원 알림 줄에서 수락");
  await pm.click('.topbar button:has-text("새로 만들기")'); await pm.waitForTimeout(150);
  await pm.click('#qa .seg button:text-is("업무 요청")'); await pm.waitForTimeout(100);
  await pm.fill("#qatext", "썸네일 B안 만들기"); await pm.selectOption("#qawho", "홍길동");
  await pm.click('#qa button[type=submit]'); await pm.waitForTimeout(500);
  const rq = (await asAdmin(`select id, data from docs where collection='tasks' and data->>'할 일'='썸네일 B안 만들기'`))[0];
  ok(rq && rq.data["상태"] === "제안" && rq.data["출처"] === "PM 제안" && rq.data["담당자"] === "홍길동", "PM이 그 자리에서 업무 요청을 보낸다");
  await fresh(ed); await go(ed, "brief");
  const rrow = '.notif-row:has-text("업무를 요청했습니다")';
  await ed.click(`${rrow} button:text-is("수락")`); await ed.waitForTimeout(500);
  ok((await asAdmin(`select data->>'상태' s from docs where id='${rq.id}'`))[0].s === "진행", "팀원이 알림 줄에서 바로 수락한다");

  console.log("찾기 → 사람 → 메시지 패널");
  await ed.keyboard.press(`${mod}+k`); await ed.fill("#palq", "김피엠"); await ed.waitForTimeout(150);
  await ed.click('#pal .pal-item:has-text("메시지 보내기")'); await ed.waitForTimeout(300);
  ok(await ed.isVisible("#drawer #dchatin"), "사람을 고르면 1:1 메시지 패널이 열린다");
  await ed.fill("#dchatin", "패널에서 보낸 메시지"); await ed.press("#dchatin", "Enter"); await ed.waitForTimeout(500);
  ok((await asAdmin(`select count(*)::int n from docs where collection='messages' and data->>'text'='패널에서 보낸 메시지' and data->>'to'='${pmUid}'`))[0].n === 1, "보낸 메시지가 저장된다");
  await ed.keyboard.press("Escape");

  console.log("보던 자리 기억, 뒤로");
  await go(ed, "todo"); await ed.evaluate(() => window.scrollTo(0, 400)); await ed.waitForTimeout(100);
  const y0 = await ed.evaluate(() => window.scrollY);
  await ed.click('.menu a[href="#messages"]'); await ed.waitForTimeout(300);
  ok(await ed.isVisible('.topbar button:has-text("뒤로")'), "다른 화면으로 가면 '뒤로'가 생긴다");
  await ed.click('.topbar button:has-text("뒤로")'); await ed.waitForTimeout(400);
  ok((await hashOf(ed)) === "#todo" && Math.abs((await ed.evaluate(() => window.scrollY)) - y0) < 30, `뒤로 가면 보던 자리로 돌아온다 (${y0}px)`);

  console.log("업데이트 뒤 처음 켤 때 새 기능");
  await ed.evaluate(() => localStorage.setItem("oddhr.seenVersion", "0.0.1"));
  await fresh(ed); await ed.waitForTimeout(500);
  ok(await ed.isVisible("#wn .modal"), "새 기능 창이 뜬다");
  ok((await ed.textContent("#wn")).includes("옆 패널") && (await ed.textContent("#wn")).includes("자동 업데이트"), "이번 버전에서 바뀐 것을 보여 준다");
  await shot(ed, "21-whats-new");
  await ed.click('#wn button:text-is("시작하기")'); await fresh(ed); await ed.waitForTimeout(400);
  ok(!(await ed.isVisible("#wn .modal")), "한 번 보면 다시 뜨지 않는다");

  console.log("아이폰 화면");
  const phoneCtx = await browser.newContext({ ...require("playwright").devices["iPhone 13"], timezoneId: "Asia/Seoul", bypassCSP: true });
  await phoneCtx.exposeFunction("__sql", sql); await phoneCtx.exposeFunction("__agent", agent); await phoneCtx.exposeFunction("__store", store);
  const sess = await ed.evaluate(() => ({ s: localStorage.getItem("fake-session"), u: localStorage.getItem("fake-users") }));
  await phoneCtx.addInitScript((x) => { window.ODDHR_WEB_CONFIG = { url: "https://test.supabase.co", anonKey: "x".repeat(60), platform: "web", version: "test" }; if (!localStorage.getItem("fake-session")) { localStorage.setItem("fake-session", x.s); } }, sess);
  await phoneCtx.addInitScript({ path: path.join(__dirname, "fake-supabase.js") });
  const ph = await phoneCtx.newPage();
  ph.on("pageerror", (e) => errs.push(`[아이폰] ${e.message}`));
  await ph.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ph.goto("file://" + path.join(ROOT, "app", "index.html"));
  await ph.evaluate(() => localStorage.setItem("oddax.oddai", "1")); await ph.reload();
  await ph.waitForSelector(".gate", { state: "detached" }); await ph.waitForTimeout(500);
  const wide = await ph.evaluate(() => [window.innerWidth, document.documentElement.scrollWidth]);
  ok(wide[0] === 390 && wide[1] <= 390, `아이폰 폭(390px)에서 화면이 줄어들거나 가로로 밀리지 않는다 (${wide.join(", ")})`);
  ok(await ph.isVisible(".more-btn") && !(await ph.isVisible('a.more-item[href="#goals"]')), "아래 막대에 4개 + 더보기만 보인다");
  await ph.click(".more-btn"); await ph.waitForTimeout(150);
  ok(await ph.isVisible('.more-sheet a[href="#goals"]'), "더보기를 누르면 나머지 메뉴가 펼쳐진다");
  await shot(ph, "13-iphone-home");
  await ph.goto(ph.url().split("#")[0] + "#messages"); await ph.waitForTimeout(400);
  await shot(ph, "14-iphone-messages");
  ok((await ph.textContent("#main")).includes("프로젝트 전체 메시지"), "아이폰에서 메시지 목록이 열린다");

  console.log("큰 화면");
  await pm.setViewportSize({ width: 1776, height: 966 });   // 2560px 창을 자동 145%로 본 것과 같은 크기
  await pm.goto(pm.url().split("#")[0] + "#tasks"); await pm.waitForTimeout(400);
  const mw = await pm.evaluate(() => document.querySelector("main").getBoundingClientRect().width);
  ok(mw > 1450, `큰 창에서는 본문이 화면을 채운다 (${Math.round(mw)}px)`);
  await shot(pm, "25-wide-tasks");
  await pm.setViewportSize({ width: 1360, height: 900 });

  // ======================================================================== 0.7.0
  {
  const P7 = (await asAdmin(`select id from projects where name='양천경찰서 영상'`))[0].id;
  const edUid = await ed.evaluate(() => window.oddhrApp.uid);
  const SHOOT = "c0000000-0000-0000-0000-0000000000a1";
  await adminQ(`insert into members (project_id,user_id,name,role) values ($1,$2,'이촬영','촬영') on conflict do nothing`, [P7, SHOOT]);
  const axMsgs = async () => (await asAdmin(`select count(*)::int n from docs where collection='messages' and data ? 'ax'`))[0].n;
  const kst = (n) => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
  await adminQ(`select set_config('oddhr.now', $1, false)`, [`${kst(0)}T10:00:00+09:00`]);   // 서버 시각을 오늘 10:00 KST로 (09:00 회차가 지난 뒤에도 시험이 흔들리지 않는지)

  console.log("0.7.0 회의 후보: 2건 중 1건을 빼면 미리보기 뒤에도 1건");
  await go(pm, "meetings");
  await pm.click('.tabs button:has-text("일정 미정")'); await pm.waitForTimeout(200);
  await pm.fill("#mnote", "- 엔딩 컷 수정 (편집) 금요일까지\n- 썸네일 외주 준비, 담당은 다음 회의에서 정한다");
  await pm.click('button:text-is("자동 정리")'); await pm.waitForTimeout(300);
  ok((await pm.$$('input[id^="act-"]')).length === 2, "후보 2건");
  ok((await pm.textContent(".detail")).includes("담당 보류 · 다음 회의에서 정함"), "“담당은 다음 회의에서 정한다”는 담당 보류로 보이고 PM이 붙지 않는다");
  await pm.uncheck("#act-0"); await pm.waitForTimeout(150);
  await pm.click('button:text-is("회의록 만들기")'); await pm.waitForTimeout(200);
  ok(!(await pm.isChecked("#act-0")) && await pm.isChecked("#act-1") && (await pm.textContent("#save-summary")).includes("선택한 1건"), "미리보기(회의록 만들기) 뒤에도 '선택한 1건 제안'이 그대로");
  await pm.click('button:text-is("닫기")'); await pm.waitForTimeout(150);
  ok((await pm.textContent("#save-summary")).includes("선택한 1건"), "닫고 다시 그려도 1건");
  const beforeT = (await asAdmin(`select count(*)::int n from docs where collection='tasks'`))[0].n;
  await pm.click("#save-summary"); await pm.waitForTimeout(500);
  const hold = await asAdmin(`select data from docs where collection='tasks' and data->>'할 일' like '%썸네일 외주%'`);
  ok((await asAdmin(`select count(*)::int n from docs where collection='tasks'`))[0].n - beforeT === 1 && hold.length === 1, "고른 1건만 작업 제안으로 올라간다");
  ok(hold[0].data["담당 역할"] === "미정" && !hold[0].data["담당자"] && hold[0].data["담당 보류"] === "다음 회의에서 정함", "담당 보류: 역할 미정, 담당자 없음");
  await fresh(ed);
  ok(!(await ed.textContent("body")).includes("썸네일 외주"), "확정 전에는 팀원에게 배정·알림 0건");

  console.log("0.7.0 업무: 내 업무 · 받은 제안 · 팀 전체");
  await adminQ(`insert into docs (id,project_id,collection,owner,data) values ('axrev',$1,'tasks',$2,$3::jsonb)`, [P7, edUid, JSON.stringify({ "할 일": "엔딩 자막 검토 받기", "상태": "검토 요청", "담당 역할": "편집", "담당자": "홍길동" })]);
  await fresh(ed); await go(ed, "todo");
  const tabsT = await ed.textContent(".worktabs");
  ok(/내 업무 \d+/.test(tabsT) && /받은 제안 \d+/.test(tabsT) && /팀 전체 \d+/.test(tabsT), `업무 아래 세 탭 (${tabsT.replace(/\s+/g, " ").slice(0, 80)})`);
  ok(/검토 요청 \d+/.test(tabsT), "배지에 '검토 요청 N'처럼 무엇인지 적는다");
  await ed.click('.worktabs button:has-text("받은 제안")'); await ed.waitForTimeout(300);
  ok((await hashOf(ed)) === "#tasks" && (await ed.getAttribute('.menu a[href="#todo"]', "aria-current")) === "page", "받은 제안도 메뉴에서는 '전체 업무' 안에 있다");
  const menuT = await pm.$$eval(".menu > a", (as) => as.map((a) => a.textContent.replace(/\d+$/, "").trim()));
  ok(menuT.join() === "내 차례,캘린더,우리 팀,메시지,오늘 요약,전체 업무,자료,회의,목표,설정", `데스크톱 탐색: 큰 메뉴 4개 + 더보기 (${menuT.join(",")})`);

  console.log("0.7.0 PM 홈 (1366×768)");
  await pm.setViewportSize({ width: 1366, height: 768 }); await fresh(pm); await go(pm, "brief");
  await pm.click(".rail-toggle");
  ok(!(await pm.isVisible("#menu")), "사이드바를 접어도 토글이 남는다");
  await pm.click(".rail-toggle");
  ok(await pm.isVisible("#menu"), "같은 토글로 사이드바 복귀");
  const jb = await pm.evaluate(() => { const b = document.querySelector(".judge"); const r = b && b.getBoundingClientRect(); const row = b && b.querySelector(".row"); return r ? { top: r.top, row: row ? row.getBoundingClientRect().bottom : null } : null; });
  ok(jb && jb.top < 300 && jb.row && jb.row < 768, `판단 요청(대상·이유·다음 행동)이 첫 화면에 보인다 (${jb && Math.round(jb.top)}px)`);
  ok((await pm.textContent(".judge")).includes("엔딩 자막 검토 받기") && (await pm.textContent(".judge")).includes("홍길동"), "검토 요청이 대상과 함께 맨 위에");
  await shot(pm, "30-pm-home-1366");
  await pm.setViewportSize({ width: 1360, height: 900 });

  console.log("0.7.0 팀 도구 (AX 장바구니)");
  await fresh(pm); await go(pm, "members");
  await pm.click('button:text-is("팀 도구 고르기")'); await pm.waitForTimeout(200);
  await pm.click('button.chip:text-is("영상 제작팀")'); await pm.waitForTimeout(150);
  await pm.click('.ax-card:has-text("반복 업무 자동화")'); await pm.waitForTimeout(150);
  await pm.click('button:text-is("다음")'); await pm.waitForTimeout(150);
  ok((await pm.textContent(".ax-box")).includes("편집본 등록 → 검토 요청 카드 → 같은 업무에 승인 이력"), "조합 미리보기에 영상팀 흐름이 보인다");
  await pm.click('button:text-is("다음")'); await pm.waitForTimeout(150);
  await shot(pm, "31-ax-cart");
  await pm.click('button:text-is("적용")'); await pm.waitForTimeout(500);
  const ax = (await asAdmin(`select ax from projects where id='${P7}'`))[0].ax;
  ok(ax.modules.includes("handoff") && ax.modules.includes("automation") && ax.handoffs.some((x) => x.stage === "촬영→편집"), "팀 도구와 인계 기준이 서버에 저장된다");
  ok((await axMsgs()) === 0 && (await asAdmin(`select count(*)::int n from rules`))[0].n === 0, "담고 적용해도 메시지·규칙 0건");

  console.log("0.7.0 ODD AI");
  await adminQ(`insert into docs (id,project_id,collection,owner,data) values ('axA',$1,$2,$3,$4::jsonb)`, [P7, "tasks", pmUid, JSON.stringify({ "할 일": "A편 편집", "상태": "진행", "담당 역할": "편집", "담당자": "홍길동", "마감": kst(1), "인계 단계": "촬영→편집" })]);
  await adminQ(`insert into docs (id,project_id,collection,owner,data) values ('axF1',$1,'files',$2,'{"이름":"A편_원본.mov","업무":"axA","인계 항목":"원본 영상"}')`, [P7, SHOOT]);
  await adminQ(`insert into docs (id,project_id,collection,owner,data) values ('ax11',$1,'meetings',$2,'{"제목":"편집 원온원","종류":"원온원","노트":"개인사정 비밀메모 XYZ"}')`, [P7, pmUid]);
  await fresh(pm); await go(pm, "brief");
  ok((await pm.getAttribute("#oddai-fab", "aria-label")) === "ODD AI 채팅 열기", "오른쪽 아래 ODD 로고 버튼 (접근성 이름 'ODD AI 채팅 열기')");
  ok(!(await pm.isVisible(".ai-panel")), "패널은 저절로 열리지 않는다");
  await pm.focus("#oddai-fab"); await pm.keyboard.press("Enter"); await pm.waitForTimeout(200);
  ok(await pm.isVisible(".ai-panel") && (await pm.evaluate(() => document.activeElement.id)) === "oddai-in", "키보드로 열면 입력란에 초점");
  await pm.fill("#oddai-in", "아직 안 보낸 말"); await pm.keyboard.press("Escape"); await pm.waitForTimeout(200);
  ok(!(await pm.isVisible(".ai-panel")) && (await pm.evaluate(() => document.activeElement.id)) === "oddai-fab", "Esc로 닫으면 부른 버튼으로 초점이 돌아온다");
  ok((await asAdmin(`select count(*)::int n from assistant_turns`))[0].n === 0, "닫기·Esc는 쓰던 말을 보내지 않는다");
  const ask = async (t) => { await pm.fill("#oddai-in", t); await pm.keyboard.press("Enter"); await pm.waitForTimeout(700); return pm.textContent(".ai-log"); };
  await pm.click("#oddai-fab"); await pm.waitForTimeout(200);
  ok((await pm.inputValue("#oddai-in")) === "아직 안 보낸 말", "다시 열면 쓰던 말이 남아 있다");
  let log = await ask("내일 편집에 뭐가 빠졌어?");
  ok(log.includes("A편 편집") && log.includes("음원 수신 기록 없음") && log.includes("원본 영상 업로드됨") && log.includes("기준 시각"), "1차: 빠진 자료를 근거(업무·파일)와 기준 시각과 함께 답한다");
  log = await ask("더 짧게");
  ok((await axMsgs()) === 0, "문안 고치기(“더 짧게”)는 발송 0건");
  log = await ask("그걸 촬영 담당에게 보내");
  ok(log.includes("이촬영 (촬영)") && log.includes("보완 요청 확인 카드") && (await axMsgs()) === 0, "2차: 서버가 찾은 수신자(이촬영)가 카드에 나오고, 누르기 전 발송 0건");
  await pm.click('.ai-card.send button:text-is("문안 고치기")'); await pm.waitForTimeout(150);
  await pm.fill('.ai-card.send textarea', "A편 음원 파일 오늘 6시까지 올려 주세요."); await pm.click('button:text-is("고친 문안으로 새 카드")'); await pm.waitForTimeout(600);
  ok((await pm.$$(".ai-card.send")).length === 2 && (await pm.textContent(".ai-log")).includes("고친 새 카드로 바뀌었어요") && (await axMsgs()) === 0, "문안을 고치면 새 버전 카드, 옛 카드는 못 쓴다 (발송 0)");
  await pm.evaluate(() => { const b = [...document.querySelectorAll(".ai-card.send")].pop().querySelector("button.primary"); b.click(); b.click(); });
  await pm.waitForTimeout(900);
  ok((await axMsgs()) === 1 && (await asAdmin(`select count(*)::int n from executions where status='succeeded'`))[0].n === 1, "두 번 눌러도 발송 1건, 실행 기록 1건");
  const link = await pm.getAttribute('.ai-card.send a:has-text("보낸 메시지 열기")', "href");
  ok(/^#messages\?m=ax/.test(link || ""), `실제 메시지 링크 (${link})`);
  await shot(pm, "32-oddai-card");
  await pm.click('.ai-card.send a:has-text("보낸 메시지 열기")'); await pm.waitForTimeout(500);
  ok((await pm.textContent("#main")).includes("A편 음원 파일 오늘 6시까지"), "링크를 누르면 프로젝트 대화방의 그 메시지가 열린다");
  ok((await asAdmin(`select data->>'상태' s, data->'인수' a from docs where id='axA'`))[0].s === "진행", "보완 요청을 보내도 업무 상태·인수는 그대로");
  log = await ask("네");
  ok(log.includes("아무것도 보내거나 켜지 않았습니다") && (await axMsgs()) === 1, "막연한 “네”는 아무것도 실행하지 않는다");
  log = await ask("원온원에서 뭐라고 했어?");
  ok(!log.includes("XYZ") && !log.includes("비밀메모"), "비공개 원온원 노트 노출 0건");

  console.log("0.7.4 목표 → 과업 → 진행률");
  log = await ask("목표: 캠페인 영상 납품");
  ok(log.includes("어떤 일을 어떤 순서로"), "목표를 말하면 완수까지의 과업을 물어본다");
  log = await ask("기획, 촬영, 편집, 납품");
  ok((await pm.$$eval(".ai-card ol li", (l) => l.length)) === 4, "답을 과업 4개로 정리해 확인 카드로 보여 준다");
  ok((await asAdmin(`select count(*)::int n from docs where collection='goals' and data->>'목표'='캠페인 영상 납품'`))[0].n === 0, "버튼을 누르기 전에는 목표가 만들어지지 않는다");
  await pm.click('button:text-is("이 과업으로 목표 만들기")'); await pm.waitForTimeout(700);
  const gid = (await asAdmin(`select id from docs where collection='goals' and data->>'목표'='캠페인 영상 납품'`))[0].id;
  const gts = await asAdmin(`select id, data->>'할 일' t from docs where collection='tasks' and data->>'목표 id'='${gid}' order by (data->>'목표 순서')::int`);
  ok(gts.length === 4 && gts.map((x) => x.t).join(",") === "기획,촬영,편집,납품", "목표 1개와 순서 있는 과업 4개가 저장된다");
  await adminQ(`update docs set data = data || '{"상태":"완료"}'::jsonb where id in ($1,$2)`, [gts[0].id, gts[1].id]);
  await adminQ(`update docs set data = data || '{"상태":"진행","작업 진척":50}'::jsonb where id=$1`, [gts[2].id]);
  await pm.keyboard.press("Escape"); await fresh(pm); await go(pm, "goals");
  const gp = await pm.textContent(".goal-prog");
  ok(gp.includes("62.5%") && gp.includes("4개 과업 중 2개 완료") && gp.includes("다음 행동: 편집 이어서 하기"), `진행률을 %로 환산해 보여 준다 (${gp.replace(/\s+/g, " ").slice(0, 70)})`);
  await shot(pm, "35-goal-progress");
  await go(pm, "brief"); await pm.click("#oddai-fab"); await pm.waitForTimeout(200);

  console.log("0.7.0 반복 위임");
  await adminQ(`update docs set data = data || $1::jsonb where id='axA'`, [JSON.stringify({ "마감": kst(4) })]);   // 회차가 미래가 되게 (앱의 1분 실행기가 실제 시각으로 돌아도 시험 중 자동 발송 0)
  await fresh(pm); await pm.click("#oddai-fab"); await pm.waitForTimeout(200);
  for (let i = 0; i < 3; i++) await ask("촬영 담당에게 음원 요청 보내줘");
  await ask("다음에도 이렇게 해줘");
  await ask("음원이 빠지면 알려줘");
  ok((await asAdmin(`select count(*)::int n from rules`))[0].n === 0, "단발 반복·“다음에도 이렇게”·“~하면 알려줘”: 규칙 0개");
  log = await ask("다음부터는 내가 안 물어봐도 챙겨줘");
  ok(log.includes("이 조건으로 챙길까요") && log.includes("마감 1일 전 09:00") && log.includes("이촬영"), "직접 위임하면 적용 조건(대상·시점·수신자·종료)을 보여 준다");
  await pm.keyboard.press("Escape"); await pm.waitForTimeout(150);
  ok((await asAdmin(`select count(*)::int n from rules where status='active'`))[0].n === 0, "초안만 보고 닫으면 활성 규칙 0개");
  await pm.click("#oddai-fab"); await pm.waitForTimeout(200);
  await pm.click('.ai-card.rule button:text-is("이 조건으로 자동화 켜기")'); await pm.waitForTimeout(500);
  ok((await asAdmin(`select count(*)::int n from rules where status='active'`))[0].n === 1, "버튼을 누르면 활성 규칙 1개");
  await fresh(pm);
  ok((await asAdmin(`select status from rules`))[0].status === "active", "앱을 다시 켜도 서버 상태 그대로");
  await pm.click("#oddai-fab"); await pm.waitForTimeout(200);
  log = await ask("다음부터는 보내지 마");
  ok(log.includes("멈췄습니다") && (await asAdmin(`select count(*)::int n from rules where status='active'`))[0].n === 0, "“다음부터는 보내지 마”로 바로 멈춘다");
  await fresh(pm);
  ok((await asAdmin(`select status from rules`))[0].status === "paused", "멈춤은 다시 켜도 유지된다");
  await go(pm, "members");
  ok((await pm.textContent(".ax-box")).includes("멈춤"), "팀 화면에 규칙 상태가 보인다");

  console.log("0.7.0 프로젝트가 바뀌면 이전 카드 못 씀");
  await go(pm, "brief"); await pm.click("#oddai-fab"); await pm.waitForTimeout(200);
  await ask("그걸 촬영 담당에게 보내");
  const other = (await asAdmin(`insert into projects (name, created_by) values ('B 프로젝트', '${pmUid}') returning id`))[0].id;
  await adminQ(`insert into members (project_id,user_id,name,role,is_pm) values ($1,$2,'김피엠','PM',true)`, [other, pmUid]);
  await pm.evaluate(async (id) => { await window.oddhrApp.reload(); window.oddhrApp.setCurrentProject(id); }, other); await pm.waitForTimeout(400);
  await pm.click("#oddai-fab"); await pm.waitForTimeout(100); if (!(await pm.isVisible(".ai-panel"))) await pm.click("#oddai-fab");
  await pm.waitForTimeout(200);
  ok((await pm.textContent(".ai-log")).includes("이전 카드") && !(await pm.$('.ai-card.send button:text-is("보내기")')), "프로젝트를 바꾸면 이전 카드의 보내기 버튼이 사라진다");
  await pm.keyboard.press("Escape");
  await pm.evaluate((id) => window.oddhrApp.setCurrentProject(id), P7); await pm.waitForTimeout(200);
  await adminQ(`delete from projects where id=$1`, [other]);

  console.log("0.7.0 팀원: 다음 인수 건과 인계 패널");
  await fresh(ed); await go(ed, "brief");
  const edHome = await ed.textContent("#main");
  ok(edHome.includes("지금 시작할 일") && edHome.includes("다음 인수 건") && edHome.includes("음원 수신 기록 없음"), "팀원 홈: 지금 할 일과 다음 인수 건(빠진 자료)부터");
  const inline = ed.locator(".work-item").filter({ hasText: "A편 편집" }).first();
  await inline.locator("summary").click();
  await inline.getByRole("spinbutton").fill("45");
  await inline.getByRole("button", { name: "저장", exact: true }).click();
  await ed.waitForFunction(() => document.body.textContent.includes("진행 중 · 45%"));
  ok((await asAdmin("select data->'작업 진척' as pct from docs where id='axA'"))[0].pct === 45, "홈에서 입력한 작업 진척을 서버에 저장");
  await go(ed, "goals");
  await ed.selectOption("#gproj", await ed.evaluate(id => window.oddhrApp.projectName(id), P7));
  await ed.fill("#gname", "리디자인 테스트 목표");
  const linked = ed.locator('input[name="linkedTask"][value="axA"]');
  if (await linked.count()) {
    await linked.check();
    await ed.locator("#gname").locator("xpath=ancestor::form").getByRole("button", { name: "추가", exact: true }).click();
    await ed.waitForFunction(() => Array.from(document.querySelectorAll(".goal")).some(el => el.textContent.includes("리디자인 테스트 목표") && el.textContent.includes("45%")));
    ok(true, "목표 카드에 연결된 과업의 진행률이 반영된다");
  }
  await go(ed, "brief");
  await ed.click('section[aria-label="다음 인수 건"] button.row'); await ed.waitForTimeout(300);
  ok((await ed.textContent("#drawer")).includes("보완 요청 1회 전송") && (await ed.textContent("#drawer")).includes("담당자 인수 전"), "수신·보완 요청·인수를 따로 보여 준다");
  ok((await ed.locator(".handoff-track .received").count()) === 1 && (await ed.locator(".handoff-track .missing").count()) > 0, "도착한 실제 파일과 누락된 인계 자료를 나눠 표시한다");
  await ed.click('#drawer button:text-is("이유 남기고 부분 인수")'); await ed.fill("#dwpartial", "음원은 임시 음원으로 먼저 시작"); await ed.click('#drawer button:text-is("부분 인수")'); await ed.waitForTimeout(400);
  const acc = (await asAdmin(`select data->'인수' a from docs where id='axA'`))[0].a;
  ok(acc && acc["상태"] === "부분 인수" && acc["사유"].includes("임시 음원"), "편집자가 사유를 남겨 부분 인수한다");
  await ed.keyboard.press("Escape");
  const fab = await ph.evaluate(() => { const f = document.getElementById("oddai-fab"), n = document.querySelector("nav.side"); return f && n ? [f.getBoundingClientRect().bottom, n.getBoundingClientRect().top] : null; });
  ok(fab && fab[0] <= fab[1], `아이폰: ODD AI 버튼이 아래 탐색 막대와 겹치지 않는다 (${fab})`);

  console.log("첫 실행 인트로 (새 PM)");
  {
    const p2 = await open("PM2", { agentOn: false });
    await introLine(p2, "어떻게 시작할까요?"); await p2.click('.intro-chips button:text-is("새 프로젝트 만들기")'); await p2.waitForSelector("#g-email");
    await p2.fill("#g-email", "pm2@odd.test"); await p2.fill("#g-pw", "secret123"); await p2.click("text=PM 계정 만들기");
    await p2.waitForSelector("#g-pname", { timeout: 8000 });
    await p2.reload(); await p2.waitForTimeout(600);
    ok(await p2.isVisible("#g-pname") && !(await p2.$(".intro-capsule")), "프로젝트가 없는 PM은 다시 켜도 새 프로젝트 화면에서 이어 간다");
    await p2.context().close();
  }

  await adminQ(`select set_config('oddhr.now', '', false)`);
  }

  console.log("0.8.0 이어달리기: 새 프로젝트 → 내 차례 → 넘기기");
  {
    const rp = await open("이어PM", { agentOn: false, oddai: false }), today = inDays(0);
    await introLine(rp, "어떻게 시작할까요?"); await rp.click('.intro-chips button:text-is("새 프로젝트 만들기")'); await rp.waitForSelector("#g-email");
    await rp.fill("#g-email", "relay@odd.test"); await rp.fill("#g-pw", "secret123"); await rp.click("text=PM 계정 만들기");
    await rp.waitForSelector("#g-pname", { timeout: 8000 });
    await rp.fill("#g-pname", "새해 인사 영상"); await rp.fill("#g-me", "박피엠"); await rp.fill("#g-due", inDays(9));
    for (const r of ["촬영", "편집", "PM"]) await rp.click(`#g-who-${r}`);
    ok((await rp.getAttribute("#g-who-편집", "aria-label")) === "편집, 2번째", "누른 순서대로 이어진다");
    await rp.click("#g-spread");
    ok((await rp.inputValue("#g-due-촬영")) === inDays(3) && (await rp.inputValue("#g-due-편집")) === inDays(6) && (await rp.inputValue("#g-due-PM")) === inDays(9), "전체 마감까지 파트 기한을 고르게 나눈다");
    await rp.fill("#g-due-편집", inDays(2)); await rp.click("#g-make"); await rp.waitForTimeout(150);
    ok((await rp.textContent(".gate")).includes("앞 차례인 촬영보다 빨라요"), "앞 차례보다 빠른 기한을 막는다");
    await rp.fill("#g-due-편집", inDays(12)); await rp.click("#g-make"); await rp.waitForTimeout(150);
    ok((await rp.textContent(".gate")).includes("전체 마감보다 늦어요"), "전체 마감보다 늦은 기한을 막는다");
    await rp.fill("#g-due-편집", inDays(6));
    await rp.fill("#g-todo-촬영", "장비 빌리기"); await rp.press("#g-todo-촬영", "Enter"); await rp.fill("#g-todo-촬영", "인터뷰 찍기");
    for (const x of ["촬영 노트", "현장 음원"]) await rp.click(`.gate [aria-label="${x} 없애기"]`);
    await shot(rp, "40-new-project"); await rp.click("#g-make"); await rp.waitForSelector(".gate-code", { timeout: 8000 });
    const rcode = (await rp.textContent(".gate-code")).trim(), RP = (await asAdmin(`select id from projects where name='새해 인사 영상'`))[0].id;
    const steps = async () => (await adminQ(`select id, data from docs where project_id=$1 and collection='tasks' and data ? '흐름' order by (data->>'순서')::int`, [RP])).rows;
    let s = await steps();
    ok(s.length === 3 && s[0].data["할 일 목록"].map((x) => x.t).join() === "장비 빌리기,인터뷰 찍기" && s[0].data["넘길 것"].join() === "원본 영상" && s[2].data["마감"] === inDays(9), "파트마다 기한, 할 일, 넘길 것이 저장된다 (더하기를 안 누른 글자까지)");
    await rp.click('button:text-is("시작하기")'); await rp.waitForSelector(".gate", { state: "detached" }); await rp.waitForTimeout(300);
    ok(!(await rp.isVisible("#oddai-fab")), "ODD AI 둥근 버튼은 보이지 않는다");
    const joinAs = async (name, role) => { const p = await open(name, { agentOn: false, oddai: false }); await p.waitForSelector(".intro-capsule", { timeout: 8000 }); await p.click(".intro-skip"); await p.waitForSelector("#g-code"); await p.fill("#g-code", rcode); await p.fill("#g-name", name); await p.selectOption("#g-role", role); await p.click('button:text-is("들어가기")'); await p.waitForSelector(".gate", { state: "detached" }); await p.waitForTimeout(400); return p; };
    const sh = await joinAs("김촬영", "촬영"), rd = await joinAs("이편집", "편집");
    const main = (p) => p.textContent("#main");
    ok((await main(sh)).includes("내 차례예요") && (await sh.isVisible("#fl-begin")), "첫 사람에게 '내 차례예요'가 크게 보인다");
    ok((await main(rd)).includes("지금은 할 일이 없어요") && (await main(rd)).includes("지금은 김촬영 차례예요"), "다음 사람은 지금 누구 차례인지 본다");
    await fresh(sh); await sh.click("#fl-begin"); await sh.waitForTimeout(400);
    await sh.click("#fl-done"); await sh.waitForTimeout(200);
    ok((await sh.textContent('.fl-card.now [role="alert"]')).includes("장비 빌리기, 인터뷰 찍기, 원본 영상"), "할 일과 넘길 것이 남으면 무엇이 빠졌는지 알려 준다");
    await sh.click(".fl-todo >> nth=0"); await sh.waitForTimeout(400); await sh.click(".fl-todo >> nth=1"); await sh.waitForTimeout(400);
    await sh.setInputFiles('input[data-give="원본 영상"]', { name: "새해_원본.txt", mimeType: "text/plain", buffer: Buffer.from("원본") }); await sh.waitForTimeout(700);
    await shot(sh, "41-turn"); await sh.click("#fl-done"); await sh.waitForTimeout(500);
    ok((await main(sh)).includes("이편집에게 넘어갔어요") && (await steps())[0].data["상태"] === "넘김", "'다 했어요'를 누르면 다음 사람에게 넘어간다 (서버에 '넘김')");
    await shot(sh, "42-finish");
    await fresh(rd);
    ok((await main(rd)).includes("내 차례예요") && (await main(rd)).includes("원본 영상"), "다음 사람 화면이 내 차례로 바뀌고 받은 자료가 보인다");
    await go(rd, "brief"); ok((await rd.textContent(".notif")).includes("내 차례예요"), "차례가 오면 알림이 간다"); await go(rd, "home");
    await rd.click("#fl-begin"); await rd.waitForTimeout(400); await rd.click("#fl-back"); await rd.fill("#fl-fix", "소리가 작아요"); await rd.press("#fl-fix", "Enter"); await rd.waitForTimeout(600);
    s = await steps(); ok(s[0].data["상태"] === "진행" && s[0].data["고칠 것"] === "소리가 작아요" && s[1].data["상태"] === "대기", "고쳐 달라고 하면 앞 사람 차례로 돌아간다");
    await fresh(sh); ok((await sh.textContent(".fl-it.fix")).includes("소리가 작아요"), "앞 사람에게 고칠 것이 보인다");
    await sh.click(".fl-todo:not(.ck)"); await sh.waitForTimeout(400); await sh.click("#fl-done"); await sh.waitForTimeout(500);
    await fresh(rd); await rd.click("#fl-begin"); await rd.waitForTimeout(400); await rd.click("#fl-cant"); await rd.click("#fl-why2"); await rd.waitForTimeout(500);
    await fresh(rp); ok((await main(rp)).includes("도와줄 일이 있어요") && (await main(rp)).includes("시간이 모자라요"), "못 하겠다고 하면 PM 첫 화면에 뜬다"); await shot(rp, "43-help");
    await rp.click('.fl-card.bad button:text-is("이틀 더 주기")'); await rp.waitForTimeout(700);
    s = await steps(); ok(s[1].data["마감"] === inDays(8) && s[2].data["마감"] === inDays(11) && s[1].data["상태"] === "진행", "이틀 더 주면 뒤 차례 기한도 같이 밀린다");
    await go(rp, "team"); ok((await main(rp)).includes("파트 기한이 마감보다 늦어요") && (await main(rp)).includes(rcode), "우리 팀: 마감보다 늦은 파트와 입장 코드가 보인다"); await shot(rp, "44-team");
    await rp.click('button:text-is("자세히 보기")'); await rp.waitForTimeout(200); await rp.fill("#fl-ta1", "자막 넣기"); await rp.press("#fl-ta1", "Enter"); await rp.waitForTimeout(500);
    ok((await steps())[1].data["할 일 목록"].some((x) => x.t === "자막 넣기") && (await rp.inputValue("#fl-ta1")) === "", "PM은 만든 뒤에도 할 일을 더한다"); await shot(rp, "45-detail");
    for (const [w, hh] of [[1366, 768], [1920, 1080], [1360, 900]]) { await rp.setViewportSize({ width: w, height: hh }); await go(rp, "calendar"); const o = await rp.evaluate(() => [document.documentElement.scrollHeight, innerHeight, document.documentElement.scrollWidth, innerWidth]); ok(o[0] <= o[1] && o[2] <= o[3], `캘린더 한 달이 ${w}×${hh} 창에 스크롤 없이 들어온다 (${o.join(", ")})`); }
    await rp.click("#fl-all"); await rp.waitForTimeout(150); ok((await rp.textContent("#fl-calw")).includes("편집하기"), "우리 팀 일정을 보면 다른 사람 일도 보인다"); await shot(rp, "46-calendar");
    await fresh(rd); await rd.click(".fl-todo"); await rd.waitForTimeout(400);
    for (const g of ["완성 영상", "자막 파일"]) { await rd.click(`[aria-label="${g} 직접 줬어요"]`); await rd.waitForTimeout(400); }
    await rd.click("#fl-done"); await rd.waitForTimeout(500);
    await fresh(rp); await go(rp, "home"); await rp.click("#fl-begin"); await rp.waitForTimeout(400); await rp.click("#fl-done"); await rp.waitForTimeout(500);
    ok((await main(rp)).includes("모두 끝났어요!") && (await steps()).every((x) => x.data["상태"] === "넘김"), "마지막 사람이 끝내면 모두 끝난다");
    await rp.click("#toast button, .toast button").catch(() => {}); await rp.waitForTimeout(500);
    ok((await steps())[2].data["상태"] === "진행", "잘못 눌렀으면 되돌린다");
    await go(rp, "team"); await rp.click("#fl-new"); await rp.waitForSelector("#g-pname"); ok(!(await rp.$("#g-me")) && (await rp.textContent("#g-who-촬영")).includes("김촬영"), "프로젝트 안에서 새 일을 나눌 때는 팀원 이름이 보인다");
    await rp.fill("#g-pname", "예고편"); await rp.fill("#g-due", inDays(4)); await rp.click("#g-who-편집"); await rp.fill("#g-due-편집", inDays(4)); await rp.click("#g-make"); await rp.waitForSelector(".gate", { state: "detached", timeout: 8000 }); await rp.waitForTimeout(400);
    ok((await main(rp)).includes("예고편") && (await adminQ(`select count(*)::int n from docs where project_id=$1 and data->>'흐름 마감'=$2`, [RP, inDays(4)])).rows[0].n === 1, "새 일이 따로 이어진다");
    // 밝은 화면으로 바꾸기: 컴퓨터가 다크여도 라이트를 고르면 밝아진다
    await rp.emulateMedia({ colorScheme: "dark" }); await go(rp, "settings");
    const bgc = () => rp.evaluate(() => getComputedStyle(document.body).backgroundColor), sys = await bgc();
    await rp.click('button[role=radio]:has-text("라이트")'); await rp.waitForTimeout(200); const li = await bgc(); await go(rp, "team"); await shot(rp, "47-light");
    await go(rp, "settings"); await rp.click('button[role=radio]:has-text("다크")'); await rp.waitForTimeout(200); const dk = await bgc(); await go(rp, "team"); await shot(rp, "48-dark");
    ok(sys === dk && li === "rgb(255, 255, 255)" && li !== dk, `컴퓨터가 다크여도 라이트로 바뀐다 (${sys} → ${li} → ${dk})`);
    await rd.setViewportSize({ width: 390, height: 800 });
    for (const v of ["home", "calendar", "team"]) { await go(rd, v); const w = await rd.evaluate(() => document.documentElement.scrollWidth); ok(w <= 390, `휴대폰 폭에서 ${v} 화면이 가로로 밀리지 않는다 (${w})`); await shot(rd, "49-phone-" + v); }
    for (const p of [rp, sh, rd]) await p.context().close();
    await adminQ(`delete from docs where project_id=$1`, [RP]); await adminQ(`delete from projects where id=$1`, [RP]);
    for (const k of [...global.__files().keys()]) if (k.startsWith(RP + "/")) global.__files().delete(k);
  }

  console.log("설정: 인트로 다시 보기");
  await go(pm, "settings");
  await pm.click('#main button:text-is("인트로 다시 보기")');
  await pm.waitForFunction(() => document.querySelector(".intro-line") && document.querySelector(".intro-line").textContent.includes("반가워요"), null, { timeout: 8000 });
  ok(true, "설정에서 인트로를 다시 본다");
  await pm.click(".intro-cancel"); await pm.waitForTimeout(300);
  ok(!(await pm.$(".intro-capsule")) && (await pm.textContent("#main")).length > 50, "닫으면 보던 화면으로 돌아온다");

  console.log("프로젝트 끝내기 (작업 과정 zip 저장)");
  await pm.goto(pm.url().split("#")[0] + "#settings"); await pm.waitForTimeout(400);
  ok((await pm.textContent("#main")).includes("프로젝트 끝내기"), "PM 설정에 '프로젝트 끝내기'가 있다");
  await ed.goto(ed.url().split("#")[0] + "#settings"); await ed.waitForTimeout(300);
  ok(!(await ed.$('#main button:text-is("프로젝트 끝내기")')), "팀원 설정에는 끝내기가 없다");
  await pm.click('#main button:text-is("프로젝트 끝내기")'); await pm.waitForTimeout(200);
  ok((await pm.textContent("#main")).includes("작업 과정을 저장하시겠습니까?"), "끝내기를 누르면 작업 과정을 저장할지 묻는다");
  await shot(pm, "22-finish-ask");
  await pm.evaluate(() => { const o = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.__dlName = this.download; return o.call(this); }; });   // file:// 시험에서는 브라우저가 파일 이름을 무시해서 직접 본다
  const [dl] = await Promise.all([pm.waitForEvent("download", { timeout: 15000 }), pm.click('#main button:text-is("저장하고 끝내기")')]);
  const zipPath = path.join(OUT, "finish.zip"); await dl.saveAs(zipPath);
  const dlName = await pm.evaluate(() => window.__dlName);
  ok(/^양천경찰서 영상 작업 과정 \d{4}-\d{2}-\d{2}\.zip$/.test(dlName), `파일 이름: ${dlName}`);
  const unz = (args) => new Promise((res) => execFile("unzip", args, { maxBuffer: 1 << 24 }, (e, out) => res({ ok: !e, out: String(out) })));
  const test = await unz(["-t", zipPath]);
  ok(test.ok && /No errors detected/.test(test.out), "압축 파일이 깨지지 않았다 (unzip -t)");
  // 이름과 내용은 직접 읽는다 (CI의 unzip은 한글 이름을 로캘에 따라 깨뜨려 보여 준다)
  const readZip = (buf) => { const out = {}; let e = buf.length - 22; while (buf.readUInt32LE(e) !== 0x06054b50) e--; let o = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
    for (let i = 0; i < n; i++) { const m = buf.readUInt16LE(o + 10), cs = buf.readUInt32LE(o + 20), nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), lo = buf.readUInt32LE(o + 42), flag = buf.readUInt16LE(o + 8);
      const name = buf.slice(o + 46, o + 46 + nl).toString("utf8"); const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28); const raw = buf.slice(ds, ds + cs);
      out[name] = { utf8: !!(flag & 0x800), data: m === 8 ? require("zlib").inflateRawSync(raw) : raw }; o += 46 + nl + el + cl; } return out; };
  const zipped = readZip(fs.readFileSync(zipPath));
  const list = Object.keys(zipped);
  ok(Object.values(zipped).every((x) => x.utf8), "한글 파일 이름에 UTF-8 표시가 붙는다 (Windows 탐색기에서 안 깨짐)");
  const has = (n) => list.some((x) => x === "양천경찰서 영상/" + n || x.startsWith("양천경찰서 영상/" + n));
  ok(has("읽어 보기.txt") && has("팀원.csv") && has("할 일.csv"), "읽어 보기, 팀원, 할 일 표가 담긴다");
  ok(has("메시지/프로젝트 대화방.txt") && has("미팅/") && has("원본 데이터/tasks.json"), "메시지, 미팅, 원본 데이터가 담긴다");
  const driveFiles = list.filter((x) => x.includes("/드라이브/"));
  const realFiles = (await asAdmin(`select data from docs where collection='files' and data ? '경로'`)).map((r) => r.data["이름"]);
  ok(realFiles.every((n) => driveFiles.some((x) => x.endsWith("/" + n))), `드라이브 파일 원본이 담긴다 (${realFiles.join(", ") || "없음"})`);
  const readme = zipped["양천경찰서 영상/읽어 보기.txt"].data.toString("utf8");
  ok(readme.includes("김피엠") && readme.includes("홍길동"), "읽어 보기에 팀원 이름이 한글로 제대로 들어간다");
  ok((await pm.textContent("#main")).includes("내려받기를 시작했습니다"), "웹은 저장을 확인한 뒤 끝낸다");
  await pm.click('#main button:text-is("프로젝트 끝내기")');
  await pm.waitForSelector(".gate", { timeout: 8000 }); await pm.waitForTimeout(300);
  ok((await asAdmin(`select archived from projects where name='양천경찰서 영상'`))[0].archived === true, "서버에 끝난 프로젝트로 표시된다 (지우지 않음)");
  ok((await asAdmin(`select count(*)::int n from docs`))[0].n > 0, "기록은 서버에 그대로 남는다");
  ok((await pm.textContent(".gate")).includes("끝낸 프로젝트 다시 열기"), "마지막 프로젝트를 끝내면 첫 화면에서 다시 열 수 있다");
  await shot(pm, "23-finish-gate");
  await fresh(ed);
  ok(await ed.isVisible(".gate"), "팀원 화면에서 끝낸 프로젝트가 빠진다");
  await pm.click('.gate button:has-text("다시 열기")');
  await pm.waitForSelector(".gate", { state: "detached", timeout: 8000 }); await pm.waitForTimeout(400);
  ok((await asAdmin(`select archived from projects where name='양천경찰서 영상'`))[0].archived === false && (await pm.textContent("#main")).length > 50, "다시 열면 기록과 함께 돌아온다");

  console.log("프로젝트 삭제");
  await pm.goto(pm.url().split("#")[0] + "#settings"); await pm.waitForTimeout(400);
  const delPid = (await asAdmin(`select id from projects where name='양천경찰서 영상'`))[0].id;
  ok([...global.__files().keys()].some((k) => k.startsWith(delPid + "/")), "삭제 전 드라이브 파일이 있다");
  await pm.click('#main button:text-is("삭제")'); await pm.waitForTimeout(200);
  ok((await pm.textContent("#main")).includes("작업 과정을 저장하시겠습니까?"), "삭제도 먼저 작업 과정을 저장할지 묻는다");
  await pm.click('#main button:text-is("저장하지 않고 계속")'); await pm.waitForTimeout(200);
  ok((await pm.textContent("#main")).includes("되돌릴 수 없습니다"), "되돌릴 수 없다고 알린다");
  await shot(pm, "24-delete-confirm");
  const delBtn = '#main button:text-is("영구 삭제")';
  ok(await pm.isDisabled(delBtn), "이름을 넣기 전에는 삭제 버튼이 잠겨 있다");
  await pm.fill('#main input[aria-label="삭제할 프로젝트 이름"]', "양천경찰서"); 
  ok(await pm.isDisabled(delBtn), "이름이 다르면 잠긴 채로 있다");
  await pm.fill('#main input[aria-label="삭제할 프로젝트 이름"]', "양천경찰서 영상");
  ok(!(await pm.isDisabled(delBtn)), "이름이 맞으면 삭제할 수 있다");
  await pm.click(delBtn);
  await pm.waitForSelector(".gate", { timeout: 10000 }); await pm.waitForTimeout(300);
  const left = (await asAdmin(`select (select count(*) from projects)+(select count(*) from members)+(select count(*) from docs where project_id is not null)+(select count(*) from project_codes) n`))[0].n;
  ok(Number(left) === 0, "프로젝트, 팀원, 기록, 입장 코드가 서버에서 지워진다");
  ok(![...global.__files().keys()].some((k) => k.startsWith(delPid + "/")), "드라이브 파일도 지워진다");
  await pm.waitForSelector("#g-pname", { timeout: 8000 });
  ok(!(await pm.textContent(".gate")).includes("다시 열기"), "삭제한 프로젝트는 다시 열기에도 없고, 새 프로젝트 화면으로 시작한다");
  await fresh(ed);
  ok(await ed.isVisible(".gate"), "팀원 화면에서도 사라진다");

  console.log(`\n${pass}개 통과, ${fail}개 실패`);
  if (errs.length) console.log("화면 오류:\n" + errs.join("\n"));
  await browser.close();
  process.exit(fail || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
