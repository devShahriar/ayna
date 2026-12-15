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

  const hasDetail = (bx, by) => {
    const first = (by * size * width + bx * size) * after.bpp;
    for (let y = by * size; y < Math.min(height, (by + 1) * size); y++) {
      for (let x = bx * size; x < Math.min(width, (bx + 1) * size); x++) {
        const at = (y * width + x) * after.bpp;
        for (let c = 0; c < 3; c++) if (Math.abs(after.data[at + c] - after.data[first + c]) > TOLERANCE) return true;
      }
    }
    return false;
  };

  let changed = [];
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) if (blockDiffers(bx, by, 0)) changed.push([bx, by]);
  }
  if (!changed.length) return { regions: [], moved: 0, most: false, align: null };

  let moved = 0;
  let align = null;
  /*
    Believed on what it finds again, not on how much it leaves over: a big
    headline that really changed outnumbers the lines it pushed down. Only
    blocks with something in them count, since blank matches blank anywhere.
    Several distances are tried, because evenly spaced rows nearly fit at
    every multiple of their spacing and only the true one fits exactly.
  */
  const detailed = changed.filter(([bx, by]) => hasDetail(bx, by));
  let found = Math.max(8, detailed.length * 0.2);
  let dy = 0;
  // A pixel either way: a slide that is not a whole number of pixels is
  // rounded separately for each line of text.
  const isElsewhere = ([bx, by], d) => [d, d - 1, d + 1].some((n) => !blockDiffers(bx, by, n));
  for (const d of slides(before, after, height, changed[0][1] * size)) {
    const n = detailed.filter((block) => isElsewhere(block, d)).length;
    if (n > found || (n === found && !dy)) [found, dy] = [n, d];
  }
  if (dy) {
    // What slid in over the bottom edge was not in the first picture to compare with.
    const seen = (by) => Math.min(height, (by + 1) * size) - dy <= height;
    const left = changed.filter((block) => seen(block[1]) && !isElsewhere(block, dy));
    align = lineUp(before, after, { height, size, rows, cols, dy, changed, left, blockDiffers, hasDetail });
    changed = left;
    moved = Math.round(dy / scale);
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
  // With nothing else changed the move is the change, and lining it up would hide it.
  return { regions: most ? [] : regions, moved, most, align: !most && regions.length ? align : null };
}

/*
  Where to open or close a gap so that what only moved lines up again.

  A headline 8px shorter left every line and button under it 8px out of step
  across the edge, each looking broken in two though none of them had changed.
  One picture is given the difference as blank space (or has that much blank
  taken out), just above the first thing that moved. Ink is never removed: if
  the rows to take out have something in them, the other picture is opened up.

  Null when one horizontal cut does not describe the page, such as a sidebar
  that stayed put beside a column that moved.
*/
function lineUp(before, after, { height, size, rows, cols, dy, changed, left, blockDiffers, hasDetail }) {
  const went = new Array(rows).fill(0);
  const stayed = new Array(rows).fill(0);
  const key = ([x, y]) => y * cols + x;
  const differs = new Set(changed.map(key));
  const unexplained = new Set(left.map(key));
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const k = y * cols + x;
      if (unexplained.has(k) || !hasDetail(x, y)) continue;
      if (differs.has(k)) went[y] += 1;
      else if ([dy, dy - 1, dy + 1].every((d) => blockDiffers(x, y, d))) stayed[y] += 1;
    }
  }
  // Inside something that really changed, a few edges match at any distance by chance.
  const rewritten = new Array(rows).fill(0);
  for (const [, y] of left) rewritten[y] += 1;
  for (let y = 0; y < rows; y++) if (rewritten[y] > went[y]) went[y] = 0;
  // The cut with the least on the wrong side of it; on a tie the lowest, below what changed.
  const total = went.reduce((a, b) => a + b, 0) + stayed.reduce((a, b) => a + b, 0);
  let wrong = stayed.reduce((a, b) => a + b, 0);
  let least = wrong;
  let row = 0;
  for (let y = 0; y < rows; y++) {
    wrong += went[y] - stayed[y];
    if (wrong <= least) [least, row] = [wrong, y + 1];
  }
  if (row >= rows || least > Math.max(2, total * 0.03)) return null;

  // Whether a row repeats the one above it, so that repeating it again or dropping it leaves no seam.
  const repeats = (img, y) => {
    if (y < 1 || y >= img.height) return false;
    let off = 0;
    for (let x = 0; x < img.width; x++) {
      const at = (y * img.width + x) * img.bpp;
      const up = at - img.width * img.bpp;
      for (let c = 0; c < 3; c++) {
        if (Math.abs(img.data[at + c] - img.data[up + c]) <= TOLERANCE) continue;
        off += 1;
        break;
      }
      if (off > 2) return false;
    }
    return true;
  };
  // Block edges are coarse; step up into the space above the line.
  let cut = row * size;
  for (let y = cut; y > Math.max(1, cut - size * 4); y--) {
    if ([0, 1, 2].every((n) => repeats(after, y - n) && repeats(before, y - n - dy))) {
      cut = y;
      break;
    }
  }
  if (dy > 0) return { side: 'before', y: cut - dy, by: dy };
  for (let y = cut; y < Math.min(height, cut - dy); y++) {
    if (!repeats(before, y)) return { side: 'after', y: cut, by: -dy };
  }
  return { side: 'before', y: cut, by: dy };
}

/** The likeliest distances the page slid below `top`, in image pixels, best first. */
function slides(before, after, height, top) {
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
  const errorAt = (dy) => {
    const y0 = Math.max(top, dy);
    const y1 = Math.min(height, height + dy);
    if (y1 - y0 < (height - top) / 4) return Infinity;
    let sum = 0;
    for (let y = y0; y < y1; y++) {
      // Capped, so rows that changed outright do not drown the ones that only moved.
      for (let b = 0; b < BINS; b++) sum += Math.min(30, Math.abs(now[y * BINS + b] - was[(y - dy) * BINS + b]));
    }
    return sum / (y1 - y0);
  };
  const tried = [];
  for (let d = 1; d < height / 2; d++) {
    for (const dy of [d, -d]) tried.push({ dy, error: errorAt(dy) });
  }
  tried.sort((a, b) => a.error - b.error || Math.abs(a.dy) - Math.abs(b.dy));
  const best = [];
  for (const { dy, error } of tried) {
    if (best.length === 8 || error === Infinity) break;
    // Neighbours of one already kept are the same answer, slightly worse.
    if (best.every((d) => Math.abs(d - dy) > 2)) best.push(dy);
  }
  return best;
}

/** Blocks within two of each other, as boxes; so are boxes, or each line of a headline is its own. */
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
      const apart = REACH + 1;
      if (a.x0 > b.x1 + apart || b.x0 > a.x1 + apart || a.y0 > b.y1 + apart || b.y0 > a.y1 + apart) continue;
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
