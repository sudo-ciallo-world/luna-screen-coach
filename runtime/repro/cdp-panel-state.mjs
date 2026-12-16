// Probe the coach renderer's real state over CDP.
const port = process.argv[2] || "9610";
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find(t => t.type === "page" && !t.url.includes("overlay.html"));
console.log("targets:", list.map(t => `${t.type} ${t.url.split("/").pop()}`).join(", "));
if (!page) { console.log("no page target"); process.exit(1); }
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
const evalJs = async expr => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
console.log("visibilityState:", await evalJs("document.visibilityState"));
console.log("readyState:", await evalJs("document.readyState"));
console.log("element count:", await evalJs("document.querySelectorAll('*').length"));
console.log("body text (first 200):", JSON.stringify((await evalJs("document.body.innerText") || "").slice(0, 200)));
console.log("body children:", await evalJs("[...document.body.children].map(e=>e.tagName+'.'+e.className).join(',')"));
console.log("page size:", await evalJs("innerWidth+'x'+innerHeight+' dpr='+devicePixelRatio"));
// does the compositor actually present frames?
const frames = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
console.log("CDP screenshot bytes:", Math.round(frames.data.length * 0.75));
await import("node:fs").then(m => m.writeFileSync)(process.argv[3] || "runtime/repro/cdp-panel-now.png", Buffer.from(frames.data, "base64"));
ws.close();
