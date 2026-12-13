import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

import { openStore } from '../src/tasks.mjs';
import { appendEvent, eventsSince, windowEventsSince, writeCursor } from '../src/db.mjs';
import { activeWorkers, listenerCursor, listeners } from '../src/review-actors.mjs';
import { describeEvent } from '../src/dashboard.mjs';
import { runAnnotate } from '../src/annotate.mjs';
import { tempDir, fixtureSite, hasBrowser, launchBrowser, eventually } from './helpers.mjs';

const exec = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/ayna.mjs', import.meta.url));
const callers = {
  codex: { CODEX_THREAD_ID: 'thread-39' },
  puku: { PUKU_CLI_SESSION_ID: 'puku-39' },
  claude: { CLAUDE_CODE_SESSION_ID: 'claude-39' },
  custom: { AYNA_AGENT: 'custom', AYNA_SESSION: 'explicit' },
  user: {},
};

async function post(dir, tool, args) {
  // Isolate markers and the process-tree probe from the agent running the tests.
  const env = { ...process.env, PATH: dir };
  for (const key of Object.keys(env)) {
    if (/^(AYNA_|CLAUDE|CODEX_|PUKU_|CURSOR_|OPENCODE|GROK_|GEMINI_|ANTIGRAVITY_|AIDER_)/.test(key)) delete env[key];
  }
  await exec(process.execPath, [bin, ...args, '--json'], { cwd: dir, env: { ...env, ...callers[tool] } });
}

async function project(t) {
  const { dir, dispose } = await tempDir();
  const store = await openStore(dir);
  t.after(async () => { store.db.close(); await dispose(); });
  const url = pathToFileURL(path.join(dir, 'index.html')).href;
  await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify({ brain: 'puku', target: { url } }));
  return { dir, store, url };
}

test('propose and say store the caller in a Puku project and replay it in a new review', async t => {
  const { dir, store } = await project(t);
  const db = store.db;
  appendEvent(db, { event: 'tab-opened', tabId: 'first' });
  for (const tool of Object.keys(callers)) {
    await post(dir, tool, ['propose', '--comment', tool + ' proposal']);
    await post(dir, tool, ['say', tool + ' message']);
  }
  appendEvent(db, { event: 'tab-closed', tabId: 'first' });
  appendEvent(db, { event: 'tab-opened', tabId: 'other' });
  const expected = Object.keys(callers);
  assert.deepEqual((await store.list()).map(t => t.source), expected);
  for (const log of [eventsSince(db), windowEventsSince(db, 'other')]) {
    assert.deepEqual(log.filter(e => e.status === 'proposed').map(e => e.source), expected);
    assert.deepEqual(log.filter(e => e.event === 'message').map(e => e.from), expected);
  }
});

test('wait records its listener and the first comments reader keeps the round', async t => {
  const { dir, store } = await project(t);
  const pointers = path.join(dir, '.ayna', 'session');
  const outDir = path.join(dir, 'review');
  await mkdir(pointers, { recursive: true });
  await mkdir(outDir);
  await writeFile(path.join(pointers, 'last-comments.json'), JSON.stringify({
    pid: process.pid, file: path.join(outDir, 'comments.json'),
  }));
  await writeFile(path.join(outDir, 'status.json'), JSON.stringify({ phase: 'awaiting-claude', round: 2 }));
  await post(dir, 'codex', ['wait']);
  assert.deepEqual(listeners(store.db, outDir), { status: 'listening', tool: 'codex' });
  await post(dir, 'puku', ['comments']);
  await post(dir, 'claude', ['comments']);
  assert.deepEqual(JSON.parse(await readFile(path.join(outDir, 'picked-up'), 'utf8')), { by: 'puku', round: 2 });
});

test('listener identity depends on a fresh heartbeat for this window and worker identity on a live claim', async t => {
  const { store } = await project(t);
  const { db } = store;
  const agent = { agentId: 'one', tool: 'codex' };
  writeCursor(db, listenerCursor('review', agent), 1);
  writeCursor(db, listenerCursor('elsewhere', { agentId: 'two', tool: 'claude' }), 1);
  assert.deepEqual(listeners(db, 'review', agent), { status: 'listening', tool: 'codex' });
  writeCursor(db, listenerCursor('review', { agentId: 'two', tool: 'puku' }), 1);
  assert.deepEqual(listeners(db, 'review'), { status: 'listening', tool: null });
  assert.deepEqual(listeners(db, 'review', null, Date.now() + 10_001), { status: 'none', tool: null });

  db.prepare('DELETE FROM cursors').run();
  db.prepare("INSERT INTO sessions (id, tool, agent_id, started_at, heartbeat_at) VALUES ('session', 'puku', 'opaque', 1, 1)").run();
  writeCursor(db, 'listen:opaque', 1);
  assert.equal(listeners(db, 'review').tool, 'puku');
  const task = await store.create({ comment: 'working' });
  await store.claim(task.id, 'session');
  assert.equal(activeWorkers(db)[0].tool, 'puku');
  await store.release(task.id);
  await store.claim(task.id, 'worker-123', { tool: 'codex', leaseMs: 2000 });
  assert.equal(activeWorkers(db)[0].tool, 'codex');
  assert.deepEqual(activeWorkers(db, Date.now() + 2001), []);
  assert.equal(describeEvent({ event: 'picked-up' }).who, 'Agent');
});

