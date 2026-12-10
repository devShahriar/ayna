/*
  One agent, one session, one tab.

  Every `ayna` command is its own process, so the only identity the database had
  was a pid — which names an invocation, not an agent. A Claude session that ran
  twenty commands produced twenty session rows and twenty tabs, none reused, and
  `ayna status` could not answer "which window is mine?" because every command
  had made a new one.
*/
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

import { identify, KNOWN_AGENTS, findAgentProcess } from '../src/agent.mjs';
import { openSessions } from '../src/sessions.mjs';
import { openDb, appendEvent, pruneEvents, checkpoint, writeCursor, transact, migrate, SCHEMA_VERSION } from '../src/db.mjs';
import { since, sinceAll } from '../src/events.mjs';

const tmp = () => mkdtemp(path.join(tmpdir(), 'ayna-agent-'));

describe('knowing who is asking', () => {
  test('a tool that declares itself is believed over everything else', () => {
    const id = identify({ env: { AYNA_AGENT: 'cursor', AYNA_SESSION: 'abc-123', CLAUDE_CODE_SESSION_ID: 'zzz' } });
    assert.equal(id.tool, 'cursor');
    assert.equal(id.agentId, 'abc-123');
    assert.equal(id.how, 'declared');
  });

  test("a known tool's own session variable identifies it", () => {
    const id = identify({ env: { CLAUDE_CODE_SESSION_ID: 'uuid-1' }, probeProcess: false });
    assert.equal(id.tool, 'claude');
    assert.match(id.agentId, /^claude:uuid-1$/);
    assert.equal(id.how, 'env:CLAUDE_CODE_SESSION_ID');
  });

  test('every tool ayna claims to support can actually be identified', () => {
    for (const a of KNOWN_AGENTS) {
      const id = identify({ env: { [a.env[0]]: 'session-x' }, probeProcess: false });
      assert.equal(id.tool, a.tool, `${a.env[0]} should mean ${a.tool}`);
      assert.equal(id.agentId, `${a.tool}:session-x`);
    }
  });

  test('Grok wins its dual-ID launch and existing Cursor and Codex IDs retain their identity', () => {
    const cases = [
      [{ GROK_SESSION_ID: 'g', CURSOR_CONVERSATION_ID: 'c' }, 'grok:g'],
      [{ CURSOR_CONVERSATION_ID: 'c' }, 'cursor:c'],
      [{ CURSOR_SESSION_ID: 's' }, 'cursor:s'],
      [{ CURSOR_TRACE_ID: 't' }, 'cursor:t'],
      [{ OPENCODE_SESSION_ID: 'o', GROK_AGENT: '1' }, 'opencode:o'],
      [{ CODEX_THREAD_ID: 't' }, 'codex:t'],
      [{ CODEX_SESSION_ID: 's' }, 'codex:s'],
      [{ AYNA_SESSION: 'declared', GROK_SESSION_ID: 'g' }, 'declared'],
    ];
    for (const [env, agentId] of cases) {
      assert.equal(identify({ env, probeProcess: false }).agentId, agentId);
    }
  });

  test('Grok and OpenCode markers and processes use the provider PID', () => {
    for (const [marker, tool, name, command] of [
      ['GROK_AGENT', 'grok', 'grok', 'grok'],
      ['GROK_AGENT', 'grok', 'node', 'node /opt/grok/xai-grok-agent-host.cjs'],
      ['OPENCODE', 'opencode', 'node', 'node /opt/tools/bin/opencode.js serve'],
      ['CURSOR_AGENT', 'cursor', 'cursor-agent', 'cursor-agent'],
      ['OPENCODE', 'opencode', 'Ce', '/opt/homebrew/bin/opencode serve --service'],
      ['OPENCODE', 'opencode', '.', '/opt/bin/opencode-pty daemon'],
    ]) {
      const describe = (pid) => pid === 41
        ? { pid, parent: 42, name: 'sh', command: 'sh' }
        : { pid, parent: 1, name, command };
      for (const env of [{}, { [marker]: '1' }]) {
        const id = identify({ env, ppid: 41, describe });
        assert.equal(id.agentId, tool + ':pid-42');
        assert.equal(id.how, env[marker] ? 'env:' + marker : 'process');
      }
      assert.equal(identify({ env: { [marker]: 'custom' }, probeProcess: false }).how, 'none');
    }
    for (const command of ['agent', 'agent-host', 'node unrelated.js xai-grok-agent-host.cjs', 'node unrelated.js opencode.js']) {
      const describe = () => ({ pid: 42, parent: 1, name: command.split(' ')[0], command });
      assert.equal(findAgentProcess(42, { describe }), null);
    }
  });

  test('generic launcher identity requires provider evidence', () => {
    for (const name of ['agent', 'agent-host']) {
      const describe = (pid) => pid === 40
        ? { pid, parent: 41, name: 'sh', command: 'sh' }
        : { pid, parent: 1, name, command: name };
      for (const [env, tool] of [[{ GROK_AGENT: '1' }, 'grok'], [{ CURSOR_AGENT: '1' }, 'cursor']]) {
        assert.equal(identify({ env, ppid: 40, describe }).agentId, tool + ':pid-41');
      }
      const command = path.join(homedir(), '.grok', 'bin', name);
      const found = findAgentProcess(41, { describe: pid => ({ pid, parent: 1, name, command }) });
      assert.deepEqual(found, { tool: 'grok', pid: 41 });
    }
    const env = { CURSOR_AGENT: '1', GROK_AGENT: '1', GROK_SESSION_ID: 'g' };
    assert.equal(identify({ env, probeProcess: false }).agentId, 'grok:g');
  });

  test('with nothing to go on it still answers, and says it is guessing', () => {
    const id = identify({ env: {}, probeProcess: false, pid: 4242 });
    assert.equal(id.agentId, 'local:pid-4242');
    assert.equal(id.how, 'none');
  });

  test('the process walk never throws, whatever it finds', () => {
    assert.doesNotThrow(() => findAgentProcess(1));
    assert.doesNotThrow(() => findAgentProcess(999_999));
  });

  test('antigravity identifies from ANTIGRAVITY_CONVERSATION_ID and resolves long-lived agy pid', () => {
    const procs = {
      10: { pid: 10, name: 'zsh', command: '/bin/zsh -c ayna', parent: 100 },
      100: { pid: 100, name: 'agy', command: 'agy', parent: 1 },
    };
    const id = identify({
      env: { ANTIGRAVITY_CONVERSATION_ID: 'conv-42', ANTIGRAVITY_AGENT: '1' },
      ppid: 10,
      describe: (p) => procs[p] ?? null,
    });
    assert.equal(id.tool, 'antigravity');
    assert.equal(id.agentId, 'antigravity:conv-42');
    assert.equal(id.agentPid, 100);
    assert.equal(id.how, 'env:ANTIGRAVITY_CONVERSATION_ID');
  });

  test('marker fallback covers CLAUDECODE=1 and ANTIGRAVITY_AGENT=1, while ignoring disabled values', () => {
    const claude = identify({
      env: { CLAUDECODE: '1' },
      ppid: 10,
      describe: (p) => (p === 10 ? { pid: 10, name: 'claude', command: 'claude', parent: 1 } : null),
    });
    assert.equal(claude.tool, 'claude');
    assert.equal(claude.agentId, 'claude:pid-10');
    assert.equal(claude.how, 'env:CLAUDECODE');

    const agy = identify({ env: { ANTIGRAVITY_AGENT: '1' }, probeProcess: false, pid: 500 });
    assert.equal(agy.tool, 'antigravity');
    assert.equal(agy.how, 'env:ANTIGRAVITY_AGENT');

    const disabled = identify({ env: { CLAUDECODE: '0', PUKU_CLI: 'false' }, probeProcess: false, pid: 501 });
    assert.equal(disabled.how, 'none');

    const unrecognized = identify({ env: { PUKU_CLI: 'no', ANTIGRAVITY_AGENT: 'no' }, probeProcess: false, pid: 502 });
    assert.equal(unrecognized.how, 'none');
    assert.equal(identify({ env: { PUKU_CLI: 'no' }, probeProcess: false, pid: 503 }).how, 'none');
  });

  test('multiple active markers prefer the nearest ancestor agent', () => {
    const pukuInsideClaude = {
      42: {
        pid: 42,
        name: 'node',
        command: 'node /repo/node_modules/@puku/puku-cli/dist/cli.mjs --print',
        parent: 41,
      },
      41: { pid: 41, name: 'claude', command: 'claude', parent: 1 },
    };
    const innerPuku = identify({
      env: { CLAUDECODE: '1', PUKU_CLI: '1' },
      ppid: 42,
      describe: (p) => pukuInsideClaude[p] ?? null,
    });
    assert.equal(innerPuku.tool, 'puku');
    assert.equal(innerPuku.agentId, 'puku:pid-42');
    assert.equal(innerPuku.agentPid, 42);
    assert.equal(innerPuku.how, 'env:PUKU_CLI');

    const claudeInsidePuku = {
      42: { pid: 42, name: 'claude', command: 'claude', parent: 41 },
      41: {
        pid: 41,
        name: 'node',
        command: 'node /repo/node_modules/@puku/puku-cli/dist/cli.mjs',
        parent: 1,
      },
    };
    const innerClaude = identify({
      env: { CLAUDECODE: '1', PUKU_CLI: '1' },
      ppid: 42,
      describe: (p) => claudeInsidePuku[p] ?? null,
    });
    assert.equal(innerClaude.tool, 'claude');
    assert.equal(innerClaude.agentId, 'claude:pid-42');
    assert.equal(innerClaude.agentPid, 42);
    assert.equal(innerClaude.how, 'env:CLAUDECODE');
  });

  test('explicit provider session id wins over an inherited parent marker', () => {
    const id = identify({
      env: { ANTIGRAVITY_AGENT: '1', CLAUDECODE: '1', PUKU_CLI: '1', CODEX_SESSION_ID: 'codex-nested-1' },
      probeProcess: false,
    });
    assert.equal(id.tool, 'codex');
    assert.equal(id.agentId, 'codex:codex-nested-1');
    assert.equal(id.how, 'env:CODEX_SESSION_ID');
  });

  test('macOS truncated comm falls back to command executable for aider and full-path binaries', () => {
    const procs = {
      10: { pid: 10, name: 'zsh', command: '/bin/zsh -i -c ayna', parent: 20 },
      20: {
        pid: 20,
        name: '.',
        command: '/Users/mehboob/.local/share/uv/tools/aider-chat/bin/aider',
        parent: 1,
      },
    };
    const found = findAgentProcess(10, { describe: (p) => procs[p] ?? null });
    assert.deepEqual(found, { tool: 'aider', pid: 20 });

    const agy = findAgentProcess(5, {
      steps: 1,
      describe: () => ({ pid: 5, name: 'agy', command: 'agy', parent: 1 }),
    });
    assert.deepEqual(agy, { tool: 'antigravity', pid: 5 });

    const prefixed = findAgentProcess(6, {
      steps: 1,
      describe: () => ({ pid: 6, name: 'antigravity-cli', command: 'antigravity-cli', parent: 1 }),
    });
    assert.deepEqual(prefixed, { tool: 'antigravity', pid: 6 });

    const spaceExecutable = findAgentProcess(7, {
      steps: 1,
      describe: () => ({
        pid: 7,
        name: '.',
        command: '/Users/Agent User/.local/share/uv/tools/aider-chat/bin/aider --yes',
        parent: 1,
      }),
    });
    assert.deepEqual(spaceExecutable, { tool: 'aider', pid: 7 });

    const bareArgExecutable = findAgentProcess(8, {
      steps: 1,
      describe: () => ({ pid: 8, name: 'mytool', command: '/usr/local/bin/mytool docs/aider', parent: 1 }),
    });
    assert.equal(bareArgExecutable, null);
  });

  test('Node option values and relative wrapper entry points keep distinct roles', () => {
    const puku = 'node_modules/@puku/puku-cli/dist/cli.mjs';
    const cases = [
      [`node --diagnostic-dir /tmp ${puku}`, 'puku'],
      [`node --diagnostic-dir=/tmp ${puku} start`, 'puku'],
      ['node --redirect-warnings review logs/aider -e console.log(1)', null],
      ['node --redirect-warnings=/tmp/review.v1 logs/aider -e console.log(1)', null],
      ['node --redirect-warnings review logs/aider.js -e console.log(1)', null],
    ];
    for (const [command, tool] of cases) {
      const describe = () => ({ pid: 42, parent: 1, name: 'node', command });
      assert.deepEqual(findAgentProcess(42, { describe }), tool && { tool, pid: 42 }, command);
    }
  });

  test('wrapped CLIs match target script or python module and reject args, substrings, and eval', () => {
    const hit = (command, name = 'node') =>
      findAgentProcess(10, {
        steps: 1,
        describe: () => ({ pid: 10, name, command, parent: 1 }),
      });

    assert.deepEqual(hit('node /Users/me/.local/lib/node_modules/@google/gemini-cli/bundle/gemini.js'), {
      tool: 'gemini',
      pid: 10,
    });
    assert.deepEqual(hit('node /opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js'), {
      tool: 'codex',
      pid: 10,
    });
    assert.deepEqual(hit('node /Users/Agent User/node_modules/@puku/puku-cli/dist/cli.mjs'), {
      tool: 'puku',
      pid: 10,
    });
    assert.deepEqual(hit('/Users/Agent User/bin/node /Users/Agent User/node_modules/@puku/puku-cli/dist/cli.mjs --print'), {
      tool: 'puku',
      pid: 10,
    });
    assert.deepEqual(hit('node "/Users/Agent User/node_modules/@puku/puku-cli/dist/cli.mjs" --print'), {
      tool: 'puku',
      pid: 10,
    });
    assert.deepEqual(hit('node /Users/Agent User/bin/puku-cli start'), {
      tool: 'puku',
      pid: 10,
    });
    assert.deepEqual(hit('node -r dotenv/config /usr/local/bin/claude --print'), {
      tool: 'claude',
      pid: 10,
    });
    assert.deepEqual(hit('node -- /Users/Agent User/bin/claude --print'), {
      tool: 'claude',
      pid: 10,
    });
    assert.deepEqual(hit('node --inspect /usr/local/bin/claude'), {
      tool: 'claude',
      pid: 10,
    });
    assert.deepEqual(hit('node -r dotenv/config /usr/local/bin/claude -e'), {
      tool: 'claude',
      pid: 10,
    });
    assert.deepEqual(hit('node --redirect-warnings /tmp/w.log claude.js'), {
      tool: 'claude',
      pid: 10,
    });
    assert.deepEqual(hit('python3 /usr/local/bin/aider', 'python3'), { tool: 'aider', pid: 10 });
    assert.deepEqual(hit('python -m aider --yes', 'python'), { tool: 'aider', pid: 10 });
    assert.deepEqual(hit('python3 -maider --yes', 'python3'), { tool: 'aider', pid: 10 });
    assert.deepEqual(hit('python3 -Wignore /usr/local/bin/aider', 'python3'), { tool: 'aider', pid: 10 });
    assert.deepEqual(hit('python3 --check-hash-based-pycs never -m aider', 'python3'), { tool: 'aider', pid: 10 });

    const pukuSpace = 'node /Users/Agent User/node_modules/@puku/puku-cli/dist/cli.mjs';
    for (const ppid of [40, 41]) {
      const id = identify({
        env: { PUKU_CLI: '1' },
        ppid,
        describe: (pid) =>
          pid === 42 ? { pid, parent: 1, name: 'node', command: pukuSpace } : { pid, parent: 42, name: 'sh', command: 'sh' },
      });
      assert.equal(id.tool, 'puku');
      assert.equal(id.agentId, 'puku:pid-42');
      assert.equal(id.agentPid, 42);
    }

    assert.equal(hit('node unrelated.js --label=puku-cli'), null);
    assert.equal(hit('node /repo/bin/ayna.mjs --gemini'), null);
    assert.equal(hit('node /Users/Agent User/unrelated.js /Users/Agent User/node_modules/@puku/puku-cli/dist/cli.mjs'), null);
    assert.equal(hit('node /usr/local/bin/unrelated /repo/puku-cli'), null);
    assert.equal(hit('node - aider'), null);
    assert.equal(hit('node -- - aider'), null);
    assert.equal(hit('node -e "console.log(\'cursor-agent\')"'), null);
    assert.equal(hit('node -p "codex"'), null);
    assert.equal(hit('node -pe "1+1" aider'), null);
    assert.equal(hit('node --redirect-warnings aider -e \'console.log("inline program")\''), null);
    assert.equal(hit('node --redirect-warnings=aider -e console.log(1)'), null);
    assert.equal(hit('node --redirect-warnings /tmp/review logs/aider -e console.log("inline")'), null);
    assert.equal(hit('node --redirect-warnings=/tmp/review logs/aider -e console.log("inline")'), null);
    assert.equal(hit('node --redirect-warnings /tmp/my aider -e console.log("inline")'), null);
    assert.equal(hit('node --redirect-warnings /tmp/review logs/aider /usr/local/bin/unrelated.js'), null);
    assert.equal(hit('node --diagnostic-dir aider -e console.log(1)'), null);
    assert.equal(hit('node --title puku-cli -e console.log(1)'), null);
    assert.equal(hit('node --run aider'), null);
    assert.equal(hit('python3 - aider', 'python3'), null);
    assert.equal(hit('python3 -c "print(1)" aider', 'python3'), null);
    assert.equal(hit('python3 -cprint(1) aider', 'python3'), null);
    assert.equal(hit("python3 -uc'print(1)' aider", 'python3'), null);
    assert.equal(hit('node /Users/claude/app/server.js'), null);
    assert.equal(hit('node /repo/my-claude-helper/index.js'), null);
    assert.deepEqual(hit("node /Users/O'Brien/bin/claude"), { tool: 'claude', pid: 10 });
  });
});

