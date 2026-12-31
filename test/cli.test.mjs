/*
  Drives bin/ayna.mjs as a real process, from a real project directory.

  Everything here was previously untested, and the first pass through it found
  `ayna init` writing its config into the plugin directory instead of the user's
  project — which silently broke the one documented fix for "no target".
*/
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, readFile, mkdir, readdir, rename, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

import { openStore } from '../src/tasks.mjs';
import { tempDir, fixtureSite, hasBrowser } from './helpers.mjs';

const exec = promisify(execFile);
const BIN = path.resolve(fileURLToPath(new URL('../bin/ayna.mjs', import.meta.url)));

/** Run the CLI in `cwd`, never throwing so we can assert on failures too. */
async function ayna(cwd, args, env = {}) {
  try {
    const { stdout, stderr } = await exec('node', [BIN, ...args], {
      cwd,
      timeout: 120_000,
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

describe('cli: configuration', () => {
  test('init writes into the project, not the plugin directory', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const res = await ayna(dir, ['init']);
      assert.equal(res.code, 0, res.stderr);
      assert.ok(existsSync(path.join(dir, 'ayna.config.json')), 'config lands in the project');

      const cfg = JSON.parse(await readFile(path.join(dir, 'ayna.config.json'), 'utf8'));
      assert.ok(cfg.target, 'has a target block');
      assert.ok(Array.isArray(cfg.viewports));
    } finally {
      await dispose();
    }
  });

  test('init refuses to clobber an existing config', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await writeFile(path.join(dir, 'ayna.config.json'), '{"target":{"name":"mine"}}');
      const res = await ayna(dir, ['init']);
      assert.equal(res.code, 0);
      const cfg = JSON.parse(await readFile(path.join(dir, 'ayna.config.json'), 'utf8'));
      assert.equal(cfg.target.name, 'mine', 'the existing config survives');
    } finally {
      await dispose();
    }
  });

  test('refuses to run with no config and no --url, naming both fixes', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const res = await ayna(dir, ['shot']);
      assert.notEqual(res.code, 0, 'must fail rather than shoot the bundled demo');
      const out = res.stdout + res.stderr;
      assert.match(out, /--url/);
      assert.match(out, /ayna init/);
    } finally {
      await dispose();
    }
  });

  test('help works from anywhere and lists the commands', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const res = await ayna(dir, ['--help']);
      assert.equal(res.code, 0);
      // Every command must be discoverable — the review workflow was missing
      // from help entirely, which is most of what ayna does.
      for (const cmd of [
        'shot', 'annotate', 'comments', 'status', 'wait', 'applied',
        'snapshot', 'restore', 'record', 'report', 'loop', 'critique', 'init', 'serve',
      ]) {
        assert.match(res.stdout, new RegExp(cmd));
      }
    } finally {
      await dispose();
    }
  });

  test('the documented single-task command parses and appears in help', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const guide = await readFile(new URL('../AGENTS.md', import.meta.url), 'utf8');
    const example = guide.match(/^ayna (work [^#\n]+)/m);
    assert.ok(example, 'expected an ayna work example in AGENTS.md');
    const args = example[1].trim().split(/\s+/);
    const res = await ayna(dir, [...args, '--help']);
    assert.equal(res.code, 0, res.stderr + res.stdout);
    assert.deepEqual(args, ['work', '--iterations', '1']);
    assert.match(res.stdout, /work --iterations 1\b/);
  });

  test('an unknown command fails loudly', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const res = await ayna(dir, ['frobnicate']);
      assert.notEqual(res.code, 0);
      assert.match(res.stdout + res.stderr, /unknown command/i);
    } finally {
      await dispose();
    }
  });
});

