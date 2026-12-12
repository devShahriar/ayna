import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';

/**
 * Who is asking.
 *
 * Every `ayna` command is its own short-lived process, so the only identity the
 * database had was a pid — which names an invocation, not an agent. A Claude
 * session that ran twenty commands looked like twenty unrelated participants:
 * twenty session rows, twenty tabs, nothing reused, and no way to ask "what is
 * this agent doing?" because nothing knew an agent was a thing that persisted.
 *
 * An agent is whatever holds one conversation: one Claude Code session, one
 * Cursor composer, one Codex run. It lives across many ayna processes and dies
 * once, and that is the unit worth tracking.
 *
 * Three ways to establish it, most trustworthy first:
 *
 *   1. The tool says so — AYNA_AGENT/AYNA_SESSION, the contract any tool can
 *      satisfy with one line of config, and the only one guaranteed to be right.
 *   2. The tool's own session variable, for tools known to export one.
 *   3. The process tree — walk up until something recognisable appears.
 *
 * Failing all three, the pid is used and behaviour is exactly what it was
 * before: correct, just not shared between invocations.
 */

/**
 * Tools that export a stable per-conversation id.
 *
 * `env` is the variable holding it. Two are verified against the installed
 * binary: CLAUDE_CODE_SESSION_ID, and PUKU_CLI_SESSION_ID — puku-cli is a
 * Claude-Code-shaped CLI and names everything the same way one prefix over
 * (PUKU_CLI_PLUGIN_ROOT, .puku-plugin, PUKU.md). The rest are the names those
 * tools use or would use; each is harmless when absent, and AYNA_SESSION
 * overrides all of them.
 *
 * `proc` matches the executable name when walking the process tree. `cmd` is
 * matched against the wrapper target for tools whose executable name is a
 * runtime (`node`, `bun`, `python`): an npm-installed puku-cli runs as `node`,
 * so only argv says which agent it is. `marker` names a boolean flag env var
 * (like `PUKU_CLI=1` or `CLAUDECODE=1`) used as a fallback when no explicit
 * session id variable is exported.
 */
export const KNOWN_AGENTS = [
  { tool: 'claude', env: ['CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID'], marker: 'CLAUDECODE', proc: /^claude$/i, cmd: 'claude' },
  // Grok's compatible launcher exports both Grok and Cursor session IDs.
  { tool: 'grok', env: ['GROK_SESSION_ID'], marker: 'GROK_AGENT', proc: /^grok$/i, cmd: 'xai-grok-agent-host' },
  { tool: 'opencode', env: ['OPENCODE_SESSION_ID'], marker: 'OPENCODE', proc: /^opencode(?:-pty)?$/i, cmd: 'opencode' },
  { tool: 'cursor', env: ['CURSOR_SESSION_ID', 'CURSOR_TRACE_ID', 'CURSOR_CONVERSATION_ID'], marker: 'CURSOR_AGENT', proc: /^cursor/i, cmd: 'cursor-agent' },
  { tool: 'codex', env: ['CODEX_SESSION_ID', 'CODEX_THREAD_ID'], proc: /^codex/i, cmd: 'codex' },
  { tool: 'puku', env: ['PUKU_CLI_SESSION_ID'], marker: 'PUKU_CLI', proc: /^puku(-cli)?$/i, cmd: 'puku-cli' },
  { tool: 'antigravity', env: ['ANTIGRAVITY_CONVERSATION_ID', 'ANTIGRAVITY_SESSION_ID'], marker: 'ANTIGRAVITY_AGENT', proc: /^(?:antigravity|agy$)/i },
  { tool: 'gemini', env: ['GEMINI_CLI_SESSION_ID'], proc: /^gemini$/i, cmd: 'gemini' },
  { tool: 'aider', env: ['AIDER_SESSION_ID'], proc: /^aider$/i, cmd: 'aider' },
];

