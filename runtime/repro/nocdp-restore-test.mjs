// Faithful 5x repro of the "cannot summon the coach" path:
//   1. REAL in-app minimize via the renderer's own button (CDP used only to click),
//   2. debugger DETACHED -- the user runs without one,
//   3. SHELL restore (what a taskbar press does),
//   4. measure WS_EX_TOPMOST, which the shell drops on restore.
import { execFileSync } from "node:child_process";
const HELPER = "runtime/repro/coach-win.ps1";
const PORT = process.argv[2] || "9610";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const panel = () => {
  const out = execFileSync("powershell", ["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","rect"],{encoding:"utf8"});
  const l = out.split("\n").find(x => x.includes("title='AI Screen Coach'"));
  if (!l) return null;
  const m = /ex=(0x[0-9A-Fa-f]+)/.exec(l);
  return { ex: m[1], topmost: (parseInt(m[1],16)&8)!==0,
           iconic: /iconic=(\w+)/.exec(l)[1], rect: /rect=([-\d,]+)/.exec(l)[1] };
};
async function cdp(fn) {
  const l = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = l.find(t => t.type === "page" && t.url.endsWith("index.html"));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const ev = async expr => {
    const i = ++id;
    const m = await new Promise(res => { pend.set(i, res);
      ws.send(JSON.stringify({ id: i, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || "eval error");
    return m.result?.result?.value;
  };
  try { return await fn(ev); } finally { ws.close(); }
}
let failures = 0;
for (let round = 1; round <= 5; round++) {
  await cdp(ev => ev("document.getElementById('minimize-button').click(); 'ok'"));
  await sleep(600);
  const minimized = panel();
  await sleep(1200);
  execFileSync("powershell", ["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","restore"],{encoding:"utf8"});
  await sleep(900);
  const restored = panel();
  const ok = minimized?.iconic === "True" && restored?.iconic === "False" && restored?.topmost === true;
  if (!ok) failures++;
  console.log(`round ${round}: minimize iconic=${minimized?.iconic} (ex ${minimized?.ex}) -> restore ${restored?.rect} ex=${restored?.ex} topmost=${restored?.topmost}  ${ok ? "PASS" : "FAIL"}`);
}
console.log(failures === 0 ? "\nRESULT: 5/5 PASS -- topmost survives the shell restore" : `\nRESULT: ${failures}/5 FAIL`);
