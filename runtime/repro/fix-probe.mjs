// Product-level: after the OS restore dropped WS_EX_TOPMOST, which call re-applies it?
import { execFileSync } from "node:child_process";
const HELPER="runtime/repro/coach-win.ps1";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const bit=()=>{const out=execFileSync("powershell",["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","rect"],{encoding:"utf8"});
  const l=out.split("\n").find(x=>x.includes("title='AI Screen Coach'"));
  const m=/ex=(0x[0-9A-Fa-f]+)/.exec(l); return {ex:m[1],topmost:(parseInt(m[1],16)&8)!==0};};
const list=await (await fetch("http://127.0.0.1:9610/json")).json();
const page=list.find(t=>t.type==="page"&&t.url.endsWith("index.html"));
const ws=new WebSocket(page.webSocketDebuggerUrl);let id=0;const pend=new Map();
ws.onmessage=e=>{const m=JSON.parse(e.data);if(pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id);}};
await new Promise(r=>ws.onopen=r);
const ev=async e=>{const i=++id;const m=await new Promise(res=>{pend.set(i,res);ws.send(JSON.stringify({id:i,method:"Runtime.evaluate",params:{expression:e,awaitPromise:true,returnByValue:true}}));});return m.result?.result?.value ?? JSON.stringify(m.result?.exceptionDetails?.exception?.description||m.error);};
console.log("current:", JSON.stringify(bit()));
for (const [label, expr] of [
  ["setAlwaysOnTop(true)",              "window.aiScreenCoach.setAlwaysOnTop(true)"],
  ["setAlwaysOnTop(false)",             "window.aiScreenCoach.setAlwaysOnTop(false)"],
  ["setAlwaysOnTop(true) again",        "window.aiScreenCoach.setAlwaysOnTop(true)"],
]) {
  console.log(label, "->", await ev(expr+".then(v=>'ret='+v).catch(e=>'ERR '+e.message)"));
  await sleep(600); console.log("   ", JSON.stringify(bit()));
}
ws.close();
