// Which Electron call re-applies WS_EX_TOPMOST after the OS restores a minimized window?
import { execFileSync, spawn } from "node:child_process";
const HELPER = "runtime/repro/coach-win.ps1";
const MATCH = "TopmostProbe";
const sleep = ms => new Promise(r => setTimeout(r, ms));
let PID = 0;
const rectOf = () => {
  const out = execFileSync("powershell", ["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,
    "-Action","rect","-Match",MATCH],{encoding:"utf8"});
  const lines = out.split("\n").filter(x => x.includes(`pid=${PID} `) && x.includes(MATCH));
  const l = lines[0];
  if (!l) return `none(pid=${PID}, all=${out.split("\n").filter(x=>x.includes(MATCH)).length})`;
  const m = /ex=(0x[0-9A-Fa-f]+)/.exec(l);
  const top = m && (parseInt(m[1],16)&8)!==0;
  return `${m?m[1]:"?"} topmost=${top} ${/iconic=(\w+)/.exec(l)[1]} ${/rect=([-\d,]+)/.exec(l)[1]}`;
};
const port = process.argv[2] || "9650";
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "ELECTRON_RUN_AS_NODE"));
const proc = spawn("F:/work/research-build/luna-screen-coach/node_modules/electron/dist/electron.exe",
  ["runtime/repro/topmost-repro", `--remote-debugging-port=${port}`],
  { cwd: ".", stdio: ["ignore","pipe","pipe"], detached: false, env });
PID = proc.pid;
proc.stderr.on("data", d => process.stderr.write("EL " + d));
try {
  let page = null;
  for (let i = 0; i < 40 && !page; i++) {
    await sleep(400);
    try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = (Array.isArray(l)?l:[]).find(t => t.type === "page" && /index\.html/.test(t.url || "")); } catch {}
  }
  if (!page) throw new Error("no page");
  const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const ev = async expr => {
    const i = ++id;
    const m = await new Promise(res => { pend.set(i, res);
      ws.send(JSON.stringify({ id: i, method: "Runtime.evaluate",
        params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || "eval error");
    return m.result?.result?.value;
  };
  const step = async op => { await ev(`window.dbg.step(${JSON.stringify(op)})`); await sleep(400); };
  const line = async (label) => console.log(`${label.padEnd(28)} ${rectOf()}`);

  await line("create(alwaysOnTop:true)");
  await step("aoLevel"); await line("setAlwaysOnTop(true,ss)");
  await step("aoTrue");  await line("setAlwaysOnTop(true)");
  await step("minimize"); await sleep(500); await line("app minimize()");
  execFileSync("powershell",["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","restore","-Match",MATCH,"-Proc",String(PID)],{encoding:"utf8"});
  await sleep(800); await line("OS restore (taskbar)");
  for (const op of ["restore","show","moveTop","focus","aoTrue","lvlNormal","lvlFloating","lvlTornOff","lvlModal","lvlMainMenu","lvlStatus","lvlPopUp","lvlScreenSaver"]) {
    await step(op); await line(`  after ${op}`);
  }
  ws.close();
} finally { try { proc.kill(); } catch {} }
