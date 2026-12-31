/*
  Working the queue without a Claude session in front of it.

  Sessions end and terminals get closed; the queue outlives both. These tests
  guard the three rules that make an unattended worker safe to run: it claims
  before it works, it never touches a proposal, and it checks whether the fault
  is still there before spending anything on it.
*/
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile, readFile, chmod } from 'node:fs/promises';
import path from 'node:path';

import { work, brainFor, promptFor, runBrain } from '../src/worker.mjs';
import { eventsSince, latestSeq } from '../src/db.mjs';
import { openSessions } from '../src/sessions.mjs';
import { openStore } from '../src/tasks.mjs';
import { eventually, tempDir } from './helpers.mjs';

async function fakeBrain(dir, { fails = false } = {}) {
  const file = path.join(dir, 'brain.mjs');
  await writeFile(
    file,
    fails
      ? '#!/usr/bin/env node\nconsole.error("could not find the file");\nprocess.exit(1);\n'
      : '#!/usr/bin/env node\nconsole.log("edited styles.css");\n',
  );
  await chmod(file, 0o755);
  return { name: 'fake', cmd: process.execPath, args: [file] };
}

describe('the worker', () => {
  test('works what is waiting and leaves proposals alone', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const store = await openStore(dir);
      await store.create({ comment: 'widen the nav', status: 'open' });
      await store.create({ comment: 'a suggestion ayna made', status: 'proposed' });

      const result = await work({ projectDir: dir, brain: await fakeBrain(dir) });

      assert.equal(result.worked, 1);
      const [done, proposal] = await store.list();
      assert.equal(done.status, 'applied');
      assert.equal(
        proposal.status,
        'proposed',
        'a worker approving its own suggestion would empty that word of meaning',
      );
    } finally {
      await dispose();
    }
  });

  test('finished work is not picked up again', async () => {
    /*
      "Pending" was the first filter and it loops forever: `applied` is pending —
      done, but not yet approved — so the worker finished a task, released it,
      found it pending again and did it a second time, and a third. It ran until
      it was killed.
    */
    const { dir, dispose } = await tempDir();
    try {
      const store = await openStore(dir);
      await store.create({ comment: 'widen the nav', status: 'open' });
      const brain = await fakeBrain(dir);

      assert.equal((await work({ projectDir: dir, brain })).worked, 1);
      assert.equal((await work({ projectDir: dir, brain })).worked, 0, 'it did the same task twice');

      const [t] = await store.list();
      assert.equal(t.history.filter((h) => h.status === 'applied').length, 1);
    } finally {
      await dispose();
    }
  });

  test('a task somebody else holds is left to them', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const store = await openStore(dir);
      const t = await store.create({ comment: 'widen the nav', status: 'open' });
      await store.claim(t.id, 'a-claude-session');

      const result = await work({ projectDir: dir, brain: await fakeBrain(dir) });
      assert.equal(result.worked, 0, 'two things doing one task is the failure this prevents');
      assert.equal((await store.get(t.id)).status, 'open');
    } finally {
      await dispose();
    }
  });

  test('a fault that no longer reproduces costs nothing', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const store = await openStore(dir);
      const t = await store.create({ comment: 'covered: the button is behind the toast', status: 'open' });

      let brainRan = false;
      const brain = { name: 'never', cmd: process.execPath, args: ['-e', 'process.exit(0)'] };
      const result = await work({
        projectDir: dir,
        brain: new Proxy(brain, {
          get(target, key) {
            if (key === 'cmd') brainRan = true;
            return target[key];
          },
        }),
        verify: async () => [{ id: t.id, verdict: 'gone', why: 'no covered fault reported here any more' }],
      });

      assert.equal(result.tasks[0].outcome, 'already-fixed');
      assert.equal((await store.get(t.id)).status, 'obsolete');
      assert.equal(brainRan, false, 'it paid a model to fix something already fixed');
    } finally {
      await dispose();
    }
  });

  test('a fix that did not work says so rather than reporting done', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const store = await openStore(dir);
      const t = await store.create({ comment: 'covered: the button is behind the toast', status: 'open' });

      let call = 0;
      const result = await work({
        projectDir: dir,
        brain: await fakeBrain(dir),
        // Gone-check first, then the after-check: still there.
        verify: async () => [{ id: t.id, verdict: ++call === 1 ? 'reproduces' : 'reproduces' }],
      });

      assert.equal(result.tasks[0].outcome, 'still-broken');
      assert.match((await store.get(t.id)).history.at(-1).note, /still reproduces/);
    } finally {
      await dispose();
    }
  });

  test('a brain that fails returns the task to the pile with the reason', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const store = await openStore(dir);
      const t = await store.create({ comment: 'widen the nav', status: 'open' });

      const result = await work({ projectDir: dir, brain: await fakeBrain(dir, { fails: true }) });

      assert.equal(result.tasks[0].outcome, 'failed');
      const after = await store.get(t.id);
      assert.equal(after.status, 'open', 'a failed task must not be stranded as in_progress');
      assert.equal(after.claimedBy, null, 'nor left claimed by a worker that has gone');
    } finally {
      await dispose();
    }
  });

  test('a missing brain is a setup problem, not a failed task', async () => {
    const result = await runBrain({ name: 'nope', cmd: '/nope/not-real', args: [] }, 'do a thing', { cwd: process.cwd() });
    assert.equal(result.ok, false);
    assert.match(result.error, /not installed/);
  });

  test('times out hanging brain process and terminates process group without uncaught rejections', async () => {
    const { dir, dispose } = await tempDir();
    try {
      const script = path.join(dir, 'hang.mjs');
      await writeFile(
        script,
        'setInterval(() => {}, 1000);\n',
      );
      const brain = { name: 'hang', cmd: process.execPath, args: [script] };
      const start = Date.now();
      const res = await runBrain(brain, 'test', { cwd: dir, timeoutMs: 400 });
      assert.equal(res.ok, false);
      assert.match(res.error, /timed out/);
      assert.ok(Date.now() - start < 3000, 'should return on timeout');
    } finally {
      await dispose();
    }
  });

  test('any tool can be the brain', async () => {
    const cfg = { brain: 'cursor', brains: { cursor: { cmd: 'cursor-agent', args: ['--headless'] } } };
    assert.deepEqual(brainFor(cfg), { name: 'cursor', cmd: 'cursor-agent', args: ['--headless'] });
    // Claude is the default and needs no config entry.
    assert.equal(brainFor({}).name, 'claude');
    assert.throws(() => brainFor({}, 'nobody'), /no brain called/);
  });

  test('the prompt carries what the user marked, not a paraphrase', async () => {
    const prompt = promptFor(
      {
        comment: 'the nav is too narrow',
        selector: 'header > nav',
        styles: { width: '320px' },
        sourceCandidates: [{ file: 'src/Nav.tsx', line: 12, preview: '<nav className="nav">' }],
        regionScreenshot: '/tmp/region.png',
      },
      { url: 'http://localhost:3000/' },
    );
    for (const needle of ['the nav is too narrow', 'header > nav', 'width: 320px', 'src/Nav.tsx:12', 'region.png']) {
      assert.ok(prompt.includes(needle), `the prompt dropped ${needle}`);
    }
    assert.match(prompt, /Keep the copy/);
  });
});

