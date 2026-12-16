const layer = document.querySelector("#target-layer");

window.targetOverlay.onTarget((payload) => {
  // Windows can constrain a frameless window to the work area (excluding the
  // taskbar). Coordinates belong to the captured display, NOT innerHeight.
  const viewport = payload.viewport || { width: innerWidth, height: innerHeight, x: 0, y: 0 };
  const targets = (Array.isArray(payload.targets) ? payload.targets : [payload.target])
    .filter(Boolean);
  layer.replaceChildren();
  if (!targets.length) return;

  const placed = targets.map((target) => {
    const left = (target.x / 1000) * viewport.width + viewport.x;
    const top = (target.y / 1000) * viewport.height + viewport.y;
    const width = Math.max(1, (target.width / 1000) * viewport.width);
    const height = Math.max(1, (target.height / 1000) * viewport.height);

    // No padding and no minimum size: the ring marks the reported control rect
    // itself, so it cannot drift off-center for small controls.
    const ring = document.createElement("div");
    ring.className = "target-ring";
    ring.style.left = `${left}px`;
    ring.style.top = `${top}px`;
    ring.style.width = `${width}px`;
    ring.style.height = `${height}px`;
    layer.append(ring);

    const label = document.createElement("div");
    label.className = "target-label";
    label.textContent = target.label || "点这里";
    layer.append(label);
    return { label, left, top, width, height };
  });

  // Measure after insertion, then push labels apart so several rings on the same
  // row do not stack on one another.
  const taken = [];
  for (const item of placed) {
    const size = item.label.getBoundingClientRect();
    const labelWidth = size.width;
    const labelHeight = size.height;
    const preferredTop = item.top >= labelHeight + 8
      ? item.top - labelHeight - 8
      : item.top + item.height + 8;
    let x = Math.max(6, Math.min(innerWidth - labelWidth - 6, item.left));
    let y = preferredTop;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const clash = taken.find(other =>
        x < other.x + other.width + 6 && x + labelWidth + 6 > other.x &&
        y < other.y + other.height + 6 && y + labelHeight + 6 > other.y);
      if (!clash) break;
      y = clash.y + clash.height + 6;
      if (y + labelHeight > innerHeight - 6) {
        y = Math.max(6, item.top - labelHeight - 8 - (attempt + 1) * (labelHeight + 6));
      }
    }
    item.label.style.left = `${x}px`;
    item.label.style.top = `${y}px`;
    taken.push({ x, y, width: labelWidth, height: labelHeight });
  }
});