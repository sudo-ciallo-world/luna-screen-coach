import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Follow-mode acceptance on the synthetic Nimbus Cloud console (test/fixtures/cloud-dns.html).
// The click hook is replaced by synthetic input: every click is sent to the fixture page
// with webContents.sendInputEvent and reported to the controller at the same screen point
// a real hook would report. The real mouse and keyboard are never touched.
//
// Fake model (default): answers come from the page's own window.__oracle(), so a run is
// deterministic. With --acceptance-live-model the configured follow model is used and
// its rings are scored against the oracle rect (no deliberate mistakes, capped calls).

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const GOAL = "在 example.test 里添加一条 DNS A 记录：名称 www，指向 203.0.113.10";

function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function centerInside(oracle, ring, slack = 6) {
  const cx = oracle.x + oracle.width / 2;
  const cy = oracle.y + oracle.height / 2;
  return cx >= ring.x - slack && cx <= ring.x + ring.width + slack &&
    cy >= ring.y - slack && cy <= ring.y + ring.height + slack;
}

export async function verifyFollow({ service, controller, fixture, main, root, live = false, runs = 1 }) {
  const outDir = path.join(root, "runtime", "acceptance");
  fs.mkdirSync(outDir, { recursive: true });
  // Never mix synthetic runs into the user's history; fake runs also keep their
  // (meaningless) timings out of the real latency log.
  service.historyPath = path.join(outDir, "follow-history.json");
  if (!live) service.metricsPath = path.join(outDir, "follow-fake-metrics.jsonl");
  const budget = Number(process.argv.find(arg => arg.startsWith("--budget="))?.slice(9) || 40);
  if (process.argv.find(arg => arg.startsWith("--follow-effort="))) {
    service.config.followEffort = process.argv.find(arg => arg.startsWith("--follow-effort=")).slice(16);
  }
  if (process.argv.find(arg => arg.startsWith("--follow-image="))) {
    service.config.followImage = process.argv.find(arg => arg.startsWith("--follow-image=")).slice(15);
  }
  if (process.argv.find(arg => arg.startsWith("--follow-model="))) {
    service.config.followModel = process.argv.find(arg => arg.startsWith("--follow-model=")).slice(15);
    const provider = process.argv.find(arg => arg.startsWith("--follow-provider="))?.slice(18);
    if (provider && !service.getModel(service.config.followModel)) {
      // Measure a model the user's list does not have yet; in memory only, never saved.
      service.config.models = [...(service.config.models || []), { id: service.config.followModel,
        provider, upstreamModel: service.config.followModel, efforts: ["minimal", "low", "medium", "high"] }];
    }
  }

  const js = code => fixture.webContents.executeJavaScript(code);
  const bounds = fixture.getBounds();
  let modelCalls = 0;
  const calls = [];
  const realStream = service.streamModel.bind(service);
  service.streamModel = async request => {
    modelCalls += 1;
    if (live && modelCalls > budget) throw new Error(`真实调用超出本次预算 ${budget}`);
    const oracle = await js("__oracle()");
    const page = await js("__state()");
    const follow = request.config.follow || {};
    const call = { trigger: follow.trigger || request.source, step: follow.step,
      loadingAtCall: Boolean(page.loading || page.saving), oracleLabel: oracle.label };
    calls.push(call);
    if (live) return realStream(request);
    let answer = oracle.answer;
    if (follow.trigger === "click-miss" && !oracle.done) {
      answer = `这一下点到了别处，不是「${follow.click?.expected || ""}」。${answer}`;
    }
    const displayId = request.frame.displayId;
    const targets = oracle.rect ? [{ displayId: String(displayId), space: "screen",
      x: Math.round(oracle.rect.x), y: Math.round(oracle.rect.y),
      width: Math.round(oracle.rect.width), height: Math.round(oracle.rect.height), label: oracle.label }] : [];
    await wait(120);
    request.onDelta(`<coach>${answer}</coach><targets>${JSON.stringify(targets)}</targets>`);
  };

  // Where the local (non-model) time goes: preview captures for settle detection and
  // the full capture sent to the model.
  const captureTimes = { preview: [], full: [] };
  const originalPreview = controller.capturePreview;
  controller.capturePreview = async displayId => {
    const started = performance.now();
    try {
      const frame = await originalPreview(displayId);
      captureTimes.sources = captureTimes.sources || {};
      captureTimes.sources[frame?.sampler || "snapshot"] = (captureTimes.sources[frame?.sampler || "snapshot"] || 0) + 1;
      (captureTimes.media = captureTimes.media || []).push([frame?.displayId, frame?.mediaTime, frame?.sample?.reduce((t, v) => t + v, 0)]);
      return frame;
    } finally { captureTimes.preview.push(Math.round(performance.now() - started)); }
  };
  const originalCapture = service.captureScreen;
  service.captureScreen = async options => {
    const started = performance.now();
    try { return await originalCapture(options); } finally {
      if (!options?.preview) captureTimes.full.push(Math.round(performance.now() - started));
    }
  };
  const median = list => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null; };

  const notes = [];
  const controlLog = [];
  controller.log = entry => controlLog.push({ ...entry, at: Date.now() });
  const ringsShown = [];
  const originalNote = controller.note;
  controller.note = text => { notes.push(text); originalNote(text); };
  const originalShow = controller.showTargets;
  controller.showTargets = (targets, result) => {
    ringsShown.push({ label: targets[0]?.label, at: Date.now() });
    void js("__state()").then(page => {
      if (page.loading || page.saving) ringsShown.at(-1).duringLoading = true;
    });
    originalShow(targets, result);
  };

  const mainText = selector => main.webContents.executeJavaScript(
    `document.querySelector(${JSON.stringify(selector)})?.textContent || ""`);

  async function clickScreen(point, { realClickAt } = {}) {
    const local = { x: Math.round(point.x - bounds.x), y: Math.round(point.y - bounds.y) };
    const at = Date.now();
    // The hook reports the press first; the page reacts on release.
    const handled = controller.handleClick({ x: point.x, y: point.y, at, source: "hook" });
    fixture.webContents.sendInputEvent({ type: "mouseDown", x: local.x, y: local.y, button: "left", clickCount: 1 });
    fixture.webContents.sendInputEvent({ type: "mouseUp", x: local.x, y: local.y, button: "left", clickCount: 1 });
    void handled;
    return realClickAt ?? at;
  }

  async function elementPoint(selector) {
    const rect = await js(`__rect(${JSON.stringify(selector)})`);
    assert.ok(rect, `合成页上找不到 ${selector}`);
    return { x: bounds.x + rect.cx, y: bounds.y + rect.cy };
  }

  function ringPoint(target) {
    const display = controller.displaysForHit().find(item => String(item.displayId) === String(target.displayId)) ||
      controller.displaysForHit()[0];
    const b = display.displayBounds;
    return { x: b.x + (target.x + target.width / 2) / 1000 * b.width,
      y: b.y + (target.y + target.height / 2) / 1000 * b.height };
  }

  async function waitFor(predicate, timeoutMs, what) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await predicate()) return Date.now() - started;
      await wait(40);
    }
    const page = await js("__state()").catch(() => null);
    try {
      const now = await originalPreview(controller.baseline?.displayId);
      fs.writeFileSync(path.join(outDir, "follow-debug-samples.json"), JSON.stringify({ width: now.sampleWidth,
        baseline: controller.baseline?.sample, baselineAt: controller.baseline?.timestamp, now: now.sample, nowAt: now.timestamp }));
    } catch {}
    throw new Error(`等待超时：${what} ${JSON.stringify({ phase: controller.phase, targets: controller.targets.map(t => t.label),
      hitPending: controller.hitPending?.label, notes: notes.slice(-2), log: controlLog.slice(-10), page,
      media: captureTimes.media?.slice(-6), ring: controller.targets[0] && [controller.targets[0].x, controller.targets[0].y, controller.targets[0].width, controller.targets[0].height],
      rects: await js("['nav button[data-nav=dns]', '[data-tab=records]', 'main h1'].map(s => { const r = __rect(s); return r && [s, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })").catch(e => String(e)) })}`);
  }

  const readyForUser = () => ["await-click", "done"].includes(controller.phase);

  let lastSteps = [];
  let lastRingScores = [];
  async function oneRun(runIndex, { mistakes }) {
    await fixture.webContents.reload();
    await wait(900);
    const callStart = calls.length;
    const notesStart = notes.length;
    const steps = [];
    lastSteps = steps;
    service.setMode("follow");
    assert.equal(controller.enabled, true, "切到跟步后控制器应开启");
    await waitFor(async () => (await mainText("#mode-detail")).includes("说出或输入你的目标"), 3000, "跟步状态显示");

    // The goal is typed in the coach window; look at the fixture's display, not the cursor's.
    const { screen: electronScreen } = await import("electron");
    controller.displayId = electronScreen.getDisplayMatching(fixture.getBounds()).id;
    const goalStarted = Date.now();
    await service.ask(GOAL);
    await waitFor(readyForUser, 30000, "第一步红圈");
    steps.push({ step: 0, trigger: "goal", ring: controller.targets[0]?.label || null, ms: Date.now() - goalStarted });
    const ringScores = [];
    lastRingScores = ringScores;
    let localMissChecked = false;
    let modelMissChecked = false;

    for (let guard = 0; guard < 20 && controller.phase !== "done"; guard++) {
      const target = controller.targets[0];
      const oracle = await js("__oracle()");
      if (target && oracle.rect) {
        ringScores.push({ step: controller.completed.length + 1, label: target.label, expected: oracle.label,
          iou: Number(iou(target, oracle.rect).toFixed(3)), centerInside: centerInside(oracle.rect, target),
          ring: [target.x, target.y, target.width, target.height].map(Math.round),
          truth: [oracle.rect.x, oracle.rect.y, oracle.rect.width, oracle.rect.height].map(Math.round) });
      }
      const status = await mainText("#mode-detail");
      if (target) assert.match(status, /跟步 · 第\d+步 · 等你点/, `状态行应显示第几步和等点什么，实际：${status}`);

      if (mistakes && target?.label === "Records" && !localMissChecked) {
        // 1) A click on empty page area: nothing changes -> local one-liner, no model call.
        const before = modelCalls;
        await clickScreen(await elementPoint("main h1"));
        if (process.env.FOLLOW_DEBUG_SHOTS) {
          const { desktopCapturer } = await import("electron");
          for (const delay of [300, 1200, 4000]) {
            await wait(delay === 300 ? 300 : delay - 300);
            const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1440, height: 810 } });
            const src = sources.find(item => item.display_id === String(controller.baseline?.displayId));
            if (src) fs.writeFileSync(path.join(outDir, `follow-debug-${delay}.png`), src.thumbnail.toPNG());
          }
        }
        await waitFor(() => notes.length > notesStart, 4000, "误点提示");
        await waitFor(readyForUser, 4000, "误点后回到等待");
        assert.equal(modelCalls, before, "画面没变的误点不应调用模型");
        assert.match(notes.at(-1), /没点在红圈里.*Records/, "误点提示应指出该点哪里");
        assert.equal(controller.targets[0]?.label, "Records", "误点后红圈应保留");
        const uiNotes = await main.webContents.executeJavaScript(
          "[...document.querySelectorAll('.follow-note')].map(n => n.textContent).join('|')");
        assert.match(uiNotes, /本地判断，未调用模型/, "界面应显示本地判断的误点提示");
        steps.push({ step: "miss-local", trigger: "local-note", note: notes.at(-1), modelCallsAdded: 0 });
        localMissChecked = true;

        // 2) A click outside the ring that does change the page (wrong tab): the model
        //    is asked and must say this was not the ringed control.
        const clickAt = await clickScreen(await elementPoint('[data-tab="settings"]'));
        await wait(100);
        await waitFor(readyForUser, 30000, "点错标签后的提示");
        const last = calls.at(-1);
        assert.equal(last.trigger, "click-miss", "改变了页面的误点应交给模型判断");
        steps.push({ step: "miss-model", trigger: "click-miss", ring: controller.targets[0]?.label,
          answer: controller.lastAnswer, ms: Date.now() - clickAt });
        assert.match(controller.lastAnswer, /不是「Records」/, "模型应指出点错了");
        modelMissChecked = true;
        continue;
      }

      if (!target) {
        // Waiting for a page; the controller re-checks on its own.
        await waitFor(() => readyForUser() && (controller.targets.length || controller.phase === "done"), 30000, "页面加载后的下一步");
        continue;
      }

      // Models often name a field by its placeholder ("@ or subdomain"); the page knows the real field.
      const isInput = /Name|IPv4/.test(target.label) || /^(Name|IPv4 address)$/.test(oracle.label || "");
      const point = live && oracle.rect ? await elementPoint(oracle.selector) : ringPoint(target);
      const callsBefore = calls.length;
      const completedBefore = controller.completed.length;
      const clickAt = await clickScreen(point);
      if (isInput) {
        await wait(150);
        const value = target.label.includes("Name") || oracle.label === "Name" ? "www" : "203.0.113.10";
        const typed = await js(`__type(${JSON.stringify(value)})`);
        assert.equal(typed, true, `${target.label} 输入框应已获得焦点`);
        controller.handleTyping(Date.now());
      }
      await waitFor(() => calls.length > callsBefore, 30000, `点「${target.label}」后的分析`);
      const ms = await waitFor(() => readyForUser() && (controller.completed.length > completedBefore || controller.phase === "done") &&
        controller.phase !== "analyzing", 40000, `「${target.label}」之后的下一步`);
      steps.push({ step: completedBefore + 1, clicked: target.label, trigger: calls.at(-1).trigger,
        next: controller.phase === "done" ? "完成了" : controller.targets[0]?.label || null,
        clickToNextMs: Date.now() - clickAt, waitAfterAnalysisMs: ms });
    }

    const page = await js("__state()");
    const result = {
      run: runIndex, done: controller.phase === "done", finalAnswer: controller.lastAnswer,
      completed: [...controller.completed.map(item => item.label)], saved: page.saved,
      modelCalls: calls.length - callStart, notes: notes.slice(notesStart),
      calls: calls.slice(callStart), steps, ringScores,
      localMissChecked, modelMissChecked,
    };
    const status = await mainText("#mode-detail");
    if (result.done) assert.match(status, /完成了/, "完成后状态行应显示完成了");
    service.setMode("on-demand");
    return result;
  }

  const startedAt = new Date().toISOString();
  const results = [];
  const failures = [];
  for (let index = 0; index < runs; index++) {
    try {
      results.push(await oneRun(index + 1, { mistakes: !live }));
    } catch (error) {
      // Live calls cost money: keep what was measured even when a run gets stuck.
      if (!live) throw error;
      failures.push({ run: index + 1, error: String(error.message).slice(0, 4000), steps: lastSteps.slice(),
        ringScores: lastRingScores.slice() });
      controller.stop();
      service.setMode("on-demand");
      if (modelCalls >= budget) break;
    }
  }

  // Follow off: the controller ignores clicks, nothing is analysed, the status is the old one.
  service.setMode("on-demand");
  const offCallsBefore = modelCalls;
  await fixture.webContents.reload();
  await wait(700);
  await clickScreen(await elementPoint('nav button[data-nav="dns"]'));
  await wait(2500);
  const offCheck = {
    controllerEnabled: controller.enabled, phase: controller.phase,
    modelCallsAdded: modelCalls - offCallsBefore,
    modeDetail: await mainText("#mode-detail"),
  };
  assert.equal(offCheck.controllerEnabled, false);
  assert.equal(offCheck.modelCallsAdded, 0, "跟步关闭时点击不应触发任何分析");
  assert.equal(offCheck.modeDetail, "只在你发问时调用", "关闭跟步后状态行应与原来一致");

  const loadingRings = results.flatMap(item => item.calls).filter(call => call.loadingAtCall).length;
  const ringsDuringLoading = ringsShown.filter(item => item.duringLoading).length;
  const summary = {
    result: "PASS", live, runs: results.length,
    model: service.followConfig().model, effort: service.followConfig().effort,
    image: service.config.followImage || "full",
    perRun: results.map(item => ({ run: item.run, done: item.done, steps: item.completed.length,
      modelCalls: item.modelCalls, localNotes: item.notes.length })),
    callsWhileLoading: loadingRings, ringsDuringLoading,
    totalModelCalls: modelCalls, offCheck,
    captureMs: { previewMedian: median(captureTimes.preview), previewMax: Math.max(...captureTimes.preview),
      previewCount: captureTimes.preview.length, fullMedian: median(captureTimes.full), fullMax: Math.max(...captureTimes.full), previewSources: captureTimes.sources },
    clickToNextMs: [...results, ...failures].flatMap(item => item.steps.filter(step => step.clickToNextMs).map(step => step.clickToNextMs)),
    failures: failures.map(item => ({ run: item.run, error: item.error })),
  };
  const allScores = [...results, ...failures].flatMap(item => item.ringScores || []);
  const ious = allScores.map(item => item.iou);
  summary.accuracy = { rings: allScores.length, centerHit: allScores.filter(item => item.centerInside).length,
    medianIoU: median(ious), minIoU: ious.length ? Math.min(...ious) : null,
    missedRings: allScores.filter(item => !item.centerInside).map(item => `${item.label}（应为 ${item.expected}）`) };
  {
    const list = summary.clickToNextMs;
    summary.clickToNext = { n: list.length, median: median(list), max: list.length ? Math.max(...list) : null };
  }
  try {
    // Stage times of this run's requests, from the same metrics log the app writes.
    const rows = fs.readFileSync(service.metricsPath, "utf8").trim().split(/\r?\n/).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(row => row && row.source === "follow" && row.createdAt >= startedAt);
    const pick = fn => { const values = rows.map(fn).filter(value => Number.isFinite(value)); return { n: values.length, median: median(values), max: values.length ? Math.max(...values) : null }; };
    summary.stages = { requests: rows.length, captureMs: pick(row => row.captureMs),
      httpMs: pick(row => row.transports?.[0]?.httpMs), firstTextMs: pick(row => row.firstTextMs),
      totalMs: pick(row => row.totalMs), settleMs: pick(row => row.follow?.settleMs),
      clickToResultMs: pick(row => row.follow?.clickToResultMs),
      reasoningTokens: pick(row => row.usage?.reasoningTokens), imageCount: pick(row => row.imageCount) };
  } catch (error) {
    summary.stages = { error: error.message };
  }

  const file = path.join(outDir, `follow-${live ? "live" : "fake"}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ summary, results, failures }, null, 2));
  if (failures.length) {
    console.log(JSON.stringify({ ...summary, result: "FAIL", evidence: path.relative(root, file) }));
    throw new Error(`${failures.length} 次跟步没走完：${failures[0].error.slice(0, 200)}`);
  }
  for (const item of results) {
    assert.equal(item.done, true, `第 ${item.run} 次没有报完成`);
    assert.ok(item.completed.length >= 5, `第 ${item.run} 次只跟了 ${item.completed.length} 步`);
    assert.equal(item.saved, true, `第 ${item.run} 次合成页没有真的保存`);
    assert.match(item.finalAnswer, /^完成了/);
  }
  assert.equal(ringsDuringLoading, 0, "页面加载中不应出现红圈");
  if (!live) {
    for (const item of results) {
      assert.equal(item.localMissChecked && item.modelMissChecked, true, `第 ${item.run} 次没走完误点检查`);
    }
    // Deterministic with the fake model: same calls, same steps, same notes every run.
    const shape = item => JSON.stringify({ calls: item.calls.map(call => [call.trigger, call.oracleLabel]),
      completed: item.completed, notes: item.notes });
    for (const item of results.slice(1)) {
      assert.equal(shape(item), shape(results[0]), `第 ${item.run} 次与第 1 次结果不一致`);
    }
    summary.repeatable = results.length > 1;
  }

  fs.writeFileSync(file, JSON.stringify({ summary, results, failures }, null, 2));
  console.log(JSON.stringify({ ...summary, evidence: path.relative(root, file) }));
}
