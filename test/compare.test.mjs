import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { diffShots } from '../src/compare.mjs';
import { cropPng, decodePng } from '../src/png.mjs';
import { serveStatic } from '../src/server.mjs';
import { runAnnotate } from '../src/annotate.mjs';
import { tempDir, hasBrowser, press, launchBrowser, eventually, saved, sent } from './helpers.mjs';

/** A white 400px image with boxes painted on it, shaped like decodePng's result. */
function image(...boxes) {
  const [width, height] = [400, 400];
  const data = Buffer.alloc(width * height * 3, 255);
  for (const { x, y, w, h, v = 0 } of boxes) {
    for (let row = y; row < y + h; row++) data.fill(v, (row * width + x) * 3, (row * width + x + w) * 3);
  }
  return { width, height, bpp: 3, data };
}

describe('what changed between two pictures', () => {
  const head = (v) => ({ x: 16, y: 40, w: 368, h: 120, v });
  const under = (dy) => [0, 1, 2].map((i) => ({ x: 60 + i * 17, y: 240 + i * 40 + dy, w: 200 - i * 31, h: 12 }));

  test('only the change is outlined; what it pushed along is moved, and lined up', () => {
    for (const dy of [8, -8, 24]) {
      const { regions, moved, align } = diffShots(image(head(0), ...under(0)), image(head(120), ...under(dy)));
      assert.deepEqual(regions, [{ x: 16, y: 40, width: 368, height: 120 }]);
      assert.equal(moved, dy);
      assert.deepEqual([align.side, align.by], ['before', dy], 'the page as it is now is not touched');
    }
    // With nothing else changed the spacing is the change, so it is not hidden.
    const spacing = diffShots(image(head(0), ...under(0)), image(head(0), ...under(16)));
    assert.deepEqual([spacing.regions, spacing.moved, spacing.align], [[], 16, null]);
  });

  test('lining up never removes part of the old page', () => {
    // Three lines of headline became two: the third is in the way of closing the gap.
    const line = (i, v) => ({ x: 16, y: 40 + i * 60, w: 360 - i * 50, h: 40, v });
    const { align } = diffShots(
      image(line(0, 0), line(1, 0), line(2, 0), ...under(-20)),
      image(line(0, 90), line(1, 90), ...under(-80)),
    );
    assert.deepEqual([align.side, align.by], ['after', 60]);
  });
});

