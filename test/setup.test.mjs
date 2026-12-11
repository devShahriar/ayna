/*
  Where ayna puts itself.

  Puku ships two products with two config directories: the editor reads
  ~/.puku/skills, and the CLI reads ~/.puku-cli/skills.  A link in the wrong one
  looks installed and is invisible to the tool it was meant for.
*/
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readlink, realpath, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { tempDir } from './helpers.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SETUP = path.join(ROOT, 'scripts', 'setup.mjs');

function runSetup(home, args = []) {
  return spawnSync(process.execPath, [SETUP, ...args], {
    cwd: ROOT,
    env: { ...process.env, HOME: home },
    encoding: 'utf8',
  });
}

async function linkedTo(link) {
  try {
    return await readlink(link);
  } catch {
    return null;
  }
}

describe('installing where each host actually looks', () => {
  test('puku-cli gets its skill in ~/.puku-cli, not the editor directory', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      await mkdir(path.join(dir, '.puku-cli'), { recursive: true });
      await mkdir(path.join(dir, '.puku'), { recursive: true });

      const run = runSetup(dir);
      assert.equal(run.status, 0, run.stderr);

      assert.equal(await linkedTo(path.join(dir, '.puku-cli', 'skills', 'ayna')), ROOT, 'the CLI path');
      assert.equal(await linkedTo(path.join(dir, '.puku', 'skills', 'ayna')), ROOT, 'the editor path');
    } finally {
      await dispose();
    }
  });

  test('the Puku CLI is skipped when only the editor is installed', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      await mkdir(path.join(dir, '.puku'), { recursive: true });

      const run = runSetup(dir);
      assert.equal(run.status, 0, run.stderr);

      assert.equal(await linkedTo(path.join(dir, '.puku', 'skills', 'ayna')), ROOT);
      assert.equal(existsSync(path.join(dir, '.puku-cli', 'skills', 'ayna')), false);
    } finally {
      await dispose();
    }
  });

  test('the editor is skipped when only the CLI is installed', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      await mkdir(path.join(dir, '.puku-cli'), { recursive: true });

      const run = runSetup(dir);
      assert.equal(run.status, 0, run.stderr);

      assert.equal(await linkedTo(path.join(dir, '.puku-cli', 'skills', 'ayna')), ROOT);
      assert.equal(existsSync(path.join(dir, '.puku', 'skills', 'ayna')), false);
    } finally {
      await dispose();
    }
  });
});