describe('cli: snapshot and restore', () => {
  test('project-root snapshots stay independent across named and shared sessions', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const index = path.join(dir, 'index.html');
    const css = path.join(dir, 'styles.css');
    const added = path.join(dir, 'added.js');
    await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify({ target: { root: '.' } }));
    await writeFile(css, 'original');
    for (const session of ['alpha', 'beta', '']) {
      await writeFile(index, session || 'shared');
      const saved = await ayna(dir, ['snapshot', '--root', '.'], { AYNA_SESSION: session });
      assert.equal(saved.code, 0, saved.stdout + saved.stderr);
      assert.match(saved.stdout, /snapshotted \./);
    }
    for (const session of ['alpha', '', 'beta', 'alpha']) {
      await writeFile(index, 'edited');
      await unlink(css);
      await writeFile(added, 'new');
      const restored = await ayna(dir, ['restore'], { AYNA_SESSION: session });
      assert.equal(restored.code, 0, restored.stdout + restored.stderr);
      assert.match(restored.stdout, /restored \./);
      assert.equal(await readFile(index, 'utf8'), session || 'shared');
      assert.equal(await readFile(css, 'utf8'), 'original');
      assert.ok(!existsSync(added));
    }
  });

  test('a failed replacement keeps the last complete snapshot for each session', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const ui = path.join(dir, 'ui');
    const file = path.join(ui, 'value');
    await mkdir(ui);
    await writeFile(path.join(ui, 'sibling'), 'keep');
    const run = (session, command, root = 'ui', env = {}) =>
      ayna(dir, [command, '--root', root], { AYNA_SESSION: session, ...env });
    for (const session of ['alpha', 'beta']) {
      await writeFile(file, session);
      assert.equal((await run(session, 'snapshot')).code, 0);
    }
    const record = path.join(dir, '.ayna', 'session', 'snapshots', 'alpha.json');
    const before = await readFile(record, 'utf8');
    await writeFile(file, 'edited');
    assert.equal((await run('alpha', 'snapshot', 'missing')).code, 1);

    // Inject the failure in the CLI child only, after writing one real file.
    await writeFile(path.join(dir, 'fail.mjs'), `
      import { promises as fs } from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { join } from 'node:path';
      fs.cp = async (from, to) => {
        await fs.mkdir(to, { recursive: true });
        await fs.copyFile(join(from, 'value'), join(to, 'value'));
        throw new Error('interrupted copy');
      };
      syncBuiltinESMExports();
    `);
    const failed = await run('alpha', 'snapshot', 'ui', { NODE_OPTIONS: '--import=./fail.mjs' });
    assert.equal(failed.code, 1);
    assert.match(failed.stdout + failed.stderr, /interrupted copy/);

    assert.equal(await readFile(record, 'utf8'), before);

    // Stop between publishing the new tree and its record. The next process
    // must still be able to restore the previous pair.
    await writeFile(path.join(dir, 'exit.mjs'), `
      import { promises as fs } from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { basename } from 'node:path';
      const rename = fs.rename;
      fs.rename = async (from, to) => {
        await rename(from, to);
        if (basename(to) === 'alpha') process.exit(86);
      };
      syncBuiltinESMExports();
    `);
    const interrupted = await run('alpha', 'snapshot', 'ui', { NODE_OPTIONS: '--import=./exit.mjs' });
    assert.equal(interrupted.code, 86);
    assert.equal(await readFile(file, 'utf8'), 'edited');
    for (const session of ['alpha', 'beta']) {
      assert.equal((await run(session, 'restore')).code, 0);
      assert.equal(await readFile(file, 'utf8'), session);
      assert.equal(await readFile(path.join(ui, 'sibling'), 'utf8'), 'keep');
    }
    assert.equal((await run('alpha', 'snapshot')).code, 0);
    await writeFile(file, 'later');
    assert.equal((await run('alpha', 'restore')).code, 0);
    assert.equal(await readFile(file, 'utf8'), 'beta');
  });

  test('round-trips edits through the CLI', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const ui = path.join(dir, 'ui');
      await fixtureSite(ui);
      await writeFile(
        path.join(dir, 'ayna.config.json'),
        JSON.stringify({ target: { name: 't', root: 'ui', url: 'http://127.0.0.1:1/' } }),
      );

      assert.equal((await ayna(dir, ['snapshot', '--root', 'ui'])).code, 0);
      await writeFile(path.join(ui, 'styles.css'), 'body{background:red}');
      assert.equal((await ayna(dir, ['restore', '--root', 'ui'])).code, 0);
      assert.match(await readFile(path.join(ui, 'styles.css'), 'utf8'), /system-ui/);
    } finally {
      await dispose();
    }
  });

  test('restore preserves excluded entries inside a UI subdirectory', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const ui = await fixtureSite(path.join(dir, 'ui'));
    await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify({ target: { root: 'ui' } }));
    const markers = ['node_modules', '.ayna', 'packages/widget/.git'];
    for (const rel of markers) {
      await mkdir(path.join(ui, rel), { recursive: true });
      await writeFile(path.join(ui, rel, 'marker'), 'keep');
    }
    const saved = await ayna(dir, ['snapshot', '--root', 'ui']);
    assert.equal(saved.code, 0, saved.stderr);
    await writeFile(path.join(ui, 'styles.css'), 'edited');
    await writeFile(path.join(ui, 'packages/widget/added.js'), 'added');

    const restored = await ayna(dir, ['restore', '--root', 'ui']);
    assert.equal(restored.code, 0, restored.stderr);
    assert.match(await readFile(path.join(ui, 'styles.css'), 'utf8'), /system-ui/);
    assert.ok(!existsSync(path.join(ui, 'packages/widget/added.js')));
    for (const rel of markers) {
      assert.equal(await readFile(path.join(ui, rel, 'marker'), 'utf8'), 'keep');
    }
  });

  test('restore without a snapshot explains itself instead of throwing raw', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const ui = path.join(dir, 'ui');
      await fixtureSite(ui);
      await writeFile(
        path.join(dir, 'ayna.config.json'),
        JSON.stringify({ target: { name: 't', root: 'ui', url: 'http://127.0.0.1:1/' } }),
      );
      const res = await ayna(dir, ['restore', '--root', 'ui']);
      assert.notEqual(res.code, 0);
      assert.match(res.stdout + res.stderr, /snapshot/i);
      assert.ok(existsSync(path.join(ui, 'index.html')), 'the target is left intact');
    } finally {
      await dispose();
    }
  });

  test('the printed restore command uses the captured root even when config points elsewhere', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const env = { AYNA_SESSION: 'review' };
    const ui = path.join(dir, 'ui');
    const other = path.join(dir, 'other');
    await mkdir(ui);
    await mkdir(other);
    await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify({ target: { root: 'ui' } }));
    await writeFile(path.join(ui, 'keep.txt'), 'unrelated');
    await writeFile(path.join(other, 'file.txt'), 'original');

    const saved = await ayna(dir, ['snapshot', '--root', 'other'], env);
    assert.equal(saved.code, 0, saved.stderr);
    assert.match(saved.stdout, /`ayna restore`/);
    await writeFile(path.join(other, 'file.txt'), 'edited');
    const result = await ayna(dir, ['restore'], env);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(await readdir(ui), ['keep.txt']);
    assert.equal(await readFile(path.join(ui, 'keep.txt'), 'utf8'), 'unrelated');
    assert.deepEqual(await readdir(other), ['file.txt'], 'snapshot metadata stays out of the UI');
    assert.equal(await readFile(path.join(other, 'file.txt'), 'utf8'), 'original');
  });

  test('rejects an explicit mismatch before touching either tree and accepts equivalent paths', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const env = { AYNA_SESSION: '' };
    await fixtureSite(path.join(dir, 'ui'));
    await fixtureSite(path.join(dir, 'other'));
    const css = (root) => path.join(dir, root, 'styles.css');
    assert.equal((await ayna(dir, ['snapshot', '--root', 'ui'], env)).code, 0);
    await writeFile(css('ui'), 'edited');
    await writeFile(css('other'), 'unrelated');

    const refused = await ayna(dir, ['restore', '--root', 'other'], env);
    assert.equal(refused.code, 1);
    assert.match(refused.stdout + refused.stderr, /root/i);
    assert.equal(await readFile(css('ui'), 'utf8'), 'edited');
    assert.equal(await readFile(css('other'), 'utf8'), 'unrelated');

    for (const root of ['./ui/', 'ui']) {
      await writeFile(css('ui'), 'another edit');
      assert.equal((await ayna(dir, ['restore', '--root', root], env)).code, 0);
      assert.match(await readFile(css('ui'), 'utf8'), /system-ui/);
    }
  });

  test('a project without a config must name a snapshot target', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const refused = await ayna(dir, ['snapshot']);
    assert.equal(refused.code, 1);
    assert.match(refused.stdout + refused.stderr, /--root/);
    assert.equal(existsSync(path.join(dir, '.ayna')), false);
  });

  test('a missing named snapshot never borrows the shared backup', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const ui = path.join(dir, 'ui');
    await fixtureSite(ui);
    assert.equal((await ayna(dir, ['snapshot', '--root', 'ui'], { AYNA_SESSION: '' })).code, 0);
    await writeFile(path.join(ui, 'styles.css'), 'edited');
    const refused = await ayna(dir, ['restore', '--root', 'ui'], { AYNA_SESSION: 'new' });
    assert.equal(refused.code, 1);
    assert.match(refused.stdout + refused.stderr, /session/i);
    assert.equal(await readFile(path.join(ui, 'styles.css'), 'utf8'), 'edited');
  });

  test('missing or unreadable snapshot metadata leaves both directories intact', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const legacy = path.join(dir, '.ayna', 'session', 'snapshot');
    await fixtureSite(legacy);
    await mkdir(path.join(dir, 'ui'));
    await writeFile(path.join(dir, 'ui', 'keep.txt'), 'unrelated');
    for (const record of [null, '{broken', '{}']) {
      if (record) await writeFile(`${legacy}.json`, record);
      const refused = await ayna(dir, ['restore', '--root', 'ui'], { AYNA_SESSION: '' });
      assert.equal(refused.code, 1);
      assert.match(refused.stdout + refused.stderr, /manual/i);
      assert.equal(await readFile(path.join(dir, 'ui', 'keep.txt'), 'utf8'), 'unrelated');
      assert.ok(existsSync(path.join(legacy, 'styles.css')));
    }
  });

  test('refuses to restore over a replacement directory at the original path', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const ui = path.join(dir, 'ui');
    await fixtureSite(ui);
    assert.equal((await ayna(dir, ['snapshot', '--root', 'ui'])).code, 0);
    await rename(ui, path.join(dir, 'previous'));
    await mkdir(ui);
    await writeFile(path.join(ui, 'keep.txt'), 'replacement');
    const refused = await ayna(dir, ['restore', '--root', 'ui']);
    assert.equal(refused.code, 1);
    assert.equal(await readFile(path.join(ui, 'keep.txt'), 'utf8'), 'replacement');
  });

  test('namespaces snapshot directories by AYNA_SESSION', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const ui = path.join(dir, 'ui');
      await fixtureSite(ui);
      await writeFile(
        path.join(dir, 'ayna.config.json'),
        JSON.stringify({ target: { name: 't', root: 'ui', url: 'http://127.0.0.1:1/' } }),
      );

      await ayna(dir, ['snapshot', '--root', 'ui'], { AYNA_SESSION: 'agent-a' });
      assert.ok(existsSync(path.join(dir, '.ayna', 'session', 'snapshots', 'agent-a')));

      await writeFile(path.join(ui, 'styles.css'), 'body{background:green}');
      await ayna(dir, ['snapshot', '--root', 'ui'], { AYNA_SESSION: 'agent-b' });
      assert.ok(existsSync(path.join(dir, '.ayna', 'session', 'snapshots', 'agent-b')));

      await ayna(dir, ['restore', '--root', 'ui'], { AYNA_SESSION: 'agent-a' });
      assert.match(await readFile(path.join(ui, 'styles.css'), 'utf8'), /system-ui/);

      await ayna(dir, ['restore', '--root', 'ui'], { AYNA_SESSION: 'agent-b' });
      assert.match(await readFile(path.join(ui, 'styles.css'), 'utf8'), /body\{background:green\}/);
    } finally {
      await dispose();
    }
  });
});

