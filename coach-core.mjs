export const DEFAULT_MODEL_OPTIONS = {
  "gpt-5.6-luna": {
    id: "gpt-5.6-luna",
    label: "Luna Max (Sub2API)",
    provider: "sub2api",
    upstreamModel: "gpt-5.6-luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    defaultEffort: "max",
  },
  "gemini-3.8-flash-high": {
    id: "gemini-3.8-flash-high",
    label: "Gemini 3.8 Flash High (CPA)",
    provider: "cpa",
    upstreamModel: "gemini-3.8-flash-high",
    efforts: ["minimal", "low", "medium", "high"],
    defaultEffort: "high",
  },
  "deepseek-v4.1-flash": {
    id: "deepseek-v4.1-flash",
    label: "DeepSeek Flash (Sub2API)",
    provider: "sub2api",
    upstreamModel: "deepseek-v4.1-flash",
    efforts: ["none", "low", "medium", "high"],
    defaultEffort: "high",
  },
  "gpt-6-astra": {
    id: "gpt-6-astra",
    label: "GPT-6 Astra (Sub2API)",
    provider: "sub2api",
    upstreamModel: "gpt-6-astra",
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "low",
  },
};

export const MODEL_OPTIONS = { ...DEFAULT_MODEL_OPTIONS };

export function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason || new DOMException("Cancelled", "AbortError"));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export function boundedHistory(history, budget = 4000) {
  return history.slice(-8).map(message =>
    `${message.role === "user" ? "用户" : "教练"}：${String(message.text).slice(0, 1000)}`,
  ).join("\n").slice(-budget);
}

export function cropAroundCursor(size, bounds, cursor, edge = 960) {
  const width = Math.min(edge, size.width);
  const height = Math.min(edge, size.height);
  const centerX = (cursor.x - bounds.x) / bounds.width * size.width;
  const centerY = (cursor.y - bounds.y) / bounds.height * size.height;
  return {
    x: Math.max(0, Math.min(size.width - width, Math.round(centerX - width / 2))),
    y: Math.max(0, Math.min(size.height - height, Math.round(centerY - height / 2))),
    width, height,
  };
}

export function screenRectToPixels(rect, display, size) {
  const x = Math.max(0, Math.floor((rect.x - display.x) / display.width * size.width));
  const y = Math.max(0, Math.floor((rect.y - display.y) / display.height * size.height));
  const right = Math.min(size.width, Math.ceil((rect.x + rect.width - display.x) / display.width * size.width));
  const bottom = Math.min(size.height, Math.ceil((rect.y + rect.height - display.y) / display.height * size.height));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

export function maskBitmapRects(bitmap, size, rects) {
  const result = Buffer.from(bitmap);
  for (const rect of rects) {
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const offset = (y * size.width + x) * 4;
        result[offset] = result[offset + 1] = result[offset + 2] = 224;
        result[offset + 3] = 255;
      }
    }
  }
  return result;
}

export function frameForTarget(frame, target) {
  if (target?.displayId == null) return frame.screens?.length > 1 ? null : frame;
  return (frame.screens || [frame]).find(item => String(item.displayId) === String(target.displayId)) || null;
}

export const MAX_TARGETS = 8;

export function frameImages(frame) {
  const images = [];
  for (const item of frame.screens || [frame]) {
    if (item.imageUrl) {
      images.push({
        url: item.imageUrl, displayId: item.displayId, space: "screen", frame: item,
        size: item.overviewSize || null,
      });
    }
    if (item.detailImageUrl) {
      images.push({
        url: item.detailImageUrl, displayId: item.displayId, space: "detail", frame: item,
        size: item.detailSize || item.detailRect || null,
      });
    }
  }
  return images;
}

