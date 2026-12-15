/*
  What a round changed, as pictures.

  The review asks "Looks right?" about a page whose old version is gone by the
  time the question appears. This is the other half: where the page stood when
  the round was sent, so it can be photographed from the same spot again, and
  which parts of the two photographs differ.
*/

/** Where the page is: the app's own area, its scroll, and any scrolled panes inside it. */
export function readPlace(page) {
  return page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const inset = (name) => parseFloat(css.getPropertyValue(name)) || 0;
    const left = inset('--ayna-inset-left');
    const top = inset('--ayna-inset-top');
    // An app shell scrolls a pane and leaves the window where it is, so the
    // window's own scroll would say "same place" about two different screens.
    const panes = [];
    for (const el of document.body?.querySelectorAll('*') ?? []) {
      if (!el.scrollTop && !el.scrollLeft) continue;
      const path = [];
      for (let n = el; n !== document.body; n = n.parentElement) path.unshift([...n.parentElement.children].indexOf(n));
      panes.push({ path, top: el.scrollTop, left: el.scrollLeft });
    }
    return {
      left, top,
      width: innerWidth - left,
      height: innerHeight - top - inset('--ayna-inset-bottom'),
      x: scrollX, y: scrollY,
      panes,
    };
  });
}

/** Stand the page where `place` says, and give it a moment to draw if it had to move. */
export function goToPlace(page, place) {
  return page.evaluate(async ({ x, y, panes }) => {
    let moved = Math.abs(scrollX - x) > 1 || Math.abs(scrollY - y) > 1;
    scrollTo({ left: x, top: y, behavior: 'instant' });
    const to = new Map(panes.map((p) => [p.path.reduce((n, i) => n?.children[i], document.body), p]));
    // Every pane, not just the listed ones: a pane that was at its top is not listed.
    for (const el of document.body?.querySelectorAll('*') ?? []) {
      const { top, left } = to.get(el) ?? { top: 0, left: 0 };
      if (Math.abs(el.scrollTop - top) <= 1 && Math.abs(el.scrollLeft - left) <= 1) continue;
      moved = true;
      el.scrollTo({ left, top, behavior: 'instant' });
    }
    if (moved) await new Promise((r) => setTimeout(r, 250));
  }, place);
}

/** Whether two photographs were taken from the same spot, so one can stand in for the other. */
export function samePlace(a, b) {
  return (
    Math.abs(a.width - b.width) <= 1 && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 &&
    JSON.stringify(a.panes) === JSON.stringify(b.panes)
  );
}

// Antialiasing and a gradient that slid a few pixels stay under this; a colour
// somebody would notice does not.
const TOLERANCE = 24;
const BLOCK = 8;

/*
  The regions that differ, in CSS pixels, and how far the rest moved.

  Adding 24px above a section shifts everything under it, and compared pixel for
  pixel the whole page below "changed" — one outline around everything, which
  says nothing. So when blocks differ, the distance the page slid is worked out
  first, and a block found intact that far away counts as moved, not changed.

  Takes two decodePng results of the same width; compares down to the shorter.
*/
export function diffShots(before, after, scale = 1) {
  if (before.width !== after.width) return null;
  const { width } = before;
  const height = Math.min(before.height, after.height);
  const size = Math.max(4, Math.round(BLOCK * scale));
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);

  const blockDiffers = (bx, by, dy) => {
    const x1 = Math.min(width, (bx + 1) * size);
    const y1 = Math.min(height, (by + 1) * size);
    let differing = 0;
    for (let y = by * size; y < y1; y++) {
      const from = y - dy;
      if (from < 0 || from >= before.height) return true;
      let a = (y * width + bx * size) * after.bpp;
      let b = (from * width + bx * size) * before.bpp;
      for (let x = bx * size; x < x1; x++, a += after.bpp, b += before.bpp) {
        if (
          Math.abs(after.data[a] - before.data[b]) > TOLERANCE ||
          Math.abs(after.data[a + 1] - before.data[b + 1]) > TOLERANCE ||
          Math.abs(after.data[a + 2] - before.data[b + 2]) > TOLERANCE
        ) {
          differing += 1;
          if (differing >= 2) return true;
        }
      }
    }
    return false;
  };

  let changed = [];
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) if (blockDiffers(bx, by, 0)) changed.push([bx, by]);
  }
  if (!changed.length) return { regions: [], moved: 0, most: false };

  let moved = 0;
  const dy = slide(before, after, height, changed[0][1] * size);
  if (dy) {
    const left = changed.filter(([bx, by]) => blockDiffers(bx, by, dy));
    // Believed only when it explains most of what differs.
    if (left.length < changed.length / 2) {
      changed = left;
      moved = Math.round(dy / scale);
    }
  }

  const regions = group(changed, cols, rows).map((g) => {
    const x = g.x0 * size;
    const y = g.y0 * size;
    return {
      x: x / scale,
      y: y / scale,
      width: (Math.min(width, (g.x1 + 1) * size) - x) / scale,
      height: (Math.min(height, (g.y1 + 1) * size) - y) / scale,
    };
  });
  // Outlining nearly everything, or dozens of things, points at nothing.
  const area = regions.reduce((n, r) => n + r.width * r.height, 0) * scale * scale;
  const most = area > width * height * 0.7 || regions.length > 24;
  return { regions: most ? [] : regions, moved, most };
}