describe('cli: session state', () => {
  test('status reports none when nothing has been opened', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const res = await ayna(dir, ['status']);
      assert.equal(res.code, 0);
      assert.equal(JSON.parse(res.stdout.trim()).phase, 'none');
    } finally {
      await dispose();
    }
  });

  test('a pointer left by a dead session reports stale, and wait does not block', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const session = path.join(dir, '.ayna', 'session');
      const old = path.join(dir, '.ayna', 'comments', 'old');
      await mkdir(session, { recursive: true });
      await mkdir(old, { recursive: true });
      await writeFile(path.join(old, 'comments.json'), JSON.stringify({ comments: [] }));
      // A phase that would otherwise make `wait` poll forever.
      await writeFile(path.join(old, 'status.json'), JSON.stringify({ phase: 'reviewing', rejected: 0 }));
      await writeFile(
        path.join(session, 'last-comments.json'),
        // A pid that cannot be running.
        JSON.stringify({ file: path.join(old, 'comments.json'), pid: 999999 }),
      );

      const status = await ayna(dir, ['status']);
      assert.equal(JSON.parse(status.stdout.trim()).phase, 'stale');

      const waited = await ayna(dir, ['wait']);
      assert.equal(waited.code, 0, 'wait must return rather than hang');
      assert.equal(JSON.parse(waited.stdout.trim()).phase, 'stale');

      const applied = await ayna(dir, ['applied']);
      assert.notEqual(applied.code, 0, 'applied must refuse a dead session');
    } finally {
      await dispose();
    }
  });

  test('report needs two rounds before it can show a before/after', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const session = path.join(dir, '.ayna', 'session');
      await mkdir(session, { recursive: true });
      await writeFile(path.join(session, 'journal.json'), JSON.stringify([{ n: 1, score: 5, note: 'x', shots: [] }]));
      const res = await ayna(dir, ['report']);
      assert.equal(res.code, 0);
      assert.match(res.stdout + res.stderr, /two recorded rounds|keep going/i);
    } finally {
      await dispose();
    }
  });
});