export function frameImageInstructions(frame) {
  const images = frameImages(frame);
  return [
    "图片清单（每张图的坐标独立，不是拼成一张大图）：",
    ...images.map((item, index) => {
      // The encoded picture is often smaller (overview) or a crop (detail), so
      // report its real pixel size instead of implying it equals the screen.
      const shape = item.size ? `${item.size.width}×${item.size.height}` : "未报告";
      const where = `displayId=${JSON.stringify(String(item.displayId ?? ""))}`;
      return item.space === "detail"
        ? `图${index + 1}：${where}，该屏局部清晰图，space="detail"，图片像素=${shape}，即屏幕物理像素 ${JSON.stringify(item.frame.pixelSize)} 中矩形 ${JSON.stringify(item.frame.detailRect)} 的裁切`
        : `图${index + 1}：${where}，该屏整屏概览，space="screen"，图片像素=${shape}（概览按最长边缩到不超过1440，与屏幕像素不成比例时以归一化坐标为准），对应屏幕物理像素=${JSON.stringify(item.frame.pixelSize)}`;
    }),
    "坐标一律归一化到0–1000，与该图的实际像素大小无关；图片像素与屏幕像素只用于判断控件真实尺寸。",
    ...(frame.screens || [frame]).filter(item => item.occludedRects?.length).map(item =>
      `显示器 ${item.displayId} 上，教练恢复后会占用这些整屏0–1000区域：${JSON.stringify(item.occludedRects)}。若目标在其中，先提醒用户把教练窗移开再点底层控件，不能让用户点教练自身。`),
    frame.screens?.length > 1
      ? '圈选必须包含清单中的displayId字符串和space；x/y/width/height相对于所选那一张图归一化到0–1000。禁止使用整个多屏桌面的坐标。'
      : '圈选space="screen"时相对整屏；space="detail"时相对局部图，均归一化到0–1000。',
  ].join("\n");
}

export function normalizeTarget(target, frame = {}) {
  if (target === null) return null;
  if (!target || !["x", "y", "width", "height"].every(key =>
    typeof target[key] === "number" && Number.isFinite(target[key]))) return null;
  const selected = frameForTarget(frame, target);
  if (!selected) return null;
  frame = selected;
  let { x, y, width, height } = target;
  if (x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x + width > 1000 || y + height > 1000) return null;
  if (target.space === "detail") {
    const { detailRect: crop, pixelSize: size } = frame;
    if (!crop || !size) return null;
    x = (crop.x + x / 1000 * crop.width) / size.width * 1000;
    y = (crop.y + y / 1000 * crop.height) / size.height * 1000;
    width = width / 1000 * crop.width / size.width * 1000;
    height = height / 1000 * crop.height / size.height * 1000;
  } else if (target.space && target.space !== "screen") return null;
  const label = String(target.label || "点这里").slice(0, 40);
  // This is semantic invalidity, not the disabled "screen changed" suppression.
  if (/(?:关闭|最小化|隐藏|收起).{0,8}(?:教练|coach)|(?:教练|coach).{0,8}(?:关闭|最小化|隐藏|收起)/i.test(label)) return null;
  if (frame.pixelSize && (frame.excludedRects || []).some(rect => {
    const centerX = (x + width / 2) / 1000 * frame.pixelSize.width;
    const centerY = (y + height / 2) / 1000 * frame.pixelSize.height;
    return centerX >= rect.x && centerX <= rect.x + rect.width &&
      centerY >= rect.y && centerY <= rect.y + rect.height;
  })) return null;
  return { x, y, width, height, label,
    ...(target.displayId != null ? { displayId: frame.displayId } : {}),
  };
}

/**
 * Normalizes one model-supplied target array. Each entry is validated on its own so
 * one bad box cannot discard the others, and multi-display captures still require
 * a displayId (frameForTarget refuses an unspecified display then).
 */
export function normalizeTargets(raw, frame = {}) {
  if (raw == null) return { targets: [], invalid: 0 };
  const list = Array.isArray(raw) ? raw : [raw];
  const targets = [];
  let invalid = Math.max(0, list.length - MAX_TARGETS);
  for (const item of list.slice(0, MAX_TARGETS)) {
    if (item === null || item === undefined) continue;
    const normalized = normalizeTarget(item, frame);
    if (normalized) targets.push(normalized);
    else invalid += 1;
  }
  return { targets, invalid };
}

