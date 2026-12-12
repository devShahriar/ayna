/*
  The argv a headless turn actually gets.

  Claude Code and puku-cli share a CLI shape, but not every value crosses over:
  `opus` is a Claude model name, and `--prompt-stdin-length` was an invention of
  an older integration that neither binary accepts.  A wrong flag is a failed
  turn, not a warning.
*/
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { surveyBrains } from '../src/brains.mjs';
import { brainFor, runBrain } from '../src/worker.mjs';
import { tempDir } from './helpers.mjs';
import { agentCommand, agentArgs, ensureAgent, runAgent } from '../src/brain.mjs';
import { loopBrain } from '../src/loop.mjs';

describe('driving a headless agent', () => {
  test('puku-cli gets only the flags its help documents', () => {
    const args = agentArgs('puku', {
      model: 'opus',
      tools: ['Read', 'Grep'],
      schema: { type: 'object' },
    });

    assert.ok(args.includes('-p'));
    assert.equal(args[args.indexOf('--output-format') + 1], 'json');
    assert.ok(args.includes('--permission-mode'));
    assert.ok(args.includes('--allowedTools'));
    assert.ok(args.includes('--json-schema'));
    assert.ok(!args.includes('--prompt-stdin-length'), 'puku-cli has no such flag');
  });

  test('a model alias both CLIs accept is passed to puku-cli', () => {
    const args = agentArgs('puku', { model: 'opus', tools: ['Read'] });
    assert.equal(args[args.indexOf('--model') + 1], 'opus');
  });

  test('a puku model alias is passed through', () => {
    const args = agentArgs('puku', { model: 'puku-ai-2.7', tools: ['Read'] });
    assert.equal(args[args.indexOf('--model') + 1], 'puku-ai-2.7');
  });

  test('claude keeps its model argument', () => {
    const args = agentArgs('claude', { model: 'opus', tools: ['Read'] });
    assert.equal(args[args.indexOf('--model') + 1], 'opus');
  });

  test('the default binaries are the headless CLIs', (t) => {
    const env = process.env;
    t.after(() => { process.env = env; });
    process.env = { ...env };
    delete process.env.AYNA_PUKU_BIN;
    delete process.env.AYNA_CLAUDE_BIN;
    assert.equal(agentCommand('puku'), 'puku-cli');
    assert.equal(agentCommand('claude'), 'claude');
  });

  test('a brain the structured runner cannot shape is named, not guessed at', () => {
    assert.throws(() => agentCommand('cursor'), /supports claude and puku.*ayna work --brain cursor/);
  });
});

describe('the standalone loop uses the chosen brain', () => {
  test('it defaults to claude, and follows config and the flag', () => {
    assert.equal(loopBrain({}, undefined).name, 'claude');
    assert.equal(loopBrain({ brain: 'puku' }, undefined).name, 'puku');
    assert.equal(loopBrain({}, 'puku').cmd, agentCommand('puku'));
  });

  test('an editor is refused with its explanation', () => {
    assert.throws(() => loopBrain({}, 'antigravity'), /is an editor, not a headless brain/);
  });
});

for (const [provider, envVar] of [['claude', 'AYNA_CLAUDE_BIN'], ['puku', 'AYNA_PUKU_BIN']]) {
  test(`${provider} uses the selected executable for discovery, probing and prompts`, async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const original = process.env[envVar];
    const originalPath = process.env.PATH;
    t.after(() => {
      process.env.PATH = originalPath;
      if (original === undefined) delete process.env[envVar];
      else process.env[envVar] = original;
    });
    // Keep any local installation from satisfying the availability check.
    process.env.PATH = dir;
    delete process.env[envVar];

    const log = path.join(dir, 'calls.jsonl');
    const script = `#!${process.execPath}
      const fs = require('node:fs');
      const args = process.argv.slice(2);
      const stdin = fs.readFileSync(0, 'utf8');
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cmd: process.argv[1], args, stdin }) + '\\n');
      console.log(args[0] === '--version' ? 'stub 1.0' : JSON.stringify({result: {ok: true}}));
    `;
    const configured = path.join(dir, 'project cli');
    const fromEnv = path.join(dir, 'env cli');
    await writeFile(configured, script, { mode: 0o755 });
    await writeFile(fromEnv, script, { mode: 0o755 });
    const missing = path.join(dir, 'missing');

    for (const [label, config, env, expected, installed] of [
      ['config only', { cmd: configured }, undefined, configured, true],
      ['environment only', {}, fromEnv, fromEnv, true],
      ['both set', { cmd: configured }, fromEnv, configured, true],
      ['custom worker arguments', { cmd: configured, args: ['--task'] }, undefined, configured, true],
      ['separate detector', { cmd: configured, detect: missing }, fromEnv, configured, false],
    ]) {
      await t.test(label, async () => {
        if (env === undefined) delete process.env[envVar];
        else process.env[envVar] = env;
        const cfg = { brain: provider, brains: { [provider]: config } };
        const row = (await surveyBrains(cfg)).find((b) => b.name === provider);
        assert.equal(row.cmd, expected);
        assert.equal(row.installed, installed);

        await writeFile(log, '');
        const brain = loopBrain(cfg);
        assert.deepEqual(await ensureAgent(brain), { ok: true, version: 'stub 1.0' });
        const prompt = 'prompt with spaces\nand another line';
        assert.deepEqual((await runAgent({ agent: brain, prompt, cwd: dir })).json, { ok: true });
        assert.equal((await runBrain(brainFor(cfg), prompt, { cwd: dir })).code, 0);

        const calls = (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
        assert.deepEqual(calls.map((call) => call.cmd), [expected, expected, expected]);
        const [probe, turn, worker] = calls;
        assert.deepEqual(probe.args, ['--version']);
        assert.equal(turn.stdin, provider === 'claude' ? prompt : '');
        assert.equal(turn.args.includes(prompt), provider === 'puku');
        const expectedWorkerArgs = config.args ?? ['-p', '--permission-mode', 'acceptEdits'];
        assert.deepEqual(worker.args, [...expectedWorkerArgs, prompt]);
      });
    }

    const cfg = { rootDir: dir, brains: { [provider]: { cmd: './missing', detect: './project cli' } } };
    const row = (await surveyBrains(cfg)).find((b) => b.name === provider);
    assert.equal(row.cmd, missing);
    assert.equal(row.installed, true);
  });
}
