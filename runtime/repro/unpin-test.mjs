// The pin button is the user's explicit choice: a restore must re-assert topmost
// only while they have it pinned.
import { execFileSync } from "node:child_process";
const HELPER="runtime/repro/coach-win.ps1", PORT=process.argv[2]||"9610";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const panel=()=>{const out=execFileSync("powershell",["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","rect"],{encoding:"utf8"});
  const l=out.split("\n").find(x=>x.includes("title='AI Screen Coach'"));
  if(!l) return null; const m=/ex=(0x[0-9A-Fa-f]+)/.exec(l);
  return {ex:m[1],topmost:(parseInt(m[1],16)&8)!==0,iconic:/iconic=(\w+)/.exec(l)[1]};};
async function cdp(fn){
  const l=await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page=l.find(t=>t.type==="page"&&t.url.endsWith("index.html"));
  const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pend=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id);}};
  await new Promise(r=>ws.onopen=r);
  const ev=async x=>{const i=++id;const m=await new Promise(res=>{pend.set(i,res);ws.send(JSON.stringify({id:i,method:"Runtime.evaluate",params:{expression:x,awaitPromise:true,returnByValue:true}}));});return m.result?.result?.value;};
  try{return await fn(ev);}finally{ws.close();}
}
const cycle=async label=>{
  await cdp(ev=>ev("document.getElementById('minimize-button').click();'ok'"));
  await sleep(600); await sleep(1000);
  execFileSync("powershell",["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","restore"],{encoding:"utf8"});
  await sleep(900); const r=panel();
  console.log(`${label.padEnd(22)} restore ex=${r?.ex} topmost=${r?.topmost}`);
  return r?.topmost;
};
console.log("initial:", JSON.stringify(panel()));
const pinned=await cycle("pinned restore");
await cdp(ev=>ev("window.aiScreenCoach.setAlwaysOnTop(false).then(v=>'ret='+v)"));
await sleep(500); console.log("after unpin:      ", JSON.stringify(panel()));
const unpinned=await cycle("unpinned restore");
await cdp(ev=>ev("window.aiScreenCoach.setAlwaysOnTop(true).then(v=>'ret='+v)"));
await sleep(500);
const repinned=await cycle("re-pinned restore");
console.log(pinned===true && unpinned===false && repinned===true
  ? "\nRESULT: PASS -- pin choice respected across restores"
  : "\nRESULT: FAIL");
