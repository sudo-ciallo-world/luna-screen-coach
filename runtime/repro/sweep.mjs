// Duration sweep: does a *long* minimize while rings are on screen leave the panel blank?
import { execFileSync } from "node:child_process";
const port = process.argv[2] || "9557";
const helper = "runtime/repro/coach-win.ps1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sh = (a, x = []) => execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy","Bypass","-File",helper,"-Action",a,...x],{encoding:"utf8"}).trim();

const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const panel = list.find(t => t.type === "page" && !t.url.includes("overlay") && !t.url.includes("acceptance"));
const ws = new WebSocket(panel.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const send = (method, params={}) => new Promise((res, rej) => { const i = ++id; pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); ws.send(JSON.stringify({id:i,method,params})); });
const evalJs = async e => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
const probe = `new Promise(resolve => { const t = setTimeout(() => resolve("stalled"), 1000); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); resolve("live"); })); })`;

for (const hold of [5, 15, 30]) {
  console.log(`--- minimize hold ${hold}s ---`);
  await evalJs("window.aiScreenCoach.minimize({ source: 'sweep' }); 'ok'");
  await sleep(hold * 1000);
  console.log("  minimized probe:", await evalJs(probe), "visibility:", await evalJs("document.visibilityState"));
  console.log("  ", sh("restore"));
  await sleep(300);
  console.log("  300ms probe:", await evalJs(probe), "visibility:", await evalJs("document.visibilityState"));
  await sleep(2000);
  console.log("  2.3s probe:", await evalJs(probe), "visibility:", await evalJs("document.visibilityState"));
  const shot = `runtime/repro/sweep-hold${hold}.png`;
  sh("shot", ["-Out", shot]);
  console.log("  shot:", shot);
}
