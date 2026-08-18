// Client half of @petrel001/dsh-thinking-probe.
//
// Loads via window.__ModuleLoader__ — DSH's CJS-style wrapper that injects
// require()/exports/React. Injects 'connection' (for host RPC) and 'timer'
// (for the live progress ticker). Registers a single section in the Settings
// page; ProbePage drives the whole UI:
//
//   - Stage-by-stage RPC chain (base → efforts → thinking)
//   - Progress bar with phase label, completed/total, elapsed timer
//   - Per-probe results table with friendly Chinese labels and status icons
//   - Verdict banner with multiple recovery options; recommended option highlighted
//   - Stop button to cancel mid-run (terminates subprocess via cancel RPC)

window.__ModuleLoader__.load({
  id: '@petrel001/dsh-thinking-probe',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    var React = require('react');

    var CSS = [
      '.tp-section{max-width:780px;display:flex;flex-direction:column;gap:12px;color:var(--dsw-alias-label-primary)}',
      '.tp-title{margin:0;font-size:16px;font-weight:500;line-height:24px}',
      '.tp-intro{color:var(--dsw-alias-label-tertiary);margin:0;font-size:13px;line-height:20px}',
      '.tp-card{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:10px;background:var(--dsw-alias-fill-l1,transparent)}',
      '.tp-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.tp-col{display:flex;flex-direction:column;gap:6px}',
      '.tp-label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.tp-input,.tp-select{box-sizing:border-box;height:30px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:var(--dsw-alias-label-primary);padding:0 8px;font-size:13px;min-width:150px}',
      '.tp-button{box-sizing:border-box;height:30px;cursor:pointer;border:none;border-radius:15px;padding:0 12px;font-size:13px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}',
      '.tp-button:disabled{opacity:.5;cursor:default}',
      '.tp-buttonSec{box-sizing:border-box;height:30px;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);border-radius:15px;padding:0 12px;font-size:13px;background:transparent;color:var(--dsw-alias-label-primary)}',
      '.tp-buttonSec:disabled{opacity:.5;cursor:default}',
      '.tp-tag{border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);border-radius:4px;padding:1px 6px;font-size:11px;line-height:16px}',
      '.tp-tagOk{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}',
      '.tp-tagWarn{color:var(--dsw-alias-state-warn-label);border-color:var(--dsw-alias-state-warn-label)}',
      '.tp-tagErr{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '.tp-dot{box-sizing:border-box;border-radius:50%;flex:none;width:8px;height:8px;display:inline-block}',
      '.tp-dotOk{background:var(--dsw-alias-state-success-primary)}',
      '.tp-dotMiss{background:var(--dsw-alias-state-error-primary)}',
      '.tp-dotWarn{background:var(--dsw-alias-state-warn-label)}',
      '.tp-modelRow{border-top:1px solid var(--dsw-alias-border-l2);padding-top:8px;display:flex;flex-direction:column;gap:6px}',
      '.tp-progress{display:flex;align-items:center;gap:10px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-fill-l2,transparent);font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.tp-progress-step{font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.tp-progress-bar{flex:1;height:6px;border-radius:3px;background:var(--dsw-alias-fill-l3,rgba(127,127,127,.15));overflow:hidden;position:relative}',
      '.tp-progress-fill{position:absolute;left:0;top:0;bottom:0;background:var(--dsw-alias-button-primary-fill);transition:width .25s ease}',
      '.tp-progress-fillIndet{position:absolute;top:0;bottom:0;width:35%;background:var(--dsw-alias-button-primary-fill);opacity:.55;animation:tp-progress-indet 1.2s ease-in-out infinite}',
      '@keyframes tp-progress-indet{0%{left:-35%}100%{left:100%}}',
      '.tp-spinner{box-sizing:border-box;width:12px;height:12px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-button-primary-fill);border-radius:50%;animation:tp-spin .8s linear infinite;flex:none}',
      '@keyframes tp-spin{to{transform:rotate(360deg)}}',
      '.tp-verdict{padding:10px 12px;border-radius:10px;font-size:13px;font-weight:500;display:flex;flex-direction:column;gap:6px}',
      '.tp-verdict-ok{background:rgba(34,170,86,.10);color:var(--dsw-alias-state-success-primary);border:1px solid rgba(34,170,86,.30)}',
      '.tp-verdict-warn{background:rgba(214,158,46,.10);color:var(--dsw-alias-state-warn-label);border:1px solid rgba(214,158,46,.30)}',
      '.tp-verdict-err{background:rgba(220,38,38,.10);color:var(--dsw-alias-state-error-primary);border:1px solid rgba(220,38,38,.30)}',
      '.tp-verdict strong{font-weight:600;font-size:14px}',
      '.tp-notice-ok{color:var(--dsw-alias-state-success-primary);font-size:13px}',
      '.tp-notice-err{color:var(--dsw-alias-state-error-primary);font-size:13px}',
      '.tp-hint{font-size:12px;color:var(--dsw-alias-label-tertiary)}',
      '.tp-results{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-fill-l2,transparent)}',
      '.tp-result-row{display:grid;grid-template-columns:14px 110px 1fr auto auto;gap:8px;align-items:center;padding:4px 4px;font-size:12px;border-radius:4px}',
      '.tp-result-row:hover{background:var(--dsw-alias-fill-l3,rgba(127,127,127,.06))}',
      '.tp-result-icon{text-align:center;font-size:13px;line-height:1}',
      '.tp-result-iconOk{color:var(--dsw-alias-state-success-primary)}',
      '.tp-result-iconErr{color:var(--dsw-alias-state-error-primary)}',
      '.tp-result-iconWarn{color:var(--dsw-alias-state-warn-label)}',
      '.tp-result-iconIdle{color:var(--dsw-alias-label-tertiary)}',
      '.tp-result-name{color:var(--dsw-alias-label-primary);font-weight:500}',
      '.tp-result-desc{color:var(--dsw-alias-label-tertiary);font-size:11px}',
      '.tp-result-code{font-family:ui-monospace,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.tp-result-ms{font-family:ui-monospace,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.tp-result-err{grid-column:1 / -1;font-size:11px;color:var(--dsw-alias-state-error-primary);padding:2px 4px 4px 24px;max-height:42px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tp-section-toggle{cursor:pointer;user-select:none;font-size:12px;color:var(--dsw-alias-label-secondary);padding:4px 0}',
      '.tp-plan-row{display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap}',
      '.tp-plan-item{display:flex;gap:6px;align-items:center;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-fill-l2,transparent);font-size:12px;cursor:pointer}',
      '.tp-plan-item:hover{background:var(--dsw-alias-fill-l3,rgba(127,127,127,.08))}',
      '.tp-plan-itemRec{border-color:var(--dsw-alias-button-primary-fill);background:rgba(43,108,255,.06)}',
      '.tp-plan-badge{font-size:10px;padding:1px 5px;border-radius:3px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-weight:500}'
    ].join('');

    var STYLE_TAG_ID = '@petrel001/dsh-thinking-probe/styles';
    if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css=' + JSON.stringify(STYLE_TAG_ID) + ']') === null) {
      var tag = document.createElement('style');
      tag.dataset.plugin = '@petrel001/dsh-thinking-probe';
      tag.dataset.pluginCss = STYLE_TAG_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }

    var rpc = null;

    function apiCall(endpoint, args) {
      return rpc.call('/thinking-probe', endpoint, args || {}).then(function(res) {
        if (!res || typeof res !== 'object') throw new Error('空响应');
        if (res.ok === true) return res.value;
        if (res.ok === false) throw new Error((res.error && res.error.message) || '请求失败');
        throw new Error('响应缺少 ok 字段');
      });
    }

    var PROBE_LABELS = {
      'baseline':           { name: '基础连通性',         desc: 'system 消息 + max_tokens=1' },
      'baseline-plain':     { name: '纯 system',          desc: 'system 消息（无 max_tokens）' },
      'developer-role':     { name: 'developer 角色',     desc: '消息角色用 developer' },
      'effort-low':         { name: 'reasoning_effort',   desc: 'reasoning_effort=low' },
      'effort-medium':      { name: 'reasoning_effort',   desc: 'reasoning_effort=medium' },
      'effort-high':        { name: 'reasoning_effort',   desc: 'reasoning_effort=high' },
      'effort-xhigh':       { name: 'reasoning_effort',   desc: 'reasoning_effort=xhigh' },
      'effort-max':         { name: 'reasoning_effort',   desc: 'reasoning_effort=max' },
      'effort-none':        { name: 'reasoning_effort',   desc: 'reasoning_effort=none' },
      'thinking-enabled':   { name: 'thinking 对象',       desc: 'thinking.type=enabled' },
      'thinking-disabled':  { name: 'thinking 对象',       desc: 'thinking.type=disabled' }
    };

    var PHASES = [
      { key: 'base',     label: '基础与角色', desc: '连通性 + developer 角色兼容性' },
      { key: 'efforts',  label: 'reasoning_effort', desc: 'low / medium / high / xhigh / max / none' },
      { key: 'thinking', label: 'thinking 对象', desc: 'DeepSeek 风格的 thinking 字段' }
    ];

    function analyzeResult(res) {
      var out = { verdict:'', kind:'neutral', options:[], rows: res.results||[] };
      var byName = {};
      for (var i = 0; i < (res.results||[]).length; i++) { var r = res.results[i]; byName[r.name] = r; }
      var ok = function(n) { return !!(byName[n]&&byName[n].ok); };
      var rateLimited = function(n) { return !!(byName[n]&&!byName[n].ok&&byName[n].rateLimited); };
      var reachable = (res.results||[]).some(function(r){ return r.ok; });
      var efforts = ['low','medium','high','xhigh','max','none'];
      if(!reachable){
        out.kind='err'; out.verdict='无法连接网关或认证失败（所有请求均未通过）';
        out.options=[{id:'retry',label:'重试探测',rec:true},{id:'check',label:'检查 BaseURL 与 API Key'},{id:'skip',label:'暂不处理'}];
        return out;
      }
      var developerOk = ok('developer-role');
      var effortsOk = efforts.filter(function(e){ return ok('effort-'+e); });
      var effortsLimited = efforts.filter(function(e){ return rateLimited('effort-'+e); });
      var thinkingOk = ok('thinking-enabled');
      if(!developerOk){
        var accepted = effortsOk.filter(function(e){ return e!=='none'; });
        out.kind='warn';
        if(accepted.length>0){
          out.verdict='网关本身接受 reasoning_effort（'+accepted.join(' / ')+'），但不支持 developer 角色。DSH 默认会在启用思考时用 developer 角色发送系统提示——会 400。可尝试「强制 system 角色」（需 dsh-llm-pi-ai schema 支持，否则写入会被丢弃）。';
          out.options=[
            {id:'force-system',label:'强制 system 角色：应用 off + '+accepted.join(' / ')+'（写入 compat.supportsDeveloperRole=false）',rec:true,plan:{levels:['off'].concat(accepted),thinkingFormat:'openai',supportsReasoningEffort:true,forceSystemRole:true}},
            {id:'none',label:'不声明思考强度'},
            {id:'skip',label:'暂不处理'}
          ];
        }else{
          out.verdict='该网关不支持 developer 角色，且 reasoning_effort 也不可用，无法声明思考强度。';
          out.options=[{id:'none',label:'不声明（推荐）',rec:true},{id:'skip',label:'暂不处理'}];
        }
        return out;
      }
      var usable = effortsOk.filter(function(e){ return e!=='none'; });
      if(usable.length>0){
        out.kind='ok'; out.verdict='支持思考强度：网关接受 reasoning_effort 档位 '+effortsOk.join(' / ');
        out.options=[
          {id:'apply',label:'应用：off + '+usable.join(' / ')+'（reasoning_effort 方言）',rec:true,plan:{levels:['off'].concat(usable),thinkingFormat:'openai',supportsReasoningEffort:true}},
          {id:'skip',label:'暂不应用'}
        ];
        return out;
      }
      if(thinkingOk){
        out.kind='ok'; out.verdict='reasoning_effort 被拒，但接受 DeepSeek 风格 thinking 对象';
        out.options=[{id:'apply',label:'应用：off/high/max（thinking 对象方言）',rec:true,plan:{levels:['off','high','max'],thinkingFormat:'deepseek',supportsReasoningEffort:false}},{id:'skip',label:'暂不应用'}];
        return out;
      }
      if(effortsLimited.length>0){
        out.kind='warn'; out.verdict='触发网关限流（'+effortsLimited.length+' 个档位未得到结论），请稍后重试。';
        out.options=[{id:'retry',label:'稍后重试',rec:true},{id:'skip',label:'暂不处理'}];
        return out;
      }
      var hint=null;
      for(var hi=0;hi<efforts.length;hi++){var e=efforts[hi];var err=byName['effort-'+e]&&byName['effort-'+e].error;if(!err)continue;var m=err.match(/one of:?\s*([A-Za-z0-9_,\s]+)/i);if(m){hint=m[1].split(/[,，\s]+/).map(function(s){return s.trim();}).filter(Boolean).slice(0,8);break;}}
      var VALID=['minimal','low','medium','high','xhigh','max'];
      var hintLevels=hint?hint.filter(function(h){return VALID.indexOf(h)!==-1;}):[];
      out.kind='warn'; out.verdict='网关拒绝了所有测试参数（但接受 developer 角色）';
      out.options=[];
      if(hintLevels.length>0) out.options.push({id:'apply',label:'按网关提示应用：off + '+hintLevels.join(' / '),plan:{levels:['off'].concat(hintLevels),thinkingFormat:'openai',supportsReasoningEffort:true}});
      out.options.push({id:'none',label:'不声明（推荐）',rec:true});
      out.options.push({id:'skip',label:'暂不处理'});
      return out;
    }

    function fmtMs(ms) { return ms == null ? '—' : (ms < 1000 ? ms + 'ms' : (ms/1000).toFixed(2) + 's'); }
    function fmtElapsed(secs) {
      if (secs == null) return '0.0s';
      if (secs < 60) return secs.toFixed(1) + 's';
      var m = Math.floor(secs / 60); var s = Math.floor(secs % 60);
      return m + 'm' + (s < 10 ? '0' + s : s) + 's';
    }

    function ProbePage() {
      var el = React.createElement;
      var listState = React.useState(null);
      var list = listState[0]; var setList = listState[1];
      var errorState = React.useState(null);
      var loadError = errorState[0]; var setLoadError = errorState[1];
      var routeState = React.useState('');
      var route = routeState[0]; var setRoute = routeState[1];
      var keyState = React.useState('');
      var apiKeyDraft = keyState[0]; var setApiKeyDraft = keyState[1];
      var busyState = React.useState(false);
      var busy = busyState[0]; var setBusy = busyState[1];
      var probesState = React.useState({});
      var probes = probesState[0]; var setProbes = probesState[1];
      var progressState = React.useState({});
      var progress = progressState[0]; var setProgress = progressState[1];
      var noticeState = React.useState(null);
      var notice = noticeState[0]; var setNotice = noticeState[1];

      var refresh = function() { return apiCall('list', {}).then(function(res) {
        if (!res||!Array.isArray(res.providers)) { setLoadError('无法读取提供商列表'); return []; }
        setList(res.providers); setLoadError(null); setProbes({}); setProgress({}); return res.providers;
      }).catch(function(e) { setLoadError(String((e&&e.message)||e)); return []; }); };

      React.useEffect(function() { refresh(); }, []);

      var providers = list || [];
      var current = providers.find(function(p) { return p.route === route; });
      var effectiveBaseURL = (current && current.baseURL) || '';

      // Live timer for in-progress probes (cosmetic; safe if timer unavailable).
      var tickState = React.useState(0);
      var tick = tickState[0]; var setTick = tickState[1];
      React.useEffect(function() {
        if (!busy) return undefined;
        var has = false;
        for (var k in probes) { if (probes[k] && probes[k].inProgress) { has = true; break; } }
        if (!has) return undefined;
        if (!timer || typeof timer.interval !== 'function') return undefined;
        var dispose = timer.interval(function() { setTick(function(t){return t+1;}); }, 100);
        return dispose;
      }, [busy, probes]);

      var probeModel = function(modelId) {
        setBusy(true); setNotice(null);
        var startedAt = Date.now();
        setProbes(function(cur) {
          var o = {}; o[modelId] = { ok:false, inProgress:true, startedAt: startedAt, currentPhase: 0, results: [], verdict:null, fatal:null };
          return Object.assign({}, cur, o);
        });
        setProgress(function(cur) { var o = {}; o[modelId] = { phaseIndex:0, completed:0, total: PHASES.reduce(function(s,p){return s+(p.key==='efforts'?6:(p.key==='thinking'?2:3));},0) }; return Object.assign({}, cur, o); });

        var completedCount = 0;
        var totalCount = PHASES.reduce(function(s,p){return s+(p.key==='efforts'?6:(p.key==='thinking'?2:3));},0);
        var aggregated = [];

        var next = function(idx) {
          if (idx >= PHASES.length) {
            setProbes(function(cur) {
              var o = {}; o[modelId] = { ok:true, inProgress:false, startedAt:startedAt, finishedAt:Date.now(), currentPhase: PHASES.length, results: aggregated, verdict: null, fatal: null };
              return Object.assign({}, cur, o);
            });
            setBusy(false);
            return Promise.resolve();
          }
          var ph = PHASES[idx];
          setProbes(function(cur) {
            var prev = cur[modelId] || {}; var o = {}; o[modelId] = Object.assign({}, prev, { currentPhase: idx }); return Object.assign({}, cur, o);
          });
          setProgress(function(cur) { var p = Object.assign({}, (cur[modelId]||{})); p.phaseIndex = idx; var o = {}; o[modelId] = p; return Object.assign({}, cur, o); });
          return apiCall('run', { route: route, model: modelId, apiKey: apiKeyDraft, baseURL: effectiveBaseURL, phase: ph.key }).then(function(res) {
            // Chain-stop signals: cancelled by user OR early-stop (base_unreachable / thinking_skipped)
            if (res && res.cancelled) {
              var newResults = res.results || [];
              aggregated = aggregated.concat(newResults);
              var reason = res.cancelledReason;
              var noticeText;
              if (reason === 'base_unreachable') noticeText = '网关不可达（连接或认证失败），已停止后续探测。';
              else noticeText = '已停止。';
              setProbes(function(cur) {
                var o = {}; o[modelId] = { ok:false, inProgress:false, stopped:true, stopReason: reason||'user', startedAt:startedAt, finishedAt:Date.now(), currentPhase: idx+1, results: aggregated.slice(), verdict: null, fatal: null };
                return Object.assign({}, cur, o);
              });
              setNotice(reason === 'base_unreachable' ? {kind:'err', text:noticeText} : {kind:'ok', text:noticeText});
              setBusy(false);
              return;
            }
            var newResults = (res && res.results) || [];
            aggregated = aggregated.concat(newResults);
            completedCount += newResults.length;
            setProbes(function(cur) {
              var prev = cur[modelId] || {}; var o = {}; o[modelId] = Object.assign({}, prev, { results: aggregated.slice() }); return Object.assign({}, cur, o);
            });
            setProgress(function(cur) { var p = Object.assign({}, (cur[modelId]||{})); p.completed = completedCount; p.total = totalCount; var o = {}; o[modelId] = p; return Object.assign({}, cur, o); });
            return next(idx+1);
          }).catch(function(e) {
            setProbes(function(cur) {
              var o = {}; o[modelId] = { ok:false, inProgress:false, startedAt:startedAt, finishedAt:Date.now(), error:String((e&&e.message)||e) }; return Object.assign({}, cur, o);
            });
            setBusy(false);
          });
        };
        next(0);
      };

      var cancelProbe = function(modelId) {
        apiCall('cancel', { route: route, model: modelId }).catch(function() {});
      };

      var applyLevels = function(modelId, plan) {
        setBusy(true); setNotice(null);
        apiCall('apply', { route: route, model: modelId, plan: plan })
          .then(function(res) {
            if (res && res.patchNeeded) {
              setNotice({kind:'err', text: res.patchMessage || '需要 dsh-llm-pi-ai schema 补丁（详见 README）'});
            } else if (res) {
              setNotice({kind:'ok', text:'已应用档位 '+(res.levels||[]).join(' / ')+(res.thinkingFormat?'（'+res.thinkingFormat+' 方言）':'')+(res.forceSystemRole===true?'（强制 system 角色）':'')+'——模型选择器会出现强度下拉。'});
              refresh();
            } else {
              setNotice({kind:'err',text:'应用失败'});
            }
          })
          .catch(function(e) { setNotice({kind:'err',text:String((e&&e.message)||e)}); })
          .then(function() { setBusy(false); });
      };

      var renderProgressBar = function(modelId, p, probe) {
        if (!probe || !probe.inProgress) return null;
        var pct = p && p.total ? Math.round((p.completed/p.total)*100) : 0;
        var elapsed = probe.startedAt ? (Date.now() - probe.startedAt)/1000 : 0;
        var phaseLabel = PHASES[probe.currentPhase] ? PHASES[probe.currentPhase].label : '完成中';
        return el('div', {className:'tp-progress'},
          el('div', {className:'tp-spinner'}),
          el('span', {className:'tp-progress-step'}, phaseLabel),
          el('div', {className:'tp-progress-bar'},
            el('div', {className:'tp-progress-fill', style:{width: pct + '%'}})
          ),
          el('span', {className:'tp-hint'}, (p?p.completed:0) + ' / ' + (p?p.total:'?') + ' · ' + fmtElapsed(elapsed))
        );
      };

      var renderResultsTable = function(modelId, probe) {
        var results = probe.results || [];
        if (results.length === 0) return null;
        var rows = [];
        for (var i = 0; i < results.length; i++) {
          (function(r) {
            var meta = PROBE_LABELS[r.name] || { name: r.name, desc: '' };
            var iconCls, iconChar;
            if (r.ok) { iconCls = 'tp-result-iconOk'; iconChar = '✓'; }
            else if (r.rateLimited) { iconCls = 'tp-result-iconWarn'; iconChar = '⚠'; }
            else { iconCls = 'tp-result-iconErr'; iconChar = '✗'; }
            var code = r.status != null ? String(r.status) : (r.error ? '超时' : '—');
            var rowChildren = [
              el('span', {key:'i', className:'tp-result-icon ' + iconCls}, iconChar),
              el('div', {key:'n', className:'tp-col'},
                el('span', {className:'tp-result-name'}, meta.name),
                meta.desc ? el('span', {className:'tp-result-desc'}, meta.desc) : null
              ),
              el('span', {key:'c', className:'tp-result-code'}, code),
              el('span', {key:'t', className:'tp-result-ms'}, fmtMs(r.ms))
            ];
            if (!r.ok && r.error) {
              rowChildren.push(el('div', {key:'e', className:'tp-result-err'}, String(r.error)));
            }
            rows.push(el('div', {key: r.name, className:'tp-result-row'}, rowChildren));
          })(results[i]);
        }
        return el('div', {className:'tp-results'}, rows);
      };

      var renderProbeResult = function(modelId, probe) {
        if (probe.error) return el('div', {className:'tp-notice-err'}, modelId + ' 探测失败：' + String(probe.error));
        var a = analyzeResult({results: probe.results||[]});
        var verdictChildren = [
          el('strong', {key:'h'}, modelId + (a.kind==='ok'?'：支持思考强度':(a.kind==='warn'?'：需要适配':'：无法工作'))),
          el('span', {key:'d'}, a.verdict)
        ];
        var planRows = a.options.map(function(o) {
          return el('div', {key:o.id, className:'tp-plan-item' + (o.rec?' tp-plan-itemRec':''), onClick:function(){
            if(busy) return;
            if(o.id==='apply'&&o.plan) applyLevels(modelId,o.plan);
            else if(o.id==='force-system'&&o.plan) applyLevels(modelId,o.plan);
            else if(o.id==='retry') probeModel(modelId);
            else if(o.id==='none') setNotice({kind:'ok',text:modelId+' 保持不声明。'});
            else setNotice({kind:'ok',text:'已跳过。'});
          }},
            o.rec ? el('span', {className:'tp-plan-badge'}, '推荐') : null,
            el('span', null, o.label)
          );
        });
        return el('div', {className:'tp-col'},
          el('div', {className:'tp-verdict tp-verdict-' + a.kind}, verdictChildren),
          planRows.length > 0 ? el('div', {className:'tp-plan-row'}, planRows) : null
        );
      };

      return el('div', {className:'tp-section'},
        el('h2', {className:'tp-title'}, '思考强度探测（自定义提供商）'),
        el('p', {className:'tp-intro'}, '仅针对自定义提供商（llm-pi-ai）。预设提供商（deepseek-official 等）在"模型"页管理，自带档位，无需探测。'),
        loadError ? el('div', {className:'tp-card'}, el('span', {className:'tp-notice-err'}, String(loadError))) : null,
        el('div', {className:'tp-row'},
          el('label', {className:'tp-label'}, '提供商',
            el('select', {className:'tp-select', value:route, disabled:busy, onChange:function(e) { setRoute(e.target.value); }},
              el('option', {value:''}, '选择提供商'),
              providers.map(function(p) { return el('option', {key:p.route, value:p.route}, (p.displayName||p.route)+(p.configured?'':'（未配置密钥）')); }))),
          el('label', {className:'tp-label'}, '探测用密钥（可选，留空用已配置密钥）',
            el('input', {className:'tp-input', type:'password', value:apiKeyDraft, disabled:busy, onChange:function(e) { setApiKeyDraft(e.target.value); }, placeholder:'留空用已配置密钥'})),
          current && !current.probeable ? el('span', {className:'tp-hint'}, current.catalog ? '（内置目录路由：需在下方填写 BaseURL）' : '（该路由不是 openai-completions，无法探测）') : null
        ),
        current ? el('div', {className:'tp-card'},
          el('div', {className:'tp-row'},
            el('span', {className:'tp-dot '+(current.configured?'tp-dotOk':'tp-dotMiss')}),
            el('span', {className:'tp-hint'}, current.api||'目录协议'),
            el('span', {className:'tp-hint'}, current.baseURL||'无 baseURL'),
            current.catalog ? el('span', {className:'tp-tag'}, '目录') : null
          ),
          current.models.map(function(m) {
            var probe = probes[m.id];
            var prog = progress[m.id];
            var inProgress = !!(probe && probe.inProgress);
            var stopped = !!(probe && probe.stopped);
            var finished = !!(probe && !probe.inProgress && (probe.results || probe.error));
            return el('div', {key:m.id, className:'tp-modelRow'},
              el('div', {className:'tp-row'},
                el('span', {className:'tp-hint'}, m.id+(m.name&&m.name!==m.id?'（'+m.name+'）':'')),
                m.hasReasoning ? el('span', {className:'tp-tag tp-tagOk'}, '已声明') : null,
                stopped ? el('span', {className:'tp-tag tp-tagWarn'}, probe.stopReason==='base_unreachable' ? '已停止·不可达' : '已停止') : null,
                el('button', {className:'tp-buttonSec', disabled:busy||!effectiveBaseURL||inProgress, onClick:function(){probeModel(m.id);}}, inProgress ? '探测中…' : (stopped?'重新探测':'探测')),
                inProgress ? el('button', {className:'tp-buttonSec', style:{borderColor:'var(--dsw-alias-state-error-primary)',color:'var(--dsw-alias-state-error-primary)'}, onClick:function(){cancelProbe(m.id);}}, '停止') : null,
                el('span', {className:'tp-hint'}, !effectiveBaseURL?'（需先在"模型"页填写 BaseURL）':'')
              ),
              inProgress ? renderProgressBar(m.id, prog, probe) : null,
              finished && probe.results ? renderResultsTable(m.id, probe) : null,
              finished && probe.results && !stopped ? renderProbeResult(m.id, probe) : null,
              finished && probe.results && stopped && probe.stopReason !== 'base_unreachable' && probe.results.length > 0 ? renderProbeResult(m.id, probe) : null
            );
          })
        ) : null,
        notice ? el('div', {className:notice.kind==='ok'?'tp-notice-ok':'tp-notice-err'}, notice.text) : null
      );
    }

    // Resolve timer from context (required for live tick).
    var timer = null;

    var inject = ['connection', 'timer'];

    function apply(ctx) {
      rpc = ctx.connection.rpc;
      timer = ctx.timer;
      var slots = ctx.get('slots');
      if (slots === undefined) return;
      slots.inject('settings.section', function() { return slots.register(
        { name: 'settings.section', id: 'thinking-probe', order: 20, label: function() { return '思考强度探测'; } },
        function() { return React.createElement(ProbePage); }
      ); });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
