import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { diffShots } from '../src/compare.mjs';
import { serveStatic } from '../src/server.mjs';
import { runAnnotate } from '../src/annotate.mjs';
import { tempDir, hasBrowser, press, launchBrowser, eventually, saved, sent } from './helpers.mjs';

/** A white image with boxes painted on it, shaped like decodePng's result. */
function image(width, height, boxes) {
  const data = Buffer.alloc(width * height * 3, 255);
  for (const { x, y, w, h, v = 0 } of boxes) {
    for (let row = y; row < Math.min(height, y + h); row++) data.fill(v, (row * width + x) * 3, (row * width + x + w) * 3);
  }
  return { width, height, bpp: 3, data };
}

describe('what changed between two pictures', () => {
  const rows = (dy) => [0, 1, 2, 3, 4].map((i) => ({ x: 20 + i * 13, y: 100 + i * 40 + dy, w: 90 + i * 31, h: 14 }));

  test('the same picture has nothing in it', () => {
    assert.deepEqual(diffShots(image(400, 400, rows(0)), image(400, 400, rows(0))), { regions: [], moved: 0, most: false });
  });

  test('a changed box is outlined, and only that box', () => {
    const { regions, moved } = diffShots(image(400, 400, rows(0)), image(400, 400, [...rows(0), { x: 320, y: 24, w: 40, h: 16 }]));
    assert.equal(moved, 0);
    assert.deepEqual(regions, [{ x: 320, y: 24, width: 40, height: 16 }]);
  });

  test('content pushed down is reported as moved, not as changed', () => {
    const top = { x: 20, y: 16, w: 200, h: 24 };
    const was = image(400, 400, [top, ...rows(0)]);
    const now = image(400, 400, [top, { x: 20, y: 64, w: 60, h: 16, v: 90 }, ...rows(24)]);
    const { regions, moved } = diffShots(was, now);
    assert.equal(moved, 24);
    assert.equal(regions.length, 1, 'only the box that is new');
    assert.equal(regions[0].y, 64);
  });

  test('regions are in CSS pixels on a dense screen', () => {
    const { regions } = diffShots(image(400, 400, []), image(400, 400, [{ x: 64, y: 32, w: 32, h: 32 }]), 2);
    assert.deepEqual(regions, [{ x: 32, y: 16, width: 16, height: 16 }]);
  });

  test('a faint shift in tone is not a change', () => {
    const { regions } = diffShots(image(200, 200, []), image(200, 200, [{ x: 0, y: 0, w: 200, h: 200, v: 245 }]));
    assert.deepEqual(regions, []);
  });

  test('a page that changed everywhere is said in words, not outlined', () => {
    const d = diffShots(image(200, 200, []), image(200, 200, [{ x: 0, y: 0, w: 200, h: 200 }]));
    assert.equal(d.most, true);
    assert.deepEqual(d.regions, []);
  });

  test('pictures of different widths are not compared', () => {
    assert.equal(diffShots(image(200, 200, []), image(220, 200, [])), null);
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
<div class="pane"><div class="inner"><b class="deep">Deep inside</b></div></div>
<div class="gap"></div></body></html>`,
    );
    await writeFile(
      css,
      'body{margin:0;font-family:system-ui;background:#fff}.gap{height:900px}.low{color:#111}' +
        '.pane{height:160px;overflow:auto;background:#eee}.inner{height:900px;padding-top:400px}\n',
    );
    const server = await serveStatic(site, port);
    try {
      await runAnnotate({
        browser, url: server.url, outDir: out, projectDir: site, viewport: { width: 1200, height: 700 },
        onReady: async (page) => {
          const round = async (sel, rule, n = 1) => {
            await page.click(sel);
            await page.fill('.ayna-ov-pop textarea', 'change this');
            await page.click('.ayna-ov-save');
            await saved(page, n);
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
  const words = (page) => page.locator('.ayna-ov-compare .ayna-ov-preview-bar span').textContent();
  const at = (page) => page.evaluate(() => Number(document.querySelector('.ayna-ov-compare-edge').getAttribute('aria-valuenow')));

  test('opens where the round was sent, slides by key and by mouse, and puts the page back', async () => {
    await review(4701, async ({ page, round }) => {
      await page.evaluate(() => scrollTo(0, 700));
      await page.evaluate(() => (document.querySelector('.pane').scrollTop = 300));
      await round('.low', '.low{color:#c00;background:#ffd}');

      // Wander off; the comparison still has to be of the place the round was sent from.
      await page.evaluate(() => {
        scrollTo(0, 0);
        document.querySelector('.pane').scrollTop = 0;
      });
      await press(page, 'compare');
      await page.waitForSelector('.ayna-ov-compare');
      assert.equal(await words(page), '1 area changed');
      assert.equal(await page.locator('.ayna-ov-compare-mark').count(), 1);

      await page.keyboard.press('Home');
      assert.equal(await at(page), 0);
      await page.keyboard.press('ArrowRight');
      assert.equal(await at(page), 2);
      const box = await page.locator('.ayna-ov-compare').boundingBox();
      await page.mouse.move(box.x + box.width * 0.02, box.y + 200);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.75, box.y + 200, { steps: 4 });
      await page.mouse.up();
      assert.equal(await at(page), 75);
      assert.equal(await page.locator('.ayna-ov-pop').count(), 0, 'dragging is not commenting');

      await page.click('[data-act=compare-marks]');
      assert.equal(await page.locator('.ayna-ov-compare-mark').isVisible(), false);

      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.ayna-ov-compare').count(), 0);
      await eventually(() => page.evaluate(() => scrollY === 0 && document.querySelector('.pane').scrollTop === 0), {
        message: 'the page goes back to where the user had it',
      });
    });
  });

  test('an earlier round keeps its own pictures once the next one lands', async () => {
    await review(4702, async ({ page, round }) => {
      await round('.title', '.title{color:#c00}');
      await page.click('.ayna-ov-revbar .ayna-ov-ok');
      await press(page, 'more');
      await page.waitForSelector('[data-act=send]');
      await round('.title', '.title{margin-left:300px;color:#00c}');

      const first = page.locator('.ayna-ov-round').first();
      if (await first.getAttribute('data-folded') !== null) await first.locator('.ayna-ov-round-head').click();
      await first.locator('[data-act=compare-round]').click();
      await page.waitForSelector('.ayna-ov-compare[aria-label^="Round 1,"]');
      const mark = await page.locator('.ayna-ov-compare-mark').first().boundingBox();
      const pane = await page.locator('.ayna-ov-compare').boundingBox();
      assert.ok(mark.x - pane.x < 100, 'round 1 left the title where it was; only round 2 moved it');
    });
  });

  test('says why when it cannot compare, and offers nothing for a round taken back', async () => {
    await review(4703, async ({ page, round }) => {
      await round('.title', '.title{color:#c00}');
      await page.setViewportSize({ width: 1000, height: 700 });
      await press(page, 'compare');
      const said = page.locator('.ayna-ov-compare-said');
      await said.waitFor();
      assert.match(await said.textContent(), /px wide when this round was sent/);
      assert.equal(await page.locator('.ayna-ov-compare').count(), 0);

      await page.setViewportSize({ width: 1200, height: 700 });
      // From the card: the bar is still deciding whether its own button fits.
      await page.click('[data-act=compare-round]');
      await page.waitForSelector('.ayna-ov-compare');
      await page.setViewportSize({ width: 1100, height: 700 });
      await page.waitForSelector('.ayna-ov-compare', { state: 'detached' });

      await page.click('[data-act=undo]');
      await page.click('[data-act=undo-confirm]');
      await page.waitForSelector('.ayna-ov-round[data-state=undone]');
      assert.equal(await page.locator('[data-act=compare-round]').count(), 0);
    });
  });
});
