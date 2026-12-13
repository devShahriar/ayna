// Manual live check for issue #38. Run from a terminal signed in to the CLIs being tested.
// Usage: node scripts/probe-headless-workers.mjs [grok antigravity opencode cursor codex]
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brainFor, runBrain } from '../src/worker.mjs';

const candidates = {
  grok: brainFor({}, 'grok'),
  antigravity: brainFor({}, 'antigravity'),
  opencode: brainFor({}, 'opencode'),
  cursor: brainFor({}, 'cursor'),
  codex: brainFor({}, 'codex'),
};
const names = process.argv.length > 2 ? process.argv.slice(2) : ['grok', 'antigravity', 'opencode', 'cursor', 'codex'];
if (!names.every((name) => Object.hasOwn(candidates, name))) {
  throw new Error('Choose from: ' + Object.keys(candidates).join(', '));
}

for (const name of names) {
  const { cmd, args } = candidates[name];
  const dir = await mkdtemp(path.join(tmpdir(), 'ayna-worker-probe-'));
  const report = { name, cmd, args, verified: false };
  try {
    const options = { cwd: dir, encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] };
    report.executable = await realpath(execFileSync('which', [cmd], options).trim());
    try {
      report.version = execFileSync(cmd, ['--version'], options).trim();
    } catch (error) {
      report.versionError = error.message.slice(0, 300);
    }
    execFileSync('git', ['init', '-q'], options);
    const marker = path.join(dir, 'marker.txt');
    await writeFile(marker, 'before\n');
    execFileSync('git', ['add', '--', 'marker.txt'], options);
    const baseline = execFileSync('git', ['write-tree'], options).trim();
    const prompt = 'Edit marker.txt now. Replace "before" with the literal word "after". Preserve the trailing newline. Only edit marker.txt.';
    const result = await runBrain({ name, cmd, args }, prompt, { cwd: dir, timeoutMs: 90000 });
    report.exit = result.code ?? null;
    try {
      report.contents = await readFile(marker, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      report.contents = null;
    }
    report.files = execFileSync('git', ['diff', '--name-status', baseline, '--'], options).trim();
    report.otherFiles = execFileSync('git', ['ls-files', '--others'], options).trim();
    report.verified = result.ok && report.contents === 'after\n' && report.files === 'M\tmarker.txt' && !report.otherFiles;
    if (!report.verified) report.diagnostic = (result.error || result.err || result.out).trim().slice(-1200);
  } catch (err) {
    report.diagnostic = err.message.slice(0, 1200);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  console.log(JSON.stringify(report));
  if (!report.verified) process.exitCode = 1;
}