const RUNTIME = /^(node|bun|python(\d+(\.\d+)*)?)$/i;
const JS_STOP_FLAGS = new Set([
  '-e', '--eval', '-p', '--print', '-pe', '-c', '--check',
  '--run', '--prof-process', '--test', '-h', '--help', '-v', '--version',
  '--completion-bash', '--v8-options',
]);
const JS_VALUE_FLAGS = new Set([
  '-r', '--require', '--import', '--loader', '--experimental-loader',
  '--env-file', '--env-file-if-exists', '-C', '--conditions', '--title',
  '--allow-fs-read', '--allow-fs-write', '--build-snapshot-config',
  '--cpu-prof-dir', '--cpu-prof-interval', '--cpu-prof-name',
  '--diagnostic-dir', '--disable-proto', '--disable-warning', '--dns-result-order',
  '--experimental-config-file', '--experimental-default-type',
  '--experimental-sea-config', '--experimental-test-isolation',
  '--heap-prof-dir', '--heap-prof-interval', '--heap-prof-name',
  '--heapsnapshot-near-heap-limit', '--heapsnapshot-signal',
  '--icu-data-dir', '--input-type', '--debug-port', '--inspect-port',
  '--inspect-publish-uid', '--localstorage-file', '--max-http-header-size',
  '--max-old-space-size-percentage', '--network-family-autoselection-attempt-timeout',
  '--openssl-config', '--redirect-warnings', '--report-directory', '--report-dir',
  '--report-filename', '--report-signal', '--secure-heap', '--secure-heap-min',
  '--snapshot-blob', '--test-concurrency', '--test-coverage-branches',
  '--test-coverage-exclude', '--test-coverage-functions', '--test-coverage-include',
  '--test-coverage-lines', '--test-name-pattern', '--test-reporter',
  '--test-reporter-destination', '--test-shard', '--test-skip-pattern', '--test-timeout',
  '--tls-cipher-list', '--tls-keylog', '--trace-event-categories',
  '--trace-event-file-pattern', '--trace-require-module', '--unhandled-rejections',
  '--use-largepages', '--v8-pool-size', '--watch-kill-signal', '--watch-path',
  '--preload', '--cwd',
]);
const PY_VALUE_FLAGS = new Set(['W', 'X', 'Q']);
const PATH_START = /^(?:~?\/|\.\.?\/|[A-Za-z]:[\\/])/;
const SCRIPT_EXT = /\.(?:[cm]?[jt]s|py)$/i;
const hasSep = (s) => s.includes('/') || s.includes('\\');

const basenameOf = (target) => (target ? path.posix.basename(target.replace(/\\/g, '/')) : '');

function isExistingFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/** Split `ps` command text into tokens while honoring balanced boundary quotes. */
function tokenizeCommand(command = '') {
  const tokens = [];
  const s = command.trim();
  for (let i = 0; i < s.length;) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;

    let value = '';
    let quoted = false;
    let eqQuoted = false;
    let atBoundary = true;
    while (i < s.length && !/\s/.test(s[i])) {
      const ch = s[i];
      if ((ch === '"' || ch === "'") && atBoundary) {
        const close = s.indexOf(ch, i + 1);
        if (close !== -1 && (close + 1 === s.length || /\s/.test(s[close + 1]))) {
          if (value === '') quoted = true;
          else if (value.endsWith('=')) eqQuoted = true;
          value += s.slice(i + 1, close);
          i = close + 1;
          break;
        }
      }
      value += ch;
      atBoundary = ch === '=' || /^-[A-Za-z]+$/.test(value);
      i++;
    }
    tokens.push({ value, quoted, eqQuoted });
  }
  return tokens;
}

