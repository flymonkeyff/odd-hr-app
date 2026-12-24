// 팀플 유형 테스트 페이지 시험: 처음부터 결과까지, 공유 링크, 궁합, 결과 이미지
//   npm run web && node test/team.js   (다른 크롬을 쓰려면 CHR=경로)
"use strict";
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  O " + m); } else { fail++; console.log("  X " + m); } };
const ROOT = path.join(__dirname, "..", "web"), TYPE = { ".html": "text/html", ".woff2": "font/woff2", ".png": "image/png" };
(async () => {
  const s = http.createServer((q, r) => { let f = path.join(ROOT, path.normalize(decodeURIComponent(q.url.split("?")[0]))); if (f.endsWith(path.sep)) f = path.join(f, "index.html"); fs.readFile(f, (e, b) => { if (e) { r.statusCode = 404; r.end(); } else { r.setHeader("content-type", TYPE[path.extname(f)] || "text/plain"); r.end(b); } }); });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${s.address().port}/team/`;
  const b = await chromium.launch(process.env.CHR ? { executablePath: process.env.CHR } : {}), p = await b.newPage({ viewport: { width: 360, height: 740 } });
  const errs = [], out = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  p.on("request", (r) => { if (!/^(blob|data):/.test(r.url()) && new URL(r.url()).origin !== new URL(url).origin) out.push(r.url()); });
  const run = async (want) => { await p.click("#go"); for (let i = 0; i < 8; i++) { const el = await p.$(`[data-k="${want}"]`) || await p.$(".opts button"); await el.click(); } };
  for (const [k, name] of [["P", "프롤로그 장인"], ["S", "일단 해 행동대장"], ["D", "1픽셀 수호자"], ["E", "새벽 3시 구원투수"], ["M", "단톡방 등대"]]) { await p.goto(url); await run(k); ok((await p.textContent("h1")) === name, `${name} 결과가 나온다`); }
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "폭 360에서 옆으로 넘치지 않는다");
  await p.goto(url + "?with=E"); await run("M");
  ok(/95점/.test(await p.textContent("main")), "친구 링크로 오면 궁합 점수가 나온다");
  await p.goto(url + "?with=<b>"); ok((await p.textContent("h1")) === "팀플 유형 테스트", "이상한 링크는 처음 화면으로 연다");
  ok(await p.evaluate(async () => (await image("E")).size > 20000), "결과 이미지를 만든다");
  ok(!out.length, "바깥 서버로 아무것도 보내지 않는다"); ok(!errs.length, "화면 오류가 없다 " + errs.join(" / "));
  await b.close(); s.close();
  console.log(`\n${pass}개 통과, ${fail}개 실패`); process.exit(fail ? 1 : 0);
})();