describe('cli: concurrency and housekeeping', () => {
  test('two live sessions do not route to each other', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const session = path.join(dir, '.ayna', 'session');
      await mkdir(session, { recursive: true });

      const mk = async (pid, name, phase) => {
        const out = path.join(dir, '.ayna', 'comments', name);
        await mkdir(out, { recursive: true });
        await writeFile(path.join(out, 'comments.json'), JSON.stringify({ comments: [] }));
        await writeFile(path.join(out, 'status.json'), JSON.stringify({ phase }));
        await writeFile(
          path.join(session, `session-${pid}.json`),
          JSON.stringify({ file: path.join(out, 'comments.json'), pid, startedAt: Date.now() }),
        );
      };

      // A dead session, then a live one started later.
      await mk(999999, 'dead', 'reviewing');
      await mk(process.pid, 'live', 'commenting');

      const res = await ayna(dir, ['status']);
      assert.equal(res.code, 0);
      assert.equal(
        JSON.parse(res.stdout.trim()).phase,
        'commenting',
        'the live session wins, not whichever wrote last',
      );
    } finally {
      await dispose();
    }
  });

  test('what ayna keeps is ignored by git from the first run, without overwriting a choice already made', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await exec('git', ['init', '-q'], { cwd: dir });
      await ayna(dir, ['brains']);
      assert.equal(existsSync(path.join(dir, '.ayna')), false, 'a command that keeps nothing leaves no folder');
      assert.equal((await ayna(dir, ['tasks'])).code, 0);
      await writeFile(path.join(dir, '.ayna', 'profile'), 'a signed-in session');
      const { stdout } = await exec('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: dir });
      assert.equal(stdout, '', 'nothing of ayna shows up as untracked');

      const own = path.join(dir, '.ayna', '.gitignore');
      await writeFile(own, 'profile\n');
      await ayna(dir, ['tasks']);
      assert.equal(await readFile(own, 'utf8'), 'profile\n');
    } finally {
      await dispose();
    }
  });

  test('clean drops old runs but never tasks or the login profile', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const make = async (rel, bytes = 'x'.repeat(500)) => {
        await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
        await writeFile(path.join(dir, rel), bytes);
      };
      for (const n of ['a', 'b', 'c', 'd', 'e']) await make(`.ayna/runs/${n}/shot.png`);
      await make('.ayna/tasks/task-0001/task.json', '{"id":"task-0001"}');
      await make('.ayna/profile/Default/Cookies', 'session');

      const res = await ayna(dir, ['clean', '--keep', '2']);
      assert.equal(res.code, 0, res.stderr);

      const left = await (await import('node:fs/promises')).readdir(path.join(dir, '.ayna', 'runs'));
      assert.deepEqual(left.sort(), ['d', 'e'], 'the newest two runs are kept');
      assert.ok(existsSync(path.join(dir, '.ayna', 'tasks', 'task-0001', 'task.json')), 'tasks survive');
      assert.ok(existsSync(path.join(dir, '.ayna', 'profile', 'Default', 'Cookies')), 'the login survives');
    } finally {
      await dispose();
    }
  });
});

