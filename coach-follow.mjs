// Follow mode ("跟步"): the user states one goal, then the coach watches the user's
// own clicks (read-only: it never moves the pointer, clicks, types or takes focus)
// and, after each step settles, rings the next control.
//
// Everything outside the state machine is injected, so the same controller runs
// against the real desktop (uiohook clicks + desktopCapturer) and against a
// synthetic page with a fake model in the acceptance script:
//   capturePreview(displayId) -> { displayId, displayBounds, sample, sampleWidth }
//   analyze(request)          -> { status, answer, targets, frame }  (one model call)
//   showTargets / clearTargets / emit / note
//   cursorPoint()             -> { x, y } in screen DIP (fallback click source)
//   isOwnWindowPoint(point)   -> true for clicks on the coach panel itself

export const FOLLOW_DEFAULTS = {
  settleIntervalMs: 100,
  settleMinMs: 450,
  // The page counts as settled once nothing moved for this long.
  settleQuietMs: 450,
  settleMaxMs: 6000,
  // Mean absolute grey-level difference (0..1) on the 96px-wide preview sample.
  stableDiff: 0.0015,
  changeDiff: 0.0025,
  // ...or at least this many 96px-sample pixels changed by 20+ grey levels. One or two
  // pixels are taskbar icons, cursors and clocks, not the page reacting to a click.
  changePixels: 3,
  hitMarginPx: 14,
  typingIdleMs: 1100,
  watchIntervalMs: 400,
  noteCooldownMs: 1500,
  waitingRetryMs: 4000,
  // After a click outside the ring that changed nothing yet, keep looking this long:
  // a page that shows a skeleton first moves only after the settle window ended.
  missWatchMs: 4000,
  noiseDelayMs: 150,
  noiseSamples: 4,
};

const DONE_PATTERN = /^\s*(?:完成了|Done\b)/i;
// How the follow prompt asks the model to say "that click went off track".
const OFF_TRACK_PATTERN = /不是「|点到了别处|点错|偏离|点偏|^\s*Off track/i;

export function sampleDifference(left, right, width, ignoredRects = []) {
  if (!left || !right || left.length !== right.length || !left.length) return 1;
  const height = width ? left.length / width : 0;
  let sum = 0;
  let count = 0;
  for (let index = 0; index < left.length; index++) {
    if (width && ignoredRects.length) {
      const x = (index % width + 0.5) / width * 1000;
      const y = (Math.floor(index / width) + 0.5) / height * 1000;
      if (ignoredRects.some(rect => x >= rect.x && x <= rect.x + rect.width &&
        y >= rect.y && y <= rect.y + rect.height)) continue;
    }
    sum += Math.abs(left[index] - right[index]);
    count++;
  }
  return count ? sum / (count * 255) : 1;
}

export function sampleChange(left, right, width, ignoredRects = [], pixelLevel = 20, noisy = null) {
  if (!left || !right || left.length !== right.length || !left.length) return { mean: 1, pixels: Infinity };
  const height = width ? left.length / width : 0;
  let sum = 0;
  let count = 0;
  let pixels = 0;
  const where = [];
  for (let index = 0; index < left.length; index++) {
    if (noisy?.has(index)) continue;
    if (width && ignoredRects.length) {
      const x = (index % width + 0.5) / width * 1000;
      const y = (Math.floor(index / width) + 0.5) / height * 1000;
      if (ignoredRects.some(rect => x >= rect.x && x <= rect.x + rect.width &&
        y >= rect.y && y <= rect.y + rect.height)) continue;
    }
    const delta = Math.abs(left[index] - right[index]);
    sum += delta;
    if (delta >= pixelLevel) {
      pixels++;
      if (where.length < 6 && width) where.push([Math.round((index % width + 0.5) / width * 1000), Math.round((Math.floor(index / width) + 0.5) / height * 1000), delta]);
    }
    count++;
  }
  return count ? { mean: sum / (count * 255), pixels, where } : { mean: 1, pixels: Infinity, where };
}

