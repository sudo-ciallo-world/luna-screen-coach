import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FollowController, hitTest, displayForPoint, sampleChange } from "../coach-follow.mjs";
import { AIScreenCoachService } from "../coach-service.mjs";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const WIDTH = 20;
const display = { displayId: 1, displayBounds: { x: 0, y: 0, width: 1000, height: 1000 } };

// A fake 20x20 screen: tests flip pixels to simulate the page reacting.
function fakeHost({ answers = [] } = {}) {
  const screen = { sample: new Array(WIDTH * WIDTH).fill(200) };
  const calls = [];
  const notes = [];
  const rings = [];
  let cleared = 0;
  const controller = new FollowController({
    analyze: async request => {
      calls.push(request);
      if (screen.failAnalyze) return { status: "error", error: new Error("upstream 429") };
      const next = answers.shift() || { answer: "完成了：都做好了", targets: [] };
      return { status: "completed", answer: next.answer, targets: next.targets || [], frame: { ...display, screens: [display] } };
    },
    capturePreview: async () => {
      screen.onCapture?.();
      return { ...display, sample: [...screen.sample], sampleWidth: WIDTH, occludedRects: [] };
    },
    showTargets: targets => rings.push(targets.map(target => target.label)),
    clearTargets: () => { cleared += 1; },
    note: text => notes.push(text),
    isOwnWindowPoint: point => point.x < 50,
    timing: { settleIntervalMs: 5, settleMinMs: 15, settleQuietMs: 25, settleMaxMs: 800, watchIntervalMs: 10,
      noiseDelayMs: 5, noiseSamples: 2, typingIdleMs: 40, noteCooldownMs: 0, waitingRetryMs: 60 },
  });
  return { controller, screen, calls, notes, rings, cleared: () => cleared };
}

const ring = (label, x = 400, y = 400) => ({ displayId: 1, space: "screen", x, y, width: 100, height: 100, label });

async function until(predicate, ms = 2000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (predicate()) return;
    await wait(5);
  }
  throw new Error("timed out");
}

test("hitTest counts the ring edge margin and maps targets to their own display", () => {
  const displays = [display, { displayId: 2, displayBounds: { x: 1000, y: 0, width: 2000, height: 1000 } }];
  const target = { displayId: 2, x: 100, y: 100, width: 100, height: 100, label: "Save" };
  assert.equal(hitTest({ x: 1250, y: 150 }, [target], displays)?.label, "Save");
  assert.equal(hitTest({ x: 1190, y: 150 }, [target], displays)?.label, "Save", "14px edge margin");
  assert.equal(hitTest({ x: 1170, y: 150 }, [target], displays), null);
  assert.equal(hitTest({ x: 250, y: 150 }, [target], displays), null, "same spot on the other display");
  assert.equal(displayForPoint({ x: 1500, y: 10 }, displays).displayId, 2);
  assert.equal(displayForPoint({ x: -5, y: 10 }, displays), null);
});

test("sampleChange skips ignored rectangles and known noisy pixels", () => {
  const left = new Array(100).fill(100);
  const right = [...left];
  right[0] = 180; // top-left pixel, inside the ignored rect
  right[55] = 180; // a known noisy pixel
  assert.equal(sampleChange(left, right, 10).pixels, 2);
  assert.equal(sampleChange(left, right, 10, [{ x: 0, y: 0, width: 100, height: 100 }]).pixels, 1);
  assert.equal(sampleChange(left, right, 10, [{ x: 0, y: 0, width: 100, height: 100 }], 20, new Set([55])).pixels, 0);
});