test('work launches Codex and configured custom brains with their selected arguments', async (t) => {
  const { dir, dispose } = await tempDir();
  t.after(dispose);
  const cmd = path.join(dir, 'worker');
  await writeFile(cmd, '#!/bin/sh\nprintf "%s\\n" "$@" > args\n', { mode: 0o755 });
  const cfg = { brains: { codex: { cmd }, custom: { cmd, args: ['--task'] } } };
  const store = await openStore(dir);
  for (const [name, arg] of [['codex', 'exec'], ['custom', '--task']]) {
    await store.create({ comment: 'edit the file', status: 'open' });
    const result = await work({ projectDir: dir, brain: brainFor(cfg, name) });
    assert.equal(result.tasks[0].outcome, 'applied');
    const args = await readFile(path.join(dir, 'args'), 'utf8');
    assert.equal(args.split('\n')[0], arg);
    assert.match(args, /What they said: edit the file/);
  }
});

async function queue(t) {
  const { dir, dispose } = await tempDir();
  const store = await openStore(dir);
  const { db } = store;
  t.after(async () => { db.close(); await dispose(); });
  const sessions = await openSessions(dir, { db });
  const brain = { name: 'local', cmd: process.execPath, args: ['-e', "require('fs').appendFileSync('starts', 'x')"] };
  const run = (options) => work({ projectDir: dir, brain, ...options });
  const expire = (id) => db.prepare('UPDATE tasks SET claim_expires_at = 0 WHERE id = ?').run(id);
  return { dir, db, store, sessions, brain, run, expire };
}