export function displayForPoint(point, displays = []) {
  return displays.find(display => {
    const bounds = display.displayBounds || display.bounds;
    return bounds && point.x >= bounds.x && point.x < bounds.x + bounds.width &&
      point.y >= bounds.y && point.y < bounds.y + bounds.height;
  }) || null;
}

// Targets are normalized 0..1000 on their own display. The margin is in DIP so a
// click on the ring's edge still counts as "inside the ring".
export function hitTest(point, targets = [], displays = [], marginPx = FOLLOW_DEFAULTS.hitMarginPx) {
  for (const target of targets) {
    const display = displays.find(item => String(item.displayId) === String(target.displayId)) ||
      (displays.length === 1 ? displays[0] : null);
    const bounds = display?.displayBounds;
    if (!bounds) continue;
    const left = bounds.x + target.x / 1000 * bounds.width - marginPx;
    const top = bounds.y + target.y / 1000 * bounds.height - marginPx;
    const right = bounds.x + (target.x + target.width) / 1000 * bounds.width + marginPx;
    const bottom = bounds.y + (target.y + target.height) / 1000 * bounds.height + marginPx;
    if (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom) return target;
  }
  return null;
}

function ringIgnoreRects(targets = [], frame = null) {
  // The ring's glow pulses; leave a margin around it out of every comparison. The
  // coach panel itself (status line, new messages) is never "the page changed".
  return [
    // The ring carries a name badge above (or below) it, often wider than the ring.
    ...targets.map(target => {
      const width = Math.max(target.width + 40, 120);
      return { x: target.x + target.width / 2 - width / 2, y: target.y - 45, width, height: target.height + 90 };
    }),
    ...(frame?.occludedRects || []),
  ];
}

export class FollowController {
  constructor({
    analyze, capturePreview, showTargets, clearTargets, emit = () => {}, note = () => {},
    cursorPoint = () => null, isOwnWindowPoint = () => false, now = () => Date.now(),
    timing = {}, log = () => {},
  }) {
    Object.assign(this, { analyze, capturePreview, showTargets, clearTargets, emit, note,
      cursorPoint, isOwnWindowPoint, now, log });
    this.timing = { ...FOLLOW_DEFAULTS, ...timing };
    this.enabled = false;
    this.clickSourceLive = false;
    this.reset();
  }

  reset() {
    this.goal = "";
    this.phase = this.enabled ? "need-goal" : "off";
    this.completed = [];
    this.targets = [];
    this.targetFrame = null;
    this.displayId = null;
    this.lastAnswer = "";
    this.baseline = null;
    this.generation = (this.generation || 0) + 1;
    this.pendingClick = null;
    this.pendingUserText = "";
    this.typedAt = 0;
    this.failedCalls = 0;
    this.lastNoteAt = 0;
    this.modelCalls = 0;
    this.hitPending = null;
    this.settlingClick = null;
    // Sample pixels that change on their own (a clock, a live widget, a video) on
    // the guided screen; they never count as "the page changed".
    this.noisy = new Set();
    this.lastClickAt = 0;
    this.waitRetries = 0;
    this.phaseSince = this.now();
    this.stopWatch();
  }

  snapshot() {
    return {
      enabled: this.enabled, phase: this.phase, goal: this.goal,
      step: this.completed.length + 1, completed: this.completed.map(item => item.label),
      target: this.targets[0]?.label || "", clickSource: this.clickSourceLive ? "hook" : "cursor",
      modelCalls: this.modelCalls,
    };
  }

  setPhase(phase) {
    if (phase !== this.phase) this.phaseSince = this.now();
    this.phase = phase;
    this.emit(this.snapshot());
  }

  start({ clickSourceLive = false } = {}) {
    this.enabled = true;
    this.clickSourceLive = clickSourceLive;
    this.reset();
    this.setPhase("need-goal");
    if (!clickSourceLive) this.startWatch();
  }

  stop() {
    this.enabled = false;
    this.reset();
    this.phase = "off";
    this.emit(this.snapshot());
  }

