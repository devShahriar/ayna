/*
  What a round changed, as pictures.

  The review asks "Looks right?" about a page whose old version is gone by the
  time the question appears. This is the other half: where the page stood when
  the round was sent, so it can be photographed from the same spot again, and
  what differs between the two photographs.
*/

/** Where the page stands: the app's own area, the window's scroll, and any scrolled pane's. */
export function readPlace(page) {
  return page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const inset = (name) => parseFloat(css.getPropertyValue(name)) || 0;
    const left = inset('--ayna-inset-left');
    const top = inset('--ayna-inset-top');
    // An app shell scrolls a pane and never the window, whose own scroll would
    // say "same place" about two different screens.
    const panes = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (!el.scrollTop && !el.scrollLeft) continue;
      const path = [];
      for (let n = el; n !== document.body; n = n.parentElement) path.unshift([...n.parentElement.children].indexOf(n));
      panes.push({ path, top: el.scrollTop, left: el.scrollLeft });
    }
    return {
      left, top,
      width: innerWidth - left,
      height: innerHeight - top - inset('--ayna-inset-bottom'),
      density: devicePixelRatio,
      x: scrollX, y: scrollY,
      panes,
    };
  });
}

/** Put the page back where `place` says, with a moment to draw if it had to move. */
export function goToPlace(page, place) {
  return page.evaluate(async ({ x, y, panes }) => {
    const spots = new Map(panes.map((p) => [p.path.reduce((n, i) => n?.children[i], document.body), p]));
    let moved = false;
    const scroll = (el, top, left) => {
      if (Math.abs(el.scrollTop - top) <= 1 && Math.abs(el.scrollLeft - left) <= 1) return;
      moved = true;
      el.scrollTo({ top, left, behavior: 'instant' });
    };
    scroll(document.scrollingElement, y, x);
    // Every pane, not just the listed ones: one that was at its top is not listed.
    for (const el of document.body.querySelectorAll('*')) scroll(el, spots.get(el)?.top ?? 0, spots.get(el)?.left ?? 0);
    if (moved) await new Promise((r) => setTimeout(r, 250));
  }, place);
}

/** Whether photographs of the two places are the same size, pixel for pixel. */
export const sameSize = (a, b) => a.width === b.width && a.density === b.density;

/** Whether one photograph can stand in for another taken from `b`. */
export const samePlace = (a, b) =>
  sameSize(a, b) && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && JSON.stringify(a.panes) === JSON.stringify(b.panes);

// Antialiasing and a gradient that slid a few pixels stay under this; a colour
// somebody would notice does not.
const TOLERANCE = 24;
const BLOCK = 8;

/** Whether the pixels at byte `i` of one picture and byte `j` of another look the same. */
const alike = (a, i, b, j) =>
  Math.abs(a[i] - b[j]) <= TOLERANCE && Math.abs(a[i + 1] - b[j + 1]) <= TOLERANCE && Math.abs(a[i + 2] - b[j + 2]) <= TOLERANCE;

