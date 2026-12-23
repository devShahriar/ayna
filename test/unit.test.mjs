import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, mkdir, lstat, symlink, unlink, readdir } from 'node:fs/promises';
import path from 'node:path';

import { loadConfig, DEFAULT_CONFIG } from '../src/config.mjs';
import { snapshot, restore, changedFiles } from '../src/snapshot.mjs';
import { serveStatic } from '../src/server.mjs';
import { startTarget } from '../src/target.mjs';
import { writeReport } from '../src/report.mjs';
import { scanInJs } from '../src/annotate.mjs';
import { tempDir, fixtureSite } from './helpers.mjs';

describe('config', () => {
  test('falls back to defaults when no config file exists', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const cfg = await loadConfig(dir);
      assert.equal(cfg.loop.iterations, DEFAULT_CONFIG.loop.iterations);
      assert.equal(cfg.target.root, DEFAULT_CONFIG.target.root);
      assert.equal(cfg.rootDir, dir);
    } finally {
      await dispose();
    }
  });

  test('merges a partial user config without dropping sibling defaults', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await writeFile(
        path.join(dir, 'ayna.config.json'),
        JSON.stringify({ target: { root: 'app' }, loop: { iterations: 7 } }),
      );
      const cfg = await loadConfig(dir);
      assert.equal(cfg.target.root, 'app', 'user value wins');
      assert.equal(cfg.target.port, DEFAULT_CONFIG.target.port, 'sibling default survives');
      assert.equal(cfg.loop.iterations, 7);
      assert.equal(cfg.loop.verify, DEFAULT_CONFIG.loop.verify, 'nested sibling default survives');
    } finally {
      await dispose();
    }
  });

  test('arrays are replaced wholesale, not merged element-wise', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await writeFile(
        path.join(dir, 'ayna.config.json'),
        JSON.stringify({ viewports: [{ name: 'only', width: 800, height: 600 }] }),
      );
      const cfg = await loadConfig(dir);
      assert.equal(cfg.viewports.length, 1);
      assert.equal(cfg.viewports[0].name, 'only');
    } finally {
      await dispose();
    }
  });

  test('malformed JSON does not crash the loader', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await writeFile(path.join(dir, 'ayna.config.json'), '{ not json');
      const cfg = await loadConfig(dir);
      assert.equal(cfg.target.root, DEFAULT_CONFIG.target.root);
    } finally {
      await dispose();
    }
  });
});

