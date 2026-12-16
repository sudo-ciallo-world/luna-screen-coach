// Rings on screen (a fullscreen always-on-top overlay) + the panel minimized by the
// OS. The answer's overlay must put the panel back ABOVE the rings.
import { execFileSync } from "node:child_process";
const HELPER="runtime/repro/coach-win.ps1", PORT=process.argv[2]||"9610";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const rects=()=>{const out=execFileSync("powershell",["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","rect"],{encoding:"utf8"});
  const get=t=>{const l=out.split("\n").find(x=>x.includes(`title='${t}'`)); if(!l) return null;
    const m=/ex=(0x[0-9A-Fa-f]+)/.exec(l); return {ex:m[1],topmost:(parseInt(m[1],16)&8)!==0,iconic:/iconic=(\w+)/.exec(l)[1],rect:/rect=([-\d,]+)/.exec(l)[1],vis:/vis=(\w+)/.exec(l)[1]};};
  return {panel:get("AI Screen Coach"), rings:get("AI Screen Coach Target")};};
async function cdp(fn){
  const l=await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page=l.find(t=>t.type==="page"&&t.url.endsWith("index.html"));
  const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pend=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id);}};
  await new Promise(r=>ws.onopen=r);
  const ev=async x=>{const i=++id;const m=await new Promise(res=>{pend.set(i,res);ws.send(JSON.stringify({id:i,method:"Runtime.evaluate",params:{expression:x,awaitPromise:true,returnByValue:true}}));});return m.result?.result?.value;};
  try{return await fn(ev);}finally{ws.close();}
}
console.log("with rings:", JSON.stringify(rects()));
// OS-minimize (not the in-app button), which the app undoes by waking.
execFileSync("powershell",["-NoProfile","-ExecutionPolicy","Bypass","-File",HELPER,"-Action","minimize"],{encoding:"utf8"});
await sleep(600);
console.log("after OS minimize:", JSON.stringify(rects()));
await sleep(3000);
const r=rects();
const paint=await cdp(ev=>ev(`new Promise(r=>{const t=setTimeout(()=>r("stalled"),500);requestAnimationFrame(()=>{clearTimeout(t);r("live");})})`));
const ok = r.panel?.iconic==="False" && r.panel?.topmost===true && r.panel?.vis==="True" && paint==="live";
console.log("after auto-restore:", JSON.stringify(r), "render="+paint);
console.log(ok?"\nRESULT: PASS -- panel back above the rings, painted":"\nRESULT: FAIL");
