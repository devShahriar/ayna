import { cp, rm, mkdir, readdir, readFile, writeFile, realpath, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const IGNORED_NAMES = new Set(['.git', 'node_modules', '.ayna']);
const IGNORED_DIRS = /(^|[/\\])(\.git|node_modules|\.ayna)($|[/\\])/;

/**
 * Copy the target UI aside before an iteration edits it. Cheap insurance that does
 * not assume the project is a git repo.
 */
export async function snapshot(targetDir, destDir) {
  await mkdir(path.dirname(destDir), { recursive: true });
  await rm(destDir, { recursive: true, force: true });
  await cp(targetDir, destDir, {
    recursive: true,
    filter: (source) => !IGNORED_DIRS.test(path.relative(targetDir, source)),
  });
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
  await restore(backup, root, { keepRoot: true });
  return root;
}

/** Put the snapshot back, discarding whatever the iteration did. */
export async function restore(snapshotDir, targetDir, { keepRoot = false } = {}) {
  const resolvedTarget = path.resolve(targetDir);
  const isRoot = resolvedTarget === process.cwd() || existsSync(path.join(resolvedTarget, '.git'));
  if (keepRoot || isRoot) {
    const entries = await readdir(resolvedTarget).catch(() => []);
    for (const name of entries) {
      if (IGNORED_NAMES.has(name)) continue;
      await rm(path.join(resolvedTarget, name), { recursive: true, force: true });
    }
  } else {
    await rm(targetDir, { recursive: true, force: true });
  }
  await cp(snapshotDir, targetDir, {
    recursive: true,
    filter: (source) => !IGNORED_DIRS.test(path.relative(snapshotDir, source)),
  });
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