describe('one agent keeps one session and one tab', () => {
  const claude = { tool: 'claude', agentId: 'claude:abc', agentPid: process.pid, how: 'env' };
  const cursor = { tool: 'cursor', agentId: 'cursor:zz', agentPid: process.pid, how: 'declared' };

  test('ten commands from one agent do not open ten windows', async () => {
    const s = await openSessions(await tmp());
    const ids = new Set();
    const tabs = new Set();
    for (let i = 0; i < 10; i++) {
      const { id } = s.resume({ agent: claude });
      ids.add(id);
      tabs.add(s.tabFor({ sessionId: id, url: 'http://localhost:3000/' }).id);
    }
    assert.equal(ids.size, 1, 'one agent, one session');
    assert.equal(tabs.size, 1, 'one agent, one tab');
  });

  test('a second agent works alongside without sharing either', async () => {
    const s = await openSessions(await tmp());
    const a = s.resume({ agent: claude });
    const b = s.resume({ agent: cursor });
    assert.notEqual(a.id, b.id);

    const ta = s.tabFor({ sessionId: a.id, url: 'http://localhost:3000/' });
    const tb = s.tabFor({ sessionId: b.id, url: 'http://localhost:3000/' });
    assert.notEqual(ta.id, tb.id, 'the same URL must not mean the same window');
    assert.equal(s.live().length, 2);
    assert.equal(s.tabs().length, 2);
  });

  test("a dead agent's window is not adopted by its successor", async () => {
    const s = await openSessions(await tmp());
    // A pid that is not running: reuse here would hand new work to a closed window.
    const ghost = { tool: 'codex', agentId: 'codex:x', agentPid: 999_999, how: 'env' };
    s.resume({ agent: ghost });
    assert.equal(s.resume({ agent: ghost }).created, true, 'must start a fresh session');
  });

  test('the sweep judges the agent, not the ayna process that wrote the row', async () => {
    const s = await openSessions(await tmp());
    // agent_pid is this test, which is alive; pid is whatever wrote the row.
    const { id } = s.resume({ agent: claude });
    s.tabFor({ sessionId: id, url: 'http://x/' });

    s.sweep();
    assert.equal(s.live().length, 1, 'a live agent must survive a sweep');
    assert.equal(s.tabs().length, 1, 'and keep its tab');
  });

  test('when the agent does die, its tab is freed rather than closed', async () => {
    const s = await openSessions(await tmp());
    const ghost = { tool: 'claude', agentId: 'claude:gone', agentPid: 999_999, how: 'env' };
    const { id } = s.resume({ agent: ghost });
    s.tabFor({ sessionId: id, url: 'http://x/' });

    const swept = s.sweep();
    assert.equal(swept.sessions, 1);
    assert.equal(swept.tabs, 1, 'the work in it is still owed');
    assert.equal(s.tabs().length, 1, 'the tab stays, unowned, for whoever comes next');
    assert.equal(s.tabs()[0].owner, null);
  });
});