/*
  The regions that differ, in CSS pixels, and how far the rest moved.

  Adding 24px above a section shifts everything under it, and compared pixel for
  pixel the whole page below "changed": one outline around everything. So the
  distance the page slid is worked out first, and a block found intact that far
  away has moved, not changed.

  Takes two decodePng results of the same width; compares down to the shorter.
*/
export function diffShots(before, after, scale = 1) {
  const { width } = after;
  const height = Math.min(before.height, after.height);
  const size = Math.round(BLOCK * scale);
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const right = (x) => Math.min(width, (x + 1) * size);
  const bottom = (y) => Math.min(height, (y + 1) * size);

  // Whether block x,y of the new picture is in the old one, `dy` higher up. A
  // single stray pixel is noise.
  const matches = (x, y, dy) => {
    if (y * size - dy < 0 || bottom(y) - dy > before.height) return false;
    let off = 0;
    for (let py = y * size; py < bottom(y); py++) {
      for (let px = x * size; px < right(x); px++) {
        if (alike(after.data, (py * width + px) * after.bpp, before.data, ((py - dy) * width + px) * before.bpp)) continue;
        off += 1;
        if (off > 1) return false;
      }
    }
    return true;
  };
  // A pixel either way: a slide that is not a whole number of pixels is rounded
  // separately for each line of text.
  const movedBy = (x, y, dy) => matches(x, y, dy) || matches(x, y, dy - 1) || matches(x, y, dy + 1);
  // Blank matches blank anywhere, so only a block with something in it is evidence.
  const hasDetail = (x, y) => {
    const first = (y * size * width + x * size) * after.bpp;
    for (let py = y * size; py < bottom(y); py++) {
      for (let px = x * size; px < right(x); px++) {
        if (!alike(after.data, (py * width + px) * after.bpp, after.data, first)) return true;
      }
    }
    return false;
  };

  let changed = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!matches(x, y, 0)) changed.push([x, y]);
  if (!changed.length) return { regions: [], moved: 0, most: false, align: null };

  /*
    Believed on how much it finds again, not on how little it leaves over: a big
    headline that really changed outnumbers the lines it pushed down. Several
    distances are tried, because evenly spaced rows nearly fit at every multiple
    of their spacing and only the true one fits exactly.
  */
  const detailed = changed.filter(([x, y]) => hasDetail(x, y));
  const [best] = slides(before, after, height, changed[0][1] * size)
    .map((dy) => ({ dy, found: detailed.filter(([x, y]) => movedBy(x, y, dy)).length }))
    .sort((a, b) => b.found - a.found);
  let moved = 0;
  let align = null;
  if (best?.found >= Math.max(8, detailed.length * 0.2)) {
    const { dy } = best;
    changed = [];
    const tally = Array.from({ length: rows }, () => ({ moved: 0, stayed: 0, changed: 0 }));
    for (let y = 0; y < rows; y++) {
      // What slid in over the bottom edge was never in the old picture.
      const seen = bottom(y) - dy <= height;
      for (let x = 0; x < cols; x++) {
        if (matches(x, y, 0)) {
          if (hasDetail(x, y) && !movedBy(x, y, dy)) tally[y].stayed += 1;
        } else if (movedBy(x, y, dy)) {
          if (hasDetail(x, y)) tally[y].moved += 1;
        } else if (seen) {
          tally[y].changed += 1;
          changed.push([x, y]);
        }
      }
    }
    moved = Math.round(dy / scale);
    align = lineUp(before, after, dy, size, tally);
  }

  const regions = group(changed).map(({ x0, y0, x1, y1 }) => ({
    x: (x0 * size) / scale,
    y: (y0 * size) / scale,
    width: (right(x1) - x0 * size) / scale,
    height: (bottom(y1) - y0 * size) / scale,
  }));
  // Outlining nearly everything, or dozens of things, points at nothing.
  const area = regions.reduce((n, r) => n + r.width * r.height, 0) * scale * scale;
  const most = area > width * height * 0.7 || regions.length > 24;
  // With nothing else changed the move is the change, and lining it up would hide it.
  return { regions: most ? [] : regions, moved, most, align: !most && regions.length ? align : null };
}

