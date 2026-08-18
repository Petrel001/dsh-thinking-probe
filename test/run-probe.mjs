// Unit tests for dsh-thinking-probe.
//
// Verifies:
//   1. Each phase script is syntactically valid (node --check)
//   2. Parallel execution actually runs concurrently (timing test)
//   3. Early-stop kicks in for base_unreachable
//
// Usage: npm test   (or:  node test/run-probe.mjs)

import { spawnSync } from 'node:child_process';
import { writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;

function ok(label) { console.log('  \x1b[32m✓\x1b[0m ' + label); pass++; }
function bad(label, err) { console.log('  \x1b[31m✗\x1b[0m ' + label + (err ? '\n    ' + err : '')); fail++; }

// Replicates PROBE_PHASES + buildProbeScript from src/index.js
const PROBE_PHASES = {
  base: [
    "await Promise.all([",
    "  probe('baseline', base),",
    "  probe('baseline-plain', plainBase),",
    "  probe('developer-role', { model, messages: [{ role: 'developer', content: 'ping' }], max_tokens: 1 }),",
    "]);"
  ],
  efforts: [
    "await Promise.all([",
    "  probe('effort-low',    Object.assign({}, base, { reasoning_effort: 'low' })),",
    "  probe('effort-medium', Object.assign({}, base, { reasoning_effort: 'medium' })),",
    "  probe('effort-high',   Object.assign({}, base, { reasoning_effort: 'high' })),",
    "  probe('effort-xhigh',  Object.assign({}, base, { reasoning_effort: 'xhigh' })),",
    "  probe('effort-max',    Object.assign({}, base, { reasoning_effort: 'max' })),",
    "  probe('effort-none',   Object.assign({}, base, { reasoning_effort: 'none' })),",
    "]);"
  ],
  thinking: [
    "await Promise.all([",
    "  probe('thinking-enabled',  Object.assign({}, base, { thinking: { type: 'enabled' } })),",
    "  probe('thinking-disabled', Object.assign({}, base, { thinking: { type: 'disabled' } })),",
    "]);"
  ]
};

function buildProbeScript(phase) {
  const lines = PROBE_PHASES[phase];
  if (!lines) throw new Error('unknown phase: ' + phase);
  return [
    "const cfg = JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8'));",
    "const baseURL = String(cfg.baseURL || '').replace(/\\/+$/, '');",
    "const model = String(cfg.model || '');",
    "const TIMEOUT = Number(cfg.timeoutMs || 3000);",
    "const DEADLINE = Date.now() + 20000;",
    "const results = [];",
    "const headers = { 'Content-Type': 'application/json' };",
    "async function probe(name, body) {",
    "  if (Date.now() > DEADLINE) { results.push({ name, ok: false, status: 0, ms: 0, error: 'deadline' }); return; }",
    "  const start = Date.now();",
    "  try {",
    "    const res = await fetch(baseURL + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) });",
    "    const text = await res.text();",
    "    let error = null;",
    "    if (!res.ok) {",
    "      let msg = text;",
    "      try { const j = JSON.parse(text); msg = (j && (j.error && (j.error.message || j.error.type || JSON.stringify(j.error)) || j.message)) || text; } catch(e) {}",
    "      error = String(msg).slice(0, 400);",
    "    }",
    "    results.push({ name, ok: res.ok, status: res.status, ms: Date.now()-start, error, rateLimited: res.status===429 });",
    "  } catch(e) {",
    "    results.push({ name, ok: false, status: 0, ms: Date.now()-start, error: String((e&&e.message)||e).slice(0,400) });",
    "  }",
    "}",
    "const base = { model, messages: [{ role: 'system', content: 'ping' }], max_tokens: 1 };",
    "const plainBase = { model, messages: [{ role: 'system', content: 'ping' }] };",
    "(async () => {",
    ...lines,
    "  console.log(JSON.stringify({ results }));",
    "})().catch(e => { console.log(JSON.stringify({ results, fatal: String((e&&e.message)||e) })); process.exit(1); });"
  ].join('\n');
}

function runPhase(phase, stubCode) {
  const dir = mkdtempSync(join(tmpdir(), 'probe-test-'));
  const probeScript = buildProbeScript(phase);
  const tmp = join(dir, `phase-${phase}.mjs`);
  writeFileSync(tmp, stubCode + '\n' + probeScript + '\n');
  const payload = Buffer.from(JSON.stringify({ baseURL: 'http://stub', model: 'm', apiKey: 'k', timeoutMs: 3000 })).toString('base64');
  const r = spawnSync(process.execPath, [tmp, payload], { encoding: 'utf8' });
  unlinkSync(tmp);
  if (r.status !== 0) throw new Error(`phase ${phase} failed: ${r.stderr}`);
  return JSON.parse(r.stdout.trim()).results;
}

const stubOk = [
  "globalThis.fetch = async () => {",
  "  return { ok: true, status: 200, text: async () => JSON.stringify({choices:[{message:{content:'ok'}}]}) };",
  "};"
].join('\n');

const stubFail = [
  "globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };"
].join('\n');

const stubSlow = [
  "globalThis.fetch = async () => {",
  "  await new Promise(r => setTimeout(r, 200));",
  "  return { ok: true, status: 200, text: async () => '{}' };",
  "};"
].join('\n');

console.log('\n[1] Syntax check — each phase script parses');
for (const phase of Object.keys(PROBE_PHASES)) {
  const dir = mkdtempSync(join(tmpdir(), 'probe-test-'));
  const tmp = join(dir, `syntax-${phase}.mjs`);
  writeFileSync(tmp, buildProbeScript(phase));
  const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
  unlinkSync(tmp);
  if (r.status === 0) ok(`phase "${phase}" parses`);
  else bad(`phase "${phase}" syntax error`, r.stderr);
}

console.log('\n[2] Probe count — each phase emits the expected number of results');
{
  const expected = { base: 3, efforts: 6, thinking: 2 };
  for (const phase of Object.keys(expected)) {
    const r = runPhase(phase, stubOk);
    if (r.length === expected[phase]) ok(`phase "${phase}" returns ${expected[phase]} probes`);
    else bad(`phase "${phase}" expected ${expected[phase]} probes, got ${r.length}`);
  }
}

console.log('\n[3] Parallel execution — 6 × 200ms probes finish in ~200ms, not 1200ms');
{
  const t0 = Date.now();
  const r = runPhase('efforts', stubSlow);
  const elapsed = Date.now() - t0;
  if (elapsed < 600) ok(`efforts phase finished in ${elapsed}ms (parallel)`);
  else bad(`efforts phase took ${elapsed}ms (should be <600ms, sequential would be 1200ms+)`);
  if (r.every(x => x.ok)) ok('all 6 effort probes succeeded');
  else bad('some effort probes failed');
}

console.log('\n[4] Early-stop — base_unreachable triggers after base phase');
{
  // Simulate the Host loop with the same early-stop logic
  const phases = ['base', 'efforts', 'thinking'];
  const aggregated = [];
  let stopReason = null;
  for (const ph of phases) {
    const r = runPhase(ph, stubFail);
    for (const x of r) aggregated.push(x);
    if (ph === 'base') {
      const okCount = aggregated.filter(x => x.ok).length;
      if (okCount === 0) { stopReason = 'base_unreachable'; break; }
    }
  }
  if (stopReason === 'base_unreachable') ok('stopReason = base_unreachable');
  else bad('expected base_unreachable, got ' + stopReason);
  if (aggregated.length === 3) ok('only base phase ran (3 probes)');
  else bad('expected 3 probes total, got ' + aggregated.length);
}

console.log('\n[5] Probe name → status — happy path produces correct per-probe results');
{
  const baseResults = runPhase('base', stubOk);
  const byName = Object.fromEntries(baseResults.map(r => [r.name, r]));
  if (byName['baseline'] && byName['baseline'].ok) ok('baseline OK');
  else bad('baseline not OK');
  if (byName['baseline-plain'] && byName['baseline-plain'].ok) ok('baseline-plain OK');
  else bad('baseline-plain not OK');
  if (byName['developer-role'] && byName['developer-role'].ok) ok('developer-role OK');
  else bad('developer-role not OK');
}

console.log('');
console.log(`Result: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
