// Reproduction harness for "rings shown + minimize + taskbar restore -> blank panel".
// Drives the real product paths only: the renderer's own minimize IPC, then an OS-level
// restore (what clicking the taskbar button does), and measures whether the renderer is
// still presenting frames.
//
// Usage: node runtime/repro/blank-panel-repro.mjs <debugPort> <winHelper.ps1>
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const port = process.argv[2] || "9557";
const helper = process.argv[3];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const sh = (action, extra = []) =>
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", helper, "-Action", action, ...extra],
    { encoding: "utf8" }).trim();

const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const panel = list.find(t => t.type === "page" && !t.url.includes("overlay") && !t.url.includes("acceptance"));
if (!panel) throw new Error("panel target not found: " + JSON.stringify(list.map(t => t.url)));
const ws = new WebSocket(panel.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id; pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result));
  ws.send(JSON.stringify({ id: i, method, params }));
});
const evalJs = async expression => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("page eval failed: " + JSON.stringify(r.exceptionDetails));
  return r.result.value;
};

// Chromium exposes frame production through a rAF round trip; the app's own settleWake
// probe uses the same signal, so measure it identically from outside.
const frameProbe = `new Promise(resolve => { const t = setTimeout(() => resolve("stalled"), 800);
  requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); resolve("live"); })); })`;

const report = { steps: [] };
const step = (name, data) => { report.steps.push({ name, ...data }); console.log(name, JSON.stringify(data)); };

step("panel-visible-before", {
  visibility: await evalJs("document.visibilityState"),
  probe: await evalJs(frameProbe),
  rings: await evalJs("document.querySelectorAll('[class*=ring]').length"),
});

// 1. Real in-app minimize, exactly as the panel's own button does.
await evalJs("window.aiScreenCoach.minimize({ source: 'repro' }); 'sent'");
await sleep(900);
step("after-in-app-minimize", {
  probe: await evalJs(frameProbe),
  visibility: await evalJs("document.visibilityState"),
});

// 2. OS-level restore: the taskbar button's behaviour, with no app wake involved.
const restored = sh("restore");
await sleep(250);
step("after-os-restore-250ms", {
  winstate: restored,
  visibility: await evalJs("document.visibilityState"),
  probe: await evalJs(frameProbe),
});
await sleep(1200);
step("after-os-restore-1450ms", {
  visibility: await evalJs("document.visibilityState"),
  probe: await evalJs(frameProbe),
  // Does the panel still have its content painted? sample the real pixels.
  bodyText: (await evalJs("document.body.innerText.slice(0, 120)")),
});

// 3. Desktop pixels, not the DOM: what the user actually sees.
const shot = "runtime/repro/panel-after-restore.png";
step("desktop-capture", { result: sh("shot", ["-Out", shot]) });
report.shot = shot;
writeFileSync("runtime/repro/blank-panel-repro.json", JSON.stringify(report, null, 2));
console.log("REPORT runtime/repro/blank-panel-repro.json");