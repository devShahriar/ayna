import {
  cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, stat, unlink, writeFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const IGNORED_NAMES = new Set(['.git', 'node_modules', '.ayna']);

function copyTree(from, to) {
  return cp(from, to, {
    recursive: true,
    // Skipping a directory also skips its children. Always copy the root itself.
    filter: (source) => source === from || !IGNORED_NAMES.has(path.basename(source)),
  });
}

/**
 * Copy the target UI aside before an iteration edits it. Cheap insurance that does
 * not assume the project is a git repo.
 */
export async function snapshot(targetDir, destDir) {
  await replaceSnapshot(targetDir, destDir);
  return destDir;
}

// A path can be reused by an unrelated directory between two CLI invocations.
async function directoryId(dir) {
  const info = await stat(dir, { bigint: true });
  if (!info.isDirectory()) throw new Error(`not a directory: ${dir}`);
  return `${info.dev}:${info.ino}`;
}

async function matchesDirectory(dir, id) {
  if (typeof id !== 'string') return false;
  return (await directoryId(dir).catch(() => null)) === id;
}

function ownerAlive(pid) {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (err) {
    return err.code !== 'ESRCH';
  }
}

// Publish a nonempty directory so rename can never displace another owner.
// After a crash, contenders must rename that exact owner's directory to claim
// its work. Only one can succeed, even if the next operation has already begun.
async function claim(backup) {
  const pending = backup + '.pending';
  const candidate = await mkdtemp(pending + '-');
  const owner = process.pid + '-' + candidate.slice(-6);
  const work = path.join(pending, owner);
  try {
    await mkdir(path.join(candidate, owner));
    await rename(candidate, pending);
    return work;
  } catch (err) {
    await rm(candidate, { recursive: true, force: true });
    if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(err.code)) throw err;
  }

  const busy = new Error(`snapshot busy at ${backup} — retry when the other operation finishes`);
  if (!(await lstat(pending)).isDirectory()) throw busy;
  const entries = await readdir(pending);
  const match = /^(\d+|retry)-[a-zA-Z0-9]{6}$/.exec(entries[0]);
  if (entries.length !== 1 || !match) throw busy;
  const previous = path.join(pending, entries[0]);
  if (!(await lstat(previous)).isDirectory()) throw busy;
  if (match[1] !== 'retry' && ownerAlive(match[1])) throw busy;
  await rename(previous, work);
  return work;
}

// The record rename commits a session snapshot. Until then, the old record
// still points to the directory parked in previous. Direct loop snapshots
// have no record, so installing the tree itself commits the replacement.
async function recover(backup, work) {
  const previous = path.join(work, 'previous');
  const next = path.join(work, 'next');
  const record = path.join(work, 'next.json');
  if (await lstatIfPresent(record)) {
    if (!(await lstatIfPresent(next)) && await lstatIfPresent(backup)) {
      const { backupId } = JSON.parse(await readFile(record, 'utf8'));
      if (!(await matchesDirectory(backup, backupId))) throw new Error('snapshot directory changed');
      await rename(backup, next);
    }
    await unlink(record);
  }
  if (await lstatIfPresent(previous) && !(await lstatIfPresent(backup))) {
    await rename(previous, backup);
  }
}

async function withSnapshot(backup, action) {
  backup = path.resolve(backup);
  await mkdir(path.dirname(backup), { recursive: true });
  const work = await claim(backup);
  const pending = path.dirname(work);
  const retry = path.join(pending, 'retry-' + work.slice(-6));
  try {
    await recover(backup, work);
    await rm(path.join(work, 'next'), { recursive: true, force: true });
    await rm(path.join(work, 'previous'), { recursive: true, force: true });
    return await action(work);
  } finally {
    try {
      await recover(backup, work);
    } catch (err) {
      await rename(work, retry);
      throw new Error(`cannot recover snapshot at ${retry}: ${err.message}`, { cause: err });
    }
    // Cleanup must not turn a committed save into a reported failure.
    try {
      await rm(work, { recursive: true, force: true });
    } catch (err) {
      await rename(work, retry);
      process.emitWarning(`snapshot cleanup at ${retry}: ${err.message}`);
    }
    // Another owner can replace the empty directory before this rmdir.
    await rmdir(pending).catch(err => {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(err.code)) process.emitWarning(err);
    });
  }
}

async function stageSnapshot(targetDir, root, next) {
  const work = path.dirname(next);
  const relative = path.relative(root, await realpath(work));
  const requested = path.relative(targetDir, work);
  const outside = (rel) => rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
  if (outside(relative) && outside(requested)) return copyTree(root, next);

  // Restore preserves .ayna. Refuse other descendants, including paths that
  // reach .ayna through a link that restore would remove.
  if (
    !relative.startsWith('.ayna' + path.sep) ||
    (relative !== requested && relative !== path.relative(root, work))
  ) {
    throw new Error(`unsafe snapshot destination inside ${root}`);
  }

  // cp rejects a destination inside its source before it filters children.
  // Skip excluded roots ourselves, even when there is nothing left to copy.
  await mkdir(next);
  for (const name of await readdir(root)) {
    if (IGNORED_NAMES.has(name)) continue;
    await copyTree(path.join(root, name), path.join(next, name));
  }
}

