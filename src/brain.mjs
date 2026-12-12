import { spawn } from 'node:child_process';
import { resolveBrain } from './brains.mjs';

/*
  One headless turn from whichever CLI ayna is driving.

  Claude Code and puku-cli share a surface: -p, --output-format json,
  --permission-mode, --allowedTools, --json-schema, and the opus/sonnet/haiku
  family aliases. They do not share every historical flag — so the argv is
  built in one place where those differences can be named, rather than
  sprinkled through callers.
*/

export const STRUCTURED_PROVIDERS = ['claude', 'puku', 'grok', 'opencode', 'antigravity'];

export function antigravityArgs({ edit = false, model, schema } = {}) {
  const permissions = edit ? ['--mode', 'accept-edits'] : ['--settings', JSON.stringify({
    permissions: { deny: ['write_file(*)', 'command(*)', 'mcp(*)', 'execute_url(*)', 'download_url(*)'] },
  })];
  return [...permissions, '--output-format', 'json', ...(model ? ['--model', model] : []),
    ...(schema ? ['--json-schema', JSON.stringify(schema)] : []), '-p'];
}

// Internal callers pass their selection through. Direct callers may still supply a provider name.
function structuredBrain(selection, command = 'the structured runner') {
  const brain = typeof selection === 'string' ? resolveBrain({}, selection) : selection;
  if (!STRUCTURED_PROVIDERS.includes(brain.name)) {
    throw new Error(
      `${command} supports ${STRUCTURED_PROVIDERS.join(', ')}. Use \`ayna work --brain ${brain.name}\` for this brain.`,
    );
  }
  return brain;
}

export function resolveStructuredBrain(cfg, requested, command) {
  return structuredBrain(resolveBrain(cfg, requested), command);
}

/** The executable that does the headless work, never the editor wrapper. */
export function agentCommand(agent = 'claude') {
  return structuredBrain(agent).cmd;
}

/**
 * The argv both CLIs accept.
 *
 * Both accept the same family aliases (opus, sonnet, haiku) as well as
 * puku-ai-*. A model the agent does not know is left for it to reject with its
 * own message; silently dropping a configured model would run a different one
 * than the user asked for. `--prompt-stdin-length` is deliberately absent: it
 * does not exist in puku-cli's help, and an unknown flag is an error.
 */
export function agentArgs(agent = 'claude', { model, tools = ['Read', 'Glob', 'Grep'], schema = null } = {}) {
  const args = ['-p', '--output-format', 'json'];
  if (model) args.push('--model', model);
  args.push('--permission-mode', 'acceptEdits', '--allowedTools', tools.join(','));
  if (schema) args.push('--json-schema', JSON.stringify(schema));
  return args;
}

/**
 * Run one headless turn and normalise the envelope.
 *
 * Claude reads the prompt on stdin; puku-cli documents a positional prompt.
 * Passing it positionally for puku avoids depending on stdin behaviour that is
 * not in its help.
 */
export function runAgent({
  agent: selection = 'claude',
  prompt,
  cwd,
  tools = ['Read', 'Glob', 'Grep'],
  model,
  files = [],
  edit = false,
  schema = null,
  timeoutMs = 15 * 60 * 1000,
  onStderr = null,
}) {
  const { name: agent, cmd: binary } = structuredBrain(selection);
  let args;
  if (agent === 'antigravity') {
    args = antigravityArgs({ edit, model, schema });
  } else if (agent === 'grok' || agent === 'opencode') {
    const modelArgs = model ? ['--model', model] : [];
    if (agent === 'grok') {
      const permissions = edit ? ['--permission-mode', 'acceptEdits', '--allow', 'Edit']
        : ['--permission-mode', 'plan', '--tools', 'Read,Glob,Grep', '--no-subagents'];
      args = [...permissions, '--output-format', 'json', ...modelArgs, '-p'];
    } else {
      const attachments = files.flatMap((file) => ['--file', file]);
      args = ['run', ...(edit ? [] : ['--agent', 'plan']), '--format', 'json', ...modelArgs, ...attachments, '--'];
    }
    if (schema) prompt += '\n\nReturn only JSON matching this schema: ' + JSON.stringify(schema);
  } else {
    args = agentArgs(agent, { model: model === undefined ? 'opus' : model, tools, schema });
  }
  const promptOnStdin = agent === 'claude';

  return new Promise((resolve, reject) => {
    const child = spawn(binary, promptOnStdin ? args : [...args, prompt], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
      detached: true,
    });

    let settled = false;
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

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killGroup('SIGTERM');
      killTimer = setTimeout(() => {
        killGroup('SIGKILL');
      }, 3000);
      killTimer.unref?.();
      reject(new Error(`${agent} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
      onStderr?.(String(d));
    });
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      reject(new Error(`could not run "${binary}": ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      if (settled) return;
      settled = true;
      if (code !== 0) {
        if (agent === 'opencode') {
          reject(new Error(`${agent} exited ${code}: ${openCodeError(out) || err.trim() || 'no terminal result'}`));
          return;
        }
        if (agent === 'grok') {
          let message;
          try { message = JSON.parse(out).message; } catch { /* May have written only to stderr. */ }
          reject(new Error(`grok exited ${code}: ${message || err.trim() || 'no result'}`));
          return;
        }
        reject(new Error(`${agent} exited ${code}: ${err.trim() || out.trim() || 'no output'}`));
        return;
      }
      try {
        const turn = agent === 'opencode' ? parseOpenCode(out) : parseEnvelope(agent, out, err, edit);
        if (turn.isError) throw new Error(`${agent} reported an error: ${turn.text || err.trim() || 'no details'}`);
        if (schema && turn.json === null) throw new Error(`${agent} returned no structured result`);
        if (schema && ['antigravity', 'grok', 'opencode'].includes(agent) && !matchesSchema(turn.json, schema)) {
          throw new Error(`${agent} result does not match the requested schema`);
        }
        resolve(turn);
      } catch (error) {
        reject(error);
      }
    });

    if (promptOnStdin) child.stdin.write(prompt);
    child.stdin.end();
  });
}