test('a blocked pre-check consumes one attempt without editing or losing a rejection', async t => {
  const { store, run, dir } = await queue(t);
  const first = await store.create({ status: 'rejected' });
  const second = await store.create({});
  const verify = async ([task]) => [task.id === first.id
    ? { id: task.id, verdict: 'unknown', unavailable: 'authentication', why: 'Sign-in required' }
    : { id: task.id, verdict: 'unknown', why: 'nothing recorded to compare with' }];
  const result = await run({ limit: 1, verify });
  assert.equal(result.tasks[0].outcome, 'deferred');
  assert.equal(result.tasks[0].unavailable, 'authentication');
  assert.equal(existsSync(path.join(dir, 'starts')), false);
  const row = await store.get(first.id);
  assert.equal(row.claimedBy, null);
  assert.deepEqual(row.history, first.history);
  assert.equal(row.status, 'rejected');
  assert.equal((await store.get(second.id)).status, 'open');
  assert.deepEqual((await run({ verify })).tasks.map(r => r.outcome), ['deferred', 'applied']);
  assert.equal(await readFile(path.join(dir, 'starts'), 'utf8'), 'x');
});

test('a blocked post-check reports unverified work without repeating the edit', async t => {
  const { store, run, dir } = await queue(t);
  const { id } = await store.create({});
  const result = await run({ verify: async ([task]) => [task.status === 'in_progress'
    ? { id, verdict: 'unknown', unavailable: 'navigation', why: 'Navigation failed' }
    : { id, verdict: 'reproduces' }] });
  assert.equal(result.tasks[0].outcome, 'unverified');
  assert.equal(result.tasks[0].why, 'Navigation failed');
  const row = await store.get(id);
  assert.equal(row.status, 'applied');
  assert.equal(row.claimedBy, null);
  assert.equal((await run()).worked, 0);
  assert.equal(await readFile(path.join(dir, 'starts'), 'utf8'), 'x');
});