async function replaceSnapshot(targetDir, backup, origin) {
  backup = path.resolve(backup);
  const root = await realpath(targetDir);
  const targetId = await directoryId(root);
  if (await matchesDirectory(backup, targetId)) throw new Error('cannot replace the source with its snapshot');
  await withSnapshot(backup, async work => {
    const next = path.join(work, 'next');
    const record = path.join(work, 'next.json');
    await stageSnapshot(targetDir, root, next);
    const backupId = await directoryId(next);
    if (origin) {
      const data = JSON.stringify({ ...origin, root, targetId, backupId });
      await writeFile(record, data);
      if (await readFile(record, 'utf8') !== data) throw new Error('incomplete snapshot record');
    }
    if (!(await matchesDirectory(root, targetId))) throw new Error('snapshot target changed during copy');
    if (await lstatIfPresent(backup)) await rename(backup, path.join(work, 'previous'));
    await rename(next, backup);
    if (origin) await rename(record, backup + '.json');
  });
}

export async function saveSessionSnapshot({ backup, project, session }, targetDir) {
  await replaceSnapshot(targetDir, backup, { project, session });
}

export async function restoreSessionSnapshot(options, requestedRoot) {
  return withSnapshot(options.backup, () => restoreSession(options, requestedRoot));
}

async function restoreSession({ backup, project, session }, requestedRoot) {
  if (!existsSync(backup)) {
    throw new Error('no snapshot for this session — check AYNA_SESSION or run `ayna snapshot` first');
  }
  const saved = await readFile(`${backup}.json`, 'utf8').then(JSON.parse).catch(() => null);
  const recovery = `recover files manually from ${backup}`;
  if (
    saved?.project !== project ||
    saved.session !== session ||
    typeof saved.root !== 'string' ||
    !(await matchesDirectory(backup, saved.backupId))
  ) {
    throw new Error(`cannot verify this snapshot's origin — ${recovery}`);
  }
  const { root, targetId } = saved;
  if (requestedRoot !== undefined) {
    const requested = await realpath(path.resolve(project, requestedRoot)).catch(() => null);
    if (requested !== root) {
      throw new Error(`--root does not match the snapshot of ${root} — use \`ayna restore\` for the original directory`);
    }
  }
  const current = await realpath(root).catch(() => null);
  if (current !== root || !(await matchesDirectory(root, targetId))) {
    throw new Error(`the snapshot target has moved or changed — ${recovery}`);
  }
  // Preserve the directory identity so another restore can still verify it.
  await restoreTree(backup, root);
  return root;
}

async function lstatIfPresent(file) {
  try {
    return await lstat(file);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return null;
  }
}

// Plan the whole cleanup before deleting anything. Return an excluded path, if
// any, so its ancestors stay in place and a conflicting replacement can name it.
async function planCleanup(dir, backup, removals) {
  let excluded;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (IGNORED_NAMES.has(entry.name)) {
      excluded = file;
      continue;
    }
    if (entry.isDirectory()) {
      const saved = backup && path.join(backup, entry.name);
      const info = saved && await lstatIfPresent(saved);
      const savedDir = info?.isDirectory() ? saved : null;
      const nested = await planCleanup(file, savedDir, removals);
      if (nested && info && !savedDir) {
        throw new Error(
          `cannot restore ${file} because it contains excluded data at ${nested} — ` +
          'move the directory outside the restore target and retry',
        );
      }
      if (nested) {
        excluded = nested;
        continue;
      }
    }
    removals.push({ file, directory: entry.isDirectory() });
  }
  return excluded;
}

/** Put the snapshot back without replacing the target directory or excluded entries. */
export async function restore(snapshotDir, targetDir) {
  return withSnapshot(snapshotDir, () => restoreTree(snapshotDir, targetDir));
}

async function restoreTree(snapshotDir, targetDir) {
  if (!(await lstat(snapshotDir)).isDirectory()) {
    throw new Error(`not a snapshot directory: ${snapshotDir}`);
  }
  const root = path.resolve(targetDir);
  const target = await lstatIfPresent(root);
  if (target?.isDirectory()) {
    const removals = [];
    await planCleanup(root, snapshotDir, removals);
    for (const { file, directory } of removals) {
      if (directory) await rmdir(file);
      else await unlink(file);
    }
  } else if (target) {
    await unlink(root);
  }
  await copyTree(snapshotDir, root);
}

/** Files that changed between the snapshot and the live target, for the report. */
export async function changedFiles(snapshotDir, targetDir) {
  return withSnapshot(snapshotDir, () => compareTrees(snapshotDir, targetDir));
}

async function compareTrees(snapshotDir, targetDir) {
  const walk = async (dir, base = '') => {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      const rel = path.join(base, entry.name);
      if (entry.isDirectory()) out.push(...(await walk(path.join(dir, entry.name), rel)));
      else out.push(rel);
    }
    return out;
  };

  const [before, after] = await Promise.all([walk(snapshotDir), walk(targetDir)]);
  const all = new Set([...before, ...after]);
  const changes = [];

  for (const rel of all) {
    const b = await readFile(path.join(snapshotDir, rel), 'utf8').catch(() => null);
    const a = await readFile(path.join(targetDir, rel), 'utf8').catch(() => null);
    if (b === a) continue;
    if (b === null) changes.push({ file: rel, kind: 'added', lines: a.split('\n').length });
    else if (a === null) changes.push({ file: rel, kind: 'deleted', lines: b.split('\n').length });
    else
      changes.push({
        file: rel,
        kind: 'modified',
        lines: Math.abs(a.split('\n').length - b.split('\n').length),
      });
  }
  return changes;
}