  // A chat or voice message while following: the first one is the goal; later
  // ones are extra context for the very next analysis.
  async userMessage(text) {
    if (!this.enabled) return null;
    if (!this.goal || this.phase === "done") {
      const enabled = this.enabled;
      this.reset();
      this.enabled = enabled;
      this.goal = text.trim();
      return this.runAnalysis({ trigger: "goal", userText: this.goal });
    }
    this.pendingUserText = text.trim();
    if (this.phase === "analyzing" || this.phase === "settling") return null;
    return this.runAnalysis({ trigger: "message", userText: this.pendingUserText });
  }

  displaysForHit() {
    return this.targetFrame?.screens || (this.targetFrame ? [this.targetFrame] : []);
  }

  async handleClick(click) {
    if (!this.enabled || !this.goal || this.phase === "done" || this.phase === "need-goal") return;
    this.lastClickAt = click.at ?? this.now();
    if (this.isOwnWindowPoint(click)) return;
    const hit = hitTest(click, this.targets, this.displaysForHit(), this.timing.hitMarginPx);
    const display = displayForPoint(click, this.displaysForHit());
    const record = { ...click, hit, displayId: display?.displayId ?? null,
      expected: this.targets[0]?.label || "" };
    // A click on another display than the guided one is the user doing something
    // else (notes, chat); it is neither progress nor a mistake.
    if (!display) return;
    if (this.phase === "analyzing") {
      this.pendingClick = record;
      return;
    }
    // A quick second click while the first one is still settling (open a list, then
    // pick from it) keeps the first click's hit, so the step is not lost.
    if (this.phase === "settling" && this.settlingClick?.hit && !record.hit) record.hit = this.settlingClick.hit;
    return this.settleAfter(record);
  }

  handleTyping(at = this.now()) {
    if (!this.enabled || !this.goal) return;
    this.typedAt = at;
    if (!this.watchTimer) this.startWatch();
  }

  async waitForStable(displayId, baseline, ignored, since) {
    let previous = null;
    let quietSince = null;
    const started = this.now();
    const generation = this.generation;
    for (;;) {
      let frame;
      try {
        frame = await this.capturePreview(displayId);
      } catch (error) {
        // One failed look (the stream restarting, a display change) must not end the
        // step: try again within the same time limit.
        this.log({ event: "capture-error", message: String(error?.message || error).slice(0, 120) });
        if (generation !== this.generation || this.now() - started >= this.timing.settleMaxMs) return null;
        await new Promise(resolve => setTimeout(resolve, this.timing.settleIntervalMs));
        continue;
      }
      if (generation !== this.generation) return null;
      const sample = frame.sample;
      const at = this.now();
      if (previous) {
        const change = sampleChange(sample, previous.sample, frame.sampleWidth, ignored, 20, this.noisy);
        const still = change.mean < this.timing.stableDiff && change.pixels < this.timing.changePixels;
        if (!still) quietSince = at;
      } else {
        quietSince = at;
      }
      previous = frame;
      const elapsed = at - since;
      if (elapsed >= this.timing.settleMinMs && at - quietSince >= this.timing.settleQuietMs && previous) break;
      if (this.now() - started >= this.timing.settleMaxMs) {
        return { frame, settled: false, changed: this.changedFrom(baseline, frame, ignored) };
      }
      await new Promise(resolve => setTimeout(resolve, this.timing.settleIntervalMs));
    }
    return { frame: previous, settled: true, changed: this.changedFrom(baseline, previous, ignored) };
  }

  changedFrom(baseline, frame, ignored) {
    if (!baseline || String(baseline.displayId) !== String(frame.displayId)) return true;
    const change = sampleChange(baseline.sample, frame.sample, frame.sampleWidth, ignored, 20, this.noisy);
    this.lastChange = { mean: Number(change.mean.toFixed(5)), pixels: change.pixels, where: change.where };
    return change.mean >= this.timing.changeDiff || change.pixels >= this.timing.changePixels;
  }