describe('snapshot / restore', () => {
  test('a failed snapshot keeps the previous iteration available for rollback', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const target = await fixtureSite(path.join(dir, 'ui'));
    const snap = await snapshot(target, path.join(dir, 'snap'));
    await writeFile(path.join(target, 'styles.css'), 'edited');
    await assert.rejects(snapshot(path.join(dir, 'missing'), snap), { code: 'ENOENT' });
    assert.deepEqual((await changedFiles(snap, target)).map(change => change.file), ['styles.css']);
    await restore(snap, target);
    assert.match(await readFile(path.join(target, 'styles.css'), 'utf8'), /system-ui/);
  });

  test('restore undoes edits, additions and deletions', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const target = path.join(dir, 'ui');
      await fixtureSite(target);
      const snap = path.join(dir, 'snap');
      await snapshot(target, snap);

      await writeFile(path.join(target, 'styles.css'), 'body{background:red}');
      await writeFile(path.join(target, 'extra.css'), '/* new */');

      await restore(snap, target);

      const css = await readFile(path.join(target, 'styles.css'), 'utf8');
      assert.match(css, /system-ui/, 'edited file is back to original');
      await assert.rejects(
        () => readFile(path.join(target, 'extra.css'), 'utf8'),
        'file added after the snapshot is gone',
      );
    } finally {
      await dispose();
    }
  });

  test('changedFiles reports modified, added and deleted', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const target = path.join(dir, 'ui');
      await fixtureSite(target);
      const snap = path.join(dir, 'snap');
      await snapshot(target, snap);

      await writeFile(path.join(target, 'styles.css'), 'body{background:red}');
      await writeFile(path.join(target, 'added.css'), 'x');
      const { rm } = await import('node:fs/promises');
      await rm(path.join(target, 'index.html'));

      const changes = await changedFiles(snap, target);
      const byFile = Object.fromEntries(changes.map((c) => [c.file, c.kind]));
      assert.equal(byFile['styles.css'], 'modified');
      assert.equal(byFile['added.css'], 'added');
      assert.equal(byFile['index.html'], 'deleted');
    } finally {
      await dispose();
    }
  });

  test('an untouched tree reports no changes', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const target = path.join(dir, 'ui');
      await fixtureSite(target);
      const snap = path.join(dir, 'snap');
      await snapshot(target, snap);
      assert.deepEqual(await changedFiles(snap, target), []);
    } finally {
      await dispose();
    }
  });

  test('a loop snapshot inside the project survives comparison and repeated rollback', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const iter = path.join(dir, '.ayna', 'runs', 'test', 'iter-01');
    const snap = path.join(iter, 'snapshot');
    const index = path.join(dir, 'index.html');
    const deleted = path.join(dir, 'deleted');
    const added = path.join(dir, 'added');
    await mkdir(iter, { recursive: true });
    await writeFile(path.join(iter, 'report'), 'keep');
    await writeFile(index, 'original');
    await writeFile(deleted, 'saved');
    assert.equal(await snapshot(dir, snap), snap);
    assert.deepEqual((await readdir(snap)).sort(), ['deleted', 'index.html']);
    for (let i = 0; i < 2; i++) {
      await writeFile(index, 'edited');
      await unlink(deleted);
      await writeFile(added, 'new');
      const changes = await changedFiles(snap, dir);
      assert.deepEqual(changes.map((change) => [change.file, change.kind]).sort(), [
        ['added', 'added'], ['deleted', 'deleted'], ['index.html', 'modified'],
      ]);
      await restore(snap, dir);
      assert.equal(await readFile(index, 'utf8'), 'original');
      assert.equal(await readFile(deleted, 'utf8'), 'saved');
      await assert.rejects(lstat(added), { code: 'ENOENT' });
      assert.equal(await readFile(path.join(iter, 'report'), 'utf8'), 'keep');
    }
  });

  test('a project with only excluded entries has a usable empty snapshot', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    await writeFile(path.join(dir, '.git'), 'gitdir: ../worktree');
    await mkdir(path.join(dir, 'node_modules'));
    const snap = await snapshot(dir, path.join(dir, '.ayna', 'snapshot'));
    assert.deepEqual(await readdir(snap), []);
    await writeFile(path.join(dir, 'added'), 'remove');
    await restore(snap, dir);
    assert.deepEqual((await readdir(dir)).sort(), ['.ayna', '.git', 'node_modules']);
  });

  test('a backup inside a lookalike .ayna-copy folder is refused', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const snap = path.join(dir, '.ayna-copy', 'snapshot');
    await mkdir(snap, { recursive: true });
    await writeFile(path.join(snap, 'value'), 'previous');
    await assert.rejects(snapshot(dir, snap), /subdirectory of self|inside/i);
    assert.equal(await readFile(path.join(snap, 'value'), 'utf8'), 'previous');
  });

  test('a project root keeps the latest excluded state at every depth across restores', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const target = path.join(dir, 'repo');
    const snap = path.join(dir, 'snap');
    const nested = path.join('packages', 'app', 'vendor', 'widget');
    const ignored = ['.git', 'node_modules', '.ayna'];
    const paths = [...ignored, ...ignored.map((name) => path.join(nested, name))];
    for (const rel of paths) {
      await mkdir(path.join(target, rel), { recursive: true });
      await writeFile(path.join(target, rel, 'marker'), 'before');
    }
    const source = path.join(target, nested, 'index.js');
    await writeFile(source, 'original');
    await snapshot(target, snap);
    for (const rel of paths) {
      await assert.rejects(lstat(path.join(snap, rel)), { code: 'ENOENT' });
      await writeFile(path.join(target, rel, 'marker'), 'latest');
    }
    await writeFile(source, 'edited');
    for (let i = 0; i < 2; i++) {
      await restore(snap, target);
      assert.equal(await readFile(source, 'utf8'), 'original');
      for (const rel of paths) {
        assert.equal(await readFile(path.join(target, rel, 'marker'), 'utf8'), 'latest');
      }
    }
  });

  test('keeps new parents of excluded entries and removes ordinary siblings', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const target = await fixtureSite(path.join(dir, 'ui'));
    const inode = (await lstat(target, { bigint: true })).ino;
    const snap = await snapshot(target, path.join(dir, 'snap'));
    await unlink(path.join(target, 'index.html'));
    const widget = path.join(target, 'new', 'widget');
    await mkdir(path.join(widget, '.ayna'), { recursive: true });
    await writeFile(path.join(widget, '.ayna', 'marker'), 'keep');
    await writeFile(path.join(widget, '.git'), 'gitdir: fake');
    await writeFile(path.join(widget, 'extra.js'), 'remove');
    await fixtureSite(path.join(widget, 'build'));

    await restore(snap, target);
    assert.equal((await lstat(target, { bigint: true })).ino, inode);
    assert.match(await readFile(path.join(target, 'index.html'), 'utf8'), /A headline/);
    assert.equal(await readFile(path.join(widget, '.git'), 'utf8'), 'gitdir: fake');
    assert.equal(await readFile(path.join(widget, '.ayna', 'marker'), 'utf8'), 'keep');
    await assert.rejects(lstat(path.join(widget, 'extra.js')), { code: 'ENOENT' });
    await assert.rejects(lstat(path.join(widget, 'build')), { code: 'ENOENT' });
  });

  test('removes a directory symlink without touching its destination', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const target = await fixtureSite(path.join(dir, 'ui'));
    const snap = await snapshot(target, path.join(dir, 'snap'));
    const outside = await fixtureSite(path.join(dir, 'outside'));
    const link = path.join(target, 'link');
    await symlink(outside, link, 'dir');
    await restore(snap, target);
    await assert.rejects(lstat(link), { code: 'ENOENT' });
    assert.match(await readFile(path.join(outside, 'index.html'), 'utf8'), /A headline/);
  });

  test('refuses a file replacement that would destroy excluded state before any cleanup', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const target = await fixtureSite(path.join(dir, 'ui'));
    const snap = await snapshot(target, path.join(dir, 'snap'));
    const file = path.join(target, 'styles.css');
    await unlink(file);
    const protectedDir = path.join(file, 'nested', 'node_modules');
    await mkdir(protectedDir, { recursive: true });
    await writeFile(path.join(protectedDir, 'marker'), 'keep');
    await writeFile(path.join(target, 'index.html'), 'edited');
    await writeFile(path.join(file, 'extra'), 'added');

    await assert.rejects(restore(snap, target), /styles\.css.*excluded/i);
    assert.equal(await readFile(path.join(target, 'index.html'), 'utf8'), 'edited');
    assert.equal(await readFile(path.join(file, 'extra'), 'utf8'), 'added');
    assert.equal(await readFile(path.join(protectedDir, 'marker'), 'utf8'), 'keep');
  });
});

