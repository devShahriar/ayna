// Live #38 check. Each provider runs one production critique/edit/verify iteration on its own site.
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { runLoop } from '../src/loop.mjs';

const names = process.argv.slice(2);
if (!names.length || !names.every((name) => ['grok', 'opencode', 'antigravity'].includes(name))) {
  throw new Error('Usage: node scripts/probe-headless-loop.mjs [grok opencode antigravity]');
}
for (const name of names) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ayna-live-loop-'));
  const site = path.join(dir, 'site');
  await mkdir(site);
  await writeFile(path.join(site, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Cafe hours</title><link rel="stylesheet" href="style.css"><main><h1>Cafe hours</h1><p>Open daily from 8 AM to 4 PM.</p></main>');
  await writeFile(path.join(site, 'style.css'), 'body { background: white; color: #eee; } main { width: 1100px; } h1 { font-size: 8px; }');
  await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify({
    target: { root: 'site', name: 'Cafe hours', port: 0 },
    viewports: [{ name: 'mobile', width: 390, height: 640 }],
    goal: 'Make the cafe hours readable on a phone. Improve the text contrast and heading size. Fit the page to the viewport.',
    loop: { targetScore: 11, iterations: 1, verify: true },
  }));
  console.log(name, 'fixture:', dir);
  try {
    const cfg = await loadConfig(dir);
    const result = await runLoop(cfg, { brain: name });
    const [iter] = result.iterations;
    const before = iter?.before?.shots?.[0]?.file;
    const after = iter?.after?.shots?.[0]?.file;
    const visualChange = Boolean(before && after && !(await readFile(before)).equals(await readFile(after)));
    const completed = Boolean(iter?.critique?.issues?.length && iter.changes?.length && visualChange &&
      typeof iter.verdict?.improved === 'boolean' && !iter.error && !iter.inconclusive);
    console.log(JSON.stringify({ name, completed, visualChange, reverted: iter?.reverted, runDir: result.runDir, stopReason: result.stopReason }));
    if (!completed) process.exitCode = 1;
  } catch (err) {
    console.error(name, err.message);
    process.exitCode = 1;
  }
}