test('review signs live and reopened messages, proposals and findings with their saved authors', { skip: !hasBrowser }, async t => {
  const { dir, store, url } = await project(t);
  await fixtureSite(dir);
  const browser = await launchBrowser();
  t.after(() => browser.close());
  for (const tool of ['codex', 'claude']) {
    await runAnnotate({
      browser, url, projectDir: dir, store, outDir: path.join(dir, '.ayna', tool),
      agent: { agentId: tool, tool, agentPid: process.pid, how: 'declared' },
      viewport: { width: 1200, height: 800 },
      onReady: async page => {
        if (tool === 'codex') {
          for (const [agent, selector] of [['codex', '.title'], ['puku', '.lede']]) {
            await post(dir, agent, ['propose', '--selector', selector, '--comment', agent + ' proposal']);
          }
          for (const agent of ['codex', 'puku', 'user']) await post(dir, agent, ['say', agent + ' message']);
          await store.create({ comment: 'user note', url });
          for (const source of ['audit', 'impeccable', 'claude']) {
            await store.create({ status: 'proposed', kind: 'proposal', source, comment: source + ' finding', url });
          }
        }
        const rows = [
          ['codex message', 'Codex'], ['puku message', 'Puku'], ['user message', 'You'],
          ['codex proposal', 'Codex'], ['puku proposal', 'Puku'],
          ['audit finding', 'Ayna'], ['impeccable finding', 'Ayna'], ['claude finding', 'Claude'],
        ];
        if (tool === 'codex') rows.push(['user note', 'You']);
        for (const [text, name] of rows) {
          const row = page.locator('.ayna-ov-line, .ayna-ov-item').filter({ has: page.getByText(text, { exact: true }) });
          await row.locator('b').waitFor({ state: 'visible' });
          assert.equal(await row.locator('b').innerText(), name);
        }
        await page.evaluate(() => window.__aynaReview());
        for (const name of ['Codex', 'Puku']) {
          await page.locator('.ayna-ov-revpin[title^="' + name.toLowerCase() + ' proposal"]').click();
          assert.equal(await page.locator('.ayna-ov-card .ayna-ov-badge').textContent(), name + ' suggests');
          await page.keyboard.press('Escape');
        }
        await page.close();
      },
    });
  }
});

test('Send names the known recipient and an anonymous pickup stays neutral', { skip: !hasBrowser }, async t => {
  const { dir, store, url } = await project(t);
  await fixtureSite(dir);
  const task = await store.create({ comment: 'review this', url, selector: '.title' });
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const outDir = path.join(dir, '.ayna', 'review');
  const opener = { tool: 'user', agentId: 'terminal', agentPid: process.pid, how: 'none' };
  await runAnnotate({
    browser, store, url, outDir, projectDir: dir, agent: opener, viewport: { width: 1200, height: 800 },
    onReady: async page => {
      const send = page.locator('[data-act=send]');
      const label = text => eventually(async () => (await send.textContent()) === text);
      await store.claim(task.id, 'worker-10', { tool: 'puku' });
      await label('Send to Puku');
      await store.release(task.id);
      writeCursor(store.db, listenerCursor(outDir, { tool: 'codex', agentId: 'one' }), 0);
      await label('Send to Codex');
      writeCursor(store.db, listenerCursor(outDir, { tool: 'puku', agentId: 'two' }), 0);
      await label('Send');
      await send.click();
      await page.getByText('Sent — waiting for pickup…', { exact: true }).waitFor();
      store.db.prepare('UPDATE cursors SET seen_at = 0').run();
      await page.getByText(/no session is listening/).waitFor();
      await writeFile(path.join(outDir, 'picked-up'), '123456789');
      await page.getByText('Round picked up — work in progress…', { exact: true }).waitFor();
      assert.equal(await page.locator('.ayna-ov-agents').innerText(), '');
      await page.close();
    },
  });
});
