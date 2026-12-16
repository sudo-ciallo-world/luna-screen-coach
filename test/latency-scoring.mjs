// The fixture's solid blue button is measured from pixels, not outer-window size.
export function syntheticButtonBounds(bitmap, width, height) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    const [blue, green, red] = bitmap.subarray(offset, offset + 3);
    if (blue > 150 && green >= 60 && green < 150 && red < 70) {
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
  }
  if (right < left) throw new Error("Synthetic blue button missing from fixture");
  return { displayId: "fixture-1", x: left / width * 1000, y: top / height * 1000,
    width: (right - left + 1) / width * 1000, height: (bottom - top + 1) / height * 1000 };
}

export function targetIoU(target, expected) {
  if (String(target.displayId) !== expected.displayId) return 0;
  const width = Math.max(0, Math.min(target.x + target.width, expected.x + expected.width) -
    Math.max(target.x, expected.x));
  const height = Math.max(0, Math.min(target.y + target.height, expected.y + expected.height) -
    Math.max(target.y, expected.y));
  const intersection = width * height;
  return intersection / (target.width * target.height + expected.width * expected.height - intersection);
}
