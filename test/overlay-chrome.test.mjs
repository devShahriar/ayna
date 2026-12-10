/*
  Judge the overlay by the same measurement it judges everyone else with.

  ayna's own bar sat at bottom:20px, floating over whatever the app kept down
  there — on a canvas editor, the zoom and history controls. The user's report was
  "sometimes I can't click anything", and their own task list already contained
  the finding: "Your bottom toolbar covers Excalidraw's own controls". ayna
  reported the fault and then committed it.

  The `covered` check exists and would have caught this on day one, except that it
  deliberately excludes `[data-ayna]` from its results so a review does not report
  itself. That exclusion is right for auditing an app and exactly wrong for
  auditing the reviewer, so these tests run the same check with it removed.
*/
import { test, describe, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { CHECKS } from '../src/audit.mjs';
import { runAnnotate } from '../src/annotate.mjs';
import { DEFAULT_THEME } from '../src/config.mjs';
import { hasBrowser, launchBrowser } from './helpers.mjs';

/** The audit, but with ayna's own elements eligible to be found as coverers. */
const CHECKS_INCLUDING_OURS = CHECKS.replace(
  'const ours = (el) => !!(el.closest && el.closest(\'[data-ayna]\'));',
  'const ours = () => false;',
);

/** A page whose controls hug all four edges — the layout that exposed this. */
const EDGES = `
  <div id="topbar" style="position:fixed;top:0;left:0;right:0;height:44px;background:#eee">
    <button id="nav-a">Home</button><button id="nav-b">Docs</button>
  </div>
  <div id="bottombar" style="position:fixed;bottom:0;left:0;right:0;height:44px;background:#eee">
    <button id="zoom-in">+</button><button id="zoom-out">-</button><button id="undo">undo</button>
  </div>
  <div id="left" style="position:fixed;left:0;top:60px;width:48px;background:#ddd">
    <button id="tool-a">A</button>
  </div>
  <main style="padding:60px 60px 60px 60px"><h1 class="title">Canvas</h1>
    <button id="middle">In the middle</button></main>`;

/** A full-viewport pinned app, which ignores padding on the root entirely. */
const PINNED = `
  <div id="app" style="position:fixed;inset:0;background:#123">
    <h1 class="title" style="color:#fff;margin:0;padding:8px">Diagram</h1>
    <div style="position:absolute;bottom:8px;left:8px">
      <button id="zoom-in">+</button><button id="undo">undo</button>
    </div>
  </div>`;

function serve(body) {
  const srv = http.createServer((_q, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><body style="margin:0">${body}</body>`);
  });
  return new Promise((resolve) =>
    srv.listen(0, () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` })),
  );
}