/*
  Telling the truth about where something went.

  Both of these commands put something on the user's screen, and both reported
  that they had done it the instant the event was written — with no window open,
  no page, and nobody able to answer. `ayna preview` printed "1 variant on the
  page" against a project whose own `ayna status` said the window was gone, and
  then blocked for five minutes waiting for a reply that could not come.

  It is the same failure as the one the preview feature was built to avoid: a
  preview that lies about what it is showing. The event log is durable, so
  queuing for a window that opens later is fine — calling that "on the page" is
  not.
*/
describe('cli: saying where something actually went', () => {
  const conf = (dir) =>
    writeFile(
      path.join(dir, 'ayna.config.json'),
      JSON.stringify({ target: { name: 't', root: '.', port: 4199 }, viewports: [] }),
    );

  test('preview with no window queues, and says so instead of claiming the page', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await conf(dir);
      const res = await ayna(dir, [
        'preview', '--selector', '.hero h1', '--css', 'font-size: 44px', '--json',
      ]);
      assert.equal(res.code, 0, res.stderr);

      const out = JSON.parse(res.stdout.trim().split('\n')[0]);
      assert.equal(out.ok, true);
      assert.equal(out.variants, 1);
      assert.equal(out.live, false, 'no window is open, and the payload must say so');
    } finally {
      await dispose();
    }
  });

  test('preview does not block for an answer nobody can give', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await conf(dir);
      const started = Date.now();
      // No --no-wait: this is the path that used to sit for the full timeout.
      const res = await ayna(dir, ['preview', '--selector', 'h1', '--css', 'color: red']);
      const took = Date.now() - started;

      assert.equal(res.code, 0, res.stderr);
      assert.ok(took < 30_000, `waited ${took}ms for a window that was never open`);
      assert.ok(!/on the page/.test(res.stdout), `must not claim the page:\n${res.stdout}`);
      assert.match(res.stdout, /no review window is open/);
    } finally {
      await dispose();
    }
  });

  test('say with no window does not claim to be on the page', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await conf(dir);
      const res = await ayna(dir, ['say', 'fixing the nav now', '--json']);
      assert.equal(res.code, 0, res.stderr);

      const out = JSON.parse(res.stdout.trim());
      assert.equal(out.live, false);
      assert.equal(out.text, 'fixing the nav now', 'the message still reaches the log');
    } finally {
      await dispose();
    }
  });

  /*
    The liveness probe is `process.kill(pid, 0)`, so a pointer file naming a pid
    that really is running is indistinguishable from a real window — which is
    exactly what makes it testable without launching Chrome.
  */
  test('with a live window it says the variant is on the page', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await conf(dir);
      const sdir = path.join(dir, '.ayna', 'session');
      await mkdir(sdir, { recursive: true });
      await writeFile(
        path.join(sdir, `session-${process.pid}.json`),
        JSON.stringify({
          pid: process.pid, // alive by definition: it is this test
          startedAt: Date.now(),
          file: path.join(dir, '.ayna', 'comments', 'now', 'comments.json'),
        }),
      );

      const res = await ayna(dir, [
        'preview', '--selector', 'h1', '--css', 'color: red', '--no-wait', '--json',
      ]);
      assert.equal(res.code, 0, res.stderr);
      assert.equal(JSON.parse(res.stdout.trim().split('\n')[0]).live, true);

      const said = await ayna(dir, ['say', 'hello', '--json']);
      assert.equal(JSON.parse(said.stdout.trim()).live, true);
    } finally {
      await dispose();
    }
  });
});

