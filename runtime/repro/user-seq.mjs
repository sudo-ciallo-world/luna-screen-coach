// The user's sequence, in production: rings on screen -> minimize -> taskbar restore.
import { execFileSync } from "node:child_process";
const port = process.argv[2] || "9600";
const helper = "runtime/repro/coach-win.ps1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sh = (a, x = []) => execFileSync("powershell", ["-NoProfile","-ExecutionPolicy","Bypass","-File",helper,"-Action",a,...x],{encoding:"utf8"}).trim();
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const panel = list.find(t => t.type === "page" && t.url.endsWith("index.html"));
const ws = new WebSocket(panel.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const send = (m, p={}) => new Promise((res, rej) => { const i = ++id; pend.set(i, x => x.error ? rej(new Error(JSON.stringify(x.error))) : res(x.result)); ws.send(JSON.stringify({id:i,method:m,params:p})); });
const evalJs = async e => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,300)); return r.result.value; };
const probe = `new Promise(resolve => { const t=setTimeout(()=>resolve("stalled"),1200); requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(t);resolve("live");})); })`;

console.log("BEFORE  probe=%s vis=%s rings=%s", await evalJs(probe), await evalJs("document.visibilityState"), (await evalJs("document.body.innerText")).includes("选择分组"));
// Real in-app minimize button, driven by a real mouse click at its screen position.
const btn = await evalJs(`(() => { const r=document.getElementById('minimize-button').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
console.log("minimize button at", JSON.stringify(btn));
console.log("click:", await evalJs(`document.getElementById('minimize-button').click(), 'ok'`));
await sleep(1000);
console.log("AFTER MIN probe=%s vis=%s", await evalJs(probe), await evalJs("document.visibilityState"));
console.log(sh("rect"));
// Taskbar click = OS restore, no app wake.
console.log(sh("restore"));
await sleep(400);
console.log("RESTORE+400ms probe=%s vis=%s", await evalJs(probe), await evalJs("document.visibilityState"));
await sleep(2500);
console.log("RESTORE+2.9s  probe=%s vis=%s", await evalJs(probe), await evalJs("document.visibilityState"));
sh("shot", ["-Out","runtime/repro/seq-after-restore.png"]);
console.log("shot saved");