describe('worker leases', () => {
  for (const sweep of [false, true]) {
    test(`two workers recover one interrupted pickup ${sweep ? 'after sweeping' : 'without a watcher'}`, async t => {
      const { dir, db, store, sessions, brain, run, expire } = await queue(t);
      const { id } = await store.create({ comment: 'recover me' });
      // Exit between pickup and spawn. A thrown exception would run finally.
      const worker = new URL('../src/worker.mjs', import.meta.url);
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { work } from ${JSON.stringify(worker.href)};
        await work({ projectDir: process.cwd(), brain: ${JSON.stringify(brain)},
          onEvent(e) { if (e.event === 'working') process.exit(73); } });
      `], { cwd: dir, timeout: 10000 });
      assert.equal(child.status, 73, child.stderr?.toString());
      assert.equal((await store.get(id)).status, 'in_progress');
      assert.equal((await run()).worked, 0);
      const cursor = latestSeq(db);
      expire(id);
      if (sweep) {
        assert.equal(sessions.sweep().leases, 1);
        assert.equal(sessions.sweep().leases, 0);
        assert.equal((await store.get(id)).status, 'open');
      }
      const results = await Promise.all([run({ owner: 'A' }), run({ owner: 'B' })]);
      assert.equal(results[0].worked + results[1].worked, 1);
      assert.equal(await readFile(path.join(dir, 'starts'), 'utf8'), 'x');
      const row = await store.get(id);
      assert.equal(row.claimedBy, null);
      assert.deepEqual(row.history.map(h => h.status), ['open', 'in_progress', 'open', 'in_progress', 'applied']);
      const events = eventsSince(db, cursor);
      for (const name of ['claimed', 'released', 'leases-expired']) {
        assert.equal(events.filter(e => e.event === name).length, 1, name);
      }
      assert.equal(events.filter(e => e.status === 'in_progress').length, 1);
    });
  }

  test('expired open and rejected work is available without sweeping, manual and reviewed work stays put', async t => {
    const { store, sessions, run } = await queue(t);
    const keep = ['in_progress', 'proposed', 'applied', 'approved', 'obsolete', 'needs_confirmation'];
    for (const status of [...keep, 'open', 'rejected']) {
      const task = await store.create({ status });
      await store.claim(task.id, 'old', { leaseMs: -1, tool: 'local' });
    }
    assert.equal((await run()).worked, 2);
    sessions.sweep();
    assert.equal((await run()).worked, 0);
    assert.deepEqual((await store.list()).map(t => t.status), [...keep, 'applied', 'applied']);
  });

  test('a worker paused in verification cannot repeat a completed task', async t => {
    const { store, run, dir, expire, sessions } = await queue(t);
    const { id } = await store.create({});
    await run({ verify: async ([task]) => {
      if (task.status === 'open') {
        expire(id);
        sessions.sweep();
        assert.equal((await run()).worked, 1);
      }
      return [];
    } });
    assert.equal(await readFile(path.join(dir, 'starts'), 'utf8'), 'x');
    assert.equal((await store.get(id)).status, 'applied');
  });

  for (const replacement of ['other', 'same']) {
    test(`late completion cannot overwrite or release a replacement with the ${replacement} owner`, async t => {
      const { store, db, expire, run } = await queue(t);
      const { id } = await store.create({});
      let cursor;
      await run({ owner: 'same', verify: async ([task]) => {
        if (task.status === 'in_progress') {
          expire(id);
          assert.ok(await store.claim(id, replacement, { tool: 'new' }));
          await store.update(id, { status: 'approved' });
          cursor = latestSeq(db);
        }
        return [];
      } });
      const row = await store.get(id);
      assert.equal(row.claimedBy, replacement);
      assert.equal(row.status, 'approved');
      assert.equal(row.claimedTool, 'new');
      assert.deepEqual(eventsSince(db, cursor), []);
    });
  }

  test('an explicit manual handoff wins even at the same status', async t => {
    const { store, run, sessions } = await queue(t);
    const { id } = await store.create({});
    await run({ verify: async ([task]) => {
      if (task.status === 'in_progress') await store.update(id, { status: 'in_progress' }, 'taking over');
      return [];
    } });
    sessions.sweep({ now: Date.now() + 900000 });
    assert.equal((await store.get(id)).status, 'in_progress');
    assert.equal((await run()).worked, 0);
  });

  test('an unexpected post-check error leaves a retryable task', async t => {
    const { store, run } = await queue(t);
    const { id } = await store.create({});
    await assert.rejects(run({ verify: async ([task]) => {
      if (task.status === 'in_progress') throw new Error('check failed');
      return [];
    } }), /check failed/);
    assert.equal((await store.get(id)).claimedBy, null);
    assert.equal((await run()).worked, 1);
  });

  test('cancellation at pickup prevents launch and releases the task', async t => {
    const { store, run, dir } = await queue(t);
    const { id } = await store.create({});
    const controller = new AbortController();
    await run({ signal: controller.signal, onEvent(e) { if (e.event === 'working') controller.abort(); } });
    assert.equal(existsSync(path.join(dir, 'starts')), false);
    const row = await store.get(id);
    assert.equal(row.status, 'open');
    assert.equal(row.claimedBy, null);
  });

  test('renews throughout both checks and a live child without another pickup', async t => {
    const { store, db, run, dir, sessions, brain } = await queue(t);
    const { id } = await store.create({});
    t.mock.timers.enable({ apis: ['setInterval'] });
    const clock = Date.now;
    let offset = 0;
    t.mock.method(Date, 'now', () => clock() + offset);
    async function advance() {
      const original = (await store.get(id)).claimExpiresAt;
      for (let i = 0; i < 4; i++) {
        offset += 200000;
        t.mock.timers.tick(200000);
      }
      assert.ok(Date.now() > original);
      assert.equal(sessions.sweep().leases, 0);
      assert.equal((await run()).worked, 0);
    }
    brain.args[1] += `; const timer = setInterval(() => {
      if (require('fs').existsSync('done')) clearInterval(timer);
    }, 10); setTimeout(() => process.exit(1), 10000).unref()`;
    const ready = Promise.withResolvers();
    const job = run({ verify: async () => { await advance(); ready.resolve(); return []; } });
    try {
      await Promise.race([ready.promise, job]);
      await eventually(() => existsSync(path.join(dir, 'starts')));
      await advance();
    } finally {
      await writeFile(path.join(dir, 'done'), '');
      await job;
    }
    assert.equal((await store.get(id)).status, 'applied');
    assert.equal(eventsSince(db).filter(e => e.event === 'claimed').length, 1);
  });
});

for (const cause of ['abort', 'takeover', 'renewal error']) {
  test(`a running brain stops on ${cause}`, async t => {
    const { store, run, dir, db, brain, expire } = await queue(t);
    const { id } = await store.create({});
    const controller = new AbortController();
    t.mock.timers.enable({ apis: ['setInterval'] });
    brain.args[1] = `
      const fs = require('node:fs');
      process.on('SIGTERM', () => { fs.writeFileSync('stopped', 'yes'); process.exit(0); });
      fs.writeFileSync('running', 'yes');
      setTimeout(() => process.exit(9), 10000);
    `;
    const job = run({ signal: controller.signal, owner: 'A' });
    t.after(() => controller.abort());
    await eventually(() => existsSync(path.join(dir, 'running')));
    if (cause === 'abort') {
      controller.abort();
    } else {
      if (cause === 'takeover') {
        expire(id);
        assert.ok(await store.claim(id, 'B'));
      } else {
        db.exec(`CREATE TRIGGER reject_renewal BEFORE UPDATE OF claim_expires_at ON tasks
          BEGIN SELECT RAISE(ABORT, 'renewal failed'); END`);
      }
      t.mock.timers.tick(200000);
    }
    if (cause === 'renewal error') await assert.rejects(job, /renewal failed/);
    else await job;
    assert.ok(existsSync(path.join(dir, 'stopped')));
    const row = await store.get(id);
    assert.equal(row.status, cause === 'abort' ? 'open' : 'in_progress');
    assert.equal(row.claimedBy, { abort: null, takeover: 'B', 'renewal error': 'A' }[cause]);
    assert.equal(eventsSince(db).filter(e => e.event === 'released').length, cause === 'abort' ? 1 : 0);
  });
}

test('worker picks eligible tasks in numeric order across 10000', async t => {
  const { db, store, run } = await queue(t);
  const insert = db.prepare('INSERT INTO tasks (id, status, created_at, updated_at) VALUES (?, ?, 1, 1)');
  insert.run('task-9997', 'proposed');
  insert.run('task-9998', 'open');
  insert.run('task-9999', 'rejected');
  insert.run('task-10000', 'open');
  await store.claim('task-9998', 'other');
  const result = await run();
  assert.deepEqual(result.tasks.map(task => task.id), ['task-9999', 'task-10000']);
  assert.equal((await store.get('task-9998')).claimedBy, 'other');
  assert.equal((await store.get('task-9997')).status, 'proposed');
});