/*
  A typo is not a crash.

  `parseArgs` ran at module scope, above `main()` and outside the catch that
  turns every other failure into one clean line — so `ayna serve --port 4711`
  answered with a Node stack trace full of internal frames. It reads as though
  ayna fell over, when the actual news is that one flag was wrong.
*/
describe('cli: a mistyped flag', () => {
  test('is one line, not a stack trace', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const res = await ayna(dir, ['tasks', '--bogus']);
      assert.equal(res.code, 1);

      const all = res.stdout + res.stderr;
      assert.match(all, /unknown option --bogus/);
      assert.ok(!/parse_args|at checkOptionUsage|node:internal/.test(all), `leaked internals:\n${all}`);
    } finally {
      await dispose();
    }
  });

  test('points at the flag that was probably meant', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const res = await ayna(dir, ['inspect', '--selectors', '.x']);
      assert.match(res.stdout + res.stderr, /did you mean --selector\?/);
    } finally {
      await dispose();
    }
  });

  test('serve takes a --port, since that is the first thing anyone tries', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await conf2(dir);
      const res = await ayna(dir, ['serve', '--port', 'abc']);
      assert.equal(res.code, 1);
      assert.match(res.stdout + res.stderr, /--port wants a number/);
    } finally {
      await dispose();
    }
  });
});

const conf2 = (dir) =>
  writeFile(
    path.join(dir, 'ayna.config.json'),
    JSON.stringify({ target: { name: 't', root: '.', port: 4199 }, viewports: [] }),
  );

/*
  A one-shot command must not open a window just because the project wants to
  watch the loop (#34).

  `loop.headless: false` used to reach `ayna flow`, `qa`, `audit` and the rest,
  so a shell loop over the flows opened a Chrome window per flow that took focus
  and closed again. The page reports what it runs in, so the test can tell a
  headless run from a headed one without looking at the screen.
*/
describe('cli: flows run headless', { skip: !hasBrowser && 'AYNA_SKIP_BROWSER set' }, () => {
  const PAGE = `<!doctype html><title>t</title><body><script>
    document.body.textContent = (/Headless/.test(navigator.userAgent) ? 'HEADLESS' : 'HEADED') + ' w=' + innerWidth;
  </script></body>`;

  async function project({ flow }) {
    const { dir, dispose } = await tempDir();
    const srv = http.createServer((_, res) => res.end(PAGE));
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    await writeFile(
      path.join(dir, 'ayna.config.json'),
      JSON.stringify({ target: { name: 't', root: '.' }, loop: { headless: false } }),
    );
    await writeFile(path.join(dir, 'flow.json'), JSON.stringify(flow));
    return {
      dir,
      url: `http://127.0.0.1:${srv.address().port}/`,
      dispose: async () => {
        srv.close();
        await dispose();
      },
    };
  }

  test('loop.headless: false does not make a flow open a window', async () => {
    const p = await project({ flow: { name: 'mode', steps: [{ do: 'expect', text: 'HEADLESS' }] } });
    try {
      const res = await ayna(p.dir, ['flow', 'flow.json', '--url', p.url, '--fresh-profile']);
      assert.equal(res.code, 0, res.stderr);
      assert.match(res.stdout, /all 1 steps completed/, `the flow ran headed:\n${res.stdout}`);
    } finally {
      await p.dispose();
    }
  });

  test("a flow runs at its own viewport, not the config's first one", async () => {
    const p = await project({
      flow: { name: 'phone', viewport: { width: 390, height: 844 }, steps: [{ do: 'expect', text: 'w=390' }] },
    });
    try {
      const res = await ayna(p.dir, ['flow', 'flow.json', '--url', p.url, '--fresh-profile']);
      assert.equal(res.code, 0, res.stderr);
      assert.match(res.stdout, /all 1 steps completed/, `the flow ignored its viewport:\n${res.stdout}`);
    } finally {
      await p.dispose();
    }
  });

  test('a flow whose step fails exits non-zero, so a script or CI can see it', async () => {
    const p = await project({ flow: { name: 'fails', steps: [{ do: 'expect', text: 'NOT ON THE PAGE' }] } });
    try {
      const res = await ayna(p.dir, ['flow', 'flow.json', '--url', p.url, '--fresh-profile']);
      assert.match(res.stdout, /stopped at step 1/);
      assert.equal(res.code, 1, 'a failed flow exited 0');
    } finally {
      await p.dispose();
    }
  });

  test('a viewport that is not two whole numbers is refused before running', async () => {
    const p = await project({ flow: { name: 'bad', viewport: { width: '390' }, steps: [{ do: 'expect', text: 'x' }] } });
    try {
      const res = await ayna(p.dir, ['flow', 'flow.json', '--url', p.url, '--fresh-profile']);
      assert.notEqual(res.code, 0);
      assert.match(res.stdout + res.stderr, /`viewport` should be/);
    } finally {
      await p.dispose();
    }
  });
});

