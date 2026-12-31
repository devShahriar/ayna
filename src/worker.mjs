import { spawn } from 'node:child_process';

import { LEASE_MS, openStore } from './tasks.mjs';

/**
 * Do the work, without needing a particular agent to be watching.
 *
 * Everything until now assumed a Claude session was sitting there with the event
 * stream in front of it. That is a fine way to work and a poor thing to depend
 * on: sessions end, people close terminals, and the queue outlives both. This
 * takes tasks off the same store any tool reads and runs them.
 *
 * Three rules it does not bend:
 *
 * It claims before it works. The claim is a conditional UPDATE, so if a Claude
 * session took the task a second earlier this one is told and moves on rather
 * than doing it twice.
 *
 * It never touches a proposal. `proposed` means found by a tool and not yet
 * permitted, and a worker deciding for itself that its own suggestion is
 * approved would empty that word of meaning.
 *
 * It checks before and after. A task that no longer reproduces is closed without
 * anyone spending a model call on it, and a fix that did not work says so rather
 * than being reported as done.
 */

/**
 * Which command is the brain, and how to hand it a prompt.
 *
 * Only `claude` used to have a built-in, so every other tool needed a config
 * entry before it could be tried at all — and the error when you had not written
 * one said the brain did not exist, which is not the same as "it needs three
 * lines of setup". The presets live in `src/brains.mjs` and config still wins
 * over them.
 */
export { resolveBrain as brainFor } from './brains.mjs';

/** Run the brain on one prompt. Its stdout is the record of what it did. */
export function runBrain(brain, prompt, { cwd, signal, timeoutMs = 15 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ ok: false, error: 'cancelled' });
    const child = spawn(brain.cmd, [...(brain.args ?? []), prompt], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
      detached: true,
    });

    let failure;
    let out = '';
    let err = '';
    let killTimer = null;

    const killGroup = (sig = 'SIGTERM') => {
      try {
        if (child.pid) process.kill(-child.pid, sig);
      } catch {
        try { child.kill(sig); } catch {}
      }
    };

    // Keep the claim until the child closes. Returning at SIGTERM would
    // allow a retry while the old process is still editing.
    function stop(reason) {
      if (failure) return;
      failure = reason;
      killGroup();
      killTimer = setTimeout(() => {
        killGroup('SIGKILL');
        killTimer = setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
          child.unref();
          finish({ ok: false, error: reason + ': shutdown unconfirmed', uncertain: true });
        }, 3000);
      }, 3000);
    }
    const abort = () => stop('cancelled');
    const timer = setTimeout(() => stop(`${brain.name} timed out`), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });

    function finish(result) {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', abort);
      resolve({ ...result, out: out.trim(), err: err.trim() });
    }

    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      finish({ ok: false, error: e.code === 'ENOENT' ? `${brain.cmd} is not installed` : e.message });
    });
    child.on('close', (code) => {
      finish(failure ? { ok: false, error: failure } : { ok: code === 0, code });
    });
  });
}

/** Everything the brain needs to act, and nothing it has to guess. */
export function promptFor(task, { url }) {
  const lines = [
    'A user marked up a page and asked for this change. Make it, in this repository.',
    '',
    `What they said: ${task.comment ?? '(no text)'}`,
  ];
  if (url || task.url) lines.push(`Page: ${task.url ?? url}`);
  if (task.selector) lines.push(`Element: ${task.selector}`);
  if (task.styles && Object.keys(task.styles).length) {
    const shown = Object.entries(task.styles).slice(0, 10).map(([k, v]) => `${k}: ${v}`);
    lines.push(`Its computed styles: ${shown.join('; ')}`);
  }
  if (task.sourceCandidates?.length) {
    lines.push('', 'Likely source:');
    for (const c of task.sourceCandidates.slice(0, 4)) lines.push(`  ${c.file}:${c.line}  ${c.preview ?? ''}`);
  }
  if (task.regionScreenshot) lines.push('', `A crop of what they marked: ${task.regionScreenshot}`);
  if (task.fix) lines.push('', `Suggested fix: ${task.fix}`);
  lines.push(
    '',
    'Change the source, not the rendered page. Keep the copy; restyle rather than rewrite.',
    'Do not add dependencies. When you are done, say briefly what you changed.',
  );
  return lines.join('\n');
}

/**
 * Take tasks and work them until there are none left, or `limit` are done.
 *
 * `verify` is injected so the caller owns the browser: a worker that opened its
 * own Chrome for every task would spend more time launching than working, and
 * would fight the review window for the same profile.
 */