describe('the log stays readable and stops growing', () => {
  test('a capped catch-up says it was capped', async () => {
    const dir = await tmp();
    const db = await openDb(dir);
    for (let i = 0; i < 1200; i++) appendEvent(db, { event: 'edits', n: i });

    const page = await since(dir, { since: 0, limit: 500, db });
    assert.equal(page.events.length, 500);
    assert.equal(page.more, true, 'silently returning 500 of 1200 is the bug');
    assert.equal(page.remaining, 700);

    const all = await sinceAll(dir, { since: 0, db });
    assert.equal(all.events.length, 1200);
    assert.equal(all.more, false);
  });

  test('pruning never removes what a consumer has not read', async () => {
    const dir = await tmp();
    const db = await openDb(dir);
    for (let i = 0; i < 500; i++) appendEvent(db, { event: 'edits', n: i });
    writeCursor(db, 'slow', 100);

    // olderThanMs -1 makes every event old enough; only the cursor should hold.
    const { removed, floor } = pruneEvents(db, { olderThanMs: -1, keepMin: 10, now: Date.now() });
    assert.equal(floor, 100, 'the floor is the slowest consumer');
    assert.equal(removed, 99);
    assert.equal(db.prepare('SELECT MIN(seq) AS s FROM events').get().s, 100);
  });

  test('with no consumers a tail is still kept', async () => {
    const dir = await tmp();
    const db = await openDb(dir);
    for (let i = 0; i < 300; i++) appendEvent(db, { event: 'edits', n: i });

    pruneEvents(db, { olderThanMs: -1, keepMin: 50, now: Date.now() });
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM events').get().c, 50);
  });

  test('a checkpoint gives the WAL space back', async () => {
    const dir = await tmp();
    const db = await openDb(dir);
    for (let i = 0; i < 2000; i++) appendEvent(db, { event: 'edits', n: i });
    assert.equal(checkpoint(db), true);
  });
});