describe('static server', () => {
  test('serves index.html for the directory root', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await fixtureSite(dir);
      const server = await serveStatic(dir, 4400);
      try {
        const res = await fetch(server.url);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('content-type'), /text\/html/);
        assert.match(await res.text(), /A headline that is long enough/);
      } finally {
        await server.close();
      }
    } finally {
      await dispose();
    }
  });

  test('sends no-store so edits are never served stale', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await fixtureSite(dir);
      const server = await serveStatic(dir, 4401);
      try {
        const res = await fetch(new URL('/styles.css', server.url));
        assert.match(res.headers.get('cache-control'), /no-store/);
      } finally {
        await server.close();
      }
    } finally {
      await dispose();
    }
  });

  test('404s a missing file', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await fixtureSite(dir);
      const server = await serveStatic(dir, 4402);
      try {
        assert.equal((await fetch(new URL('/nope.css', server.url))).status, 404);
      } finally {
        await server.close();
      }
    } finally {
      await dispose();
    }
  });

  test('refuses to serve outside the target directory', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const site = path.join(dir, 'site');
      await fixtureSite(site);
      await writeFile(path.join(dir, 'secret.txt'), 'do not serve me');
      const server = await serveStatic(site, 4403);
      try {
        const res = await fetch(new URL('/..%2Fsecret.txt', server.url));
        assert.notEqual(res.status, 200, 'traversal must not succeed');
        assert.doesNotMatch(await res.text(), /do not serve me/);
      } finally {
        await server.close();
      }
    } finally {
      await dispose();
    }
  });

  test('serves index.html for a client-side route so a review reload works', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await fixtureSite(dir);
      const server = await serveStatic(dir, 4405);
      try {
        const res = await fetch(new URL('/d/d-835f8b1a49a73b39', server.url));
        assert.equal(res.status, 200, 'SPA deep route falls back to the shell');
        assert.match(await res.text(), /A headline that is long enough/);
      } finally {
        await server.close();
      }
    } finally {
      await dispose();
    }
  });

  test('a missing asset still 404s loudly rather than returning HTML', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await fixtureSite(dir);
      const server = await serveStatic(dir, 4406);
      try {
        for (const missing of ['/app.js', '/logo.png', '/styles/main.css']) {
          assert.equal((await fetch(new URL(missing, server.url))).status, 404, missing);
        }
      } finally {
        await server.close();
      }
    } finally {
      await dispose();
    }
  });

  test('falls forward to a free port when the preferred one is taken', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await fixtureSite(dir);
      const first = await serveStatic(dir, 4404);
      const second = await serveStatic(dir, 4404);
      try {
        assert.notEqual(first.url, second.url);
        assert.equal((await fetch(second.url)).status, 200);
      } finally {
        await first.close();
        await second.close();
      }
    } finally {
      await dispose();
    }
  });
});