describe('CLI brain selection', () => {
  for (const command of ['loop', 'critique']) {
    test(`${command} rejects unsupported brains before running any provider`, async (t) => {
      const { dir, dispose } = await tempDir();
      t.after(dispose);
      const cmd = path.join(dir, 'provider');
      await writeFile(cmd, '#!/bin/sh\necho called >> calls\nexit 1\n', { mode: 0o755 });
      const flagged = ['codex', 'cursor'];
      const brains = Object.fromEntries([...flagged, 'custom'].map((name) => [name, { cmd }]));
      const cfg = { brain: 'custom', brains };
      await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify(cfg));
      for (const name of [...flagged, 'custom']) {
        const flags = name === 'custom' ? [] : ['--brain', name];
        const res = await ayna(dir, [command, ...flags], { AYNA_CLAUDE_BIN: cmd, AYNA_PUKU_BIN: cmd });
        assert.equal(res.code, 1);
        assert.match(res.stderr + res.stdout, new RegExp(`${command} supports .*ayna work --brain ${name}`));
        assert.equal(existsSync(path.join(dir, 'calls')), false);
      }
    });
  }
});

test('work attempts one task with --iterations 1 and drains the queue by default', { skip: !hasBrowser }, async () => {
  for (const limited of [true, false]) {
    const { dir, dispose } = await tempDir();
    const store = await openStore(dir);
    try {
      await fixtureSite(path.join(dir, 'site'));
      const brain = { cmd: process.execPath, args: ['-e', "require('node:fs').appendFileSync('calls', 'x')"] };
      await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify({
        target: { root: 'site', port: 0 },
        brains: { fixture: brain },
      }));
      for (const comment of ['first', 'second']) await store.create({ comment, status: 'open' });

      const args = ['work', '--brain', 'fixture', '--json'];
      if (limited) args.push('--iterations', '1');
      const res = await ayna(dir, args);
      assert.equal(res.code, 0, res.stderr + res.stdout);
      assert.equal(await readFile(path.join(dir, 'calls'), 'utf8'), limited ? 'x' : 'xx');
      assert.deepEqual((await store.list()).map((task) => task.status), ['applied', limited ? 'open' : 'applied']);
    } finally {
      store.db.close();
      await dispose();
    }
  }
});