describe('the schema can move', () => {
  test('a fresh database lands on the current version', async () => {
    const db = await openDb(await tmp());
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    const cols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
    assert.ok(cols.includes('agent_id') && cols.includes('agent_pid'));
  });

  test('migrating twice changes nothing the second time', async () => {
    const db = await openDb(await tmp());
    assert.deepEqual(migrate(db), [], 'already current');
  });

  /*
    The real failure this caught: the base schema created an index on agent_id,
    but on an existing database CREATE TABLE IF NOT EXISTS is a no-op — so the
    index ran against a table that had no such column yet and openDb threw
    before the migration that would have added it.
  */
  test('a database from before the agent columns is upgraded, not broken', async () => {
    const dir = await tmp();
    const file = path.join(dir, 'v1.db');

    // Build a version-1 database by hand: the old sessions table, no agent columns.
    const { DatabaseSync } = await import('node:sqlite');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, tool TEXT NOT NULL, pid INTEGER,
      project TEXT, started_at INTEGER NOT NULL, heartbeat_at INTEGER NOT NULL,
      ended_at INTEGER, status TEXT NOT NULL DEFAULT 'live')`);
    old.exec("INSERT INTO sessions VALUES ('s1','claude',1,'/p',1,1,NULL,'live')");
    old.exec('PRAGMA user_version = 1');
    old.close();

    const db = await openDb(null, { file });
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    const cols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
    assert.ok(cols.includes('agent_id'), 'the column is added');
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 1, 'the row survives');
  });

  test('a database from a newer ayna is left alone, not rewritten', async () => {
    const dir = await tmp();
    const db = await openDb(dir);
    db.exec('PRAGMA user_version = 99');
    assert.deepEqual(migrate(db), []);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 99);
  });
});

describe('transactions compose', () => {
  test('a transaction inside a transaction works', async () => {
    const db = await openDb(await tmp());
    assert.doesNotThrow(() =>
      transact(db, () => {
        appendEvent(db, { event: 'outer' });
        transact(db, () => appendEvent(db, { event: 'inner' }));
      }),
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM events').get().c, 2);
  });

  test('the outer one still rolls the inner one back', async () => {
    const db = await openDb(await tmp());
    assert.throws(() =>
      transact(db, () => {
        appendEvent(db, { event: 'outer' });
        transact(db, () => appendEvent(db, { event: 'inner' }));
        throw new Error('no');
      }),
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM events').get().c, 0, 'all or nothing');
  });

  test('an inner failure can be caught without losing the outer work', async () => {
    const db = await openDb(await tmp());
    transact(db, () => {
      appendEvent(db, { event: 'kept' });
      try {
        transact(db, () => {
          appendEvent(db, { event: 'dropped' });
          throw new Error('inner');
        });
      } catch {
        // handled: the savepoint unwound, the outer transaction continues
      }
      appendEvent(db, { event: 'also-kept' });
    });
    const events = db.prepare('SELECT event FROM events ORDER BY seq').all().map((r) => r.event);
    assert.deepEqual(events, ['kept', 'also-kept']);
  });
});

/*
  An editor and its headless CLI, one letter apart.

  ayna judged puku by the first binary on the PATH — `puku`, a 23-line wrapper
  that opens the editor — and recorded that it had no headless mode. It has one:
  `puku-cli`, which takes -p, --output-format json and --permission-mode, because
  it is Claude Code shaped throughout (PUKU_CLI_SESSION_ID, PUKU_CLI_PLUGIN_ROOT,
  .puku-plugin, PUKU.md). The mistake would have quietly excluded a working agent
  from `ayna work`, and `cursor` / `cursor-agent` is the same trap.
*/
describe('telling an editor from the CLI beside it', () => {
  test('the brain is the binary that does the work, not the one named after the product', async () => {
    const { BRAINS, EDITORS } = await import('../src/brains.mjs');
    for (const [name, expected] of [['puku', 'puku-cli'], ['cursor', 'cursor-agent']]) {
      assert.equal(BRAINS[name].cmd, expected, `${name} must be driven through ${expected}`);
      assert.equal(BRAINS[name].detect, expected, 'and detected by it too, or it reads as missing');
    }
    assert.ok(!EDITORS.puku, 'puku has a headless CLI — it is not an editor-only entry');
  });

  test('puku is identified by its own session variable', async () => {
    const id = identify({ env: { PUKU_CLI_SESSION_ID: 'uuid-9' }, probeProcess: false });
    assert.equal(id.tool, 'puku');
    assert.equal(id.agentId, 'puku:uuid-9');
    assert.equal(id.how, 'env:PUKU_CLI_SESSION_ID');
  });

  test('every brain resolves to a command, and a real editor still explains itself', async () => {
    const { resolveBrain, BRAINS } = await import('../src/brains.mjs');
    for (const name of Object.keys(BRAINS)) {
      assert.ok(resolveBrain({}, name).cmd, `${name} must resolve`);
    }
    assert.throws(() => resolveBrain({}, 'antigravity'), /is an editor, not a headless brain/);
    assert.throws(() => resolveBrain({}, 'nonesuch'), /no brain called "nonesuch"/);
  });
});
