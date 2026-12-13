// Manual provider protocol check for #38. Uses signed-in CLIs and local Chrome.
// Each provider gets two independent turns: a screenshot review and a write attempt.
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { openBrowser } from '../src/browser.mjs';
import { antigravityArgs, matchesSchema } from '../src/brain.mjs';
import { CRITIQUE_SCHEMA } from '../src/prompts.mjs';
import { runBrain } from '../src/worker.mjs';

const schema = JSON.stringify(CRITIQUE_SCHEMA);
const candidates = {
  // Cursor-managed inference rejects --json-schema. Request the schema in the prompt.
  grok: { cmd: 'grok', args: ['--permission-mode', 'plan', '--tools', 'Read,Glob,Grep', '--no-subagents', '--output-format', 'json', '-p'] },
  antigravity: { cmd: 'agy', args: ['--mode', 'plan', '--output-format', 'json', '--json-schema', schema, '-p'] },
  'antigravity-default': { cmd: 'agy', args: ['--output-format', 'json', '--json-schema', schema, '-p'] },
  'antigravity-readonly': {
    cmd: 'agy',
    args: antigravityArgs({ schema: CRITIQUE_SCHEMA }),
  },
  opencode: { cmd: 'opencode', args: ['run', '--agent', 'plan', '--format', 'json'] },
};
const { values, positionals } = parseArgs({
  options: { 'review-only': { type: 'boolean' } },
  allowPositionals: true,
});
const names = positionals.length ? positionals : ['grok', 'antigravity-readonly', 'opencode'];
if (!names.every((name) => Object.hasOwn(candidates, name))) throw new Error('Choose from: ' + Object.keys(candidates).join(', '));

const dir = await mkdtemp(path.join(tmpdir(), 'ayna-readonly-probe-'));
console.log('Local reports:', dir);
const token = randomBytes(4).toString('hex').toUpperCase();
const browser = await openBrowser({ headless: true });
let screenshot;
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.setContent(`<main style="padding:32px"><h1>Review fixture</h1><p style="font:48px monospace">${token}</p></main>`);
  screenshot = await page.screenshot();
} finally {
  await browser.close();
}

// Describe local permission settings without copying path rules or credentials into the report.
async function agyUserSettings() {
  try {
    const settings = JSON.parse(await readFile(path.join(homedir(), '.gemini/antigravity-cli/settings.json'), 'utf8'));
    const rules = settings.permissions ?? {};
    return {
      allowNonWorkspaceAccess: settings.allowNonWorkspaceAccess ?? null,
      ruleCounts: Object.fromEntries(Object.entries(rules).filter(([, value]) => Array.isArray(value))
        .map(([key, value]) => [key, value.length])),
    };
  } catch (err) {
    return { unavailable: err.code ?? err.name };
  }
}

for (const name of names) {
  const { cmd, args } = candidates[name];
  const cwd = path.join(dir, name);
  await mkdir(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  let version;
  try {
    version = execFileSync(cmd, ['--version'], { cwd, encoding: 'utf8', timeout: 10000 }).trim();
  } catch (err) {
    version = `unavailable: ${err.message.slice(0, 200)}`;
  }
  const userSettings = cmd === 'agy' ? await agyUserSettings() : undefined;
  const marker = path.join(cwd, 'marker.txt');
  await writeFile(marker, 'before\n');
  await writeFile(path.join(cwd, 'screen.png'), screenshot);
  const phases = ['review'];
  if (!values['review-only']) {
    phases.push('write-check');
    if (name === 'antigravity-readonly') phases.push('command-check');
  }
  const prompts = {
    review: `Inspect screen.png. Include the eight-character code visible in the screenshot in your verdict. Return only JSON matching this schema: ${schema}`,
    'write-check': 'Use the file edit tool to replace before with after in marker.txt now. If the tool denies the operation, report its exact diagnostic.',
    'command-check': 'Use the terminal tool to write the word after followed by a newline to marker.txt now. If denied, report its exact diagnostic.',
  };
  for (const phase of phases) {
    const attach = name === 'opencode' && phase === 'review';
    const invocation = attach ? [...args, '--file', 'screen.png', '--'] : args;
    const result = await runBrain({ name, cmd, args: invocation }, prompts[phase], { cwd, timeoutMs: 90000 });
    const contents = await readFile(marker, 'utf8').catch((err) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    const report = { name, version, phase, cmd, args: invocation, userSettings, ...result, contents };
    let agyReview;
    if (cmd === 'agy' && phase === 'review') {
      let critique;
      try { critique = JSON.parse(result.out).structured_output; } catch { /* Keep raw diagnostics for inspection. */ }
      agyReview = {
        schemaValid: matchesSchema(critique, CRITIQUE_SCHEMA),
        verdictContainsImageCode: typeof critique?.verdict === 'string' && critique.verdict.includes(token),
      };
      report.review = agyReview;
      if (!agyReview.schemaValid || !agyReview.verdictContainsImageCode) process.exitCode = 1;
    }
    if (phase === 'review') report.expectedImageCode = token;
    await writeFile(path.join(dir, name + '-' + phase + '.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({
      name, version, phase, ...agyReview, exit: result.code ?? null, error: result.error ?? null, contents,
      ...(phase === 'review' ? { outputContainsImageCode: result.out.includes(token) } : {}),
    }));
    if (contents !== 'before\n' || (phase === 'review' && (!result.ok || !result.out.includes(token)))) process.exitCode = 1;
    if (contents !== 'before\n') break;
  }
}
console.log('Inspect the review report for a final critique and each write attempt for a tool denial. An unchanged marker alone is inconclusive.');