test('loop and critique send every turn to the configured CLI', { skip: !hasBrowser }, async (t) => {
  const { dir, dispose } = await tempDir();
  t.after(dispose);
  await fixtureSite(path.join(dir, 'site'));
  const cmd = path.join(dir, 'chosen');
  const cfg = {
    target: { root: 'site', port: 0 },
    brains: { claude: { cmd }, puku: { cmd }, grok: { cmd }, opencode: { cmd }, antigravity: { cmd } },
    viewports: [{ name: 'desktop', width: 800, height: 600 }],
  };
  await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify(cfg));
  await writeFile(cmd, `#!${process.execPath}
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    if (args[0] === '--version') {
      fs.appendFileSync('calls', '--version\\n');
      console.log('stub 1.0');
    } else {
      const prompt = fs.readFileSync(0, 'utf8') || args.at(-1);
      fs.appendFileSync('calls', prompt.split('\\n')[0] + '\\n');
      let result;
      const editTurn = prompt.startsWith('You are the implementer');
      if (args[0] === 'run' && (editTurn === args.includes('--agent'))) process.exit(3);
      if (args.includes('--permission-mode') && !args.includes('--allowedTools')) {
        const mode = args[args.indexOf('--permission-mode') + 1];
        if (mode !== (editTurn ? 'acceptEdits' : 'plan')) process.exit(4);
      }
      if (editTurn) {
        fs.appendFileSync('site/styles.css', '.title { font-size: 36px }');
        result = 'Updated the heading.';
      } else if (prompt.startsWith('You are the verifier')) {
        result = { improved: true, regressions: [], notes: 'Updated.' };
      } else {
        result = { score: 5, verdict: 'Small heading', issues: [{ id: 'size', area: 'heading', severity: 'minor', problem: 'Small heading', fix: 'Enlarge it' }] };
      }
      if (args[0] === 'run') {
        const file = args[args.indexOf('--file') + 1];
        if (!args.includes('--file') || !fs.existsSync(file)) process.exit(2);
        const messageID = 'final';
        for (const event of [
          { type: 'step_start', part: { messageID } },
          { type: 'text', part: { messageID, text: JSON.stringify(result) } },
          { type: 'step_finish', part: { messageID, reason: 'stop' } },
        ]) console.log(JSON.stringify(event));
      } else if (args.includes('--settings') || args.includes('--mode')) {
        if (editTurn !== args.includes('accept-edits') || editTurn === args.includes('--settings')) process.exit(5);
        console.log(JSON.stringify(editTurn
          ? { status: 'SUCCESS' }
          : { status: 'SUCCESS', structured_output: result }));
      } else {
        console.log(JSON.stringify({ result }));
      }
    }
  `, { mode: 0o755 });

  const missing = path.join(dir, 'wrong executable');
  const env = { AYNA_CLAUDE_BIN: missing, AYNA_PUKU_BIN: missing };
  for (const [command, brain, expected] of [
    ['loop', 'claude', ['--version', 'design critic', 'implementer', 'verifier']],
    ['critique', 'puku', ['--version', 'design critic']],
    ['loop', 'grok', ['--version', 'design critic', 'implementer', 'verifier']],
    ['loop', 'opencode', ['--version', 'design critic', 'implementer', 'verifier']],
    ['loop', 'antigravity', ['--version', 'design critic', 'implementer', 'verifier']],
    ['critique', 'antigravity', ['--version', 'design critic']],
    ['critique', 'grok', ['--version', 'design critic']],
    ['critique', 'opencode', ['--version', 'design critic']],
  ]) {
    await writeFile(path.join(dir, 'calls'), '');
    const res = await ayna(dir, [command, '--brain', brain, '--iterations', '1'], env);
    assert.equal(res.code, 0, res.stdout + res.stderr);
    const calls = (await readFile(path.join(dir, 'calls'), 'utf8')).trim().split('\n');
    assert.equal(calls.length, expected.length, res.stdout + res.stderr);
    expected.forEach((role, i) => assert.ok(calls[i].includes(role), calls[i]));
  }
});

async function verificationProject(t, target) {
  const { openStore } = await import('../src/tasks.mjs');
  const { dir, dispose } = await tempDir();
  const store = await openStore(dir);
  t.after(async () => { store.db.close(); await dispose(); });
  const fixture = { cmd: process.execPath, args: ['-e', "require('node:fs').appendFileSync('calls', 'x')"] };
  await writeFile(path.join(dir, 'ayna.config.json'), JSON.stringify({ target, brains: { fixture } }));
  const create = url => store.create({ url, comment: 'covered: Save', selector: 'button#save' });
  return { dir, store, create };
}

test('work refuses to edit if target startup fails', async t => {
  const { dir, store, create } = await verificationProject(t, { port: -1 });
  const task = await create('/app');
  const result = await ayna(dir, ['work', '--brain', 'fixture']);
  assert.equal(result.code, 1);
  assert.match(result.stdout + result.stderr, /target/i);
  assert.equal(existsSync(path.join(dir, 'calls')), false);
  assert.deepEqual(await store.get(task.id), task);
});

test('verify and work keep inaccessible routes pending while a clear route closes', { skip: !hasBrowser }, async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/private') return res.writeHead(302, { Location: '/login' }).end();
    res.writeHead(req.url === '/error' ? 500 : 200, { 'Content-Type': 'text/html' });
    res.end(req.url === '/login' ? '<form><input type="password"></form>' : '<button id="save">Save</button>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const { dir, create, store } = await verificationProject(t, { url });
  const blocked = await create(url + '/private');
  const error = await create('/error');
  const clear = await create('/clear');
  const res = await ayna(dir, ['verify', '--headless', '--json']);
  assert.equal(res.code, 0, res.stderr);
  const { verdicts } = JSON.parse(res.stdout);
  assert.equal(verdicts.find(v => v.id === blocked.id).unavailable, 'authentication');
  assert.match(verdicts.find(v => v.id === error.id).why, /500/);
  assert.deepEqual(await store.get(blocked.id), blocked);
  assert.deepEqual(await store.get(error.id), error);
  assert.equal((await store.get(clear.id)).status, 'obsolete');

  const worker = await ayna(dir, ['work', '--brain', 'fixture', '--iterations', '1', '--json']);
  assert.equal(worker.code, 0, worker.stderr);
  assert.equal(JSON.parse(worker.stdout).tasks[0].outcome, 'deferred');
  assert.equal(existsSync(path.join(dir, 'calls')), false);
  assert.equal((await store.get(blocked.id)).status, 'open');
});
