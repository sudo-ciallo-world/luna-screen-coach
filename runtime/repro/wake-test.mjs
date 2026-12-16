// Wake-after-in-app-minimize: the panel must come back on top and painted.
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
const frames=()=>cdp(ev=>ev(`new Promise(r=>{const t=setTimeout(()=>r("stalled"),500);requestAnimationFrame(()=>{clearTimeout(t);r("live");})})`));

const wakeSecondInstance=()=>execFileSync("powershell",["-NoProfile","-Command",
  `$env:ELECTRON_RUN_AS_NODE=$null; Start-Process -FilePath 'F:\\work\\research-build\\luna-screen-coach\\node_modules\\electron\\dist\\electron.exe' -ArgumentList @('F:\\work\\research-build\\luna-screen-coach','--replay-overlay-prod') -WorkingDirectory 'F:\\work\\research-build\\luna-screen-coach' -WindowStyle Hidden; exit 0`],{encoding:"utf8"});

let fails=0;
for (let round=1; round<=3; round++){
  await cdp(ev=>ev("document.getElementById('minimize-button').click();'ok'"));
  await sleep(1400);
  const m=panel();
  wakeSecondInstance();
  await sleep(2200);
  const r=panel(), paint=await frames();
  const ok = m?.iconic==="True" && r?.iconic==="False" && r?.topmost===true && paint==="live";
  if(!ok) fails++;
  console.log(`round ${round}: minimized=${m?.iconic} -> wake ex=${r?.ex} topmost=${r?.topmost} restore=${r?.iconic} render=${paint}  ${ok?"PASS":"FAIL"}`);
}
console.log(fails===0?"\nRESULT: wake path 3/3 PASS":`\nRESULT: ${fails}/3 FAIL`);