export async function work({
  projectDir,
  cfg,
  brain,
  limit = Infinity,
  owner = `worker-${process.pid}`,
  verify = null,
  onEvent = () => {},
  signal,
} = {}) {
  const store = await openStore(projectDir);
  const done = [];
  /*
    What this pass has already tried.

    A brain that fails puts its task back on the pile, which is right — it should
    be picked up again later, by someone, once whatever went wrong is dealt with.
    It is not right to pick it up again immediately: the worker failed the same
    task, returned it, found it waiting and failed it again, forever. Returning
    work to the queue and retrying it in the same breath are different decisions.
  */
  const tried = new Set();

  try {
    while (done.length < limit && !signal?.aborted) {
      const lease = store.claimNext(owner, brain.name, tried);
      if (!lease) break;
      tried.add(lease.task.id);
      const result = await workOne(lease, { projectDir, owner, brain, verify, onEvent, signal });
      if (!result) break;
      done.push(result);
    }
    return { worked: done.length, tasks: done };
  } finally {
    store.db.close();
  }
}

async function workOne(lease, { projectDir, owner, brain, verify, onEvent, signal }) {
  const { id } = lease.task;
  const lost = new AbortController();
  const stop = signal ? AbortSignal.any([signal, lost.signal]) : lost.signal;
  const stopped = Promise.withResolvers();
  const interrupt = () => stopped.resolve([]);
  stop.addEventListener('abort', interrupt, { once: true });
  const check = (task) => Promise.race([verify([task]), stopped.promise]);
  let started = false;
  let renewalError;
  const timer = setInterval(() => {
    if (lost.signal.aborted) return;
    try {
      if (!lease.renew()) lost.abort();
    } catch (err) {
      renewalError = err;
      lost.abort();
    }
  }, LEASE_MS / 3);

  function skipped() {
    if (renewalError) throw renewalError;
    onEvent({ event: 'failed', taskId: id, why: 'lease lost' });
  }

  function cancel() {
    if (lost.signal.aborted || !lease.finish(started ? 'open' : null, 'Worker cancelled')) return skipped();
    onEvent({ event: 'failed', taskId: id, why: 'cancelled' });
    return { id, outcome: 'failed', why: 'cancelled' };
  }

  try {
    if (stop.aborted) return cancel();
    if (verify) {
      const [verdict] = await check(lease.task);
      if (stop.aborted) return cancel();
      if (verdict?.unavailable) {
        if (!lease.finish(null)) return skipped();
        const { unavailable, why } = verdict;
        onEvent({ event: 'deferred', taskId: id, unavailable, why });
        return { id, outcome: 'deferred', unavailable, why };
      }
      if (verdict?.verdict === 'gone') {
        if (!lease.finish('obsolete', verdict.why, verdict)) return skipped();
        onEvent({ event: 'task', taskId: id, status: 'obsolete', why: verdict.why });
        return { id, outcome: 'already-fixed' };
      }
    }

    started = lease.start();
    if (!started) return skipped();
    onEvent({ event: 'working', taskId: id, by: owner, comment: lease.task.comment });
    if (stop.aborted) return cancel();
    const task = lease.current();
    if (!task) return skipped();
    const result = await runBrain(brain, promptFor(task, { url: task.url }), { cwd: projectDir, signal: stop });
    if (result.uncertain) {
      lost.abort();
      throw new Error(result.error);
    }
    if (stop.aborted) return cancel();
    if (!result.ok) {
      const why = result.error ?? `exit ${result.code}`;
      if (!lease.finish('open', `${brain.name}: ${why}`)) return skipped();
      onEvent({ event: 'failed', taskId: id, why });
      return { id, outcome: 'failed', why };
    }

    let outcome = 'applied';
    let verification;
    let note = result.out.split('\n').slice(-4).join(' ').slice(0, 300);
    if (verify) {
      const current = lease.current();
      if (!current) return skipped();
      const [after] = await check(current);
      if (stop.aborted) return cancel();
      if (after?.unavailable) {
        outcome = 'unverified';
        verification = { unavailable: after.unavailable, why: after.why };
      } else if (after?.verdict === 'reproduces') {
        outcome = 'still-broken';
        note = `${brain.name} finished but the fault still reproduces`;
      }
    }
    if (!lease.finish('applied', note)) return skipped();
    onEvent({ event: 'applied', taskId: id, by: owner, outcome, note, ...verification });
    return { id, outcome, note, ...verification };
  } catch (err) {
    if (!lost.signal.aborted) lease.finish(started ? 'open' : null, 'Worker interrupted, check for partial edits');
    throw err;
  } finally {
    clearInterval(timer);
    stop.removeEventListener('abort', interrupt);
  }
}
