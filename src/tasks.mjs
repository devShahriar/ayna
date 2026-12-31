import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, rm, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { openDb, appendEvent, pack, unpack, transact, TASK_ID_ORDER, TASK_ID_DESC } from './db.mjs';

/**
 * The task store.
 *
 * Everything used to live in the annotate process: the comments, their status,
 * which round we were in. Close the window and it was gone; reload the page and
 * pending approvals vanished. A comment you had not judged simply stopped
 * existing, which is the worst thing a review tool can do.
 *
 * So tasks live outside the window. Records are rows now rather than one JSON
 * file per directory — several windows, a worker and a watcher all write this at
 * once, and "read, merge, rename" across processes loses updates whenever two of
 * them touch the same task. The images stay exactly where they were:
 *
 *   .ayna/tasks/task-0007/
 *     region.png
 *     attached-1.png
 *
 * so an existing store keeps working, and a task directory is still something you
 * can look inside.
 */

export const SCHEMA = 2;

/*
  proposed → open → in_progress → applied → approved, or rejected back to open.

  `proposed` is the one that keeps Claude honest: a fault it found itself is a
  suggestion, not permission. Nothing is edited until the user says so, or until
  they redirect it with a comment of their own.

  `obsolete` and `needs_confirmation` come from re-checking a task before working
  it. A measured fault that no longer reproduces was fixed by somebody — there is
  nothing left to do and nobody needs to read it. Anything asked for in words
  cannot be measured, so a changed element only earns a question, never a closure.
*/
export const STATUSES = [
  'proposed',
  'open',
  'in_progress',
  'applied',
  'approved',
  'rejected',
  'needs_confirmation',
  'obsolete',
];

/** Raised by Claude and still waiting on the user's word. */
export const isProposal = (t) => t.status === 'proposed';

/** Nothing left to do: accepted, or verified gone. */
const SETTLED = new Set(['approved', 'obsolete']);

/** Anything not yet settled is still owed work. */
export const isPending = (t) => !SETTLED.has(t.status);

const storeDir = (projectDir) => path.join(projectDir, '.ayna', 'tasks');

/** Columns that are their own field; everything else rides in `extra`. */
const COLUMNS = new Set([
  'tab_id', 'status', 'kind', 'comment', 'selector', 'url', 'rect', 'styles',
  'elements', 'source_candidates', 'check_kind', 'fingerprint', 'legacy_key',
  'claimed_by', 'claim_expires_at', 'verified_at', 'verdict',
]);

const CAMEL = {
  tabId: 'tab_id', sourceCandidates: 'source_candidates', checkKind: 'check_kind',
  legacyKey: 'legacy_key', claimedBy: 'claimed_by', claimExpiresAt: 'claim_expires_at',
  verifiedAt: 'verified_at',
};

export const LEASE_MS = 10 * 60 * 1000;

function recordStatus(db, id, status, now, note, { tabId = null, by = null } = {}) {
  db.prepare('INSERT INTO task_history (task_id, at, status, note) VALUES (?, ?, ?, ?)').run(
    id, now, status, note ?? null,
  );
  appendEvent(db, { event: 'task', taskId: id, tabId, status, ...(by ? { by } : {}), ...(note ? { note } : {}) });
}

function clearClaim(db, id) {
  db.prepare(`UPDATE tasks SET claimed_by = NULL, claim_expires_at = NULL,
    extra = json_remove(extra, '$.claimedTool', '$.workerAttempt') WHERE id = ?`).run(id);
}

// An old claim alone cannot tell us who put a task in progress. Only the
// worker transition below records that this particular attempt did so.
function workerPickup(row) {
  const attempt = unpack(row.extra)?.workerAttempt;
  return row.status === 'in_progress' && attempt?.id && attempt.status === row.status;
}

// Called under the write lock by both the sweeper and the next worker.
function expireRows(db, rows, now) {
  for (const row of rows) {
    if (workerPickup(row)) {
      db.prepare("UPDATE tasks SET status = 'open', updated_at = ? WHERE id = ?").run(now, row.id);
      recordStatus(db, row.id, 'open', now, 'Worker lease expired');
    }
    clearClaim(db, row.id);
  }
  if (rows.length) appendEvent(db, { event: 'leases-expired', count: rows.length });
  return rows.length;
}