describe('the overlay must not sit on the app', { skip: !hasBrowser && 'AYNA_SKIP_BROWSER set' }, () => {
  let browser;
  beforeEach(async () => {
    browser = await launchBrowser();
  });
  afterEach(async () => {
    await browser?.close().catch(() => {});
  });

  /** Drive the window into each phase and report what ayna covers in each. */
  async function coveredByAyna(body) {
    const { srv, url } = await serve(body);
    const dir = await mkdtemp(path.join(tmpdir(), 'ayna-chrome-'));
    const found = {};
    try {
      await runAnnotate({
        browser,
        url,
        outDir: path.join(dir, 'out'),
        projectDir: dir,
        viewport: { width: 1000, height: 700 },
        onReady: async (page) => {
          const measure = async (phase) => {
            await page.waitForTimeout(400);
            const result = await page.evaluate(CHECKS_INCLUDING_OURS);
            found[phase] = (result.covered ?? []).filter((c) => /ayna/.test(c.coveredBy ?? ''));
            // Clicking a control at each edge is the other half of the claim.
            found[`${phase}:clicks`] = await page.evaluate(() =>
              ['#zoom-in', '#undo', '#nav-a', '#middle']
                .filter((sel) => document.querySelector(sel))
                .filter((sel) => {
                  const r = document.querySelector(sel).getBoundingClientRect();
                  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                  return hit && !document.querySelector(sel).contains(hit) && hit.closest('[data-ayna]');
                }),
            );
          };

          await measure('comment');

          await page.click('.title');
          await page.waitForSelector('.ayna-ov-pop textarea', { timeout: 10000 });
          await page.fill('.ayna-ov-pop textarea', 'a note');
          await page.click('.ayna-ov-save');
          await page.waitForTimeout(300);
          await page.click('[data-act=send]');
          await page.waitForSelector('.ayna-ov-waiting', { timeout: 10000 });
          await measure('waiting');

          await page.click('[data-act=applied]');
          await page.waitForFunction(() => document.querySelector('[data-act=close]') !== null, {
            timeout: 20000,
          });
          await measure('review');
          await page.close();
        },
      });
      return found;
    } finally {
      srv.close();
      await rm(dir, { recursive: true, force: true });
    }
  }

  test('covers no control on a page with edge-to-edge chrome', async () => {
    const found = await coveredByAyna(EDGES);
    for (const phase of ['comment', 'waiting', 'review']) {
      assert.deepEqual(
        found[phase].map((c) => `${c.element} under ${c.coveredBy}`),
        [],
        `ayna covered the app's own controls while ${phase}`,
      );
      assert.deepEqual(found[`${phase}:clicks`], [], `controls unclickable while ${phase}`);
    }
  });

  test('covers no control on a pinned full-viewport app', async () => {
    // A canvas editor ignores padding on the root — it is positioned against the
    // viewport, not the document. This is the case the cheap fix does not cover.
    const found = await coveredByAyna(PINNED);
    for (const phase of ['comment', 'waiting', 'review']) {
      assert.deepEqual(
        found[phase].map((c) => `${c.element} under ${c.coveredBy}`),
        [],
        `ayna covered a pinned app's controls while ${phase}`,
      );
      assert.deepEqual(found[`${phase}:clicks`], [], `controls unclickable while ${phase}`);
    }
  });
});

