// Task-local runtime diagnostic. It only connects to the verified coach PID.
import fs from "node:fs";
import { WebSocket } from "ws";

const pid = Number(process.argv[2]);
const expression = fs.readFileSync(process.argv[3], "utf8");
let endpoints = [];
try { endpoints = await (await fetch("http://127.0.0.1:9229/json/list")).json(); } catch {}
if (!endpoints.length) {
  process._debugProcess(pid);
  for (let i = 0; i < 20 && !endpoints.length; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    try { endpoints = await (await fetch("http://127.0.0.1:9229/json/list")).json(); } catch {}
  }
}
if (endpoints.length !== 1) throw new Error("Coach inspector endpoint unavailable or ambiguous");
const ws = new WebSocket(endpoints[0].webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
let nextId = 0;
const pending = new Map();
ws.on("message", data => {
  const message = JSON.parse(String(data));
  const callback = pending.get(message.id);
  if (callback) { pending.delete(message.id); callback(message); }
});
async function evaluate(code) {
  const id = ++nextId;
  const response = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Runtime evaluation timed out")), 15000);
    pending.set(id, message => { clearTimeout(timer); resolve(message); });
  });
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate",
    params: { expression: code, awaitPromise: true, returnByValue: true } }));
  const message = await response;
  if (message.error || message.result?.exceptionDetails) {
    throw new Error(JSON.stringify(message.error || message.result.exceptionDetails));
  }
  return message.result.result.value;
}
try {
  const actualPid = await evaluate("process.pid");
  if (actualPid !== pid) throw new Error(`Inspector belongs to PID ${actualPid}, expected ${pid}`);
  console.log(JSON.stringify(await evaluate(expression)));
} finally {
  ws.close();
}