  async settleAfter(click) {
    this.stopWatch();
    const generation = ++this.generation;
    this.settlingClick = click;
    this.setPhase("settling");
    const ignored = ringIgnoreRects(this.targets, this.baseline);
    const result = await this.waitForStable(click.displayId, this.baseline, ignored, click.at);
    if (generation !== this.generation || !this.enabled) return;
    if (!result) {
      // Could not look at the screen for the whole settle window: keep the ring and wait.
      this.setPhase(this.targets.length ? "await-click" : "waiting-page");
      this.startWatch();
      return;
    }
    this.settlingClick = null;
    const settleMs = this.now() - click.at;
    this.log({ event: "settled", hit: click.hit?.label || null, changed: result.changed, settleMs, change: this.lastChange });
    if (this.typedAt && this.typedAt >= click.at) {
      // Clicked a field and started typing: judge the step once the typing pauses
      // (one call for "click + type" instead of one per half-done step).
      if (click.hit) this.hitPending = { ...click.hit, clickAt: click.at };
      this.baseline = result.frame;
      this.setPhase("await-click");
      this.startWatch();
      return;
    }
    if (click.hit && result.changed) {
      this.hitPending = null;
      this.completed.push({ label: click.hit.label, answer: this.lastAnswer });
      this.clearTargets();
      this.targets = [];
      return this.runAnalysis({ trigger: "click-hit", click, settleMs });
    }
    if (click.during) {
      // Clicked while the model was thinking: only a page that moved needs a new look.
      if (result.changed) return this.runAnalysis({ trigger: "page-change", settleMs });
      this.setPhase(this.targets.length ? "await-click" : "waiting-page");
      this.startWatch();
      return;
    }
    if (click.hit) {
      // A click on an input often changes almost nothing; typing comes next, and the
      // step counts as done once the typed text settles.
      this.hitPending = { ...click.hit, clickAt: click.at };
      this.baseline = result.frame;
      this.setPhase("await-click");
      this.startWatch();
      return;
    }
    if (!result.changed) {
      if (this.targets[0]) this.noteOnce(`这一下没点在红圈里，请点「${this.targets[0].label}」。`);
      this.missWatchUntil = this.now() + this.timing.missWatchMs;
      this.setPhase(this.targets.length ? "await-click" : "waiting-page");
      this.startWatch();
      return;
    }
    return this.runAnalysis({ trigger: "click-miss", click, settleMs });
  }

  noteOnce(text) {
    const now = this.now();
    if (now - this.lastNoteAt < this.timing.noteCooldownMs) return;
    this.lastNoteAt = now;
    this.note(text);
  }

  // Analysis for anything that is not a click: typing, a slow page finishing, or
  // (without a click hook) a screen change attributed to the cursor position.
  startWatch() {
    this.stopWatch();
    if (!this.enabled || !this.goal) return;
    this.watchTimer = setInterval(() => { void this.watchTick(); }, this.timing.watchIntervalMs);
  }

  stopWatch() {
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.watchTimer = null;
    this.watchBusy = false;
  }

