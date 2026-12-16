// Does Electron re-apply WS_EX_TOPMOST after the OS restore dropped it?
import { execFileSync } from "node:child_process";
const helper="runtime/repro/coach-win.ps1";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ex=()=>{const l=execFileSync("powershell",["-NoProfile","-ExecutionPolicy","Bypass","-File",helper,"-Action","rect"],{encoding:"utf8"}).split("\n").find(x=>x.includes("title='AI Screen Coach'"));const m=/ex=(0x[0-9A-Fa-f]+)/.exec(l);return {ex:m[1],topmost:(parseInt(m[1],16)&8)!==0};};
const list=await (await fetch("http://127.0.0.1:9610/json")).json();
const page=list.find(t=>t.type==="page"&&t.url.endsWith("index.html"));
const ws=new WebSocket(page.webSocketDebuggerUrl);let id=0;const p=new Map();
ws.onmessage=e=>{const m=JSON.parse(e.data);if(p.has(m.id)){p.get(m.id)(m);p.delete(m.id);}};
await new Promise(r=>ws.onopen=r);
const ev=async e=>{const i=++id;const m=await new Promise(res=>{p.set(i,res);ws.send(JSON.stringify({id:i,method:"Runtime.evaluate",params:{expression:e,awaitPromise:true,returnByValue:true}}));});return m.result?.result?.value ?? JSON.stringify(m.result?.exceptionDetails||m.error);};
console.log("before:", JSON.stringify(ex()));
console.log("isAlwaysOnTop renderer-side:", await ev("window.coach?.isAlwaysOnTop ? 'api' : typeof window.coach"));
console.log("setAlwaysOnTop(true):", await ev("window.coach.setAlwaysOnTop(true).catch(e=>'ERR '+e.message)"));
await sleep(600); console.log("after setAlwaysOnTop(true):", JSON.stringify(ex()));
console.log("moveTop():", await ev("(()=>{ return 'renderer-cannot-movetop'; })()"));
ws.close();
