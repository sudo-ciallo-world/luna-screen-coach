// Is the panel blank because the renderer has no content, or because it is not presenting?
import { writeFileSync } from "node:fs";
const port = process.argv[2] || "9610";
const out = process.argv[3] || "runtime/repro/cdp-panel-now.png";
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find(t => t.type === "page" && !t.url.includes("overlay.html"));
if (!page) { console.log("no page target:", list.map(t => t.url).join(", ")); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const mid = ++id; pending.set(mid, { res, rej });
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.addEventListener("message", e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
});
await new Promise(r => ws.addEventListener("open", r));
const js = async expr => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;

console.log("visibilityState:", await js("document.visibilityState"));
console.log("readyState:", await js("document.readyState"));
console.log("elements:", await js("document.querySelectorAll('*').length"));
console.log("app-shell computed:", await js(`(()=>{const e=document.querySelector('.app-shell')||document.querySelector('main');if(!e)return 'none';
  const s=getComputedStyle(e);const r=e.getBoundingClientRect();return JSON.stringify({display:s.display,visibility:s.visibility,opacity:s.opacity,transform:s.transform,w:r.width,h:r.height});})()`));
console.log("body computed:", await js(`(()=>{const s=getComputedStyle(document.body);return JSON.stringify({bg:s.backgroundColor,opacity:s.opacity,display:s.display,visibility:s.visibility});})()`));
// rAF liveness: how many frames in 600ms? 0 => renderer not painting.
console.log("rAF frames in 600ms:", await js(`new Promise(r=>{let n=0;const t0=performance.now();
  const tick=()=>{n++;if(performance.now()-t0<600)requestAnimationFrame(tick);else r(n);};requestAnimationFrame(tick);})`));
const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(out, Buffer.from(shot.data, "base64"));
console.log("CDP screenshot saved:", out, Math.round(shot.data.length * 0.75), "bytes");
ws.close();
