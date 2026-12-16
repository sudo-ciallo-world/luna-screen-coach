// Measure WS_EX_TOPMOST (0x8) across the real user sequence.
import { execFileSync } from "node:child_process";
const port = process.argv[2] || "9600";
const helper = "runtime/repro/coach-win.ps1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sh = (a, x=[]) => execFileSync("powershell", ["-NoProfile","-ExecutionPolicy","Bypass","-File",helper,"-Action",a,...x],{encoding:"utf8"}).trim();
const panelLine = () => {
  const out = sh("rect");
  const line = out.split("\n").find(l => l.includes("title='AI Screen Coach'"));
  const m = /ex=(0x[0-9A-Fa-f]+)/.exec(line || "");
  const r = /rect=([-\d,]+)/.exec(line || "");
  return { ex: m ? m[1] : null, topmost: m ? (parseInt(m[1],16) & 0x8) !== 0 : null, rect: r ? r[1] : null };
};
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = list.find(t => t.type === "page" && t.url.endsWith("index.html"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id=0; const pend=new Map();
ws.onmessage = e => { const m=JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise(r => ws.onopen=r);
const send=(m,p={})=>new Promise((res,rej)=>{const i=++id;pend.set(i,x=>x.error?rej(new Error(JSON.stringify(x.error))):res(x.result));ws.send(JSON.stringify({id:i,method:m,params:p}));});
const evalJs=async e=>{const r=await send("Runtime.evaluate",{expression:e,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails).slice(0,300));return r.result.value;};

console.log("1 baseline          ", JSON.stringify(panelLine()));
console.log("   rings visible:", (await evalJs("document.body.innerText")).includes("选择分组"));
await evalJs("document.getElementById('minimize-button').click(); 'ok'");
await sleep(1200);
console.log("2 after minimize    ", JSON.stringify(panelLine()));
console.log("   (taskbar click) -> OS restore");
sh("restore");
await sleep(500);
console.log("3 after OS restore  ", JSON.stringify(panelLine()));
await sleep(2500);
console.log("4 +2.5s             ", JSON.stringify(panelLine()));
console.log("   visibility:", await evalJs("document.visibilityState"), "focused:", await evalJs("document.hasFocus()"));
sh("shot", ["-Out","runtime/repro/ex-after.png"]);
