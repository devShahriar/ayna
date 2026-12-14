// Editing unsent comments; verdicts only after Send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { runAnnotate } from '../src/annotate.mjs';
import { openStore } from '../src/tasks.mjs';
import { tempDir, fixtureSite, hasBrowser, launchBrowser, saved, sent } from './helpers.mjs';

async function project(t) {
  const { dir, dispose } = await tempDir();
  await fixtureSite(dir);
  const store = await openStore(dir);
  const browser = await launchBrowser();
  t.after(async () => {
    await browser.close().catch(() => {});
    store.db.close();
    await dispose();
  });
  const url = pathToFileURL(path.join(dir, 'index.html')).href;
  return { dir, store, browser, url, out: path.join(dir, '.ayna', 'edit') };
}

// The task the store holds for a note, found by its words.
const taskFor = async (store, text) => (await store.list()).find((t) => t.comment === text);

async function comment(page, selector, text, n) {
  await page.click(selector);
  await page.waitForSelector('.ayna-ov-pop textarea');
  await page.fill('.ayna-ov-pop textarea', text);
  await page.click('.ayna-ov-save');
  await saved(page, n);
}

const panelRow = (page, text) =>
  page.locator('.ayna-ov-task').filter({ has: page.getByText(text, { exact: true }) });

async function openPanel(page) {
  if (!(await page.locator('.ayna-ov-panel').count())) await page.click('[data-act=tasks]');
  await page.waitForSelector('.ayna-ov-panel .ayna-ov-task');
}

test('the pin edits a comment before it is sent, and Claude gets the new words', { skip: !hasBrowser }, async (t) => {
  const { dir, store, browser, url, out } = await project(t);
  let taskId;
  const manifest = await runAnnotate({
    browser, url, outDir: out, projectDir: dir, store,
    viewport: { width: 1200, height: 800 },
    onReady: async (page) => {
      await comment(page, '.title', 'make it bluee', 1);
      taskId = (await taskFor(store, 'make it bluee')).id;

      await page.hover('.ayna-ov-pin');
      await page.click('.ayna-ov-pin-edit');
      await page.waitForSelector('.ayna-ov-pop[data-edit] textarea');
      assert.equal(await page.inputValue('.ayna-ov-pop[data-edit] textarea'), 'make it bluee', 'opens with the current words');
      // The element the comment is about is selected again, as when it was written.
      const box = await page.evaluate(() => {
        const hl = document.querySelector('.ayna-ov-hl');
        const t = document.querySelector('.title').getBoundingClientRect();
        const h = hl.getBoundingClientRect();
        return { shown: getComputedStyle(hl).display !== 'none', dx: Math.abs(h.left - t.left), dy: Math.abs(h.top - t.top) };
      });
      assert.ok(box.shown && box.dx < 2 && box.dy < 2, 'the commented element is selected while editing');
      await page.fill('.ayna-ov-pop[data-edit] textarea', 'make it blue');
      await page.click('.ayna-ov-pop[data-edit] .ayna-ov-save');
      await page.waitForSelector('.ayna-ov-pop', { state: 'detached' });

      assert.equal(await page.locator('.ayna-ov-pin').count(), 1, 'editing is not removing: the pin stays');
      const [c] = await page.evaluate(() => window.__aynaList());
      assert.equal(c.comment, 'make it blue');
      assert.equal((await store.get(taskId)).comment, 'make it blue', 'the same task now says the new words');
      await page.waitForFunction(
        () => document.querySelector('.ayna-ov-item[data-task] > span')?.textContent === 'make it blue',
        null,
        { timeout: 10000 },
      );

      await page.click('[data-act=send]');
      await sent(out);
      const edit = await page.evaluate((id) => window.__aynaEdit(id, 'too late'), c.id);
      assert.equal(edit.ok, false, 'once sent, the words are what Claude is working from');
      await page.close();
    },
  });
  assert.deepEqual(manifest.comments.map((c) => c.comment), ['make it blue']);
  assert.equal((await store.list()).length, 1, 'one note, one task');
});

