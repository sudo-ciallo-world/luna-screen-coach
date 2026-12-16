import fs from "node:fs";
import path from "node:path";
import { BrowserWindow, desktopCapturer, screen } from "electron";

// Records the demo video on the synthetic Nimbus Cloud console (test/fixtures/cloud-dns.html).
// The coach runs for real: real screenshots, real model calls, real rings. Only the user
// is simulated: a script "follows the ring" by sending input events to the fixture page
// and reporting the same click to the follow controller, exactly like the acceptance run.
// The real mouse and keyboard are never touched. The visible cursor, captions and the
// timer are drawn by test/demo-recorder.html onto the recording only.

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const GOAL = "Add a DNS A record for example.test: name www, pointing to 203.0.113.10";

export async function recordDemo({ service, controller, fixture, main, root, crop }) {
  const outDir = path.join(root, "runtime", "acceptance");
  fs.mkdirSync(outDir, { recursive: true });
  const fake = process.argv.includes("--demo-fake");
  const budget = Number(process.argv.find(arg => arg.startsWith("--budget="))?.slice(9) || 25);
  const display = screen.getDisplayMatching(fixture.getBounds());
  const db = display.bounds;
  const js = code => fixture.webContents.executeJavaScript(code);
  const log = [];
  const t0 = Date.now();
  const mark = (event, extra = {}) => { log.push({ t: Date.now() - t0, event, ...extra }); };

  // ---- Cost cap: refused before the request is sent.
  let modelCalls = 0;
  const realStream = service.streamModel.bind(service);
  service.streamModel = async request => {
    modelCalls += 1;
    if (modelCalls > budget) throw new Error(`demo budget ${budget} exceeded`);
    mark("model-call", { n: modelCalls, trigger: request.config.follow?.trigger || request.source });
    if (!fake) return realStream(request);
    // --demo-fake: dry run of the whole pipeline with the page's own answers, no cost.
    const oracle = await js("__oracle()");
    const answer = oracle.done ? "Done: the record is saved." : oracle.rect ? `Click "${oracle.label}".`
      : "Waiting for the page to load";
    // The page measures against its own window; the model sees the whole display.
    const fbNow = fixture.getContentBounds();
    const toX = v => ((fbNow.x - db.x) + v / 1000 * fbNow.width) / db.width * 1000;
    const toY = v => ((fbNow.y - db.y) + v / 1000 * fbNow.height) / db.height * 1000;
    const targets = oracle.rect ? [{ displayId: String(request.frame.displayId), space: "screen",
      x: Math.round(toX(oracle.rect.x)), y: Math.round(toY(oracle.rect.y)),
      width: Math.round(oracle.rect.width * fbNow.width / db.width), height: Math.round(oracle.rect.height * fbNow.height / db.height),
      label: oracle.label }] : [];
    const missed = request.config.follow?.trigger === "click-miss" && !oracle.done ? "Off track: that was not Records. " : "";
    await wait(1500);
    request.onDelta(`<coach>${missed}${answer}</coach><targets>${JSON.stringify(targets)}</targets>`);
  };

  // ---- Recorder
  const recorder = new BrowserWindow({ show: false, skipTaskbar: true, focusable: false, width: 64, height: 64,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  await recorder.loadFile(path.join(root, "test", "demo-recorder.html"));
  const rec = code => recorder.webContents.executeJavaScript(code);
  const call = (name, ...args) => rec(`${name}(${args.map(arg => JSON.stringify(arg)).join(",")})`);
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
  const source = sources.find(item => item.display_id === String(display.id));
  if (!source) throw new Error(`no capture source for display ${display.id}`);

  const originalSetPhase = controller.setPhase.bind(controller);
  controller.setPhase = phase => {
    originalSetPhase(phase);
    mark("phase", { phase, ring: controller.targets[0]?.label || null });
    void call("__thinking", phase === "analyzing").catch(() => {});
  };
  const notes = [];
  const originalNote = controller.note;
  controller.note = text => { notes.push(text); mark("note", { text }); originalNote(text); };

  // The console's own left gutter was for the old acceptance layout; the coach sits on
  // the right in the video.
  await fixture.webContents.insertCSS(`body { grid-template-columns: 230px 1fr !important; }
    .coach-gutter { display: none !important; } .backdrop { padding-left: 0 !important; }`);
  await wait(300);
  // Bigger panel text so it stays readable at 1080p.
  main.webContents.setZoomFactor(1.12);
  const fbCal = fixture.getContentBounds();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const started = await call("__start", { sourceId: source.id, displaySize: { width: db.width, height: db.height },
    cropDip: crop, file: path.join(outDir, `demo-${stamp}.tmp`),
    // A spot of plain page background (#f4f6f9) near the bottom of the console.
    calibrate: { x: fbCal.x - db.x + fbCal.width - 60, y: fbCal.y - db.y + fbCal.height - 120, rgb: [244, 246, 249] } });
  const ext = started.mimeType.includes("mp4") ? "mp4" : "webm";
  mark("recording", started);

  let snapIndex = 0;
  const snap = name => call("__snap", path.join(outDir, `demo-${stamp}-${String(++snapIndex).padStart(2, "0")}-${name}.png`)).catch(() => {});
  const caption = text => { mark("caption", { text }); return call("__caption", text); };
  // Screen DIP -> display-relative DIP for the recorder.
  const cursorTo = async (point, ms = 750) => {
    await call("__cursorTo", point.x - db.x, point.y - db.y, ms);
    await wait(ms + 120);
  };

  async function mainPoint(selector) {
    const rect = await main.webContents.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const b = main.getContentBounds();
    const zoom = main.webContents.getZoomFactor();
    return { x: b.x + rect.x * zoom, y: b.y + rect.y * zoom, local: { x: Math.round(rect.x * zoom), y: Math.round(rect.y * zoom) } };
  }
  async function clickMain(selector) {
    const point = await mainPoint(selector);
    await cursorTo(point);
    await call("__click");
    main.webContents.sendInputEvent({ type: "mouseDown", x: point.local.x, y: point.local.y, button: "left", clickCount: 1 });
    main.webContents.sendInputEvent({ type: "mouseUp", x: point.local.x, y: point.local.y, button: "left", clickCount: 1 });
    await wait(250);
  }

  const fb = fixture.getContentBounds();
  async function fixturePoint(selector) {
    const rect = await js(`__rect(${JSON.stringify(selector)})`);
    if (!rect) throw new Error(`fixture has no ${selector}`);
    return { x: fb.x + rect.cx, y: fb.y + rect.cy };
  }
  async function clickFixture(point) {
    await cursorTo(point);
    await wait(250);
    await call("__click");
    const local = { x: Math.round(point.x - fb.x), y: Math.round(point.y - fb.y) };
    const at = Date.now();
    void controller.handleClick({ x: point.x, y: point.y, at, source: "hook" });
    fixture.webContents.sendInputEvent({ type: "mouseDown", x: local.x, y: local.y, button: "left", clickCount: 1 });
    fixture.webContents.sendInputEvent({ type: "mouseUp", x: local.x, y: local.y, button: "left", clickCount: 1 });
    return at;
  }
  function ringPoint(target) {
    const item = controller.displaysForHit().find(entry => String(entry.displayId) === String(target.displayId)) ||
      controller.displaysForHit()[0];
    const b = item.displayBounds;
    return { x: b.x + (target.x + target.width / 2) / 1000 * b.width,
      y: b.y + (target.y + target.height / 2) / 1000 * b.height };
  }
  async function waitFor(predicate, timeoutMs, what) {
    const begin = Date.now();
    while (Date.now() - begin < timeoutMs) {
      if (await predicate()) return Date.now() - begin;
      await wait(60);
    }
    throw new Error(`timed out: ${what} (phase ${controller.phase})`);
  }
  const ready = () => ["await-click", "done"].includes(controller.phase) &&
    (controller.targets.length > 0 || controller.phase === "done");

  let error = null;
  const steps = [];
  try {
    const modelLabel = (service.getModel(service.followConfig().model)?.label || service.followConfig().model).replace(/,\s*跟步备用/, "");
    await call("__badge", `Follow mode  ·  live model: ${modelLabel}  ·  clicks are scripted, the coach only reads the screen`);
    await caption("AI Screen Coach: a read-only coach that rings the next control on your screen");
    await call("__cursorTo", crop.w * 0.45, crop.h * 0.55, 1);
    await wait(3200);

    await caption("Follow mode: state the goal once; after each click the coach shows the next step");
    await clickMain('button[data-mode="follow"]');
    await waitFor(() => controller.enabled, 3000, "follow on");
    controller.displayId = display.id;
    await wait(1200);

    await clickMain("#message-input");
    for (const char of GOAL) {
      main.webContents.insertText(char);
      await wait(char === " " ? 45 : 28);
    }
    await wait(500);
    await snap("goal-typed");
    await caption("The coach takes a screenshot and asks the model for the first step");
    await clickMain("#send-button");

    let localMissDone = false;
    let modelMissDone = false;
    let firstRing = true;
    for (let guard = 0; guard < 24 && controller.phase !== "done"; guard++) {
      await waitFor(ready, 60000, "next ring");
      if (controller.phase === "done") break;
      const target = controller.targets[0];
      const oracle = await js("__oracle()");
      await wait(firstRing ? 2600 : 1400);
      if (firstRing) await caption("The red ring is drawn from the model's answer, live, not pre-recorded");
      // A caption about the previous step must not linger over the new ring.
      else await caption(`Next ring: "${target?.label || ""}"`);
      firstRing = false;
      await snap(`ring-${(target?.label || "none").replace(/[^A-Za-z0-9]+/g, "_")}`);

      if (oracle.label === "Records" && !localMissDone) {
        await caption("Mistake 1 (on purpose): a click on empty space. Checked locally, no model call");
        await wait(1800);
        const before = modelCalls;
        await clickFixture(await fixturePoint("main h1"));
        await waitFor(() => notes.length > 0, 6000, "local note");
        await wait(600);
        await snap("miss-local");
        steps.push({ kind: "miss-local", note: notes.at(-1), modelCallsAdded: modelCalls - before });
        await wait(4200);
        localMissDone = true;
        await caption("Mistake 2 (on purpose): the wrong tab. The page changes, so the model is asked");
        await wait(1800);
        const clickAt = await clickFixture(await fixturePoint('[data-tab="settings"]'));
        await wait(300);
        await waitFor(() => controller.phase !== "await-click" || controller.targets.length === 0, 8000, "miss analysis start");
        await waitFor(ready, 60000, "correction after wrong tab");
        steps.push({ kind: "miss-model", answer: controller.lastAnswer, ring: controller.targets[0]?.label,
          ms: Date.now() - clickAt });
        await caption("The coach says the click went off track and rings the right tab again");
        await wait(800);
        await snap("miss-model");
        await wait(5200);
        modelMissDone = true;
        continue;
      }

      const ring = ringPoint(target);
      const inside = oracle.rect && await js(`(() => { const n = document.querySelector(${JSON.stringify(oracle.selector)}); const r = n.getBoundingClientRect(); const x = ${ring.x - fb.x}, y = ${ring.y - fb.y}; const hit = document.elementFromPoint(x, y); return Boolean(hit && n.contains(hit)) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; })()`);
      let point = ring;
      if (oracle.rect && !inside) {
        // The ring is off the control: a person would click the control next to it.
        point = await fixturePoint(oracle.selector);
        await caption(`The ring is off target here; the user clicks the real "${oracle.label}" instead`);
        await wait(2400);
      } else if (!oracle.rect) {
        point = ring;
      } else {
        await caption(`Following the ring: "${target.label}"`);
      }
      const completedBefore = controller.completed.length;
      const callsBefore = modelCalls;
      const clickAt = await clickFixture(point);
      if (oracle.label === "Name" || oracle.label === "IPv4 address") {
        await wait(300);
        const value = oracle.label === "Name" ? "www" : "203.0.113.10";
        for (const char of value) {
          fixture.webContents.insertText(char);
          controller.handleTyping(Date.now());
          await wait(110);
        }
      }
      if (oracle.label === "DNS" || oracle.label === "Records") {
        await wait(900);
        if (["waiting-page", "settling", "analyzing"].includes(controller.phase)) {
          await caption("While the page is loading, the coach waits instead of guessing");
        }
      }
      if (oracle.label === "Save") await caption("Saving… the coach waits for the result, then confirms");
      // Next round once the model has answered this click: a finished step, or a
      // correction with a new ring (the loop then follows that ring).
      await waitFor(() => ready() && (controller.completed.length > completedBefore || controller.phase === "done" ||
        modelCalls > callsBefore),
        60000, `after ${target.label}`);
      steps.push({ kind: "step", clicked: target.label, expected: oracle.label, ringInside: Boolean(inside),
        clickToNextMs: Date.now() - clickAt, next: controller.phase === "done" ? "done" : controller.targets[0]?.label });
    }
    if (controller.phase === "done") {
      await caption("Done: the coach saw the new record and confirmed it");
      await wait(800);
      await snap("done");
      await wait(5000);
    }
    await caption("The coach never clicks or types itself. In this video the clicks are scripted");
    await call("__cursorShow", false);
    await wait(4500);
  } catch (caught) {
    error = caught;
    mark("error", { message: String(caught.message).slice(0, 400) });
    await caption("").catch(() => {});
    await wait(1500);
  }

  const stopped = await call("__stop");
  recorder.destroy();
  const file = path.join(outDir, `demo-${stamp}.${ext}`);
  fs.renameSync(path.join(outDir, `demo-${stamp}.tmp`), file);
  const page = await js("__state()");
  const summary = { result: error ? "FAIL" : "PASS", file, bytes: stopped.bytes, mimeType: stopped.mimeType,
    durationS: Math.round((Date.now() - t0) / 1000), modelCalls, done: controller.phase === "done", saved: page.saved,
    finalAnswer: controller.lastAnswer, steps, error: error ? String(error.message).slice(0, 400) : null };
  fs.writeFileSync(path.join(outDir, `demo-${stamp}.json`), JSON.stringify({ summary, log }, null, 2));
  console.log(JSON.stringify(summary));
  if (error) throw error;
}
