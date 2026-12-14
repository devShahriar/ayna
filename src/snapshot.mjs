import { cp, lstat, mkdir, readdir, readFile, realpath, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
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
  await mkdir(path.dirname(destDir), { recursive: true });
  await rm(destDir, { recursive: true, force: true });
  await copyTree(targetDir, destDir);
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

export async function saveSessionSnapshot({ backup, project, session }, targetDir) {
  const root = await realpath(targetDir);
  const targetId = await directoryId(root);
  // Keep the record outside the copied files. A failed copy must never inherit
  // the previous snapshot's destination.
  const record = `${backup}.json`;
  await rm(record, { force: true });
  await snapshot(root, backup);
  const backupId = await directoryId(backup);
  await writeFile(record, JSON.stringify({ project, session, root, targetId, backupId }));
}

export async function restoreSessionSnapshot({ backup, project, session }, requestedRoot) {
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
  await restore(backup, root);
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