/*
  Resizing must not play a slideshow of the page at two different heights.

  The space reservation sets a height, forces a synchronous reflow to read the
  result, and sets the height again to take off the overshoot a collapsed margin
  causes. Once, that is a correction. On a resize it ran on every animation
  frame, so going full screen laid the page out at one height and immediately
  re-laid it at another, for the whole of the transition — which is what "there
  is some flickering when we make the window full screen" describes. Not a
  repaint: two layouts per frame.

  The correction is deferred to the moment the window stops moving, so what has
  to be proved is that it still happens — following cheaply is only acceptable
  if the final geometry is the same one the expensive path would have produced.
*/
describe('resizing the review window', { skip: !hasBrowser && 'AYNA_SKIP_BROWSER set' }, () => {
  let browser;
  beforeEach(async () => {
    browser = await launchBrowser();
  });
  afterEach(async () => {
    await browser?.close().catch(() => {});
  });

  // A first child with a top margin: the collapse the corrective pass exists for.
  const MARGINY = '<main><h1 class="title" style="margin-top:40px">Hello</h1><p>body</p></main>';

  test('the page still fits exactly once the window stops moving', async () => {
    const { srv, url } = await serve(MARGINY);
    const dir = await mkdtemp(path.join(tmpdir(), 'ayna-resize-'));
    try {
      const sizes = [];
      await runAnnotate({
        browser,
        url,
        outDir: path.join(dir, 'out'),
        projectDir: dir,
        viewport: { width: 1000, height: 700 },
        onReady: async (page) => {
          const overshootNow = () =>
            page.evaluate(() => Math.round(document.body.getBoundingClientRect().bottom - innerHeight));

          for (const [w, h] of [[1000, 700], [1400, 900], [820, 620], [1600, 1000]]) {
            await page.setViewportSize({ width: w, height: h });
            // Longer than the 120ms settle: this is the state the user is left in.
            await page.waitForTimeout(500);
            sizes.push({ w, h, overshoot: await overshootNow() });
          }
          await page.close();
        },
      });

      for (const s of sizes) {
        assert.ok(
          s.overshoot <= 1,
          `at ${s.w}x${s.h} the page ran ${s.overshoot}px past the window — the deferred correction never landed`,
        );
      }
    } finally {
      srv.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/*
  A resize must not re-lay the app out on every frame.

  The user's report was that the website — not the overlay — flickers while the
  window is resized. Measuring found no wrong values and no oscillation: through
  a 24-step resize the bar stayed 53px and the rail stayed 216px, so nothing the
  reservation decides actually changed. What changed was that it rewrote height,
  width and transform on <body> in pixels on every animation frame, and a
  transform on body makes it the containing block for every fixed descendant, so
  each write re-rasterized that whole layer.

  The page's box is a calc() against 100dvh/100dvw now, so the browser follows
  the window itself. MEASURED after: 0 style writes during the drag, down from
  three per frame, and one forced layout at the end for the collapsed-margin
  correction.
*/
describe('a resize costs nothing per frame', { skip: !hasBrowser && 'AYNA_SKIP_BROWSER set' }, () => {
  let browser;
  beforeEach(async () => {
    browser = await launchBrowser();
  });
  afterEach(async () => {
    await browser?.close().catch(() => {});
  });

  test('dragging the window writes no styles and forces no layout', async () => {
    const { srv, url } = await serve('<main><h1 class="title" style="margin-top:40px">Hi</h1><p>body</p></main>');
    const dir = await mkdtemp(path.join(tmpdir(), 'ayna-perframe-'));
    try {
      let during = null;
      let after = null;
      await runAnnotate({
        browser,
        url,
        outDir: path.join(dir, 'out'),
        projectDir: dir,
        viewport: { width: 1000, height: 700 },
        onReady: async (page) => {
          await page.waitForTimeout(700);
          await page.evaluate(() => {
            const w = (window.__w = { writes: 0, reads: 0, settles: [] });
            let settle = null;
            const later = window.setTimeout;
            window.setTimeout = (fn, ms, ...a) =>
              later(() => {
                if (!(ms >= 100)) return fn(...a);
                settle = { reads: 0 };
                try {
                  return fn(...a);
                } finally {
                  w.settles.push(settle.reads);
                  settle = null;
                }
              }, ms);
            const sp = document.body.style.setProperty.bind(document.body.style);
            document.body.style.setProperty = (...a) => {
              if (!settle) w.writes += 1;
              return sp(...a);
            };
            const gbcr = Element.prototype.getBoundingClientRect;
            Element.prototype.getBoundingClientRect = function (...a) {
              if (this === document.body) {
                if (settle) settle.reads += 1;
                else w.reads += 1;
              }
              return gbcr.apply(this, a);
            };
          });

          for (let i = 0; i < 20; i++) {
            await page.setViewportSize({ width: 1000 + i * 30, height: 700 + i * 10 });
            await page.waitForTimeout(16);
          }
          during = await page.evaluate(() => ({ ...window.__w, settles: [...window.__w.settles] }));
          await page.waitForTimeout(500); // past the 120ms settle
          after = await page.evaluate(() => ({ ...window.__w, settles: [...window.__w.settles] }));
          await page.close();
        },
      });

      assert.equal(during.writes, 0, `${during.writes} style writes during a drag — the per-frame relayout is back`);
      assert.equal(during.reads, 0, `${during.reads} forced layouts during a drag, outside the settle`);
      // The correction still has to happen, just once per pause, and only when the window stops.
      assert.equal(after.reads, 0, `${after.reads} forced layouts outside the settle once the drag ended`);
      const worst = Math.max(0, ...after.settles);
      assert.ok(worst <= 2, `one settle forced ${worst} layouts — expected the single correction`);
      const sinceTheDrag = after.settles.length - during.settles.length;
      assert.ok(sinceTheDrag <= 1, `${sinceTheDrag} settles after one drag ended — expected one`);
    } finally {
      srv.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('the page still tracks the window while nothing runs', async () => {
    const { srv, url } = await serve('<main><h1 class="title">Hi</h1></main>');
    const dir = await mkdtemp(path.join(tmpdir(), 'ayna-track-'));
    try {
      const seen = [];
      await runAnnotate({
        browser,
        url,
        outDir: path.join(dir, 'out'),
        projectDir: dir,
        viewport: { width: 1000, height: 700 },
        onReady: async (page) => {
          for (const [w, h] of [[1000, 700], [1500, 950], [820, 600]]) {
            await page.setViewportSize({ width: w, height: h });
            await page.waitForTimeout(400);
            seen.push(
              await page.evaluate(() => {
                const b = document.body.getBoundingClientRect();
                return { w: Math.round(b.width), h: Math.round(b.height), vw: innerWidth, vh: innerHeight };
              }),
            );
          }
          await page.close();
        },
      });

      for (const s of seen) {
        // The page occupies the window minus the rail and the bar, no more.
        assert.ok(s.w <= s.vw && s.w > s.vw - 400, `width ${s.w} does not track a ${s.vw}px window`);
        assert.ok(s.h <= s.vh && s.h > s.vh - 200, `height ${s.h} does not track a ${s.vh}px window`);
      }
    } finally {
      srv.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/*
  ayna's own chrome, held to ayna's own floor.

  The contrast check exists and is applied to everybody else's UI; it had never
  been pointed at the review panel. Repainting the popover from white to
  near-black left one control behind — Cancel kept `#374151`, a dark grey from
  the light-panel era, measuring 1.82:1 where 4.5 is required. It was invisible
  in the place it was most likely to matter and nowhere else: the theme
  overrides that fallback, so only the paths that pass no theme showed it, which
  is every test, every probe, and any project that never wrote a config.

  A fallback is not a detail. It is what an unconfigured install looks like.
*/
describe('the review panel meets the floor it enforces', { skip: !hasBrowser && 'AYNA_SKIP_BROWSER set' }, () => {
  let browser;
  beforeEach(async () => {
    browser = await launchBrowser();
  });
  afterEach(async () => {
    await browser?.close().catch(() => {});
  });

  /*
    Every readable control in the comment box and the bar, measured.

    With a note already saved, so Send is live and the Tasks chip is showing:
    those are the controls that went unreadable, and an empty review has
    neither of them in its enabled state.
  */
  async function measureControls(theme) {
    const { srv, url } = await serve('<main style="padding:60px"><h1 class="title">Hello</h1><p>Body copy.</p></main>');
    const dir = await mkdtemp(path.join(tmpdir(), 'ayna-selfcontrast-'));
    try {
      let rows = [];
      let layout = null;
      await runAnnotate({
        browser,
        url,
        theme,
        outDir: path.join(dir, 'out'),
        projectDir: dir,
        viewport: { width: 1200, height: 820 },
        onReady: async (page) => {
          await page.click('.title');
          await page.waitForSelector('.ayna-ov-pop textarea', { timeout: 10000 });
          await page.fill('.ayna-ov-pop textarea', 'a note, so Send is live');
          await page.click('.ayna-ov-save');
          await page.waitForTimeout(400);
          await page.click('.title');
          await page.waitForSelector('.ayna-ov-pop textarea', { timeout: 10000 });
          await page.waitForTimeout(350);

          const measure = (selector) => page.evaluate((sel) => {
            const lum = (c) => {
              const m = /rgba?\(([^)]+)\)/.exec(c);
              if (!m) return null;
              const [r, g, b] = m[1].split(',').map(Number);
              const f = (x) => {
                const v = x / 255;
                return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
              };
              return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
            };
            /*
              Composite the translucent layers, do not stop at the first one.

              src/audit.mjs refuses to guess here and skips the element, which
              is right when auditing somebody else's page: an invented number is
              worse than an honest gap. But ayna's own chrome is deliberately
              translucent — a 6% white pill on a near-black bar, a rail tinted
              over the app — so stopping at the first painted ancestor read
              rgba(255,255,255,.06) as WHITE and reported three readable buttons
              at 1.12:1. Skipping them would test nothing at all.

              So: gather the translucent layers, then composite them over the
              first opaque one. That is what the eye sees.
            */
            const parse = (v) => {
              const m = /rgba?\(([^)]+)\)/.exec(v || '');
              if (!m) return null;
              const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
              if (p.length < 3 || p.some(Number.isNaN)) return null;
              return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
            };
            const backdrop = (el) => {
              const stack = [];
              for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
                const st = getComputedStyle(n);
                if (st.backgroundImage && st.backgroundImage !== 'none') return null; // unmeasurable
                const bg = parse(st.backgroundColor);
                if (!bg || bg.a === 0) continue;
                if (bg.a === 1) {
                  // Fold the translucent layers down onto this opaque base.
                  let base = bg;
                  for (const over of stack.reverse()) {
                    base = {
                      r: over.r * over.a + base.r * (1 - over.a),
                      g: over.g * over.a + base.g * (1 - over.a),
                      b: over.b * over.a + base.b * (1 - over.a),
                      a: 1,
                    };
                  }
                  return `rgb(${Math.round(base.r)}, ${Math.round(base.g)}, ${Math.round(base.b)})`;
                }
                stack.push(bg);
              }
              return null; // never reached an opaque layer: not measurable
            };
            const out = [];
            for (const el of document.querySelectorAll(sel)) {
              const r = el.getBoundingClientRect();
              if (r.width < 2 || r.height < 2) continue;
              const cs = getComputedStyle(el);
              const fg = parse(cs.color);
              // A translucent foreground is composited too; the audit skips
              // those and so does this.
              if (!fg || fg.a < 1) continue;
              const under = backdrop(el);
              if (!under) continue;
              const a = lum(cs.color);
              const b = lum(under);
              if (a === null || b === null) continue;
              const [hi, lo] = [a, b].sort((x, y) => y - x);
              const size = parseFloat(cs.fontSize);
              const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
              out.push({
                what: (el.className || el.tagName).toString().slice(0, 40),
                text: (el.textContent || '').trim().slice(0, 24),
                ratio: Number(((hi + 0.05) / (lo + 0.05)).toFixed(2)),
                needs: large ? 3 : 4.5,
              });
            }
            return out;
          }, selector);
          rows = await measure(
            '[data-ayna] button, [data-ayna] textarea, [data-ayna] .ayna-ov-hint, [data-ayna] .ayna-ov-sel, [data-ayna] .ayna-ov-attach',
          );

          // Two layout faults that only show with the box open and a real pointer.
          layout = await page.evaluate(() => {
            const mid = (r) => r.top + r.height / 2;
            const text = document.createRange();
            text.selectNodeContents(document.querySelector('.ayna-ov-pop .ayna-ov-esc'));
            // A dead strip is a point that lands on the switcher itself and on no
            // button in it. Its rounded outer corners are outside the control.
            const track = document.querySelector('.ayna-ov-modes');
            const r = track.getBoundingClientRect();
            const dead = [];
            for (let x = r.left + 1.5; x < r.right - 1.5; x += 1) {
              for (let y = r.top + 1.5; y < r.bottom - 1.5; y += 2) {
                const corner = (x - r.left < 10 || r.right - x < 10) && (y - r.top < 10 || r.bottom - y < 10);
                if (corner) continue;
                if (document.elementFromPoint(x, y) === track) dead.push(Math.round(x - r.left) + ',' + Math.round(y - r.top));
              }
            }
            return {
              hint: mid(text.getBoundingClientRect()),
              button: mid(document.querySelector('.ayna-ov-pop .ayna-ov-save').getBoundingClientRect()),
              dead,
            };
          });

          // The task list, which once kept its own dark-only colours.
          await page.keyboard.press('Escape');
          await page.click('[data-act=tasks]');
          await page.waitForSelector('.ayna-ov-panel', { timeout: 5000 });
          rows.push(...(await measure('.ayna-ov-panel-head, .ayna-ov-task-text')));
          await page.close();
        },
      });

      return { rows, layout };
    } finally {
      srv.close();
      await rm(dir, { recursive: true, force: true });
    }
  }

  const assertReadable = (rows) => {
    assert.ok(rows.length >= 4, `only measured ${rows.length} controls — the panel did not open`);
    const failed = rows.filter((r) => r.ratio < r.needs);
    assert.deepEqual(
      failed,
      [],
      `ayna's own controls fail the contrast floor it enforces:\n` +
        failed.map((f) => `  ${f.what} "${f.text}" ${f.ratio}:1 needs ${f.needs}`).join('\n'),
    );
  };

  /*
    A light theme, set the way a project would set one: surfaces and ink only.
    The lane colours are left at their defaults on purpose — pastels tuned for a
    dark rail — so the test also proves they are made readable, not trusted.
  */
  const LIGHT_THEME = {
    ...DEFAULT_THEME,
    surface: '#ffffff', bar: '#f7f7f8', panel: '#ffffff',
    line: 'rgba(0,0,0,0.08)', 'panel-line': 'rgba(0,0,0,0.10)',
    text: '#16181d', 'panel-text': '#16181d',
    muted: 'rgba(0,0,0,0.62)', dim: 'rgba(0,0,0,0.50)',
  };

  test('every control, and the task list, is readable in a light theme', async () => {
    const { rows } = await measureControls(LIGHT_THEME);
    assertReadable(rows);
    assert.ok(rows.some((r) => /^Tasks/.test(r.text)), 'the task list was measured');
    assert.ok(rows.some((r) => r.text === 'attach an image'), 'the accent-coloured link was measured');
  });

  // No `theme`: the fallbacks, which is what every test and probe renders.
  test('every control in the comment box and the bar is readable with no theme', async () => {
    assertReadable((await measureControls(undefined)).rows);
  });

  test('on a touch screen every bar control is finger-sized, and the rail header meets the bar', async () => {
    const { srv, url } = await serve('<main style="padding:60px"><h1 class="title">Hello</h1></main>');
    const dir = await mkdtemp(path.join(tmpdir(), 'ayna-touch-'));
    // hasTouch is what makes `(pointer: coarse)` match in Chrome.
    const context = await browser.newContext({ viewport: { width: 1200, height: 820 }, hasTouch: true });
    try {
      let seen = null;
      await runAnnotate({
        browser,
        context,
        url,
        theme: DEFAULT_THEME,
        outDir: path.join(dir, 'out'),
        projectDir: dir,
        onReady: async (page) => {
          await page.waitForSelector('.ayna-ov-modes button');
          seen = await page.evaluate(() => ({
            coarse: matchMedia('(pointer: coarse)').matches,
            short: [...document.querySelectorAll('.ayna-ov-bar button')]
              .filter((b) => b.getClientRects().length)
              .map((b) => [b.dataset.act || b.dataset.mode || b.textContent.trim(), Math.round(b.getBoundingClientRect().height)])
              .filter(([, h]) => h < 44),
            modes: Math.round(document.querySelector('.ayna-ov-modes').getBoundingClientRect().height),
            bar: Math.round(document.querySelector('.ayna-ov-bar').getBoundingClientRect().bottom),
            head: Math.round(document.querySelector('.ayna-ov-console-head').getBoundingClientRect().bottom),
          }));
          await page.close();
        },
      });
      assert.equal(seen.coarse, true, 'the fixture must actually be a touch screen');
      assert.deepEqual(seen.short, [], 'a bar control under 44px on a touch screen');
      assert.ok(seen.modes >= 44, `the mode switcher is ${seen.modes}px tall`);
      assert.equal(seen.head, seen.bar, "the rail's header ends on the bar's bottom edge");
    } finally {
      await context.close().catch(() => {});
      srv.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  /*
    And the theme the CLI applies, which is what every real install renders:
    loadConfig merges DEFAULT_THEME whether or not a project has a config.
    Only measuring the fallbacks is how the active mode went white-on-ivory and
    Send went white-on-orange in every window anyone actually opened, while
    every test here passed.
  */
  test('every control in the comment box and the bar is readable with the default theme, and lines up', async () => {
    const { rows, layout } = await measureControls(DEFAULT_THEME);
    assertReadable(rows);
    assert.ok(rows.some((r) => r.text === 'Send to Claude'), 'Send was measured in its enabled state');
    assert.ok(rows.some((r) => r.text === 'Comment'), 'the active mode was measured');
    // A strip that belongs to no button turns the hand into an arrow as the
    // pointer slides across the switcher, which reads as a vibrating cursor.
    const { dead } = layout;
    assert.deepEqual(dead.slice(0, 10), [], `${dead.length} points in the switcher hit no button: ${dead.slice(0, 30).join(' ')}`);
    // A row left to stretch hung the comment box's hint 9px above its buttons' centre.
    assert.ok(Math.abs(layout.hint - layout.button) <= 1, `hint centre ${layout.hint}, button centre ${layout.button}`);
  });
});
