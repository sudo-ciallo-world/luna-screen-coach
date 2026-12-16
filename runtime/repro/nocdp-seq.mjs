// Faithful repro: trigger the REAL in-app minimize via CDP, then DETACH the debugger
// before the OS restore, so nothing external keeps the renderer awake during the
// critical window. Evidence comes only from desktop screenshots + Win32 queries.
import { execFileSync } from "node:child_process";
const port = process.argv[2];
const helper = "runtime/repro/coach-win.ps1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sh = (a, x=[]) => execFileSync("powershell", ["-NoProfile","-ExecutionPolicy","Bypass","-File",helper,"-Action",a,...x],{encoding:"utf8"}).trim();
const panel = () => {
  const line = sh("rect").split("\n").find(l => l.includes("title='AI Screen Coach'")) || "";
  const ex = /ex=(0x[0-9A-Fa-f]+)/.exec(line);
  const r = /rect=([-\d,]+)/.exec(line);
  const v = /vis=(\w+)/.exec(line);
  const ic = /iconic=(\w+)/.exec(line);
  return { ex: ex?.[1], topmost: ex ? (parseInt(ex[1],16)&0x8)!==0 : null, rect: r?.[1], vis: v?.[1], iconic: ic?.[1] };
};

const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = list.find(t => t.type === "page" && t.url.endsWith("index.html"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id=0; const pend=new Map();
ws.onmessage = e => { const m=JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise(r => ws.onopen=r);
const send=(m,p={})=>new Promise((res,rej)=>{const i=++id;pend.set(i,x=>x.error?rej(new Error(JSON.stringify(x.error))):res(x.result));ws.send(JSON.stringify({id:i,method:m,params:p}));});
const evalJs=async e=>{const r=await send("Runtime.evaluate",{expression:e,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails).slice(0,300));return r.result.value;};

console.log("1 rings-on, panel:", JSON.stringify(panel()));
await evalJs("document.getElementById('minimize-button').click(); 'ok'");
await sleep(400);
console.log("2 after in-app minimize:", JSON.stringify(panel()));
// DETACH the debugger: nothing external touches the renderer from here on.
ws.close();
await sleep(1500);
console.log("3 debugger detached, still minimized:", JSON.stringify(panel()));
// The user clicks the panel's taskbar button -> OS restore, no app wake.
console.log("4 OS restore:", sh("restore"));
await sleep(700);
console.log("5 +0.7s:", JSON.stringify(panel()));
sh("shot", ["-Out","runtime/repro/nocdp-after-restore.png"]);
await sleep(2600);
console.log("6 +3.3s:", JSON.stringify(panel()));
sh("shot", ["-Out","runtime/repro/nocdp-after-restore-late.png"]);
console.log("shots: nocdp-after-restore.png / nocdp-after-restore-late.png");