export function targetFrameUnchanged(before, after, threshold = 0.012, target, ignoredRects = []) {
  if (!before || !after || before.displayId !== after.displayId) return false;
  if (JSON.stringify(before.displayBounds) !== JSON.stringify(after.displayBounds)) return false;
  if (!before.sample?.length || before.sample.length !== after.sample?.length) return false;
  const width = before.sampleWidth;
  ignoredRects = [...ignoredRects, ...(before.occludedRects || []), ...(after.occludedRects || [])];
  const sampleHeight = width ? before.sample.length / width : 0;
  const ignored = index => width && ignoredRects.some(rect => {
    const x = (index % width + 0.5) / width * 1000;
    const y = (Math.floor(index / width) + 0.5) / sampleHeight * 1000;
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  });
  let sum = 0, samples = 0;
  for (let index = 0; index < before.sample.length; index++) {
    if (ignored(index)) continue;
    sum += Math.abs(before.sample[index] - after.sample[index]);
    samples++;
  }
  if (!samples) return false;
  const difference = sum / (samples * 255);
  if (difference >= threshold) return false;
  // A small scrolling dialog can change the target area while the whole-screen
  // mean stays almost unchanged. Check that neighborhood as well.
  if (target && width && width === after.sampleWidth && before.sample.length % width === 0) {
    const height = before.sample.length / width;
    const margin = ignoredRects.length ? 10 : 2;
    const left = Math.max(0, Math.floor(target.x / 1000 * width) - margin);
    const top = Math.max(0, Math.floor(target.y / 1000 * height) - margin);
    const right = Math.min(width, Math.ceil((target.x + target.width) / 1000 * width) + margin);
    const bottom = Math.min(height, Math.ceil((target.y + target.height) / 1000 * height) + margin);
    let delta = 0, count = 0;
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const index = y * width + x;
      if (ignored(index)) continue;
      delta += Math.abs(before.sample[index] - after.sample[index]);
      count++;
    }
    if (count && delta / (count * 255) >= threshold) return false;
  }
  return true;
}

export class CoachOutputParser {
  constructor(onAnswerDelta) {
    this.onAnswerDelta = onAnswerDelta;
    this.stage = "prefix";
    this.buffer = "";
    this.answer = "";
  }
  emitAnswer(text) {
    if (!text) return;
    this.answer += text;
    this.onAnswerDelta(text);
  }
  push(delta) {
    this.buffer += delta;
    if (this.stage === "prefix") {
      const start = this.buffer.indexOf("<coach>");
      if (start < 0) return;
      this.buffer = this.buffer.slice(start + 7);
      this.stage = "answer";
    }
    if (this.stage !== "answer") return;
    const end = this.buffer.indexOf("</coach>");
    if (end >= 0) {
      this.emitAnswer(this.buffer.slice(0, end));
      this.buffer = this.buffer.slice(end + 8);
      this.stage = "target";
    } else {
      // Never display protocol tags, even when a truncated stream skips </coach>.
      const tag = this.buffer.indexOf("<");
      const count = tag < 0 ? this.buffer.length : tag;
      this.emitAnswer(this.buffer.slice(0, count));
      this.buffer = this.buffer.slice(count);
    }
  }
  finish(frame) {
    if (!this.answer.trim()) throw new Error("模型没有返回有效建议");
    const text = this.buffer;
    const declared = text.match(/<targets>\s*([\s\S]*?)\s*<\/targets>/) ||
      text.match(/<target>\s*([\s\S]*?)\s*<\/target>/);
    let raw;
    try {
      if (!declared) throw new Error("missing target");
      raw = JSON.parse(declared[1]);
    } catch {
      return { answer: this.answer.trim(), targets: [], warning: "建议已保留；圈选缺失或无效，未显示圈选" };
    }
    const { targets, invalid } = normalizeTargets(raw, frame);
    if (!invalid) return { answer: this.answer.trim(), targets, warning: null };
    return {
      answer: this.answer.trim(), targets,
      warning: targets.length
        ? `建议已保留；${invalid} 个圈选无效已跳过`
        : "建议已保留；圈选缺失或无效，未显示圈选",
    };
  }
}

// Parses an SSE body into JSON events. `isTerminal` marks the event after which
// the protocol sends nothing further: that event is yielded to the caller first,
// then the body is cancelled instead of waiting for EOF, because an upstream may
// hold the connection open after its final event. The `[DONE]` sentinel ends the
// stream on its own and is never yielded.
export async function* readSSE(body, isTerminal) {
  const decoder = new TextDecoder();
  const iterator = body[Symbol.asyncIterator]();
  let buffer = "";
  let data = [];
  function line(value) {
    if (value.endsWith("\r")) value = value.slice(0, -1);
    if (!value) {
      const event = data.join("\n");
      data = [];
      return event;
    }
    if (value.startsWith("data:")) data.push(value.slice(5).replace(/^ /, ""));
    return null;
  }
  try {
    for (;;) {
      const { done, value } = await iterator.next();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const event = line(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (!event) continue;
        if (event === "[DONE]") return;
        const parsed = JSON.parse(event);
        yield parsed;
        if (isTerminal?.(parsed)) return;
      }
    }
    buffer += decoder.decode();
    if (buffer) line(buffer);
    const event = line("");
    if (event && event !== "[DONE]") yield JSON.parse(event);
  } finally {
    try {
      await iterator.return?.();
    } catch {
      // The reader already closed or errored; nothing left to release.
    }
  }
}
