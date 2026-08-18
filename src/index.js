// Host half of @petrel001/dsh-thinking-probe.
//
// Registers a single Package-private RPC endpoint at "/thinking-probe" that the
// Client invokes over host.connection.rpc. Exposes four methods:
//
//   list   — read all providers in llm-pi-ai settings, normalize for the UI
//   run    — spawn one or more probe subprocesses (base / efforts / thinking)
//            against a single model; each subprocess fires its probes concurrently
//            via Promise.all; supports cancellation and early-stop on base_unreachable
//   cancel — terminate the in-flight subprocess for a (route, model) key
//   apply  — write probe results back to settings (reasoningEfforts, modelOverrides,
//            and the compat record: thinkingFormat / supportsReasoningEffort /
//            supportsDeveloperRole)
//
// Each RPC return is wrapped as { ok: true, value } or { ok: false, error: {...} }
// — see apiCall() in client.js.

const plain = (value) => {
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === 'object') {
    const out = Object.create(null);
    for (const key of Object.keys(value)) out[key] = plain(value[key]);
    return out;
  }
  return value;
};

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

const PROBE_TIMEOUT_MS = 3000;
const PROBE_HARD_DEADLINE_MS = 20000;

const buildProbeScript = (phases) => {
  const lines = PROBE_PHASES[phases];
  if (!lines) throw new Error('unknown phase: ' + phases);
  return [
    "const cfg = JSON.parse(Buffer.from(process.argv[1], 'base64').toString('utf8'));",
    "const baseURL = String(cfg.baseURL || '').replace(/\\/+$/, '');",
    "const model = String(cfg.model || '');",
    "const apiKey = String(cfg.apiKey || '');",
    "const TIMEOUT = Number(cfg.timeoutMs || 3000);",
    "const DEADLINE = Date.now() + 20000;",
    "const results = [];",
    "const headers = { 'Content-Type': 'application/json' };",
    "if (apiKey) headers['Authorization'] = 'Bearer ' + apiKey;",
    "async function probe(name, body) {",
    "  if (Date.now() > DEADLINE) { results.push({ name, ok: false, status: 0, ms: 0, error: '总时长超限，跳过' }); return; }",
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
    "    results.push({ name, ok: res.ok, status: res.status, ms: Date.now()-start, error, rateLimited: res.status===429 || /rpm exhausted|tpm exhausted|rate.?limit/i.test(String(error)) });",
    "  } catch(e) {",
    "    results.push({ name, ok: false, status: 0, ms: Date.now()-start, error: String((e&&e.message)||e).slice(0,400), rateLimited: false });",
    "  }",
    "}",
    "const base = { model, messages: [{ role: 'system', content: 'ping' }], max_tokens: 1 };",
    "const plainBase = { model, messages: [{ role: 'system', content: 'ping' }] };",
    "(async () => {",
    ...lines,
    "  console.log(JSON.stringify({ results }));",
    "})().catch(e => { console.log(JSON.stringify({ results, fatal: String((e&&e.message)||e) })); process.exit(1); });"
  ].join('\n');
};

const ok = (value) => {
  const wrapped = plain(value);
  if (wrapped !== null && typeof wrapped === 'object' && !Array.isArray(wrapped)) {
    wrapped.ok = true;
  }
  return { ok: true, value: wrapped };
};
const err = (message) => ({ ok: false, error: { code: 'internal', message: String(message || ''), details: {} } });

// Cancellation registry: key = route + '|' + model.
// When the user clicks 停止, we add the key to cancelledKeys and terminate the in-flight subprocess.
// The run loop checks the set at every phase boundary and bails out cleanly.
const cancelledKeys = new Set();
const runningHandles = new Map();
const probeKey = (route, model) => String(route || '') + '|' + String(model || '');

export const inject = ['connection'];