describe('comparing a round in the window', { skip: !hasBrowser && 'AYNA_SKIP_BROWSER set' }, () => {
  let browser;
  beforeEach(async () => {
    browser = await launchBrowser();
  });
  afterEach(async () => {
    await browser?.close().catch(() => {});
  });

  // A tall page, with a pane that scrolls by itself the way an app shell does.
  const review = async (port, drive) => {
    const { dir, dispose } = await tempDir();
    const site = path.join(dir, 'site');
    const out = path.join(dir, 'out');
    const css = path.join(site, 'styles.css');
    await mkdir(site, { recursive: true });
    await writeFile(
      path.join(site, 'index.html'),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="styles.css"></head><body>
<h1 class="title">A headline that is long enough to matter</h1><div class="gap"></div>
<p class="low">Copy far down the page</p>
<p>The line under it, which nobody asked to change</p><p>And another, a little longer than the first one was</p>
<div class="pane"><div class="inner"></div></div>
<div class="gap"></div></body></html>`,
    );
    await writeFile(
      css,
      'body{margin:0;font-family:system-ui;background:#fff}.gap{height:900px}.low{color:#111}' +
        '.pane{height:160px;overflow:auto;background:#eee}.inner{height:900px}\n',
    );
    const server = await serveStatic(site, port);
    try {
      const viewport = { width: 1200, height: 700 };
      // A dense screen, where a photograph drawn at the wrong scale shows.
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      await runAnnotate({
        browser, context, url: server.url, outDir: out, projectDir: site, viewport,
        onReady: async (page) => {
          const round = async (sel, rule) => {
            await page.click(sel);
            await page.fill('.ayna-ov-pop textarea', 'change this');
            await page.click('.ayna-ov-save');
            await saved(page, 1);
            await page.click('[data-act=send]');
            await sent(out);
            await page.waitForSelector('.ayna-ov-round[data-state=waiting]');
            await writeFile(css, (await readFile(css, 'utf8')) + rule + '\n');
            await writeFile(path.join(out, 'applied'), '1');
            await page.waitForSelector('.ayna-ov-round:last-of-type .ayna-ov-round-acts', { timeout: 15000 });
          };
          await drive({ page, round });
          await page.close();
        },
      });
    } finally {
      await server.close();
      await dispose();
    }
  };
  const scrolledTo = (page, y, pane) =>
    page.evaluate(([top, inner]) => {
      scrollTo(0, top);
      document.querySelector('.pane').scrollTop = inner;
    }, [y, pane]);

  test('shows the place the round was sent from, with only the change differing, then puts the page back', async () => {
    await review(4701, async ({ page, round }) => {
      await scrolledTo(page, 700, 300);
      await round('.low', '.low{color:#c00;padding-bottom:9px}');
      assert.equal(await page.locator('.ayna-ov-pin').count(), 0, 'the verdict replaces the pin, reload or not');
      const line = await page.locator('.low').boundingBox();

      await scrolledTo(page, 0, 0);
      await press(page, 'compare');
      await page.waitForSelector('.ayna-ov-compare');
      const words = await page.locator('.ayna-ov-compare .ayna-ov-preview-bar span').textContent();
      assert.match(words, /^1 area changed · the rest moved down/);

      // The old page whole, then the new one, below the changed line and above the controls.
      const edge = page.locator('.ayna-ov-compare-edge');
      const box = await page.locator('.ayna-ov-compare').boundingBox();
      const picture = await page.locator('.ayna-ov-compare canvas').first().boundingBox();
      assert.ok(Math.abs(picture.width - box.width) <= 1, 'drawn at the size the page is');
      const top = line.y + line.height + 30;
      const strip = async (key) => {
        await edge.press(key);
        const shot = await page.screenshot({ scale: 'css' });
        return decodePng(cropPng(shot, { x: box.x + 40, y: top, width: box.width - 80, height: box.y + box.height - 90 - top }));
      };
      const { regions, moved } = diffShots(await strip('End'), await strip('Home'));
      assert.deepEqual([regions, moved], [[], 0], 'what only moved is level across the edge');

      await page.mouse.move(box.x + 40, box.y + 200);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.75, box.y + 200, { steps: 4 });
      await page.mouse.up();
      assert.equal(await edge.getAttribute('aria-valuenow'), '75');

      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.ayna-ov-compare').count(), 0);
      await eventually(() => page.evaluate(() => scrollY === 0 && document.querySelector('.pane').scrollTop === 0), {
        message: 'the page goes back to where the user had it',
      });
    });
  });

  test('an earlier round keeps its own pictures, and a resized page says why it cannot be compared', async () => {
    await review(4702, async ({ page, round }) => {
      await round('.title', '.title{color:#c00}');
      await page.click('.ayna-ov-revbar .ayna-ov-ok');
      await press(page, 'more');
      await page.waitForSelector('[data-act=send]');
      await round('.title', '.title{margin-left:300px;color:#00c}');

      const first = page.locator('.ayna-ov-round').first();
      if ((await first.getAttribute('data-folded')) !== null) await first.locator('.ayna-ov-round-head').click();
      await first.locator('[data-act=compare-round]').click();
      await page.waitForSelector('.ayna-ov-compare[aria-label^="Round 1,"]');
      const mark = await page.locator('.ayna-ov-compare-mark').first().boundingBox();
      const pane = await page.locator('.ayna-ov-compare').boundingBox();
      assert.ok(mark.x - pane.x < 100, 'round 1 left the title where it was; only round 2 moved it');

      await page.setViewportSize({ width: 1000, height: 700 });
      await page.waitForSelector('.ayna-ov-compare', { state: 'detached' });
      await page.locator('[data-act=compare-round]').last().click();
      await page.waitForSelector('.ayna-ov-compare-said');
      assert.match(await page.locator('.ayna-ov-compare-said').textContent(), /px wide when this round was sent/);
    });
  });
});