/*
  Where to open or close a gap so that what only moved is level again.

  A headline 8px taller leaves every button under it 8px out of step across the
  edge, each looking broken in two though none of them changed. So the old
  picture is given the difference as blank rows, or has that many taken out,
  just above the first thing that moved. Only blank is ever taken out: if
  something is in the way, the new picture is opened up instead.

  Null when no single cut describes the page, such as a sidebar that stayed put
  beside a column that moved, or when there is no blank row to cut at.
*/
function lineUp(before, after, dy, size, tally) {
  // Inside something that really changed, a few edges match at any distance by chance.
  const went = tally.map((row) => (row.changed > row.moved ? 0 : row.moved));
  const total = tally.reduce((n, row, y) => n + went[y] + row.stayed, 0);
  // The cut with the least on the wrong side of it; on a tie the lowest, under what changed.
  let wrong = tally.reduce((n, row) => n + row.stayed, 0);
  let least = wrong;
  let row = 0;
  tally.forEach(({ stayed }, y) => {
    wrong += went[y] - stayed;
    if (wrong <= least) [least, row] = [wrong, y + 1];
  });
  if (row === tally.length || least > Math.max(2, total * 0.03)) return null;

  // A row like the one above it can be repeated or dropped without a seam.
  const repeats = ({ data, width, height, bpp }, y) => {
    if (y < 1 || y >= height) return false;
    let off = 0;
    for (let x = 0; x < width && off <= 2; x++) {
      const at = (y * width + x) * bpp;
      if (!alike(data, at, data, at - width * bpp)) off += 1;
    }
    return off <= 2;
  };
  // Blocks are coarse, so look up from this one for the space above the line.
  const lowest = row * size;
  let y = lowest;
  while (![0, 1, 2].every((n) => repeats(after, y - n) && repeats(before, y - n - dy))) {
    y -= 1;
    if (y < lowest - size * 4) return null;
  }
  if (dy > 0) return { side: 'before', y: y - dy, by: dy };
  for (let n = 0; n < -dy; n++) if (!repeats(before, y + n)) return { side: 'after', y, by: -dy };
  return { side: 'before', y, by: dy };
}

/** The likeliest distances the page slid below `top`, in image pixels, best first. */
function slides(before, after, height, top) {
  // Each row as the average green of a few wide bins: enough to tell rows apart,
  // and cheap enough to try every distance.
  const BINS = 24;
  const profile = ({ data, width, bpp }) => {
    const out = new Float32Array(height * BINS);
    const bin = width / BINS;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x += 2) out[y * BINS + Math.floor(x / bin)] += (data[(y * width + x) * bpp + 1] * 2) / bin;
    }
    return out;
  };
  const was = profile(before);
  const now = profile(after);
  const errorAt = (dy) => {
    const from = Math.max(top, dy) * BINS;
    const to = Math.min(height, height + dy) * BINS;
    if (to - from < ((height - top) * BINS) / 4) return Infinity;
    let sum = 0;
    // Capped, so rows that changed outright do not drown the ones that only moved.
    for (let i = from; i < to; i++) sum += Math.min(30, Math.abs(now[i] - was[i - dy * BINS]));
    return sum / (to - from);
  };
  const tried = [];
  for (let d = 1; d < height / 2; d++) tried.push({ dy: d, error: errorAt(d) }, { dy: -d, error: errorAt(-d) });
  tried.sort((a, b) => a.error - b.error);
  const best = [];
  for (const { dy, error } of tried) {
    if (best.length === 8 || error === Infinity) break;
    // The neighbours of one already kept are the same answer, slightly worse.
    if (best.every((d) => Math.abs(d - dy) > 2)) best.push(dy);
  }
  return best;
}

/** Blocks as boxes, joining any that come within two blocks of each other. */
function group(blocks) {
  const NEAR = 3;
  const boxes = [];
  for (const [x, y] of blocks) {
    const box = { x0: x, y0: y, x1: x, y1: y };
    // A box that grew may now reach ones it did not before, so start over.
    for (let i = 0; i < boxes.length; ) {
      const b = boxes[i];
      if (b.x0 > box.x1 + NEAR || box.x0 > b.x1 + NEAR || b.y0 > box.y1 + NEAR || box.y0 > b.y1 + NEAR) {
        i += 1;
        continue;
      }
      box.x0 = Math.min(box.x0, b.x0);
      box.y0 = Math.min(box.y0, b.y0);
      box.x1 = Math.max(box.x1, b.x1);
      box.y1 = Math.max(box.y1, b.y1);
      boxes.splice(i, 1);
      i = 0;
    }
    boxes.push(box);
  }
  return boxes;
}