  async watchTick() {
    if (this.watchBusy || !["await-click", "waiting-page"].includes(this.phase)) return;
    const typed = this.typedAt && this.now() - this.typedAt >= this.timing.typingIdleMs;
    if (this.typedAt && !typed) return;
    if (typed) {
      // Keyboard activity is the signal here: typed text is far too small to show
      // up in a 96px-wide preview, so the page is not required to "change".
      this.watchBusy = true;
      const generation = this.generation;
      try {
        const at = this.typedAt;
        this.typedAt = 0;
        this.stopWatch();
        const settled = await this.waitForStable(this.baseline?.displayId ?? this.displayId, null,
          ringIgnoreRects(this.targets, this.baseline), this.now());
        if (generation !== this.generation || !this.enabled) return; // a new click owns the flow now
        if (!settled) {
          // Never go deaf after typing: keep the typing signal and look again.
          this.log({ event: "typing-retry" });
          this.typedAt = at;
          this.startWatch();
          return;
        }
        if (this.hitPending) {
          // Clicked the ringed input, then typed: that step is done now.
          this.completed.push({ label: this.hitPending.label, answer: this.lastAnswer });
          this.hitPending = null;
          if (this.targets.length) this.clearTargets();
          this.targets = [];
        }
        return this.runAnalysis({ trigger: "typing", settleMs: this.now() - at });
      } finally {
        this.watchBusy = false;
      }
    }
    // After a hit that changed nothing yet (a slow Save button), keep watching: the
    // page may still move. Otherwise a live hook makes polling pointless.
    if (this.clickSourceLive && this.phase === "await-click" && !this.hitPending &&
      !(this.now() < (this.missWatchUntil || 0))) return;
    if (!this.baseline) return;
    this.watchBusy = true;
    const generation = this.generation;
    try {
      const frame = await this.capturePreview(this.baseline.displayId);
      if (generation !== this.generation || !["await-click", "waiting-page"].includes(this.phase)) return;
      const ignored = ringIgnoreRects(this.targets, this.baseline);
      if (!this.changedFrom(this.baseline, frame, ignored)) {
        // The model said "loading" but the page is already still: look once more
        // instead of waiting forever (bounded, so a frozen page costs two calls).
        if (this.phase === "waiting-page" && this.waitRetries < 2 &&
          this.now() - this.phaseSince >= this.timing.waitingRetryMs) {
          this.waitRetries += 1;
          this.watchBusy = false;
          return this.runAnalysis({ trigger: "page-change", settleMs: null, retry: true });
        }
        return;
      }
      if (!this.clickSourceLive && this.phase === "await-click" && !this.hitPending) {
        // No click hook: attribute the change to wherever the cursor is now.
        const point = this.cursorPoint();
        if (point) {
          this.watchBusy = false;
          return this.handleClickInferred({ ...point, at: this.now(), source: "cursor" });
        }
      }
      const at = this.now();
      this.stopWatch();
      const settled = await this.waitForStable(frame.displayId, this.baseline, ignored, at);
      if (generation !== this.generation || !this.enabled) return;
      if (!settled) {
        this.startWatch();
        return;
      }
      if (!settled.changed) {
        this.startWatch();
        return;
      }
      if (this.hitPending) {
        const hit = this.hitPending;
        this.hitPending = null;
        this.completed.push({ label: hit.label, answer: this.lastAnswer });
        if (this.targets.length) this.clearTargets();
        this.targets = [];
        return this.runAnalysis({ trigger: "click-hit", click: { hit, at: hit.clickAt ?? at, displayId: frame.displayId },
          settleMs: this.now() - at });
      }
      return this.runAnalysis({ trigger: "page-change", settleMs: this.now() - at });
    } finally {
      this.watchBusy = false;
    }
  }

  // One extra preview right after the ring is up: whatever differs from the baseline
  // without any click is screen noise (clocks, widgets). Skipped if the user clicked.
  async learnNoise(generation) {
    const baseline = this.baseline;
    const started = this.now();
    if (!baseline) return;
    const found = new Set();
    let last = baseline;
    for (let round = 0; round < this.timing.noiseSamples; round++) {
      await new Promise(resolve => setTimeout(resolve, this.timing.noiseDelayMs));
      if (generation !== this.generation || this.lastClickAt >= started || this.typedAt) return;
      const frame = await this.capturePreview(baseline.displayId).catch(() => null);
      if (!frame || generation !== this.generation || this.lastClickAt >= started || this.typedAt ||
        this.phase !== "await-click" || frame.sample?.length !== baseline.sample?.length) return;
      for (let index = 0; index < frame.sample.length; index++) {
        if (Math.abs(frame.sample[index] - baseline.sample[index]) >= 20) found.add(index);
      }
      last = frame;
    }
    // A big difference is not noise but a page still moving (or the ring painting
    // late); take the newest picture as the baseline instead.
    if (found.size > baseline.sample.length * 0.02) {
      if (this.baseline === baseline) this.baseline = last;
      this.log({ event: "rebaseline", moved: found.size });
      return;
    }
    let added = 0;
    for (const index of found) {
      if (!this.noisy.has(index)) {
        this.noisy.add(index);
        added++;
      }
    }
    if (added) this.log({ event: "noise", added, total: this.noisy.size });
  }