/** Reconstruct one unquoted path split across spaces by `ps`, stopping at boundaries. */
function scanPathEnd(tokens, start, { stopAtScriptExt = true, stopOnMatch = null } = {}) {
  const first = tokens[start];
  if (!first || first.quoted) return start;
  const head = first.value;
  if (stopOnMatch?.(head)) return start;
  if (stopAtScriptExt && SCRIPT_EXT.test(head)) return start;
  if (isExistingFile(head)) return start;
  if (!PATH_START.test(head)) return start;

  let best = start;
  let joined = head;
  for (let k = start + 1; k < tokens.length; k++) {
    const next = tokens[k];
    if (next.quoted) break;
    if (next.value.startsWith('-') || PATH_START.test(next.value)) break;
    joined = `${joined} ${next.value}`;
    if (stopOnMatch?.(joined)) return k;
    if (hasSep(next.value) || (stopAtScriptExt && SCRIPT_EXT.test(next.value))) best = k;
    if (stopAtScriptExt && SCRIPT_EXT.test(joined)) return best;
    if (isExistingFile(joined)) return k;
  }
  return best;
}

/** Resolve `argv[0]` basename and argument start index from `proc`. */
function parseExecutable(proc, tokens) {
  if (!tokens.length) return { exec: proc.name || '', exePath: '', argStart: 0 };
  const stopOnExe = (cand) => {
    const base = basenameOf(cand);
    if (!base) return false;
    if (proc.name && proc.name !== '.') {
      if (base === proc.name) return true;
      if (proc.name.length >= 15 && base.startsWith(proc.name)) return true;
      if (RUNTIME.test(proc.name) && RUNTIME.test(base)) return true;
    } else if (RUNTIME.test(base)) {
      return true;
    }
    return false;
  };
  const end = scanPathEnd(tokens, 0, { stopAtScriptExt: false, stopOnMatch: stopOnExe });
  const exePath = tokens.slice(0, end + 1).map((t) => t.value).join(' ');
  return { exec: basenameOf(exePath) || proc.name || '', exePath, argStart: end + 1 };
}

// Grok also installs generic launcher names and a cursor-agent symlink. Only
// attribute a generic launcher when its installation or the caller's provider
// filter identifies it. Never infer ownership from a trailing argument.
function launcherTool(exec, exePath, allow) {
  if (!/^(?:agent|agent-host(?:-[\w.-]+)?|cursor-agent)$/.test(exec)) return null;
  if (path.isAbsolute(exePath)) {
    let resolved = exePath;
    try {
      resolved = realpathSync(exePath);
    } catch {
      // The executable can disappear between ps and the lookup.
    }
    const relative = path.relative(path.join(homedir(), '.grok'), resolved);
    if (/^(?:bin\/(?:agent|agent-host|grok)|downloads\/agent-host-[\w.-]+)$/.test(relative)) return 'grok';
  }
  if (allow?.size === 1 && (exec === 'agent' || exec === 'agent-host')) {
    if (allow.has('grok')) return 'grok';
    if (allow.has('cursor')) return 'cursor';
  }
  return null;
}

/** Resolve one script operand from `tokens[start...]`, rebuilding spaces inside unquoted paths. */
function joinPathFrom(tokens, start) {
  const first = tokens[start];
  if (!first || first.value === '-') return null;
  if (first.quoted) return first.value;
  const end = scanPathEnd(tokens, start, { stopAtScriptExt: true });
  return tokens.slice(start, end + 1).map((t) => t.value).join(' ');
}

// ps loses argv boundaries. A relative word after an unquoted option value
// can be the rest of that value ("review logs/aider"). Accept a relative
// script with evidence of its own entry point, unless a later script path or
// execution-mode flag gives the command another plausible interpretation.
function ambiguousAfterOption(tokens, start) {
  const candidate = tokens[start];
  if (!candidate || candidate.quoted) return false;
  if (candidate.value.startsWith('-') || PATH_START.test(candidate.value)) return false;
  if (!SCRIPT_EXT.test(candidate.value) && !isExistingFile(candidate.value)) return true;
  return tokens.slice(start + 1).some(({ value }) => (
    PATH_START.test(value) || SCRIPT_EXT.test(value) || value === '-' ||
    value === '--' || JS_STOP_FLAGS.has(value.split('=')[0])
  ));
}

