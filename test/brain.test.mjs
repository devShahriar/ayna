/*
  The argv a headless turn actually gets.

  Claude Code and puku-cli share a CLI shape, but not every value crosses over:
  `opus` is a Claude model name, and `--prompt-stdin-length` was an invention of
  an older integration that neither binary accepts.  A wrong flag is a failed
  turn, not a warning.
*/
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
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
    assert.throws(() => agentCommand('cursor'), /supports .*ayna work --brain cursor/);
  });
});

describe('the standalone loop uses the chosen brain', () => {
  test('it defaults to claude, and follows config and the flag', () => {
    assert.equal(loopBrain({}, undefined).name, 'claude');
    assert.equal(loopBrain({ brain: 'puku' }, undefined).name, 'puku');
    assert.equal(loopBrain({}, 'puku').cmd, agentCommand('puku'));
  });

  test('the loop accepts the configured Antigravity executable', () => {
    const cfg = { brains: { antigravity: { cmd: '/example/agy' } } };
    assert.equal(loopBrain(cfg, 'antigravity').cmd, '/example/agy');
  });

  test('closes the target when browser startup fails', async (t) => {
    const { dir, dispose } = await tempDir();
    t.after(dispose);
    const loopUrl = new URL('../src/loop.mjs', import.meta.url).href;
    const source = `
      import path from 'node:path';
      import { runLoop } from ${JSON.stringify(loopUrl)};
      const root = process.env.AYNA_TEST_ROOT;
      const cfg = {
        rootDir: root,
        targetDir: root,
        runsDir: path.join(root, 'runs'),
        target: { name: 'test', root: '.', url: null, startCommand: null, port: 0 },
        loop: { iterations: 0, model: null, headless: true },
        browser: { channel: 'not-a-browser', executablePath: null },
        brains: { claude: { cmd: process.execPath } },
      };
      try {
        await runLoop(cfg, { iterations: 0 });
      } catch (error) {
        console.log('RUN_LOOP_ERROR:' + error.message);
      }
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
      env: { ...process.env, AYNA_TEST_ROOT: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(() => child.kill());

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    const result = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        child.kill();
        reject(new Error('runLoop left its target server running after browser startup failed'));
      }, 5000);
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('close', (code, signal) => {
        clearTimeout(timeout);
        resolve({ code, signal });
      });
    });

    assert.equal(result.code, 0, stderr);
    assert.match(stdout, /RUN_LOOP_ERROR:.*not a browser ayna knows/);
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

test('a failed structured turn rejects with a provider diagnostic', async (t) => {
  const { dir, dispose } = await tempDir();
  t.after(dispose);
  const cmd = path.join(dir, 'provider');
  const cases = [
    ['not JSON', 0, /unparseable puku output/],
    ['{"type":"progress"}', 0, /puku response is missing a result/],
    ['{"is_error":true,"result":"account unavailable"}', 0, /puku reported an error: account unavailable/],
    ['{"result":"plain text"}', 0, /puku returned no structured result/],
    ['unavailable', 7, /puku exited 7: unavailable/],
  ];
  for (const [output, code, expected] of cases) {
    const script = `#!${process.execPath}\nconsole.log(${JSON.stringify(output)}); process.exitCode = ${code};\n`;
    await writeFile(cmd, script, { mode: 0o755 });
    await assert.rejects(
      runAgent({ agent: { name: 'puku', cmd }, prompt: 'review', cwd: dir, schema: { type: 'object' } }),
      expected,
    );
  }
});

test('a structured provider that never answers reaches the turn timeout', async (t) => {
  const { dir, dispose } = await tempDir();
  t.after(dispose);
  const cmd = path.join(dir, 'provider');
  await writeFile(cmd, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  await assert.rejects(
    runAgent({ agent: { name: 'puku', cmd }, prompt: 'review', cwd: dir, timeoutMs: 150 }),
    /puku timed out/,
  );
});

test('Built-in workers launch the commands reported by discovery', async (t) => {
  const { dir, dispose } = await tempDir();
  t.after(dispose);
  const originalPath = process.env.PATH;
  t.after(() => { process.env.PATH = originalPath; });
  process.env.PATH = dir;
  const prompt = 'Edit the fixture';
  for (const [name, cmd, args] of [
    ['grok', 'grok', ['--permission-mode', 'acceptEdits', '--allow', 'Edit', '-p']],
    ['codex', 'codex', ['exec', '--sandbox', 'workspace-write']],
    ['cursor', 'cursor-agent', ['-p']],
    ['antigravity', 'agy', ['--mode', 'accept-edits', '-p']],
    ['opencode', 'opencode', ['run']],
  ]) {
    assert.equal((await surveyBrains()).find((row) => row.name === name).installed, false);
    await writeFile(path.join(dir, cmd), `#!${process.execPath}\nconsole.log(JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
    const row = (await surveyBrains()).find((entry) => entry.name === name);
    assert.equal(row.installed, true);
    assert.equal(row.cmd, cmd);
    assert.deepEqual(row.args, args);
    const result = await runBrain(brainFor({}, name), prompt, { cwd: dir });
    assert.equal(result.code, 0, result.error);
    assert.deepEqual(JSON.parse(result.out), [...args, prompt]);
  }

  // Replace the standalone fixture with the layout from a unified installation.
  const unified = path.join(dir, 'unified');
  await mkdir(unified);
  await symlink(path.join(dir, 'grok'), path.join(unified, 'cursor-agent'));
  process.env.PATH = [unified, dir].join(path.delimiter);
  const cursor = brainFor({}, 'cursor');
  const result = await runBrain(cursor, prompt, { cwd: dir });
  assert.deepEqual(JSON.parse(result.out), ['--allow', 'Edit', '-p', prompt]);
  assert.deepEqual(brainFor({ brains: { cursor: { args: [] } } }, 'cursor').args, []);
});

test('Grok and OpenCode critique use read-only arguments and parse the final assistant response', async (t) => {
  const { CRITIQUE_SCHEMA } = await import('../src/prompts.mjs');
  const { resolveStructuredBrain } = await import('../src/brain.mjs');
  const { dir, dispose } = await tempDir();
  t.after(dispose);
  const cmd = path.join(dir, 'reviewer');
  await writeFile(cmd, `#!${process.execPath}
    const fs = require('node:fs');
    fs.writeFileSync('args.json', JSON.stringify(process.argv.slice(2)));
    process.stdout.write(fs.readFileSync('stdout'));
  `, { mode: 0o755 });
  const critique = { score: 5, issues: [], verdict: 'Readable code 1234' };
  const messageID = 'final';
  const start = { type: 'step_start', part: { messageID } };
  const answer = { type: 'text', part: { messageID, text: JSON.stringify(critique) } };
  const finish = { type: 'step_finish', part: { messageID, reason: 'stop' } };
  const stream = (...events) => events.map((event) => JSON.stringify(event)).join('\n');
  const files = ['first shot.png', 'next shot.png'];
  for (const name of ['grok', 'opencode']) {
    const config = { brains: { [name]: { cmd } } };
    const agent = resolveStructuredBrain(config, name, 'critique');
    assert.deepEqual(loopBrain(config, name), agent);
    const turn = (options) => runAgent({ agent, prompt: 'Review the screenshots.', cwd: dir, files, schema: CRITIQUE_SCHEMA, ...options });
    const response = name === 'grok'
      ? JSON.stringify({ result: 'Review complete.\n' + JSON.stringify(critique), is_error: false })
      : stream(start, { type: 'text', part: { messageID, text: 'Reading.' } },
        { type: 'step_finish', part: { messageID, reason: 'tool-calls' } }, start, answer, finish);
    await writeFile(path.join(dir, 'stdout'), response);
    assert.deepEqual((await turn()).json, critique);
    const args = JSON.parse(await readFile(path.join(dir, 'args.json'), 'utf8'));
    const expected = name === 'grok'
      ? ['--permission-mode', 'plan', '--tools', 'Read,Glob,Grep', '--no-subagents', '--output-format', 'json', '-p']
      : ['run', '--agent', 'plan', '--format', 'json', '--file', files[0], '--file', files[1], '--'];
    assert.deepEqual(args.slice(0, -1), expected);
    assert.ok(args.at(-1).includes(JSON.stringify(CRITIQUE_SCHEMA)));
    await turn({ model: 'explicit-model' });
    const explicit = JSON.parse(await readFile(path.join(dir, 'args.json'), 'utf8'));
    assert.equal(explicit[explicit.indexOf('--model') + 1], 'explicit-model');
    if (name === 'opencode') {
      for (const [output, error] of [
        [stream(start, answer), /without a final result/],
        [stream(start, answer, { type: 'error', error: { message: 'Free usage limit reached' } }), /Free usage limit reached/],
        [stream(start, { type: 'text', part: { messageID, text: '{"score":5}' } }, finish), /does not match/],
      ]) {
        await writeFile(path.join(dir, 'stdout'), output);
        await assert.rejects(turn(), error);
      }
    }
  }
});

test('Antigravity reads the structured verdict and switches permissions only for edit turns', async (t) => {
  const { dir, dispose } = await tempDir();
  t.after(dispose);
  const cmd = path.join(dir, 'agy');
  await writeFile(cmd, `#!${process.execPath}
    const fs = require('node:fs');
    fs.writeFileSync('args.json', JSON.stringify(process.argv.slice(2)));
    process.stdout.write(fs.readFileSync('stdout'));
  `, { mode: 0o755 });
  const schema = { type: 'object', required: ['verdict'], properties: { verdict: { type: 'string' } } };
  const run = (options) => runAgent({ agent: { name: 'antigravity', cmd }, prompt: 'Inspect screen.png', cwd: dir, ...options });
  const output = (envelope) => writeFile(path.join(dir, 'stdout'), JSON.stringify(envelope));
  const args = async () => JSON.parse(await readFile(path.join(dir, 'args.json'), 'utf8'));

  await output({ status: 'SUCCESS', response: 'summary', structured_output: { verdict: 'Readable' } });
  assert.deepEqual((await run({ schema })).json, { verdict: 'Readable' });
  const review = await args();
  assert.deepEqual(JSON.parse(review[review.indexOf('--settings') + 1]).permissions.deny,
    ['write_file(*)', 'command(*)', 'mcp(*)', 'execute_url(*)', 'download_url(*)']);
  assert.deepEqual(JSON.parse(review[review.indexOf('--json-schema') + 1]), schema);
  assert.deepEqual(review.slice(-2), ['-p', 'Inspect screen.png']);
  assert.ok(!review.includes('--model'));

  await output({ status: 'SUCCESS', response: 'Edited the stylesheet.' });
  assert.equal((await run({ edit: true, model: 'explicit' })).text, 'Edited the stylesheet.');
  assert.deepEqual(await args(), ['--mode', 'accept-edits', '--output-format', 'json', '--model', 'explicit', '-p', 'Inspect screen.png']);
  await assert.rejects(run({ schema }), /no structured result/);
  // agy can finish an edit with SUCCESS and omit the final prose summary.
  for (const envelope of [{ status: 'SUCCESS' }, { status: 'SUCCESS', response: '', structured_output: null }]) {
    await output(envelope);
    assert.equal((await run({ edit: true })).text, '');
    await assert.rejects(run({ schema }), /missing a result|no structured result/);
  }
  await output({ status: 'SUCCESS', structured_output: { verdict: 5 } });
  await assert.rejects(run({ schema }), /does not match/);
  await output({ status: 'ERROR', response: 'request failed' });
  await assert.rejects(run({ schema }), /request failed/);
  await assert.rejects(run({ edit: true }), /request failed/);
});