  async handleClickInferred(click) {
    const hit = hitTest(click, this.targets, this.displaysForHit(), this.timing.hitMarginPx);
    const display = displayForPoint(click, this.displaysForHit());
    if (!display) return;
    return this.settleAfter({ ...click, hit, displayId: display.displayId, expected: this.targets[0]?.label || "" });
  }

  async runAnalysis({ trigger, click = null, userText = "", settleMs = null, retry = false }) {
    this.stopWatch();
    if (!retry) this.waitRetries = 0;
    const generation = ++this.generation;
    this.setPhase("analyzing");
    const displayId = click?.displayId ?? this.displayId ?? null;
    const context = {
      goal: this.goal,
      step: this.completed.length + 1,
      completed: this.completed.map(item => item.label),
      previousAnswer: this.lastAnswer,
      trigger,
      click: click ? {
        hit: Boolean(click.hit), label: click.hit?.label || null, expected: click.expected || null,
      } : null,
    };
    const extra = userText || this.pendingUserText;
    this.pendingUserText = "";
    this.modelCalls += 1;
    let result;
    try {
      result = await this.analyze({ follow: context, userText: extra, displayId,
        clickAt: click?.at ?? null, settleMs });
    } catch (error) {
      result = { status: "error", error };
    }
    if (generation !== this.generation || !this.enabled) return result;
    if (!result || result.status !== "completed") {
      this.note(result?.status === "busy" ? "教练正忙，稍后再点一次。" : "这一步分析没完成；再点一次红圈或说一句话重试。");
      this.setPhase(this.targets.length ? "await-click" : "waiting-page");
      // The old baseline predates the failed look: compared against it the screen would
      // "change" on every tick and a failing channel would be called once a second.
      this.failedCalls += 1;
      this.baseline = await this.capturePreview(displayId ?? this.displayId).catch(() => null) || this.baseline;
      if (generation !== this.generation || !this.enabled) return result;
      this.log({ event: "analysis-failed", status: result?.status || "error", streak: this.failedCalls });
      // Two failures in a row: stop retrying on our own; a click or a sentence restarts.
      if (this.failedCalls < 2) this.startWatch();
      return result;
    }
    this.failedCalls = 0;
    this.lastAnswer = result.answer || "";
    this.targetFrame = result.frame || this.targetFrame;
    this.displayId = result.frame?.displayId ?? displayId;
    if (trigger === "click-miss" && click?.expected && !OFF_TRACK_PATTERN.test(this.lastAnswer) &&
      (DONE_PATTERN.test(this.lastAnswer) || (result.targets?.[0]?.label || "") !== click.expected)) {
      // The ring was drawn a little off and the user clicked the real control: the
      // model saw no detour and moved on, so the ringed step is done.
      this.completed.push({ label: click.expected, answer: this.lastAnswer, offRing: true });
    }
    if (DONE_PATTERN.test(this.lastAnswer)) {
      this.targets = [];
      this.clearTargets();
      this.setPhase("done");
      return result;
    }
    if (result.targets?.length) {
      // Follow mode guides one action at a time: the first ring is the next step.
      this.targets = result.targets.slice(0, 1);
      this.showTargets(this.targets, result);
      this.baseline = await this.capturePreview(this.displayId).catch(() => null);
      if (generation !== this.generation) return result;
      this.setPhase("await-click");
      void this.learnNoise(generation);
    } else {
      // Loading, a transition or nothing certain to ring: never leave a ring from
      // the previous page on a new one; wait for the page to change.
      if (this.targets.length) this.clearTargets();
      this.targets = [];
      this.baseline = await this.capturePreview(this.displayId).catch(() => null);
      if (generation !== this.generation) return result;
      this.setPhase("waiting-page");
    }
    const pending = this.pendingClick;
    this.pendingClick = null;
    if (pending) {
      // The click landed while the model was thinking. Judge it only if the page
      // moved since this answer's screenshot; otherwise the new ring stands.
      return this.settleAfter({ ...pending, hit: null, during: true });
    }
    this.startWatch();
    return result;
  }
}