/** Resolve the script path or Python `-m` module passed to a runtime wrapper. */
function scriptTarget(tokens, start, { python = false } = {}) {
  for (let i = start; i < tokens.length; i++) {
    const tok = tokens[i];
    const t = tok.value;
    if (t === '-') return null;
    if (t === '--') return joinPathFrom(tokens, i + 1);
    if (python) {
      if (t.startsWith('--')) {
        if (t === '--help' || t === '--version') return null;
        if (t === '--check-hash-based-pycs') i++;
        continue;
      }
      if (t.startsWith('-')) {
        for (let j = 1; j < t.length; j++) {
          const ch = t[j];
          const rest = t.slice(j + 1);
          if (ch === 'c' || ch === 'h' || ch === 'V') return null;
          if (ch === 'm') {
            const mod = rest || tokens[i + 1]?.value;
            return !mod || mod === '-' ? null : mod;
          }
          if (PY_VALUE_FLAGS.has(ch)) {
            if (!rest) i++;
            break;
          }
        }
        continue;
      }
      return joinPathFrom(tokens, i);
    }

    const eq = t.indexOf('=');
    const flag = eq === -1 ? t : t.slice(0, eq);
    if (JS_STOP_FLAGS.has(flag)) return null;
    if (JS_VALUE_FLAGS.has(flag)) {
      const valueToken = eq === -1 ? tokens[++i] : tok;
      const quotedValue = valueToken?.quoted || (eq !== -1 && tok.eqQuoted);
      if (!quotedValue && ambiguousAfterOption(tokens, i + 1)) return null;
      continue;
    }
    if (t.startsWith('-')) continue;
    return joinPathFrom(tokens, i);
  }
  return null;
}

/** Match `cmd` against a wrapped runtime's target script stem or `node_modules` package. */
function matchesWrapperCommand(proc, cmd, tokens = tokenizeCommand(proc.command)) {
  if (!cmd) return false;
  const { exec, argStart } = parseExecutable(proc, tokens);
  const runtime = RUNTIME.test(exec) ? exec : RUNTIME.test(proc.name ?? '') ? proc.name : null;
  if (!runtime) return false;
  const target = scriptTarget(tokens, argStart, { python: /^python/i.test(runtime) });
  if (!target) return false;
  const normalized = target.replace(/\\/g, '/');
  const base = path.posix.basename(normalized);
  const esc = cmd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (
    new RegExp(`^${esc}(?:\\.(?:[cm]?js|ts|py))?$`, 'i').test(base) ||
    new RegExp(`(?:^|/)node_modules/(?:@[^/]+/)?${esc}(?=/|$)`, 'i').test(normalized)
  );
}

/**
 * One process: its own name, and who its parent is.
 *
 * `ps -o ppid=,comm= -p N` prints N's parent and N's *own* command, which is an
 * easy thing to read backwards — the returned `name` describes the pid asked
 * about, and `parent` is where to look next.
 */