/** How far down (or up) the page slid below `top`, in image pixels; 0 when it did not. */
function slide(before, after, height, top) {
  const BINS = 24;
  const profile = (img) => {
    const out = new Float32Array(height * BINS);
    const per = img.width / BINS;
    for (let y = 0; y < height; y++) {
      for (let bin = 0; bin < BINS; bin++) {
        const x1 = Math.floor((bin + 1) * per);
        let sum = 0;
        let n = 0;
        for (let x = Math.floor(bin * per); x < x1; x += 2, n++) sum += img.data[(y * img.width + x) * img.bpp + 1];
        out[y * BINS + bin] = n ? sum / n : 0;
      }
    }
    return out;
  };
  const was = profile(before);
  const now = profile(after);
  const errorAt = (dy, best) => {
    const y0 = Math.max(top, dy);
    const y1 = Math.min(height, height + dy);
    if (y1 - y0 < (height - top) / 4) return Infinity;
    const limit = best * (y1 - y0);
    let sum = 0;
    for (let y = y0; y < y1; y++) {
      for (let b = 0; b < BINS; b++) sum += Math.abs(now[y * BINS + b] - was[(y - dy) * BINS + b]);
      if (sum >= limit) return Infinity;
    }
    return sum / (y1 - y0);
  };
  const still = errorAt(0, Infinity);
  let best = still;
  let by = 0;
  for (let d = 1; d < height / 2; d++) {
    for (const dy of [d, -d]) {
      const e = errorAt(dy, best);
      if (e < best) [best, by] = [e, dy];
    }
  }
  return best < still / 2 ? by : 0;
}

/** Blocks within two of each other, as boxes; boxes that end up touching are one. */
function group(blocks, cols, rows) {
  const REACH = 2;
  const open = new Uint8Array(cols * rows);
  for (const [x, y] of blocks) open[y * cols + x] = 1;
  const boxes = [];
  for (const [sx, sy] of blocks) {
    if (!open[sy * cols + sx]) continue;
    open[sy * cols + sx] = 0;
    const box = { x0: sx, y0: sy, x1: sx, y1: sy };
    const queue = [[sx, sy]];
    while (queue.length) {
      const [x, y] = queue.pop();
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
      for (let ny = Math.max(0, y - REACH); ny <= Math.min(rows - 1, y + REACH); ny++) {
        for (let nx = Math.max(0, x - REACH); nx <= Math.min(cols - 1, x + REACH); nx++) {
          if (!open[ny * cols + nx]) continue;
          open[ny * cols + nx] = 0;
          queue.push([nx, ny]);
        }
      }
    }
    boxes.push(box);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      if (a.x0 > b.x1 + 1 || b.x0 > a.x1 + 1 || a.y0 > b.y1 + 1 || b.y0 > a.y1 + 1) continue;
      boxes[i] = {
        x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1),
      };
      boxes.splice(j, 1);
      // The bigger box may now reach ones already passed over, of either index.
      i = -1;
      break;
    }
  }
  return boxes;
}