describe('links a previous checkout left behind', () => {
  test('a dangling ayna link is replaced, so setup can repair a moved checkout', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      const skills = path.join(dir, '.puku-cli', 'skills');
      await mkdir(skills, { recursive: true });
      await symlink(path.join(dir, 'old-ayna'), path.join(skills, 'ayna'));

      const run = runSetup(dir);
      assert.equal(run.status, 0, run.stderr);

      assert.equal(await linkedTo(path.join(skills, 'ayna')), ROOT);
    } finally {
      await dispose();
    }
  });

  test('a working link to someone else is still left alone', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      const other = path.join(dir, 'other-ayna');
      await mkdir(other, { recursive: true });
      const skills = path.join(dir, '.puku-cli', 'skills');
      await mkdir(skills, { recursive: true });
      await symlink(other, path.join(skills, 'ayna'));

      const run = runSetup(dir);
      assert.equal(run.status, 0, run.stderr);

      assert.equal(await linkedTo(path.join(skills, 'ayna')), other);
    } finally {
      await dispose();
    }
  });

  test('relative skill and command links are recognized as ours on setup and uninstall', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      const realDir = await realpath(dir);
      const skillLink = path.join(realDir, '.claude', 'skills', 'ayna');
      const binLink = path.join(realDir, '.local', 'bin', 'ayna');
      await mkdir(path.dirname(skillLink), { recursive: true });
      await mkdir(path.dirname(binLink), { recursive: true });

      const relSkill = path.relative(path.dirname(skillLink), ROOT);
      const relBin = path.relative(path.dirname(binLink), path.join(ROOT, 'bin', 'ayna.mjs'));
      await symlink(relSkill, skillLink);
      await symlink(relBin, binLink);

      // Uninstall directly on the relative links first to verify inspect() resolves them.
      const un = runSetup(realDir, ['--uninstall']);
      assert.equal(un.status, 0, un.stderr);
      assert.equal(await linkedTo(skillLink), null, 'relative skill link removed');
      assert.equal(await linkedTo(binLink), null, 'relative command link removed');

      // Re-create as relative links and verify setup treats them as ours (not foreign).
      await symlink(relSkill, skillLink);
      await symlink(relBin, binLink);
      const run = runSetup(realDir);
      assert.equal(run.status, 0, run.stderr);
      assert.doesNotMatch(run.stdout, /leaving it alone/);
      assert.equal(await linkedTo(skillLink), ROOT);
      assert.equal(await linkedTo(binLink), path.join(ROOT, 'bin', 'ayna.mjs'));
    } finally {
      await dispose();
    }
  });

  test('foreign skill and command links are preserved and skipped installs report explicitly', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      const other = path.join(dir, 'other-ayna');
      const otherBin = path.join(other, 'bin', 'ayna.mjs');
      await mkdir(path.dirname(otherBin), { recursive: true });
      await writeFile(otherBin, '#!/usr/bin/env node\n');

      const skillLink = path.join(dir, '.claude', 'skills', 'ayna');
      const binLink = path.join(dir, '.local', 'bin', 'ayna');
      await mkdir(path.dirname(skillLink), { recursive: true });
      await mkdir(path.dirname(binLink), { recursive: true });
      await symlink(other, skillLink);
      await symlink(otherBin, binLink);

      const run = runSetup(dir);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(await linkedTo(skillLink), other);
      assert.equal(await linkedTo(binLink), otherBin);
      assert.match(run.stdout, /Installed for: none \(existing links left in place\)/);

      const un = runSetup(dir, ['--uninstall']);
      assert.equal(un.status, 0, un.stderr);
      assert.equal(await linkedTo(skillLink), other);
      assert.equal(await linkedTo(binLink), otherBin);
    } finally {
      await dispose();
    }
  });

  test('live foreign links traversing a symlink before .. survive setup and uninstall', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      const realDir = await realpath(dir);
      const ours = path.join(realDir, 'ours');
      const oursBin = path.join(ours, 'bin', 'ayna.mjs');
      const oursSetup = path.join(ours, 'scripts', 'setup.mjs');
      await mkdir(path.dirname(oursBin), { recursive: true });
      await mkdir(path.dirname(oursSetup), { recursive: true });
      await copyFile(SETUP, oursSetup);
      await writeFile(oursBin, '#!/usr/bin/env node\n');

      const foreignOurs = path.join(realDir, 'foreign', 'ours');
      const foreignBin = path.join(foreignOurs, 'bin', 'ayna.mjs');
      await mkdir(path.dirname(foreignBin), { recursive: true });
      await writeFile(foreignBin, '#!/usr/bin/env node\n');
      await mkdir(path.join(realDir, 'foreign', 'sub'), { recursive: true });
      await symlink(path.join('foreign', 'sub'), path.join(realDir, 'hop'));

      const home = path.join(realDir, 'home');
      const skillLink = path.join(home, '.claude', 'skills', 'ayna');
      const binLink = path.join(home, '.local', 'bin', 'ayna');
      await mkdir(path.dirname(skillLink), { recursive: true });
      await mkdir(path.dirname(binLink), { recursive: true });
      // Lexical `hop/..` collapses to `ours`, while the filesystem lands in `foreign/ours`.
      await symlink('../../../hop/../ours', skillLink);
      await symlink('../../../hop/../ours/bin/ayna.mjs', binLink);
      assert.equal(await realpath(skillLink), foreignOurs);
      assert.equal(await realpath(binLink), foreignBin);

      const run = spawnSync(process.execPath, [oursSetup], {
        cwd: ours,
        env: { ...process.env, HOME: home },
        encoding: 'utf8',
      });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(await linkedTo(skillLink), '../../../hop/../ours');
      assert.equal(await linkedTo(binLink), '../../../hop/../ours/bin/ayna.mjs');
      assert.match(run.stdout, /Installed for: none \(existing links left in place\)/);

      const un = spawnSync(process.execPath, [oursSetup, '--uninstall'], {
        cwd: ours,
        env: { ...process.env, HOME: home },
        encoding: 'utf8',
      });
      assert.equal(un.status, 0, un.stderr);
      assert.equal(await linkedTo(skillLink), '../../../hop/../ours');
      assert.equal(await linkedTo(binLink), '../../../hop/../ours/bin/ayna.mjs');

      // A dangling traversal through a missing intermediate symlink is replaced on setup.
      await symlink(path.join('missing', 'sub'), path.join(realDir, 'broken-hop'));
      const pukuSkill = path.join(home, '.puku-cli', 'skills', 'ayna');
      await mkdir(path.dirname(pukuSkill), { recursive: true });
      await symlink('../../../broken-hop/../ours', pukuSkill);

      const repair = spawnSync(process.execPath, [oursSetup], {
        cwd: ours,
        env: { ...process.env, HOME: home },
        encoding: 'utf8',
      });
      assert.equal(repair.status, 0, repair.stderr);
      assert.equal(await linkedTo(pukuSkill), ours);
    } finally {
      await dispose();
    }
  });
});

describe('hooks left by the old puku integration', () => {
  test('dangling ayna hooks are removed and everything else is kept', async () => {
    const { dir, dispose } = await tempDir('ayna-setup-');
    try {
      const settingsFile = path.join(dir, '.puku-cli', 'settings.json');
      await mkdir(path.dirname(settingsFile), { recursive: true });
      await writeFile(
        settingsFile,
        JSON.stringify({
          model: 'puku-ai-2.7',
          hooks: {
            SessionStart: [
              {
                hooks: [
                  { type: 'command', command: path.join(dir, 'old-ayna', 'session-init.sh'), _ayna: true },
                ],
              },
            ],
            PreToolUse: [
              { matcher: 'Bash', hooks: [{ type: 'command', command: '/usr/bin/true' }] },
            ],
            PostToolUse: [
              { hooks: [{ type: 'command', command: process.execPath, _ayna: true }] },
            ],
          },
        }),
      );

      const run = runSetup(dir);
      assert.equal(run.status, 0, run.stderr);

      const settings = JSON.parse(await readFile(settingsFile, 'utf8'));
      assert.equal(settings.model, 'puku-ai-2.7', 'unrelated settings survive');
      assert.equal(settings.hooks.SessionStart, undefined, 'the dangling ayna hook is gone');
      assert.equal(settings.hooks.PreToolUse[0].hooks[0].command, '/usr/bin/true', 'a user hook survives');
      assert.equal(settings.hooks.PostToolUse[0].hooks[0].command, process.execPath, 'a live ayna hook survives');
    } finally {
      await dispose();
    }
  });
});