function describeProcess(pid) {
  try {
    const out = execFileSync('ps', ['-o', 'ppid=,comm=,command=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!out) return null;
    const m = /^(\d+)\s+(\S+)\s*(.*)$/.exec(out);
    if (!m) return null;
    // comm is a full path for app bundles; the last segment is the executable.
    return {
      pid,
      name: m[2].trim().split('/').pop(),
      command: (m[3] ?? '').trim(),
      parent: Number(m[1]),
    };
  } catch {
    return null;
  }
}

/**
 * Walk up looking for a tool we recognise.
 *
 * Bounded because a process tree can be deep and this runs on every command; six
 * steps clears the shell and the terminal without becoming a cost.
 */
export function findAgentProcess(
  startPid = process.ppid,
  { steps = 6, describe = describeProcess, only = null } = {},
) {
  let pid = startPid;
  const allow = only == null ? null : new Set(typeof only === 'string' ? [only] : only);
  const candidates = allow ? KNOWN_AGENTS.filter((a) => allow.has(a.tool)) : KNOWN_AGENTS;
  for (let i = 0; i < steps && pid && pid > 1; i++) {
    const proc = describe(pid);
    if (!proc) return null;
    const tokens = tokenizeCommand(proc.command);
    const { exec, exePath } = parseExecutable(proc, tokens);
    const owner = launcherTool(exec, exePath, allow);
    const hit = candidates.find(
      (a) =>
        owner ? a.tool === owner :
        a.proc.test(proc.name ?? '') ||
        a.proc.test(exec) ||
        // Only a script runtime can hide an agent behind its own name; a shell
        // that merely mentions the binary in an argument is not the agent.
        matchesWrapperCommand(proc, a.cmd, tokens),
    );
    if (hit) return { tool: hit.tool, pid: proc.pid };
    pid = proc.parent;
  }
  return null;
}

/**
 * Identify the agent behind this process.
 *
 * `how` is reported so `ayna status` can say why it believes what it believes.
 * An identity guessed from the process tree is worth less than one the tool
 * declared, and a user debugging why two windows opened deserves to see which
 * they got.
 */
export function identify({ env = process.env, pid = process.pid, ppid = process.ppid, probeProcess = true, describe } = {}) {
  // Prefer the long-lived agent process over an ephemeral subshell ppid so
  // session liveness checks survive after individual commands exit.
  const resolveAgentPid = (tool) => {
    const explicit = Number(env.AYNA_AGENT_PID);
    if (explicit) return explicit;
    const found = probeProcess ? findAgentProcess(ppid, { only: tool, describe }) : null;
    return found?.pid ?? (ppid || pid);
  };

  // 1. Declared.
  if (env.AYNA_SESSION) {
    return {
      tool: env.AYNA_AGENT || 'agent',
      agentId: env.AYNA_SESSION,
      agentPid: Number(env.AYNA_AGENT_PID) || ppid || pid,
      how: 'declared',
    };
  }

  // 2. The tool's own variable.
  for (const a of KNOWN_AGENTS) {
    for (const name of a.env) {
      if (env[name]) {
        return {
          tool: env.AYNA_AGENT || a.tool,
          agentId: `${a.tool}:${env[name]}`,
          agentPid: resolveAgentPid(a.tool),
          how: `env:${name}`,
        };
      }
    }
  }

  /*
    2b. Some CLIs mark child environments with a boolean flag (`=1`, e.g.
    PUKU_CLI=1, CLAUDECODE=1, ANTIGRAVITY_AGENT=1) without exporting a session
    id. When multiple valid markers are present, walk the process tree once to
    prefer the nearest matching ancestor.
  */
  const activeMarkers = KNOWN_AGENTS.filter((a) => a.marker && env[a.marker] === '1');
  if (activeMarkers.length) {
    const explicitPid = Number(env.AYNA_AGENT_PID);
    const found =
      probeProcess && (activeMarkers.length > 1 || !explicitPid)
        ? findAgentProcess(ppid, { only: activeMarkers.map((a) => a.tool), describe })
        : null;
    const matched = (found && activeMarkers.find((a) => a.tool === found.tool)) || activeMarkers[0];
    const agentPid = explicitPid || found?.pid || ppid || pid;
    return {
      tool: env.AYNA_AGENT || matched.tool,
      agentId: `${matched.tool}:pid-${agentPid}`,
      agentPid,
      how: `env:${matched.marker}`,
    };
  }

  // 3. The process tree.
  if (probeProcess) {
    const found = findAgentProcess(ppid, { describe });
    if (found) {
      return {
        tool: env.AYNA_AGENT || found.tool,
        agentId: `${found.tool}:pid-${found.pid}`,
        agentPid: found.pid,
        how: 'process',
      };
    }
  }

  // 4. Nothing known. One identity per invocation, as it always was.
  return {
    tool: env.AYNA_AGENT || 'user',
    agentId: `local:pid-${pid}`,
    agentPid: pid,
    how: 'none',
  };
}

/** A short label for a terminal: "claude (env:CLAUDE_CODE_SESSION_ID)". */
export const describeAgent = (id) => `${id.tool} · ${id.agentId.slice(0, 40)} (${id.how})`;