test("follow: goal, hit with page change, then done; ring hit never needs a second click", async () => {
  const host = fakeHost({ answers: [
    { answer: "点 DNS", targets: [ring("DNS")] },
    { answer: "完成了：DNS 已打开", targets: [] },
  ] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  assert.equal(controller.phase, "need-goal");
  await controller.userMessage("打开 DNS");
  assert.equal(controller.phase, "await-click");
  assert.deepEqual(host.rings, [["DNS"]]);
  assert.equal(host.calls[0].follow.trigger, "goal");
  const click = controller.handleClick({ x: 450, y: 450, at: Date.now() });
  await wait(5);
  for (let index = 0; index < 30; index++) host.screen.sample[index] = 20; // page reacts
  await click;
  await until(() => controller.phase === "done");
  assert.equal(host.calls[1].follow.trigger, "click-hit");
  assert.equal(host.calls[1].follow.click.label, "DNS");
  assert.deepEqual(controller.completed.map(item => item.label), ["DNS"]);
  assert.equal(controller.modelCalls, 2);
  controller.stop();
});

test("follow: a miss that changes nothing gets a local one-liner and no model call", async () => {
  const host = fakeHost({ answers: [{ answer: "点 Records", targets: [ring("Records")] }] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("加记录");
  await controller.handleClick({ x: 900, y: 900, at: Date.now() });
  assert.equal(host.calls.length, 1);
  assert.match(host.notes.at(-1), /没点在红圈里.*Records/);
  assert.equal(controller.targets[0].label, "Records", "ring stays");
  assert.equal(controller.phase, "await-click");
  controller.stop();
});

test("follow: a miss whose page moves only after the settle window still gets a new look", async () => {
  // A tab that shows a faint skeleton first: the settle window sees no change and
  // says "missed"; the real content arrives a moment later and must not be lost.
  const host = fakeHost({ answers: [
    { answer: "点 Records", targets: [ring("Records")] },
    { answer: "点 Add record", targets: [ring("Add record", 600, 200)] },
  ] });
  const { controller } = host;
  controller.timing.missWatchMs = 400;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("加记录");
  await controller.handleClick({ x: 900, y: 900, at: Date.now() });
  assert.match(host.notes.at(-1), /没点在红圈里/);
  assert.equal(host.calls.length, 1);
  await wait(60);
  for (let index = 90; index < 100; index++) host.screen.sample[index] = 20;
  await until(() => host.calls.length === 2 && controller.phase === "await-click");
  assert.equal(host.calls[1].follow.trigger, "page-change");
  assert.equal(controller.targets[0].label, "Add record");
  controller.stop();
});

test("follow: after the miss window a still page costs nothing and the ring stays", async () => {
  const host = fakeHost({ answers: [{ answer: "点 Records", targets: [ring("Records")] }] });
  const { controller } = host;
  controller.timing.missWatchMs = 80;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("加记录");
  await controller.handleClick({ x: 900, y: 900, at: Date.now() });
  await wait(200);
  for (let index = 90; index < 100; index++) host.screen.sample[index] = 20;
  await wait(200);
  assert.equal(host.calls.length, 1, "no polling once the window is over (the click hook is live)");
  assert.equal(controller.phase, "await-click");
  controller.stop();
});

test("follow: a miss that moves the page asks the model with the expected control", async () => {
  const host = fakeHost({ answers: [
    { answer: "点 Records", targets: [ring("Records")] },
    { answer: "这一下点到了别处，不是「Records」。点 Records", targets: [ring("Records")] },
  ] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("加记录");
  const click = controller.handleClick({ x: 900, y: 900, at: Date.now() });
  await wait(5);
  for (let index = 90; index < 100; index++) host.screen.sample[index] = 20;
  await click;
  await until(() => host.calls.length === 2 && controller.phase === "await-click");
  assert.equal(host.calls[1].follow.trigger, "click-miss");
  assert.equal(host.calls[1].follow.click.expected, "Records");
  assert.equal(controller.completed.length, 0);
  controller.stop();
});

test("follow: an off-ring click the model accepts as progress counts the ringed step", async () => {
  const host = fakeHost({ answers: [
    { answer: "点 A", targets: [ring("A")] },
    { answer: "类型已选好。在 Name 输入 www", targets: [ring("Name")] },
  ] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("加 A 记录");
  const click = controller.handleClick({ x: 900, y: 900, at: Date.now() }); // the ring was drawn off
  await wait(5);
  for (let index = 90; index < 100; index++) host.screen.sample[index] = 20;
  await click;
  await until(() => host.calls.length === 2 && controller.phase === "await-click");
  assert.equal(host.calls[1].follow.trigger, "click-miss");
  assert.deepEqual(controller.completed.map(item => item.label), ["A"]);
  assert.equal(controller.targets[0].label, "Name");
  controller.stop();
});

test("follow: clicks on the coach window, on other displays and after switching off are ignored", async () => {
  const host = fakeHost({ answers: [{ answer: "点 DNS", targets: [ring("DNS")] }] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("打开 DNS");
  await controller.handleClick({ x: 10, y: 10, at: Date.now() }); // own window
  await controller.handleClick({ x: 5000, y: 10, at: Date.now() }); // another display
  assert.equal(host.notes.length, 0);
  assert.equal(controller.phase, "await-click");
  controller.stop();
  assert.equal(controller.phase, "off");
  await controller.handleClick({ x: 450, y: 450, at: Date.now() });
  assert.equal(host.calls.length, 1);
});

test("follow: a flickering pixel learned as noise does not turn a miss into a page change", async () => {
  const host = fakeHost({ answers: [{ answer: "点 DNS", targets: [ring("DNS")] }] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  let flicker = true;
  // A 3-pixel "clock" far from the ring that differs between any two looks
  // (driven by captures, not timers, so the test cannot alias with them).
  host.screen.onCapture = () => {
    for (const index of [97, 98, 99]) host.screen.sample[index] = flicker ? 30 : 200;
    flicker = !flicker;
  };
  try {
    await controller.userMessage("打开 DNS");
    await until(() => controller.noisy.size >= 3);
    await controller.handleClick({ x: 900, y: 50, at: Date.now() });
    assert.equal(host.calls.length, 1, "noise must not trigger click-miss");
    assert.match(host.notes.at(-1), /没点在红圈里/);
  } finally {
    controller.stop();
  }
});

test("follow: clicking a ringed input then typing completes the step after typing pauses", async () => {
  const host = fakeHost({ answers: [
    { answer: "在 Name 输入 www", targets: [ring("Name")] },
    { answer: "完成了", targets: [] },
  ] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("填名字");
  const at = Date.now();
  const click = controller.handleClick({ x: 450, y: 450, at });
  controller.handleTyping(at + 1);
  await click;
  await until(() => controller.phase === "done");
  assert.equal(host.calls[1].follow.trigger, "typing");
  assert.deepEqual(controller.completed.map(item => item.label), ["Name"]);
  controller.stop();
});

test("follow: screen looks failing after typing never leave the step stuck", async () => {
  const host = fakeHost({ answers: [
    { answer: "在 Name 输入 www", targets: [ring("Name")] },
    { answer: "完成了", targets: [] },
  ] });
  const { controller } = host;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("填名字");
  const at = Date.now();
  const click = controller.handleClick({ x: 450, y: 450, at });
  controller.handleTyping(at + 1);
  await click;
  // Every look fails for longer than one settle window, then the stream is back.
  let failUntil = Date.now() + 1200;
  host.screen.onCapture = () => { if (Date.now() < failUntil) throw new Error("stream restarting"); };
  await until(() => controller.phase === "done", 4000);
  assert.equal(host.calls[1].follow.trigger, "typing");
  assert.deepEqual(controller.completed.map(item => item.label), ["Name"]);
  failUntil = 0;
  controller.stop();
});

test("follow: a failing channel is not retried every tick; two failures wait for the user", async () => {
  const host = fakeHost({ answers: [{ answer: "点 DNS", targets: [ring("DNS")] }, { answer: "完成了", targets: [] }] });
  const { controller, screen } = host;
  controller.start({ clickSourceLive: true });
  await controller.userMessage("打开 DNS");
  screen.failAnalyze = true;
  const click = controller.handleClick({ x: 450, y: 450, at: Date.now() });
  await wait(5);
  for (let index = 0; index < 30; index++) screen.sample[index] = 20;
  await click;
  await until(() => host.calls.length >= 2);
  await wait(300);
  const afterFirst = host.calls.length;
  assert.ok(afterFirst <= 3, `one failure may be looked at once more, not every tick (${afterFirst} calls)`);
  for (let index = 30; index < 60; index++) screen.sample[index] = 20; // the page keeps moving
  await wait(300);
  assert.ok(host.calls.length <= 3, `after two failures no automatic calls (${host.calls.length})`);
  assert.equal(controller.failedCalls, 2);
  screen.failAnalyze = false;
  await controller.userMessage("再试一次");
  await until(() => controller.phase === "done");
  assert.equal(controller.failedCalls, 0);
  controller.stop();
});

test("follow mode switches click sensing on and off and keeps the main model settings", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coach-follow-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const service = new AIScreenCoachService({
    root, config: { model: "gemini-3.8-flash-high", effort: "high", defaultMode: "on-demand", requestTimeoutMs: 1000 },
    captureScreen: async () => ({}), emit: () => {},
  });
  assert.throws(() => service.setMode("follow"), /跟步模式不可用/);
  const host = { started: 0, stopped: 0, start() { this.started += 1; }, stop() { this.stopped += 1; } };
  service.followHost = host;
  service.setMode("follow");
  service.setMode("follow");
  assert.equal(host.started, 1);
  service.setMode("on-demand");
  assert.equal(host.stopped, 1);
  assert.equal(service.config.model, "gemini-3.8-flash-high");
  assert.equal(service.config.effort, "high");
  assert.ok(!fs.existsSync(path.join(root, "coach.config.json")), "switching modes never rewrites the config");
});

test("follow prompt carries goal, finished steps, the click and the loading/done rules", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coach-follow-"));
  try {
    const service = new AIScreenCoachService({ root, config: { model: "m", effort: "high", defaultMode: "on-demand" },
      captureScreen: async () => ({}), emit: () => {} });
    const prompt = service.buildPrompt({ frame: { displayId: 1, imageUrl: "data:image/jpeg;base64,x" }, userText: "", source: "follow",
      config: { ...service.config, follow: { goal: "加 A 记录", completed: ["DNS", "Records"], trigger: "click-miss",
        click: { hit: false, expected: "Add record" } } }, history: [] });
    assert.match(prompt, /用户目标：加 A 记录/);
    assert.match(prompt, /1\.DNS；2\.Records/);
    assert.match(prompt, /期望点「Add record」/);
    assert.match(prompt, /等页面加载/);
    assert.match(prompt, /以「完成了」开头/);
    assert.match(prompt, /只圈1个/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function vertexService(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coach-hedge-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const service = new AIScreenCoachService({ root, captureScreen: async () => ({}), emit: () => {}, config: {
    model: "m", effort: "high", defaultMode: "on-demand",
    models: [{ id: "v", provider: "vertex", upstreamModel: "v", efforts: ["low"] }], ...extra,
  } });
  service.readVertex = async () => ({ name: "Vertex", token: "t", chatUrl: "http://vertex.invalid/chat" });
  return service;
}

function streamArgs(service, signal = new AbortController().signal) {
  return { frame: { displayId: 1, imageUrl: "data:image/jpeg;base64,x" }, userText: "", source: "follow", onDelta: () => {},
    config: { ...service.config, model: "v", effort: "low", follow: { goal: "g", completed: [], trigger: "goal" } },
    history: [], signal, metrics: { stage: "stream" } };
}

const sse = text => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n` +
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
{ status: 200, headers: { "Content-Type": "text/event-stream" } });

test("follow on Vertex: a stuck request is hedged with one identical request and the first answer wins", async t => {
  const service = vertexService(t, { followHedgeMs: 30 });
  const sent = [];
  let firstAborted = false;
  t.mock.method(globalThis, "fetch", (url, init) => {
    sent.push(init.body);
    if (sent.length === 1) {
      return new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => {
        firstAborted = true;
        reject(new DOMException("aborted", "AbortError"));
      }));
    }
    return Promise.resolve(sse("<coach>点 DNS</coach>"));
  });
  const args = streamArgs(service);
  const output = await service.streamGemini(args);
  assert.match(output, /点 DNS/);
  assert.equal(sent.length, 2);
  assert.equal(sent[0], sent[1], "the hedge is the same request, same model and effort");
  assert.ok(firstAborted, "the stuck request is cancelled");
  assert.equal(args.metrics.transports[0].hedgeWon, true);
});

test("follow on Vertex: an upstream error is final and never hedged; chat mode is never hedged", async t => {
  const service = vertexService(t, { followHedgeMs: 30 });
  let count = 0;
  t.mock.method(globalThis, "fetch", () => {
    count += 1;
    return Promise.resolve(new Response("{}", { status: 429 }));
  });
  await assert.rejects(service.streamGemini(streamArgs(service)), /Vertex HTTP 429/);
  await wait(80);
  assert.equal(count, 1);
  globalThis.fetch.mock.mockImplementation(() => {
    count += 1;
    return new Promise(resolve => setTimeout(() => resolve(sse("<coach>好</coach>")), 90));
  });
  const chat = streamArgs(service);
  delete chat.config.follow;
  chat.source = "chat";
  chat.frame = { ...chat.frame, text: "" };
  assert.match(await service.streamGemini(chat), /好/);
  assert.equal(count, 2, "no second request outside follow mode");
});