describe('startTarget', () => {
  test('rejects immediately when startCommand exits prematurely instead of hanging for 60s', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const cfg = {
        rootDir: dir,
        target: {
          startCommand: 'node -e "process.exit(1)"',
          port: 4999,
        },
      };
      const start = Date.now();
      await assert.rejects(
        () => startTarget(cfg),
        /the dev command exited with code 1 before/,
      );
      assert.ok(Date.now() - start < 5000, 'should fail quickly without waiting 60s');
    } finally {
      await dispose();
    }
  });

  test('cleans up detached process group on close', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const serverCode = `
        import http from 'node:http';
        const server = http.createServer((req, res) => { res.end('ok'); });
        server.listen(4998, '127.0.0.1');
      `;
      await writeFile(path.join(dir, 'server.mjs'), serverCode);
      const cfg = {
        rootDir: dir,
        target: {
          startCommand: 'node server.mjs',
          port: 4998,
        },
      };
      const handle = await startTarget(cfg);
      assert.equal(await handle.ensureUp(), true);
      await handle.close();
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(await handle.ensureUp(), false);
    } finally {
      await dispose();
    }
  });
});

describe('report', () => {
  const cfg = { target: { name: 'test' } };

  test('renders before/after for a normal iteration', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const iterations = [
        {
          n: 1,
          before: { shots: [{ viewport: 'desktop', file: path.join(dir, 'b.png') }] },
          after: { shots: [{ viewport: 'desktop', file: path.join(dir, 'a.png') }] },
          critique: { score: 6, verdict: 'ok', issues: [{ id: '1', severity: 'major', area: 'color', problem: 'p', fix: 'f' }] },
          changes: [{ file: 'styles.css', kind: 'modified' }],
        },
      ];
      const file = await writeReport({ cfg, runId: 'r', runDir: dir, iterations, stopReason: 'done', totalCost: 0 });
      const html = await readFile(file, 'utf8');
      assert.match(html, /b\.png/);
      assert.match(html, /a\.png/);
      assert.match(html, /styles\.css/);
    } finally {
      await dispose();
    }
  });

  test('an iteration that threw still renders instead of crashing the report', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const iterations = [{ n: 1, error: 'browser closed unexpectedly' }];
      const file = await writeReport({ cfg, runId: 'r', runDir: dir, iterations, stopReason: 'failed', totalCost: 0 });
      const html = await readFile(file, 'utf8');
      assert.match(html, /failed/);
      assert.match(html, /browser closed unexpectedly/);
    } finally {
      await dispose();
    }
  });

  test('escapes HTML in model-authored text', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const iterations = [{ n: 1, error: '<script>alert(1)</script>' }];
      const file = await writeReport({ cfg, runId: 'r', runDir: dir, iterations, stopReason: 'x', totalCost: 0 });
      const html = await readFile(file, 'utf8');
      assert.doesNotMatch(html, /<script>alert/);
      assert.match(html, /&lt;script&gt;/);
    } finally {
      await dispose();
    }
  });
});

describe('portable source scan (used where grep is unavailable, e.g. Windows)', () => {
  test('finds the needle with file:line:preview, like grep -rn', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const { mkdir } = await import('node:fs/promises');
      await mkdir(path.join(dir, 'src'), { recursive: true });
      await writeFile(path.join(dir, 'src', 'page.html'), 'line one\n<h1 class="hero-title">Hi</h1>\nline three\n');
      const out = await scanInJs(dir, 'hero-title');
      assert.equal(out.length, 1);
      const location = `${path.join(dir, 'src', 'page.html')}:2:`;
      assert.ok(out[0].startsWith(location), 'reports the full path and correct 1-based line number');
      assert.match(out[0].slice(location.length), /hero-title/);
    } finally {
      await dispose();
    }
  });

  test('skips node_modules and binary-ish files', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const { mkdir } = await import('node:fs/promises');
      await mkdir(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
      await mkdir(path.join(dir, 'app'), { recursive: true });
      await writeFile(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'const needle_x = 1;');
      await writeFile(path.join(dir, 'app', 'logo.png'), 'needle_x binary');
      await writeFile(path.join(dir, 'app', 'real.css'), '.needle_x { color: red }');
      const out = await scanInJs(dir, 'needle_x');
      assert.equal(out.length, 1, 'only the real source file');
      assert.match(out[0], /real\.css/);
    } finally {
      await dispose();
    }
  });

  test('returns nothing rather than throwing when there is no match', async () => {
    const { dir, dispose } = await tempDir();
    try {
      await fixtureSite(dir);
      assert.deepEqual(await scanInJs(dir, 'definitely-not-present-anywhere'), []);
    } finally {
      await dispose();
    }
  });
});

test('the overlay checks for a sign-in page the same way as everything else', async () => {
  const { looksLikeSignIn } = await import('../src/signin.mjs');
  const overlay = await readFile(new URL('../src/overlay.js', import.meta.url), 'utf8');
  const flat = (s) => s.replace(/\s+/g, ' ').trim();
  assert.ok(flat(overlay).includes(flat(looksLikeSignIn.toString())), 'overlay.js has drifted from src/signin.mjs');
});