/** Legacy name kept so explicit Claude callers still work. */
export function runClaude(opts) {
  return runAgent({ ...opts, agent: 'claude' });
}

/** Is the agent's CLI on this machine? */
export function ensureAgent(agent = 'claude') {
  const binary = agentCommand(agent);
  return new Promise((resolve) => {
    const child = spawn(binary, ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.on('error', () => resolve({ ok: false }));
    child.on('close', (code) => resolve({ ok: code === 0, version: out.trim() }));
  });
}

/** Legacy name kept so explicit Claude callers still work. */
export function ensureClaudeAvailable() {
  return ensureAgent('claude');
}

// Ayna's critique and verification schemas use objects, arrays, primitive types and enums.
export function matchesSchema(value, schema) {
  if (schema.type === 'array') return Array.isArray(value) && value.every((item) => matchesSchema(item, schema.items));
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return (schema.required ?? []).every((key) => Object.hasOwn(value, key)) &&
      Object.entries(schema.properties ?? {}).every(([key, spec]) => !Object.hasOwn(value, key) || matchesSchema(value[key], spec));
  }
  return typeof value === schema.type && (!schema.enum || schema.enum.includes(value));
}

function openCodeError(stdout) {
  for (const line of stdout.trim().split('\n').reverse()) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'error') return event.error?.message ?? 'provider error';
    } catch { /* Diagnostics may include plain text when startup fails. */ }
  }
}

function parseOpenCode(stdout) {
  let message;
  let text = '';
  let complete = false;
  let costUsd = null;
  for (const line of stdout.trim().split('\n').filter(Boolean)) {
    let event;
    try { event = JSON.parse(line); }
    catch { throw new Error('unparseable opencode event'); }
    if (event.type === 'error') throw new Error(`opencode reported an error: ${event.error?.message ?? 'unknown error'}`);
    if (event.type === 'step_start') {
      message = event.part?.messageID;
      text = '';
      complete = false;
    } else if (message && event.part?.messageID === message) {
      if (event.type === 'text') text += event.part.text;
      if (event.type === 'step_finish') {
        complete = event.part.reason === 'stop';
        if (typeof event.part.cost === 'number') costUsd = (costUsd ?? 0) + event.part.cost;
      }
    }
  }
  if (!complete || !text.trim()) throw new Error('opencode stream ended without a final result');
  return { text, json: coerceJson(text), costUsd, durationMs: null, turns: null, isError: false };
}

function parseEnvelope(agent, stdout, stderr, edit) {
  let envelope;
  try {
    envelope = JSON.parse(stdout);
  } catch {
    if (agent === 'grok') throw new Error('unparseable grok output');
    throw new Error(`unparseable ${agent} output: ${stdout.slice(0, 400) || stderr.slice(0, 400)}`);
  }
  if (agent === 'antigravity') {
    if (envelope?.status !== 'SUCCESS') throw new Error(`antigravity reported ${envelope?.status ?? 'no status'}: ${envelope?.response || stderr || 'no details'}`);
    // On edit turns, agy can complete tool calls without a summary. The loop checks the actual file changes.
    if (!edit && !envelope.structured_output && !envelope.response) throw new Error('antigravity response is missing a result');
    return {
      text: envelope.response ?? '', json: envelope.structured_output ?? null,
      costUsd: null, durationMs: typeof envelope.duration_seconds === 'number' ? envelope.duration_seconds * 1000 : null,
      turns: envelope.num_turns ?? null, isError: false,
    };
  }
  if (envelope?.result == null && !envelope?.is_error) {
    throw new Error(`${agent} response is missing a result`);
  }
  const text = typeof envelope.result === 'string' ? envelope.result : JSON.stringify(envelope.result);
  return {
    text,
    json: coerceJson(envelope.result),
    costUsd: envelope.total_cost_usd ?? null,
    durationMs: envelope.duration_ms ?? null,
    turns: envelope.num_turns ?? null,
    isError: Boolean(envelope.is_error),
  };
}

/** Structured output usually arrives parsed; when it doesn't, dig the object out of the text. */
function coerceJson(result) {
  if (result && typeof result === 'object') return result;
  if (typeof result !== 'string') return null;
  try {
    return JSON.parse(result);
  } catch {
    // Fall through to fenced/embedded JSON.
  }
  const fenced = result.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ?? result.slice(result.indexOf('{'), result.lastIndexOf('}') + 1);
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}
