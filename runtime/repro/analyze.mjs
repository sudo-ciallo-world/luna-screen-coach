const port = process.argv[2] || "9600";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const panel = list.find(t => t.type === "page" && t.url.endsWith("index.html"));
const ws = new WebSocket(panel.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const send = (method, params={}) => new Promise((res, rej) => { const i = ++id; pend.set(i, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); ws.send(JSON.stringify({id:i,method,params})); });
const evalJs = async e => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,400)); return r.result.value; };
// Type a question into the composer, then press the real 分析屏幕 button.
const set = await evalJs(`(() => {
  const ta = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
  setter.call(ta, ${JSON.stringify(process.argv[3] || "帮我找个分组按钮")});
  ta.dispatchEvent(new Event('input', {bubbles:true}));
  return ta.value;
})()`);
console.log("composer:", set);
const clicked = await evalJs(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('分析屏幕'));
  if (!b) return 'NOT FOUND';
  b.click(); return 'clicked';
})()`);
console.log("analyze button:", clicked);
for (let i = 0; i < 20; i++) {
  await sleep(3000);
  const txt = await evalJs("document.body.innerText");
  const last = txt.split("\\n").filter(l => l.trim()).slice(-6).join(" | ");
  console.log(`t+${(i+1)*3}s`, last.slice(0,200));
  if (txt.includes("分析屏幕") && !txt.includes("正在")) { if (i > 1) break; }
}