export function expireClaims(db, now) {
  return transact(db, () => {
    const expired = db.prepare(`SELECT id, status, extra FROM tasks
      WHERE claimed_by IS NOT NULL AND claim_expires_at < ?`).all(now);
    return expireRows(db, expired, now);
  });
}

export async function openStore(projectDir, { db: given } = {}) {
  const dir = storeDir(projectDir);
  await mkdir(dir, { recursive: true });
  const db = given ?? (await openDb(projectDir));

  const taskDir = (id) => path.join(dir, id);

  /** Absolute paths for callers, relative ones on disk. */
  function hydrate(row) {
    if (!row) return null;
    const base = taskDir(row.id);
    const extra = unpack(row.extra) ?? {};
    delete extra.workerAttempt;
    const assets = db.prepare('SELECT kind, path FROM task_assets WHERE task_id = ?').all(row.id);
    const region = assets.find((a) => a.kind === 'region');
    return {
      v: SCHEMA,
      id: row.id,
      dir: base,
      status: row.status,
      kind: row.kind,
      comment: row.comment,
      selector: row.selector,
      url: row.url,
      rect: unpack(row.rect),
      styles: unpack(row.styles, {}),
      elements: unpack(row.elements, []),
      sourceCandidates: unpack(row.source_candidates, []),
      checkKind: row.check_kind,
      fingerprint: unpack(row.fingerprint),
      legacyKey: row.legacy_key,
      tabId: row.tab_id,
      claimedBy: row.claimed_by,
      claimExpiresAt: row.claim_expires_at,
      verifiedAt: row.verified_at,
      verdict: unpack(row.verdict),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      history: db
        .prepare('SELECT at, status, note FROM task_history WHERE task_id = ? ORDER BY at ASC, rowid ASC')
        .all(row.id)
        .map((h) => ({ at: new Date(h.at).toISOString(), status: h.status, ...(h.note ? { note: h.note } : {}) })),
      regionScreenshot: region ? path.join(base, region.path) : null,
      attachments: assets.filter((a) => a.kind === 'attachment').map((a) => path.join(base, a.path)),
      ...extra,
    };
  }

  const read = async (id) => hydrate(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));

  async function list(filter = {}) {
    const rows = db.prepare(`SELECT * FROM tasks ORDER BY ${TASK_ID_ORDER}`).all();
    const out = [];
    for (const row of rows) {
      const t = hydrate(row);
      if (!t) continue;
      if (filter.status && t.status !== filter.status) continue;
      if (filter.pending && !isPending(t)) continue;
      if (filter.url && (t.url ?? '').split('#')[0] !== filter.url.split('#')[0]) continue;
      out.push(t);
    }
    return out;
  }

  const JSON_COLUMNS = ['rect', 'styles', 'elements', 'source_candidates', 'fingerprint', 'verdict'];

  /*
    SQLite will not bind `undefined` or a boolean, and callers pass both — a
    comment with no selector, a flag on a proposal. The file store simply wrote
    them out, so this is the one place the move to columns can break a caller that
    was previously fine. Coerce at the boundary rather than making every call site
    remember.
  */
  const bindable = (value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'object') return pack(value);
    return value;
  };

  /** Split caller data into real columns and the rest. */
  function split(data) {
    const cols = {};
    const extra = {};
    for (const [key, value] of Object.entries(data ?? {})) {
      if (key === 'workerAttempt') continue;
      const col = CAMEL[key] ?? key;
      if (COLUMNS.has(col)) {
        cols[col] = JSON_COLUMNS.includes(col) ? pack(value) : bindable(value);
      } else if (!['id', 'v', 'dir', 'createdAt', 'updatedAt', 'history', 'regionScreenshot', 'attachments'].includes(key)) {
        extra[key] = value;
      }
    }
    return { cols, extra };
  }

  /**
   * `assets` are files to copy in: { regionScreenshot, attachments: [] }. They are
   * copied rather than referenced so a task keeps working after a run directory
   * is cleaned up.
   */
  async function create(data, assets = {}) {
    const { cols, extra } = split(data);
    const now = Date.now();

    // The id and the row are allocated together, so two writers cannot pick the
    // same number — the retry loop the directory-based store needed is gone.
    const id = transact(db, () => {
      // Keep imported non-task names readable but never allocate from them.
      const last = db.prepare(`SELECT id FROM tasks
        WHERE substr(id, 1, 5) = 'task-' AND length(id) > 5 AND substr(id, 6) NOT GLOB '*[^0-9]*'
        ORDER BY ${TASK_ID_DESC} LIMIT 1`).get();
      const number = BigInt(last?.id.slice(5) ?? '0') + 1n;
      const next = `task-${String(number).padStart(4, '0')}`;
      const status = cols.status ?? 'open';
      const keys = ['id', 'created_at', 'updated_at', 'extra', ...Object.keys(cols)];
      const values = [next, now, now, pack(extra), ...Object.values(cols)];
      if (!('status' in cols)) {
        keys.push('status');
        values.push(status);
      }
      db.prepare(`INSERT INTO tasks (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...values);
      db.prepare('INSERT INTO task_history (task_id, at, status) VALUES (?, ?, ?)').run(next, now, status);
      // `source` says who raised it — the user, Claude, or a check — so a reader
      // of the log can sign the line without loading the task.
      appendEvent(db, {
        event: 'task', taskId: next, tabId: cols.tab_id ?? null,
        status, comment: cols.comment ?? null, url: cols.url ?? null, source: extra.source ?? null,
      });
      return next;
    });

    await mkdir(taskDir(id), { recursive: true });
    if (assets.regionScreenshot && existsSync(assets.regionScreenshot)) {
      await cp(assets.regionScreenshot, path.join(taskDir(id), 'region.png'));
      db.prepare('INSERT INTO task_assets (task_id, kind, path) VALUES (?, ?, ?)').run(id, 'region', 'region.png');
    }
    for (const [i, src] of (assets.attachments ?? []).entries()) {
      if (!existsSync(src)) continue;
      const name = `attached-${i + 1}${path.extname(src) || '.png'}`;
      await cp(src, path.join(taskDir(id), name));
      db.prepare('INSERT INTO task_assets (task_id, kind, path) VALUES (?, ?, ?)').run(id, 'attachment', name);
    }
    return read(id);
  }

  /*
    `tabId` is the window the change was made in, which is not always the one the
    task was raised in: a note carried over from yesterday's review is judged in
    today's, and that verdict belongs in today's activity.
  */
  async function update(id, patch, note, options) {
    return transact(db, () => {
      const current = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
      if (!current) return null;
      const { cols, extra } = split(patch);
      const merged = { ...unpack(current.extra, {}), ...extra };
      // A manual status decision (even the same status) ends worker authority.
      // Leave the lease to exclude other workers while the old child stops.
      if ('status' in cols || 'claimed_by' in cols) delete merged.workerAttempt;
      const now = Date.now();
      const sets = [...Object.keys(cols).map((c) => `${c} = ?`), 'extra = ?', 'updated_at = ?'];
      db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...Object.values(cols), pack(merged), now, id);
      if (patch.status && patch.status !== current.status) recordStatus(db, id, patch.status, now, note, options);
      return hydrate(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
    });
  }

  function take(id, owner, now, leaseMs, tool, attempt = null) {
    const info = db.prepare(`UPDATE tasks SET claimed_by = ?, claim_expires_at = ?,
      extra = json_patch(COALESCE(extra, '{}'), ?)
      WHERE id = ? AND (claimed_by IS NULL OR claim_expires_at < ?)`)
      .run(owner, now + leaseMs, pack({ claimedTool: tool, workerAttempt: attempt }), id, now);
    if (!info.changes) return null;
    appendEvent(db, { event: 'claimed', taskId: id, by: owner, ...(tool ? { tool } : {}) });
    return hydrate(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
  }

  async function claim(id, owner, { leaseMs = LEASE_MS, tool = null } = {}) {
    return transact(db, () => take(id, owner, Date.now(), leaseMs, tool));
  }

  async function release(id) {
    clearClaim(db, id);
    return read(id);
  }

  // Select under the same write lock as pickup. An earlier list can be stale
  // even when the task is free again: another worker may have finished it.
  function claimNext(owner, tool, tried = new Set()) {
    return transact(db, () => {
      const now = Date.now();
      const candidates = db.prepare(`SELECT id, status, claimed_by, extra FROM tasks
        WHERE (claimed_by IS NULL OR claim_expires_at < ?)
          AND (status IN ('open', 'rejected') OR (status = 'in_progress' AND claimed_by IS NOT NULL))
        ORDER BY ${TASK_ID_ORDER}`).all(now);
      for (const row of candidates) {
        if (tried.has(row.id)) continue;
        if (row.status === 'in_progress' && !workerPickup(row)) continue;
        if (row.claimed_by !== null) expireRows(db, [row], now);
        const attempt = { id: randomUUID(), status: row.status === 'rejected' ? 'rejected' : 'open' };
        const task = take(row.id, owner, now, LEASE_MS, tool, attempt);
        return workerLease(task, owner, tool, attempt);
      }
      return null;
    });
  }

  function workerLease(task, owner, tool, attempt) {
    const { id } = task;
    // Read after BEGIN IMMEDIATE, including the clock: waiting for another
    // writer can outlast a lease. A PID or caller-supplied name can recur.
    function guarded(change) {
      return transact(db, () => {
        const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
        const now = Date.now();
        if (!row || row.claimed_by !== owner || row.claim_expires_at == null || row.claim_expires_at < now) return false;
        const active = unpack(row.extra)?.workerAttempt;
        if (active?.id !== attempt.id || active.status !== row.status || row.status !== attempt.status) return false;
        return change(row, now);
      });
    }

    return {
      task,
      current: () => guarded(row => hydrate(row)),
      renew: () => guarded((row, now) => {
        db.prepare('UPDATE tasks SET claim_expires_at = ? WHERE id = ?').run(now + LEASE_MS, id);
        return true;
      }),
      start() {
        if (attempt.status === 'in_progress') return false;
        const started = guarded((row, now) => {
          db.prepare(`UPDATE tasks SET status = 'in_progress', updated_at = ?,
            extra = json_set(extra, '$.workerAttempt.status', 'in_progress') WHERE id = ?`).run(now, id);
          recordStatus(db, id, 'in_progress', now, `${owner} picked it up`, { by: tool });
          return true;
        });
        if (started) attempt.status = 'in_progress';
        return started;
      },
      finish: (status, note, verdict) => guarded((row, now) => {
        if (status && status !== row.status) {
          db.prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
          if (verdict) db.prepare('UPDATE tasks SET verdict = ? WHERE id = ?').run(pack(verdict), id);
          recordStatus(db, id, status, now, note, { by: status === 'applied' ? tool : null });
        }
        clearClaim(db, id);
        appendEvent(db, { event: 'released', taskId: id, by: owner });
        return true;
      }),
    };
  }

  async function remove(id) {
    transact(db, () => {
      db.prepare('DELETE FROM task_assets WHERE task_id = ?').run(id);
      db.prepare('DELETE FROM task_history WHERE task_id = ?').run(id);
      db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    });
    await rm(taskDir(id), { recursive: true, force: true });
  }

  async function stats() {
    const all = await list();
    const by = (s) => all.filter((t) => t.status === s).length;
    return {
      total: all.length,
      pending: all.filter(isPending).length,
      open: by('open'),
      in_progress: by('in_progress'),
      applied: by('applied'),
      approved: by('approved'),
      rejected: by('rejected'),
      needs_confirmation: by('needs_confirmation'),
      obsolete: by('obsolete'),
    };
  }

  await migrateFromFiles(db, dir);

  return { dir, db, list, get: read, create, update, claim, claimNext, release, remove, stats };
}

/**
 * Adopt task directories written by the file store.
 *
 * Runs on every open and does nothing once there is nothing left to adopt. An
 * upgrade must not be a thing the user has to know about, and least of all one
 * that loses the work they have not judged yet.
 */
export async function migrateFromFiles(db, dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  let adopted = 0;

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^task-\d+$/.test(entry.name)) continue;
    const file = path.join(dir, entry.name, 'task.json');
    if (!existsSync(file)) continue;
    if (db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(entry.name)) continue;

    let t;
    try {
      t = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      continue; // A corrupt record must not stop the rest being adopted.
    }

    const at = Date.parse(t.createdAt) || Date.now();
    transact(db, () => {
      db.prepare(
        'INSERT INTO tasks (id, status, kind, comment, selector, url, rect, styles, elements, ' +
          'source_candidates, legacy_key, extra, created_at, updated_at) ' +
          'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ).run(
        t.id ?? entry.name, t.status ?? 'open', t.kind ?? null, t.comment ?? null, t.selector ?? null,
        t.url ?? null, pack(t.rect), pack(t.styles ?? {}), pack(t.elements ?? []),
        pack(t.sourceCandidates ?? []), t.legacyKey ?? null,
        pack({ region: t.region ?? null, move: t.move ?? null, fix: t.fix ?? null, source: t.source ?? null }),
        at, Date.parse(t.updatedAt) || at,
      );
      for (const h of t.history ?? []) {
        db.prepare('INSERT INTO task_history (task_id, at, status, note) VALUES (?,?,?,?)').run(
          entry.name, Date.parse(h.at) || at, h.status, h.note ?? null,
        );
      }
      if (t.regionScreenshot) {
        db.prepare('INSERT INTO task_assets (task_id, kind, path) VALUES (?,?,?)').run(
          entry.name, 'region', path.basename(t.regionScreenshot),
        );
      }
      for (const a of t.attachments ?? []) {
        db.prepare('INSERT INTO task_assets (task_id, kind, path) VALUES (?,?,?)').run(
          entry.name, 'attachment', path.basename(a),
        );
      }
    });
    adopted += 1;
  }
  return adopted;
}

/**
 * Pull comments out of the pre-store format so work captured before any of this
 * existed is not stranded. Idempotent: a manifest already imported is skipped.
 */
export async function importLegacy(projectDir, store) {
  const root = path.join(projectDir, '.ayna', 'comments');
  if (!existsSync(root)) return { imported: 0, sessions: 0 };

  /*
    The ledger, not the live tasks, decides what has already been adopted.

    Deduping against existing tasks meant deleting one let the next read import it
    straight back — a task you had deliberately removed reappeared, and there was
    no way to get rid of it. What has been imported is a fact about the past, so
    it is recorded separately and survives deletion.
  */
  /*
    Outside the task directory on purpose. Keeping it inside meant clearing tasks
    also cleared the record of what had been adopted, so deleted comments came
    straight back on the next read — the ledger has to outlive the thing it
    protects.
  */
  const ledgerFile = path.join(projectDir, '.ayna', 'imported.json');
  const legacyLedger = path.join(store.dir, '.imported.json');
  let seen;
  try {
    seen = new Set(JSON.parse(await readFile(ledgerFile, 'utf8')));
  } catch {
    try {
      // Carry over a ledger written by the previous location.
      seen = new Set(JSON.parse(await readFile(legacyLedger, 'utf8')));
    } catch {
      seen = null;
    }
  }
  if (!seen) seen = new Set();

  /*
    Union the ledger with the keys tasks already carry.

    The ledger alone was enough while comments only ever reached the store
    through this function. Now the window writes them as they are made and
    claims their key, so a manifest scraped afterwards must not adopt them
    again. Deleting a task still cannot resurrect it: its key stays in the
    ledger, which is the whole reason the ledger lives outside the store.
  */
  try {
    for (const t of await store.list()) if (t.legacyKey) seen.add(t.legacyKey);
  } catch {
    // A store that will not list is a bigger problem than a duplicate import.
  }

  let imported = 0;
  let sessions = 0;
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const manifest = path.join(root, entry.name, 'comments.json');
    if (!existsSync(manifest)) continue;

    let data;
    try {
      data = JSON.parse(await readFile(manifest, 'utf8'));
    } catch {
      continue;
    }
    sessions += 1;

    for (const c of data.comments ?? []) {
      const key = `${entry.name}#${c.id ?? c.n}`;
      if (seen.has(key)) continue;
      /*
        A record with a taskId is a window's view of a task, not a legacy note.

        A window loads work still open from earlier windows and numbers it
        afresh, so its manifest lists that work under keys nobody has claimed —
        and every read adopted it as new. A review that ran `ayna comments` each
        round grew a copy of every carried note per round. The task is already
        in the store; and if it has since been deleted, adopting it again would
        undo the deletion, which is what the ledger is here to prevent.
      */
      if (c.taskId) {
        seen.add(key);
        continue;
      }
      // Old records used 'resolved'; the store's terminal state is 'approved'.
      const status = c.status === 'resolved' ? 'approved' : c.status === 'rejected' ? 'rejected' : 'open';
      await store.create(
        {
          legacyKey: key,
          status,
          url: c.url ?? data.url,
          kind: c.kind ?? 'comment',
          comment: c.comment,
          selector: c.selector,
          elements: c.elements ?? [],
          region: c.region ?? null,
          move: c.move ?? null,
          rect: c.rect ?? null,
          styles: c.styles ?? {},
          sourceCandidates: c.sourceCandidates ?? [],
        },
        { regionScreenshot: c.regionScreenshot, attachments: c.attachments ?? [] },
      );
      seen.add(key);
      imported += 1;
    }
  }

  await writeFile(ledgerFile, JSON.stringify([...seen], null, 2)).catch(() => {});
  return { imported, sessions };
}