export function apply(ctx) {
  const rpc = ctx.connection.rpc;

  const handler = async (endpoint, payload) => {
    try {
      if (endpoint === 'list') {
        const settings = ctx.get('settings');
        const credentials = ctx.get('credentials');
        const llm = ctx.get('llm');
        const providers = [];
        const section = settings && settings.get('llm-pi-ai');
        if (section && section.providers) {
          for (const route of Object.keys(section.providers)) {
            const profile = section.providers[route];
            if (typeof profile !== 'object' || profile === null) continue;
            const userHasModels = Array.isArray(profile.models) && profile.models.length > 0;
            let models = userHasModels
              ? profile.models.map(m => ({
                  id: String((m && m.id) || ''),
                  name: String((m && (m.name || m.id)) || ''),
                  contextWindow: (m && typeof m.contextWindow === 'number') ? m.contextWindow : null,
                  maxTokens: (m && typeof m.maxTokens === 'number') ? m.maxTokens : null,
                  hasReasoning: !!(m && m.reasoningEfforts !== undefined)
                }))
              : [];
            let catalog = false;
            if (models.length === 0 && llm) {
              try {
                const cat = await llm.listModels(route);
                if (Array.isArray(cat) && cat.length > 0) {
                  models = cat.map(m => ({ id: String((m&&m.id)||''), name: String((m&&(m.name||m.id))||''), contextWindow: null, maxTokens: null, hasReasoning: false }));
                  catalog = true;
                }
              } catch(e) {}
            }
            let configured = false;
            if (credentials && profile.apiKeyEnv) {
              try { const info = await credentials.describe(profile.apiKeyEnv); configured = !!(info && info.configured); } catch(e) {}
            }
            providers.push({
              route, displayName: profile.displayName || route,
              api: profile.api || '', baseURL: profile.baseURL || '',
              apiKeyEnv: profile.apiKeyEnv || '', configured, catalog,
              userModels: userHasModels,
              probeable: (!profile.api || profile.api === 'openai-completions') && models.length > 0,
              models
            });
          }
        }
        return ok({ providers });
      }

      if (endpoint === 'run') {
        const args = payload || {};
        const route = String((args&&args.route)||'');
        const model = String((args&&args.model)||'');
        const typedKey = (args&&args.apiKey&&String(args.apiKey).trim())||'';
        const typedBaseURL = (args&&args.baseURL&&String(args.baseURL).trim())||'';
        const phase = String((args&&args.phase)||'all');
        if (!Object.prototype.hasOwnProperty.call(PROBE_PHASES, phase) && phase !== 'all') return err('unknown phase: ' + phase);
        const key = probeKey(route, model);
        if (cancelledKeys.has(key)) { cancelledKeys.delete(key); return ok({ route, model, cancelled: true, results: [], fatal: null, phase }); }
        // Auto-cancel any previous in-flight probe for the same model so re-clicking 探测 never queues.
        const prevHandle = runningHandles.get(key);
        if (prevHandle) { cancelledKeys.add(key); try { prevHandle.terminate(); } catch(e) {} }
        const settings = ctx.get('settings');
        const section = settings && settings.get('llm-pi-ai');
        const profile = section && section.providers && section.providers[route];
        if (!profile || typeof profile !== 'object') return err('找不到提供商路由: '+route);
        if (profile.api && profile.api !== 'openai-completions') return err('仅支持 openai-completions 协议');
        const probeBaseURL = typedBaseURL || (profile.baseURL || '');
        if (!probeBaseURL) return err('缺少 BaseURL');
        let found = Array.isArray(profile.models) && profile.models.some(m => String(m&&m.id)===model);
        if (!found && ctx.get('llm')) { try { const l = await ctx.get('llm').listModels(route); found = Array.isArray(l) && l.some(m => String(m&&m.id)===model); } catch(e) {} }
        if (!found) return err('模型不在该提供商中: '+model);
        let resolvedKey = typedKey;
        if (!resolvedKey && profile.apiKeyEnv) {
          const credentials = ctx.get('credentials');
          if (credentials) { try { const r = await credentials.resolve(profile.apiKeyEnv); resolvedKey = r&&r.value?r.value:''; } catch(e) {} }
        }
        if (!resolvedKey) return err('缺少 API Key');
        const subprocess = ctx.get('subprocess');
        if (!subprocess) return err('subprocess 不可用');
        let nodePath; try { nodePath = await subprocess.resolveExecutable('node'); } catch(e) { return err('找不到 node: '+((e&&e.message)||e)); }
        const sp = ctx.get('sandboxPolicy');
        const cwd = (sp && sp.workspaceRoot) || 'C:\\';
        const runPayload = btoa(JSON.stringify({ baseURL: probeBaseURL, model, apiKey: resolvedKey, timeoutMs: PROBE_TIMEOUT_MS }));
        const phasesToRun = phase === 'all' ? Object.keys(PROBE_PHASES) : [phase];
        const aggregated = [];
        let fatal = null;
        let cancelled = false;
        let stopped = false; // early-stop flag (e.g., base phase unreachable)
        let stopReason = null;
        for (const ph of phasesToRun) {
          if (cancelledKeys.has(key)) { cancelled = true; break; }
          let script; try { script = buildProbeScript(ph); } catch(e) { return err('脚本构造失败: '+((e&&e.message)||e)); }
          const handle = subprocess.spawn({ argv: [nodePath, '-e', script, runPayload], cwd, stdio: { stdin:'ignore', stdout:{maxBytes:300000}, stderr:{maxBytes:300000} }, graceMs: 15000 });
          runningHandles.set(key, handle);
          let outcome;
          try {
            outcome = await handle.done;
          } catch(e) {
            runningHandles.delete(key);
            if (cancelledKeys.has(key)) { cancelledKeys.delete(key); cancelled = true; break; }
            return err('进程启动失败: '+((e&&e.message)||e));
          }
          runningHandles.delete(key);
          if (cancelledKeys.has(key)) { cancelledKeys.delete(key); cancelled = true; break; }
          const stdout = handle.collected.stdout ? handle.collected.stdout.readFrom(0).text : '';
          const stderr = handle.collected.stderr ? handle.collected.stderr.readFrom(0).text : '';
          let parsed = null;
          for (const line of stdout.split('\n').reverse()) { const t = line.trim(); if (!t) continue; try { parsed = JSON.parse(t); break; } catch(e) {} }
          if (!parsed || !Array.isArray(parsed.results))
            return err('脚本无输出（exit='+String(outcome.exitCode)+'）: '+String(stderr||stdout).slice(0,300));
          for (const r of parsed.results) aggregated.push(Object.assign({}, r, { phase: ph }));
          if (parsed.fatal) fatal = parsed.fatal;

          // Early-stop: only meaningful when running the full phase chain.
          // base phase unreachable → skip remaining phases (no gateway = no point continuing).
          // developer+efforts both fail → keep running thinking (it might still work and yield a verdict).
          if (phase === 'all' && ph === 'base') {
            const okCount = aggregated.filter(r => r.ok).length;
            if (okCount === 0) { cancelledKeys.add(key); stopReason = 'base_unreachable'; cancelled = true; break; }
          }
        }
        if (cancelled) { cancelledKeys.delete(key); return ok({ route, model, cancelled: true, cancelledReason: stopReason, results: aggregated, fatal, phase }); }
        cancelledKeys.delete(key); // run finished cleanly; clear any pending intent
        return ok({ route, model, results: aggregated, fatal, phase, stopped: !!stopReason, stopReason });
      }

      if (endpoint === 'cancel') {
        const args = payload || {};
        const route = String((args&&args.route)||'');
        const model = String((args&&args.model)||'');
        const key = probeKey(route, model);
        const handle = runningHandles.get(key);
        if (!handle) return ok({ route, model, cancelled: false, reason: 'not_running' });
        cancelledKeys.add(key);
        try { handle.terminate(); } catch(e) {}
        return ok({ route, model, cancelled: true });
      }

      if (endpoint === 'apply') {
        const args = payload || {};
        const route = String((args&&args.route)||'');
        const model = String((args&&args.model)||'');
        const plan = (args&&args.plan) || {};
        const levels = Array.isArray(plan.levels) ? plan.levels.filter(l => typeof l==='string') : ['off','high','max'];
        const settings = ctx.get('settings');
        if (!settings) return err('settings 不可用');
        if (levels.length === 0) return err('至少需要一个非 off 档位');
        const wireOf = (plan.wireOf && typeof plan.wireOf === 'object') ? plan.wireOf : {};
        const reasoningEfforts = {};
        for (const level of levels) reasoningEfforts[level] = level === 'off' ? null : String(wireOf[level] || level);
        let rawModels = null, rawCompat = null;
        try {
          const descriptor = settings.describe({ redactSecrets: true }).find(d => String(d.ns)==='llm-pi-ai');
          const ur = descriptor && descriptor.user && descriptor.user.providers && descriptor.user.providers[route];
          if (ur && typeof ur === 'object' && !Array.isArray(ur)) {
            if (Array.isArray(ur.models)) rawModels = ur.models;
            rawCompat = (ur.compat && typeof ur.compat === 'object' && !Array.isArray(ur.compat)) ? ur.compat : null;
          }
        } catch(e) {}
        const ops = [];
        let mode = 'models';
        if (rawModels !== null) {
          const index = rawModels.findIndex(m => String(m&&m.id)===model);
          if (index === -1) return err('模型不在该提供商中: '+model);
          ops.push({ op:'set', path:['providers',route,'models'], value: plain(rawModels.map((m,i) => i===index ? Object.assign({},m,{reasoningEfforts}) : m)) });
        } else {
          const llm = ctx.get('llm');
          let inCat = false;
          if (llm) { try { const l = await llm.listModels(route); inCat = Array.isArray(l) && l.some(m => String(m&&m.id)===model); } catch(e) {} }
          if (!inCat) return err('模型不在目录中: '+model);
          ops.push({ op:'set', path:['providers',route,'modelOverrides',model], value: plain({reasoningEfforts}) });
          mode = 'modelOverrides';
        }
        if (plan.thinkingFormat) {
          const newCompat = Object.assign({}, rawCompat||{},
            { thinkingFormat: String(plan.thinkingFormat), supportsReasoningEffort: !!plan.supportsReasoningEffort }
          );
          ops.push({ op:'set', path:['providers',route,'compat'], value: plain(newCompat) });
        }
        if (plan.forceSystemRole === true) {
          const newCompat = Object.assign({}, rawCompat||{},
            rawCompat && rawCompat.thinkingFormat ? {} : (plan.thinkingFormat ? { thinkingFormat: String(plan.thinkingFormat), supportsReasoningEffort: !!plan.supportsReasoningEffort } : {}),
            { supportsDeveloperRole: false }
          );
          // Replace any existing compat op to avoid double-write conflict.
          for (let i = ops.length - 1; i >= 0; i--) {
            if (ops[i].op === 'set' && JSON.stringify(ops[i].path) === JSON.stringify(['providers',route,'compat'])) ops.splice(i, 1);
          }
          ops.push({ op:'set', path:['providers',route,'compat'], value: plain(newCompat) });
        }
        await settings.mutate('llm-pi-ai', plain(ops));

        // Verify: schemastery's z.object() strips unknown fields. If supportsDeveloperRole didn't
        // survive the write, the installed dsh-llm-pi-ai doesn't accept it (its compatProfile
        // schema doesn't declare the field). Tell the user instead of silently doing nothing.
        if (plan.forceSystemRole === true) {
          const after = settings.get('llm-pi-ai');
          const stored = after && after.providers && after.providers[route] && after.providers[route].compat;
          if (!stored || stored.supportsDeveloperRole !== false) {
            return ok({
              route, model, levels,
              thinkingFormat: plan.thinkingFormat || null,
              forceSystemRole: false,
              patchNeeded: true,
              patchMessage: '写入 compat.supportsDeveloperRole=false 被 dsh-llm-pi-ai 的 schema 丢弃。要使用「强制 system 角色」，请参考 README 的「强制启用补丁」一节修改 dsh-llm-pi-ai/lib/index.js。',
              mode
            });
          }
        }

        return ok({ route, model, levels, thinkingFormat: plan.thinkingFormat||null, forceSystemRole: plan.forceSystemRole===true ? true : null, mode });
      }

      return err('unknown endpoint: ' + endpoint);
    } catch (error) {
      return err((error && error.message) || error);
    }
  };

  rpc.handle('/thinking-probe', handler, { authority: 'trusted-host' });
}