test('an unsent note offers edit and remove in the Tasks panel, never a verdict', { skip: !hasBrowser }, async (t) => {
  const { dir, store, browser, url, out } = await project(t);
  await runAnnotate({
    browser, url, outDir: out, projectDir: dir, store,
    viewport: { width: 1200, height: 800 },
    onReady: async (page) => {
      await comment(page, '.title', 'first note', 1);
      await comment(page, '.lede', 'second note', 2);
      await openPanel(page);

      const row = panelRow(page, 'first note');
      assert.equal(await row.locator('[data-act=ok]').count(), 0, 'no ✓ on something nobody has worked');
      assert.equal(await row.locator('[data-act=no]').count(), 0, 'no ✕ asking to retry an attempt never made');
      assert.equal(await row.locator('[data-act=edit]').count(), 1);
      assert.equal(await row.locator('[data-act=remove]').count(), 1);

      // The guard holds even for a caller that skips the panel.
      const [first] = await page.evaluate(() => window.__aynaList());
      const firstTask = (await taskFor(store, 'first note')).id;
      for (const verdict of ['approved', 'rejected']) {
        const res = await page.evaluate(([id, v]) => window.__aynaResolve(id, v), [first.id, verdict]);
        assert.equal(res.ok, false, `${verdict} refused before Send`);
      }
      assert.equal((await store.get(firstTask)).status, 'open');

      // Edit from the panel, from the top of the page: the target is brought into view and selected.
      await page.evaluate(() => scrollTo(0, 0));
      await row.locator('[data-act=edit]').click();
      await page.waitForSelector('.ayna-ov-pop[data-edit]');
      assert.match(await page.evaluate(() => document.querySelector('.ayna-ov-tag')?.textContent ?? ''), /editing comment 1/);
      await page.fill('.ayna-ov-pop[data-edit] textarea', 'first note, edited');
      await page.click('.ayna-ov-pop[data-edit] .ayna-ov-save');
      await page.waitForSelector('.ayna-ov-pop', { state: 'detached' });
      assert.equal((await store.get(firstTask)).comment, 'first note, edited');

      // Remove from the panel: the pin goes, the rest renumber, the task settles.
      await openPanel(page);
      const secondTask = (await taskFor(store, 'second note')).id;
      await panelRow(page, 'second note').locator('[data-act=remove]').click();
      await saved(page, 1);
      assert.equal(await page.locator('.ayna-ov-pin').count(), 1);
      assert.equal((await store.get(secondTask)).status, 'obsolete', 'taken back is settled, not left open');

      // Once sent, the verdicts come back.
      await page.click('[data-act=send]');
      await sent(out);
      // The round lands; the window comes back with the Tasks button.
      await writeFile(path.join(out, 'applied'), '1');
      await page.waitForSelector('[data-act=tasks]', { timeout: 15000 });
      await openPanel(page);
      const after = panelRow(page, 'first note, edited');
      assert.equal(await after.locator('[data-act=ok]').count(), 1, '✓ once Claude has had it');
      assert.equal(await after.locator('[data-act=edit]').count(), 0, 'and no more editing');
      await page.close();
    },
  });
});

test('removing a comment from its pin settles its task', { skip: !hasBrowser }, async (t) => {
  const { dir, store, browser, url, out } = await project(t);
  await runAnnotate({
    browser, url, outDir: out, projectDir: dir, store,
    viewport: { width: 1200, height: 800 },
    onReady: async (page) => {
      await comment(page, '.title', 'never mind', 1);
      const taskId = (await taskFor(store, 'never mind')).id;
      await page.click('.ayna-ov-pin');
      await page.waitForSelector('.ayna-ov-pin', { state: 'detached' });
      const task = await store.get(taskId);
      assert.equal(task.status, 'obsolete');
      assert.equal((await store.list({ pending: true })).length, 0, 'nothing left owed');
      await page.waitForFunction(() => !document.querySelector('.ayna-ov-item[data-task]'), null, { timeout: 10000 });
      await page.close();
    },
  });
});

test('a note left unsent is still a draft in the next window', { skip: !hasBrowser }, async (t) => {
  const { dir, store, browser, url, out } = await project(t);
  const open = (outDir, onReady) =>
    runAnnotate({ browser, url, outDir, projectDir: dir, store, viewport: { width: 1200, height: 800 }, onReady });

  await open(out, async (page) => {
    await comment(page, '.title', 'not sent yet', 1);
    await page.close();
  });
  await open(out + '-2', async (page) => {
    await openPanel(page);
    const row = panelRow(page, 'not sent yet');
    assert.equal(await row.locator('[data-act=ok]').count(), 0, 'no verdict after a reopen either');
    assert.equal(await row.locator('[data-act=edit]').count(), 1);
    await page.close();
  });
});
