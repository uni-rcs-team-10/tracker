/* Test Monitor (/test) — renders one experiment collection at a time, chosen in the collection picker.
   Firestore layout: persona_runs/{experiment}/users/{user}/prompts/{prompt_id}. Each experiment's `users`
   collection is one option in the picker; each user document is one run card.
   Data comes live from Firestore (web SDK, read-only rules) and falls back to data/firebase_runs.json,
   a build-time snapshot.
   Plain classic script (no modules). The Firebase key is never used here; see scripts/fetch_firebase.py. */
(function () {
  'use strict';

  var DATA_URL = '../data/firebase_runs.json';
  var REFRESH_MS = 60000;
  var STALE_MIN = 45;            // same threshold as the main dashboard
  var SMALL_N = 30;              // below this, findings are flagged as an early signal
  var LABEL = { done: 'Done', running: 'Running', pending: 'Pending', failed: 'Failed', stale: 'Stale' };
  var ROOT = 'persona_runs';     // top-level collection; its documents are the experiments
  var PROMPTS_PER_USER = 150;    // live mode reads only the latest N prompts per user (Spark read quota)
  var SEL_KEY = 'rcs-test-exp';
  var SNAP = null;               // snapshot: { generated_at, project, cols: { name: runs[] } }
  var D = null;                  // data of the selected collection: { runs, coll, live, ... }
  var RUNS = [];                 // runs (documents) of the selected collection
  var P = [];                    // flattened prompts of RUNS (with .run)
  var selColl = null;            // chosen experiment id (persona_runs/{id}/users)
  var EXPS = null;               // live experiment docs { id: data }, null until the first snapshot
  var collSig = '';              // last rendered picker options, to avoid rebuilding an open <select>
  try { selColl = localStorage.getItem(SEL_KEY) || null; } catch (e) {}
  var open = {};                 // expanded prompt rows
  var loadedAt = 0;
  var liveMode = false;          // true while the Firestore real-time listeners are connected
  var liveNotice = '';           // banner text when the live connection could not be used
  var focusKey = null;           // null = follow the live prompt; otherwise 'run/prompt_id' pinned by the user

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ts(v) { var t = v ? new Date(v).getTime() : NaN; return isNaN(t) ? null : t; }
  function fmtExact(v) {
    var t = ts(v); if (t == null) return '—';
    return new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function rel(v) {
    var t = ts(v); if (t == null) return '—';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 45) return 'just now';
    var m = Math.round(s / 60); if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60); if (h < 24) return h + ' h ago';
    return Math.round(h / 24) + ' d ago';
  }
  function relEl(v, prefix) {
    if (!ts(v)) return esc((prefix || '') + '—');
    return '<time data-rel="' + esc(v) + '" data-prefix="' + esc(prefix || '') + '" datetime="' + esc(v) + '" title="' + esc(fmtExact(v)) + '">' + esc((prefix || '') + rel(v)) + '</time>';
  }
  function dur(sec) {
    if (sec == null || isNaN(sec)) return '—';
    if (sec < 10) return Number(sec).toFixed(sec < 1 ? 2 : 1) + ' s';
    sec = Math.round(sec);
    if (sec < 60) return sec + ' s';
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return m + ' min' + (s ? ' ' + s + ' s' : '');
    var h = Math.floor(m / 60); return h + ' h ' + (m % 60) + ' min';
  }
  function num(n, d) { return n == null || isNaN(n) ? '—' : Number(n).toFixed(d == null ? 2 : d); }
  function pc(n, d) { return n == null || isNaN(n) ? '—' : (n * 100).toFixed(d == null ? 0 : d) + '%'; }
  function mean(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }
  function chip(st) {
    return '<span class="chip s-' + st + '"><span class="dot' + (st === 'running' ? ' pulse' : '') + '"></span>' + (LABEL[st] || esc(st)) + '</span>';
  }

  /* ---------- derive ---------- */
  function runStatus(r) {
    var st = r.status || 'pending';
    if (st === 'complete' || st === 'completed' || st === 'finished') st = 'done';
    if (st === 'running') {
      var t = ts(r.updated_at);
      if (t != null && Date.now() - t > STALE_MIN * 60000) return 'stale';
    }
    return st;
  }
  function scored(p) {
    var r = p.result || {};
    return p.status === 'done' && r.predicted_answer != null && r.true_answer != null;
  }
  function confidence(p) {
    var r = p.result || {}, m = null;
    for (var i = 1; i <= 5; i++) { var v = r['p' + i]; if (v != null && (m == null || v > m)) m = v; }
    return m;
  }
  function stats(list) {
    var s = list.filter(scored);
    var errs = s.map(function (p) { return Math.abs(p.result.predicted_answer - p.result.true_answer); });
    var bias = s.map(function (p) { return p.result.predicted_answer - p.result.true_answer; });
    var exact = errs.filter(function (e) { return e === 0; }).length;
    var within1 = errs.filter(function (e) { return e <= 1; }).length;
    var durs = list.filter(function (p) { return p.status === 'done' && p.duration_s != null; }).map(function (p) { return p.duration_s; });
    var conf = s.map(confidence).filter(function (c) { return c != null; });
    return {
      n: s.length, total: list.length, exact: exact, within1: within1,
      acc: s.length ? exact / s.length : null, acc1: s.length ? within1 / s.length : null,
      mae: mean(errs), bias: mean(bias), dur: mean(durs), conf: mean(conf)
    };
  }
  function counts(list) {
    var c = { done: 0, running: 0, pending: 0, failed: 0 };
    list.forEach(function (p) { c[p.status] = (c[p.status] || 0) + 1; });
    return c;
  }

  /* ---------- sections ---------- */
  /* ---------- collection picker ---------- */
  function collNames() {
    var seen = {}, out = [];
    var add = function (n) { if (n && !seen[n]) { seen[n] = true; out.push(n); } };
    if (EXPS) Object.keys(EXPS).sort(function (a, b) { return (ts(EXPS[b].updated_at) || 0) - (ts(EXPS[a].updated_at) || 0); }).forEach(add);
    if (SNAP) Object.keys(SNAP.cols).forEach(add);
    if (!EXPS) add(selColl);
    return out;
  }
  function pickDefault() {                        // keep a valid choice; otherwise the most recently updated experiment
    var names = collNames();
    if (selColl && names.indexOf(selColl) >= 0) return;
    if (EXPS || SNAP) selColl = names[0] || null;
  }
  function setData(d) {
    D = d; RUNS = d.runs; P = [];
    RUNS.forEach(function (r) { r.prompts.forEach(function (p) { p.run = r.run_id; P.push(p); }); });
    renderAll();
  }
  function showSnapshot() {                       // render the selected collection from the snapshot
    if (!SNAP) return;
    if (!selColl) { clearView('No data', 'No experiments in the snapshot.'); return; }
    setData({ generated_at: SNAP.generated_at, project: SNAP.project, coll: selColl, runs: SNAP.cols[selColl] || [], live: false });
  }
  function renderCollPicker() {
    var sel = $('collSel'), names = collNames();
    var opts = names.map(function (n) {
      return [n, n];
    });
    var sig = JSON.stringify(opts);
    if (sig !== collSig) {
      sel.innerHTML = opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('');
      collSig = sig;
    }
    if (!opts.length) { sel.innerHTML = '<option value="">' + (liveNotice ? 'No collections' : 'Loading…') + '</option>'; collSig = ''; }
    sel.disabled = names.length < 2;
    if (selColl && sel.value !== selColl) sel.value = selColl;
    var meta = '';
    if (D && D.coll === selColl) {
      var live = RUNS.filter(function (r) { return runStatus(r) === 'running'; }).length;
      var tot = progress(RUNS);
      meta = '<span class="mono">' + esc(ROOT + '/' + selColl + '/users') + '</span>' +
        '<span>' + RUNS.length + ' user' + (RUNS.length === 1 ? '' : 's') + (live ? ' · ' + live + ' running' : '') + '</span>' +
        '<span>' + tot.done + ' / ' + tot.total + ' prompts done</span>' +
        '<span>' + (D.live ? 'Live' : 'Snapshot') + '</span>';
    } else meta = '<span>' + (liveNotice ? 'No data' : 'Loading…') + '</span>';
    $('collMeta').innerHTML = meta;
  }

  function runProgress(r) {
    var list = r.prompts || [], c = counts(list);
    var done = r.done_count != null ? r.done_count : c.done;
    return { done: done, total: Math.max(r.total_prompts || 0, list.length, done) };
  }
  function progress(runs) {
    return runs.reduce(function (a, r) { var x = runProgress(r); a.done += x.done; a.total += x.total; return a; }, { done: 0, total: 0 });
  }
  function models(list) {
    var seen = {}; list.forEach(function (p) { if (p.model_id) seen[p.model_id] = 1; });
    return Object.keys(seen).sort().join(', ');
  }

  function renderKPIs() {
    var runs = RUNS, st = stats(P), c = counts(P);
    var live = runs.filter(function (r) { return runStatus(r) === 'running'; }).length;
    var pr = progress(runs), total = pr.total, done = pr.done;
    var left = Math.max(0, total - done);
    var eta = st.dur != null && left ? '≈ ' + dur(left * st.dur) + ' left at this pace' : (left ? 'No pace yet' : 'All prompts done');
    var pDone = total ? (done / total) * 100 : 0;
    var errCls = st.mae == null ? '' : (st.mae >= 1.5 ? ' warn' : '');
    var k = [];
    if (runs.length === 1) {
      var rs = runStatus(runs[0]);
      k.push('<div class="card kpi"><div class="kpi-label">Run status</div><div class="kpi-num">' + esc(LABEL[rs] || rs) + '</div><div class="kpi-foot mono">' + esc(models(P) || runs[0].model_id || '—') + '</div></div>');
    } else {
      k.push('<div class="card kpi"><div class="kpi-label">Runs</div><div class="kpi-num">' + runs.length + '</div><div class="kpi-foot">' + live + ' running now</div></div>');
    }
    k.push('<div class="card kpi"><div class="kpi-label">Prompts done</div><div class="kpi-num">' + done + '<small> / ' + total + '</small></div>' +
      '<div class="bar" style="margin-top:auto"><i style="width:' + pDone.toFixed(1) + '%;--bc:var(--done)"></i></div><div class="kpi-foot">' + pDone.toFixed(0) + '% · ' + c.running + ' running, ' + Math.max(0, total - done - c.running - c.failed) + ' pending' + (c.failed ? ', ' + c.failed + ' failed' : '') + '</div></div>');
    k.push('<div class="card kpi"><div class="kpi-label">Exact match</div><div class="kpi-num">' + pc(st.acc) + '</div><div class="kpi-foot">' + st.exact + ' of ' + st.n + ' answers equal the true rating</div></div>');
    k.push('<div class="card kpi' + errCls + '"><div class="kpi-label">Mean absolute error</div><div class="kpi-num">' + num(st.mae) + '<small> pts</small></div><div class="kpi-foot">on the 1–5 scale · ' + pc(st.acc1) + ' within ±1</div></div>');
    k.push('<div class="card kpi"><div class="kpi-label">Avg time / prompt</div><div class="kpi-num">' + dur(st.dur) + '</div><div class="kpi-foot">' + esc(eta) + '</div></div>');
    $('kpis').innerHTML = k.join('');
    $('overviewHint').textContent = (D.live ? 'Live from Firebase' : 'Snapshot of Firebase') + ' · project ' + (D.project || '—') + ' · collection ' + (D.coll || '—');
  }

  function renderRuns() {
    $('runsHint').textContent = 'One card per user in ' + ROOT + '/' + (D.coll || '…') + '/users';
    if (!RUNS.length) { $('runCards').innerHTML = '<div class="card empty"><strong>No runs yet</strong>Runs appear here once a notebook writes to Firebase.</div>'; return; }
    $('runCards').innerHTML = RUNS.map(function (r) {
      var st = runStatus(r), list = P.filter(function (p) { return p.run === r.run_id; });
      var c = counts(list), rp = runProgress(r), total = rp.total, done = rp.done;
      var pct = total ? Math.min(100, done / total * 100) : 0;
      var seg = function (n, cls) { return '<i class="' + cls + '" style="width:' + (total ? n / total * 100 : 0) + '%"></i>'; };
      var pend = Math.max(0, total - done - c.running - c.failed);
      var rs = stats(list);
      var uncommitted = Math.max(0, done - (r.committed_count || 0));
      var sha = r.last_commit_sha;
      var commit = sha && r.github_repo ? '<a href="https://github.com/' + esc(r.github_repo) + '/commit/' + esc(sha) + '" target="_blank" rel="noopener" class="mono">' + esc(sha.slice(0, 7)) + '</a>' : '—';
      var stale = st === 'stale' ? '<span class="chip s-stale">No update for over ' + STALE_MIN + ' min</span>' : '';
      return '<article class="card run">' +
        '<div class="run-head"><h3 class="mono">' + esc(r.run_id) + '</h3>' + chip(st) + stale +
        (r.dry_run ? '<span class="chip neutral">dry run</span>' : '') +
        '<span class="spacer"></span><span class="muted">' + relEl(r.updated_at, 'Updated ') + '</span></div>' +
        '<div class="run-prog"><div class="segbar" role="img" aria-label="' + done + ' of ' + total + ' prompts done">' +
        seg(done, 'sd') + seg(c.running, 'sr') + seg(c.failed, 'sf') + seg(pend, 'sp') + '</div>' +
        '<div class="num"><strong>' + done + '</strong> / ' + total + ' prompts · ' + pct.toFixed(0) + '%</div></div>' +
        '<dl class="run-stats">' +
        '<div><dt>Model' + (models(list).indexOf(',') > 0 ? 's' : '') + '</dt><dd class="mono">' + esc(models(list) || r.model_id || '—') + '</dd></div>' +
        '<div><dt>Exact match</dt><dd>' + pc(rs.acc) + ' <span class="muted">(' + rs.exact + '/' + rs.n + ')</span></dd></div>' +
        '<div><dt>Mean abs. error</dt><dd>' + num(rs.mae) + '</dd></div>' +
        '<div><dt>Avg time / prompt</dt><dd>' + dur(rs.dur) + '</dd></div>' +
        '<div><dt>Session started</dt><dd>' + relEl(r.session_started_at) + '</dd></div>' +
        '<div><dt>Last prompt</dt><dd class="mono">' + esc(r.last_prompt_id || (list.length ? list[list.length - 1].prompt_id : '—')) + '</dd></div>' +
        '<div><dt>Saved to GitHub</dt><dd>' + (r.committed_count || 0) + ' of ' + done + (uncommitted ? ' <span class="muted">(' + uncommitted + ' not yet committed)</span>' : '') + '</dd></div>' +
        '<div><dt>Last commit</dt><dd>' + commit + (r.last_commit_at ? ' <span class="muted">' + relEl(r.last_commit_at) + '</span>' : '') + '</dd></div>' +
        '<div><dt>Results branch</dt><dd class="mono">' + esc(r.results_branch || '—') + '</dd></div>' +
        '<div><dt>Output path</dt><dd class="mono">' + esc(r.output_path || '—') + '</dd></div>' +
        '</dl></article>';
    }).join('');
  }

  var FACTORS = [
    { key: function (p) { return p.model_id || (p.variant || {}).model; }, title: 'By model', sub: 'Language model that answered', insight: true },
    { key: function (p) { return p.condition; }, title: 'By depth', sub: 'Persona information given to the model (depth / condition)', insight: true },
    { key: function (p) { return (p.variant || {}).symbols; }, title: 'By symbol set', sub: 'Answer-option symbols shown to the model', insight: true },
    { key: function (p) { return (p.variant || {}).instruction; }, title: 'By instruction', sub: 'Instruction wording', insight: true },
    { key: function (p) { return (p.variant || {}).wording; }, title: 'By wording', sub: 'Prompt variant: wording', insight: true },
    { key: function (p) { return (p.variant || {}).order; }, title: 'By order', sub: 'Prompt variant: persona/question order', insight: true },
    { key: function (p) { return (p.variant || {}).perspective; }, title: 'By perspective', sub: 'Prompt variant: grammatical person', insight: true },
    { key: function (p) { return p.person_id; }, title: 'By persona', sub: 'Simulated respondent' },
    { key: function (p) { return p.question_id; }, title: 'By question', sub: 'Questionnaire item' }
  ];
  function group(list, keyFn) {
    var m = {}, order = [];
    list.filter(scored).forEach(function (p) {
      var k = keyFn(p); if (k == null || k === '') return;
      if (!m[k]) { m[k] = []; order.push(k); }
      m[k].push(p);
    });
    return order.sort().map(function (k) { var s = stats(m[k]); s.label = k; return s; });
  }

  function renderInsights() {
    var st = stats(P), items = [];
    var add = function (kind, icon, html, sub) { items.push('<li><span class="ic ' + kind + '">' + icon + '</span><div>' + html + (sub ? '<small>' + sub + '</small>' : '') + '</div></li>'); };
    if (!st.n) {
      $('insights').innerHTML = '<div class="card empty"><strong>No finished prompts yet</strong>Findings appear as soon as the first prompt completes.</div>';
      $('analysis').innerHTML = ''; $('factors').innerHTML = ''; $('findingsHint').textContent = ''; return;
    }
    $('findingsHint').textContent = 'Computed from ' + st.n + ' finished prompt' + (st.n === 1 ? '' : 's') + (D.live ? ' (the latest ' + PROMPTS_PER_USER + ' per user)' : '');
    var accKind = st.acc >= 0.6 ? 'good' : (st.acc >= 0.3 ? 'info' : 'warn');
    add(accKind, '✓', 'The model picked the true rating in <strong>' + st.exact + ' of ' + st.n + '</strong> prompts (' + pc(st.acc) + '); ' + pc(st.acc1) + ' were within ±1 point.');
    add(st.mae >= 1.5 ? 'warn' : 'info', 'Δ', 'Average miss is <strong>' + num(st.mae) + ' scale points</strong>. ' +
      (Math.abs(st.bias) < 0.15 ? 'Errors are balanced: no clear tendency to over- or under-predict.' :
        'It leans to <strong>' + (st.bias > 0 ? 'over' : 'under') + '-predict</strong> by ' + num(Math.abs(st.bias)) + ' points on average (' + (st.bias > 0 ? 'higher' : 'lower') + ' than the true answer).'));
    if (st.conf != null) {
      var overconf = st.conf > 0.9 && st.acc < 0.7;
      add(overconf ? 'warn' : 'info', '%', 'Average confidence (probability of its top answer) is <strong>' + pc(st.conf) + '</strong>' +
        (overconf ? ', much higher than the ' + pc(st.acc) + ' hit rate, so the model is <strong>over-confident</strong>.' : '.'));
    }
    FACTORS.filter(function (f) { return f.insight; }).forEach(function (f) {
      var g = group(P, f.key).filter(function (x) { return x.n > 0; });
      if (g.length < 2) return;
      var byAcc = g.slice().sort(function (a, b) { return (b.mae == null) - (a.mae == null) || a.mae - b.mae; });
      var best = byAcc[0], worst = byAcc[byAcc.length - 1];
      if (Math.abs(best.mae - worst.mae) < 0.05) return;
      add('info', '↔', '<strong>' + esc(f.title.replace('By ', '')) + ':</strong> “' + esc(best.label) + '” has the lowest error (' + num(best.mae) + ' pts, n=' + best.n + ') vs “' + esc(worst.label) + '” (' + num(worst.mae) + ' pts, n=' + worst.n + ').');
    });
    var worstP = P.filter(scored).map(function (p) { return { p: p, e: Math.abs(p.result.predicted_answer - p.result.true_answer) }; })
      .sort(function (a, b) { return b.e - a.e; })[0];
    if (worstP && worstP.e >= 2) add('warn', '!', 'Largest miss: <span class="mono">' + esc(worstP.p.prompt_id) + '</span>, predicted ' + worstP.p.result.predicted_answer + ' but the true rating is ' + worstP.p.result.true_answer + '.');
    var c = counts(P);
    if (c.failed) add('warn', '!', '<strong>' + c.failed + '</strong> prompt' + (c.failed === 1 ? '' : 's') + ' failed. Filter the table below by “Failed” to see them.');
    if (st.n < SMALL_N) add('warn', 'ⓘ', 'Only <strong>' + st.n + '</strong> finished prompts so far. Treat the comparisons above as an early signal, not a result.', 'Group differences need a larger sample (roughly ' + SMALL_N + '+ per group) to mean much.');
    $('insights').innerHTML = '<div class="card"><ul class="insights">' + items.join('') + '</ul></div>';
  }

  function renderAnalysis() {
    var S = P.filter(scored);
    if (!S.length) return;
    var m = [0, 1, 2, 3, 4].map(function () { return [0, 0, 0, 0, 0]; }), max = 0;
    S.forEach(function (p) {
      var t = p.result.true_answer - 1, a = p.result.predicted_answer - 1;
      if (t < 0 || t > 4 || a < 0 || a > 4) return;
      m[t][a]++; if (m[t][a] > max) max = m[t][a];
    });
    var h = '<div class="cm"><div class="h"></div>';
    for (var a = 1; a <= 5; a++) h += '<div class="h">' + a + '</div>';
    for (var t = 0; t < 5; t++) {
      h += '<div class="h">true ' + (t + 1) + '</div>';
      for (a = 0; a < 5; a++) {
        var n = m[t][a];
        h += '<div class="c ' + (n ? (t === a ? 'ok' : 'no') : 'z') + '" style="--a:' + (max ? n / max : 0) + '" title="True ' + (t + 1) + ', predicted ' + (a + 1) + ': ' + n + '">' + (n || '·') + '</div>';
      }
    }
    h += '</div><div class="cm-axis"><span>Rows: true rating</span><span>Columns: model’s answer →</span></div>';
    var cm = '<div class="card panel"><h3>Predicted vs. true rating</h3><p class="sub">Green diagonal = correct. Red cells = misses.</p>' + h + '</div>';

    var errDist = [0, 0, 0, 0, 0];
    S.forEach(function (p) { var e = Math.abs(p.result.predicted_answer - p.result.true_answer); errDist[Math.min(4, e)]++; });
    var mx = Math.max.apply(null, errDist) || 1;
    var ed = errDist.map(function (n, i) {
      var col = i === 0 ? 'var(--done)' : (i === 1 ? 'var(--stale)' : 'var(--failed)');
      return '<div class="pbar"><span class="lab">' + (i === 4 ? '4' : i) + '</span><div class="bar"><i style="width:' + (n / mx * 100) + '%;--bc:' + col + '"></i></div><span class="num">' + n + '</span></div>';
    }).join('');
    var dist = '<div class="card panel"><h3>How far off was the model?</h3><p class="sub">Number of prompts by absolute error (scale points).</p><div class="pbars">' + ed + '</div></div>';
    $('analysis').innerHTML = cm + dist;
  }

  function renderFactors() {
    if (!P.some(scored)) return;
    $('factors').innerHTML = FACTORS.map(function (f) {
      var g = group(P, f.key);
      if (!g.length) return '';
      var rows = g.map(function (x) {
        return '<div class="frow"><span class="lab" title="' + esc(x.label) + '">' + esc(x.label) + '</span>' +
          '<div class="bar" title="Exact match ' + pc(x.acc) + '"><i style="width:' + ((x.acc || 0) * 100) + '%"></i></div>' +
          '<span class="num">' + pc(x.acc) + '</span><span class="num muted" title="Finished prompts">n=' + x.n + '</span></div>';
      }).join('');
      return '<div class="card panel"><h3>' + esc(f.title) + '</h3><p class="sub">' + esc(f.sub) + '. Bar = exact-match rate.</p>' + rows + '</div>';
    }).join('');
  }


  /* ---------- live prompts: previous / current / next ---------- */
  function promptBlock(p) {
    if (!p.prompt_text && !p.system_text) return '<p class="muted note">' + (p.status === 'pending' ? 'The prompt text is saved to Firebase once the prompt starts running.' : 'The prompt text is not stored in Firebase for this run.') + '</p>';
    return (p.system_text ? '<div class="role">System</div><pre class="ptext">' + esc(p.system_text) + '</pre>' : '') +
      '<div class="role">User</div><pre class="ptext">' + esc(p.prompt_text || '(empty)') + '</pre>';
  }
  function probRows(r) {
    var rows = '';
    for (var i = 1; i <= 5; i++) {
      var v = r['p' + i], cls = (r.predicted_answer === i ? ' pred' : '') + (r.true_answer === i ? ' truth' : '');
      rows += '<div class="pbar' + cls + '"><span class="lab">' + i + (r.true_answer === i ? ' ✓' : '') + '</span><div class="bar"><i style="width:' + ((v || 0) * 100) + '%"></i></div><span class="num">' + (v == null ? '—' : pc(v, v < 0.01 && v > 0 ? 2 : 1)) + '</span></div>';
    }
    return '<div class="pbars">' + rows + '</div>';
  }
  function answerBlock(p) {
    var r = p.result || {};
    if (p.status === 'running') {
      return '<div class="gen"><span class="dot pulse" style="--dc:var(--running)"></span> Generating… started ' + relEl(p.started_at) + '</div>' +
        '<p class="muted note">The answer and probabilities appear here when the model finishes.</p>';
    }
    if (p.status === 'pending') return '<p class="muted note">Not started yet. No answer.</p>';
    if (p.status === 'failed' || r.predicted_answer == null) {
      return '<p class="err-2 note">' + (p.status === 'failed' ? 'Failed' : 'No answer stored') + (p.error ? ': ' + esc(p.error) : '.') + '</p>';
    }
    var e = r.true_answer != null ? Math.abs(r.predicted_answer - r.true_answer) : null;
    return '<div class="ans"><div class="ans-big" title="Model’s answer">' + esc(r.predicted_answer) + '</div>' +
      '<div class="ans-meta"><div>Model answered <strong>' + esc(r.predicted_answer) + '</strong>' + (r.true_answer != null ? ', true rating is <strong>' + esc(r.true_answer) + '</strong>' : '') + '</div>' +
      '<div class="muted">' + (e == null ? '' : (e === 0 ? '<span class="err-0">Exact match</span>' : '<span class="err-' + Math.min(2, e) + '">Off by ' + e + '</span>') + ' · ') +
      'expected score ' + num(r.expected_score) + ' · ' + dur(p.duration_s) + '</div></div></div>' + probRows(r) +
      '<div class="legend"><span><i style="background:var(--primary)"></i>model’s answer</span><span><i style="background:var(--done)"></i>true rating</span></div>';
  }
  function liveCard(label, p, kind) {
    if (!p) return '<article class="card live ' + kind + ' none"><div class="live-label">' + esc(label) + '</div><p class="muted note">' + (kind === 'next' ? 'Nothing left to run in this run.' : 'Nothing before this prompt.') + '</p></article>';
    return '<article class="card live ' + kind + '">' +
      '<div class="live-label">' + esc(label) + ' ' + chip(p.status) + '</div>' +
      '<h3 class="mono">' + esc(p.prompt_id) + '</h3>' +
      '<div class="meta-line tight"><span>Persona ' + esc(p.person_id || '—') + '</span><span>Question ' + esc(p.question_id || '—') + '</span><span>Depth ' + esc(p.condition || '—') + '</span>' + (p.model_id ? '<span class="mono">' + esc(p.model_id) + '</span>' : '') + '</div>' +
      '<div class="meta-line tight"><span>' + esc(variantText(p.variant) || '—') + '</span></div>' +
      '<h4>Prompt sent to the model</h4>' + promptBlock(p) +
      '<h4>Generated answer</h4>' + answerBlock(p) + '</article>';
  }
  function renderLive() {
    var run = RUNS.length ? (RUNS.filter(function (r) { return runStatus(r) === 'running'; })[0] || RUNS[0]) : null;
    if (!run || !run.prompts.length) { $('liveGrid').innerHTML = '<div class="card empty"><strong>No prompts yet</strong>The live view fills in once a run starts.</div>'; $('liveHint').textContent = ''; return; }
    var L = run.prompts, idx = -1, auto = true, lab = 'Now running';
    if (focusKey) {
      idx = L.findIndex(function (p) { return run.run_id + '/' + p.prompt_id === focusKey; });
      auto = idx < 0;
    }
    var between = null;                       // no running prompt: sit between last done and first pending
    if (auto) {
      idx = L.findIndex(function (p) { return p.status === 'running'; });
      if (idx < 0) {
        var firstPend = L.findIndex(function (p) { return p.status === 'pending'; });
        if (firstPend >= 0) { between = firstPend; }
        else { idx = L.length - 1; lab = 'Latest finished'; }
      }
    } else lab = 'Selected';
    var prev, cur, next;
    if (between != null) { prev = L[between - 1] || null; cur = null; next = L[between]; }
    else { prev = L[idx - 1] || null; cur = L[idx]; next = L[idx + 1] || null; }
    var cards = liveCard('Previous', prev, 'prev') +
      (cur ? liveCard(auto ? (cur.status === 'running' ? 'Now running' : lab) : 'Selected', cur, 'cur') :
        '<article class="card live cur none"><div class="live-label">Now running</div><p class="muted note">No prompt is running at the moment. The run is waiting between prompts.</p></article>') +
      liveCard(between != null ? 'Up next' : 'Next', next, 'next');
    $('liveGrid').innerHTML = cards;
    $('liveHint').innerHTML = '<span class="mono">' + esc(run.run_id) + '</span> · ' + (auto ? 'following the live prompt' : 'pinned') ;
    $('liveFollow').hidden = auto;
    $('livePrev').disabled = (between != null ? between - 1 : idx) <= 0;
    $('liveNext').disabled = (between != null ? between : idx) >= L.length - 1;
    liveCtx = { run: run, idx: between != null ? between : idx, between: between != null };
  }
  var liveCtx = null;
  function liveStep(d) {
    if (!liveCtx) return;
    var L = liveCtx.run.prompts, i = liveCtx.idx + d;
    if (liveCtx.between && d < 0) i = liveCtx.idx - 1;      // between: idx is the next prompt
    if (i < 0 || i >= L.length) return;
    focusKey = liveCtx.run.run_id + '/' + L[i].prompt_id;
    renderLive();
  }

  /* ---------- prompts table ---------- */
  function variantText(v) { v = v || {}; return [v.model, v.wording, v.order, v.perspective, v.symbols, v.instruction].filter(Boolean).join(' · ').replace(/_/g, ' '); }
  function errCell(p) {
    if (!scored(p)) return '—';
    var e = Math.abs(p.result.predicted_answer - p.result.true_answer);
    return '<span class="err-pill err-' + Math.min(2, e) + '">' + e + '</span>';
  }
  function detail(p) {
    var r = p.result || {}, rows = '';
    for (var i = 1; i <= 5; i++) {
      var v = r['p' + i], cls = (r.predicted_answer === i ? ' pred' : '') + (r.true_answer === i ? ' truth' : '');
      rows += '<div class="pbar' + cls + '"><span class="lab">' + i + (r.true_answer === i ? ' ✓' : '') + '</span><div class="bar"><i style="width:' + ((v || 0) * 100) + '%"></i></div><span class="num">' + (v == null ? '—' : pc(v, v < 0.01 && v > 0 ? 2 : 1)) + '</span></div>';
    }
    var probs = r.p1 != null ? '<h4>Model’s probability for each rating</h4><div class="pbars">' + rows + '</div>' +
      '<div class="legend"><span><i style="background:var(--primary)"></i>model’s answer</span><span><i style="background:var(--done)"></i>true rating</span></div>' +
      (r.expected_score != null ? '<div class="meta-line"><span>Expected score <strong>' + num(r.expected_score, 2) + '</strong></span></div>' : '')
      : '<h4>Result</h4><p class="muted">No result stored yet.</p>';
    var sha = p.commit_sha, repo = D.runs.filter(function (x) { return x.run_id === p.run; })[0];
    var commit = sha && repo && repo.github_repo ? '<a href="https://github.com/' + esc(repo.github_repo) + '/commit/' + esc(sha) + '" target="_blank" rel="noopener" class="mono">' + esc(sha.slice(0, 7)) + '</a>' : '—';
    return '<div class="detail-grid"><div>' + probs + '</div><div><h4>Prompt sent to the model</h4>' + promptBlock(p) +
      '<div class="meta-line"><span>Started ' + esc(fmtExact(p.started_at)) + '</span><span>Finished ' + esc(fmtExact(p.finished_at)) + '</span><span>Attempts ' + (p.attempts || 0) + '</span><span>Commit ' + commit + '</span>' +
      (p.model_id ? '<span>Model <span class="mono">' + esc(p.model_id) + '</span></span>' : '') +
      (p.n_prompt_tokens != null ? '<span>' + esc(p.n_prompt_tokens) + ' prompt tokens</span>' : '') +
      (p.readout ? '<span>Readout ' + esc(p.readout) + '</span>' : '') + '</div>' +
      (p.error ? '<div class="meta-line err-2"><span>Error: ' + esc(p.error) + '</span></div>' : '') + '</div></div>';
  }
  function filtered() {
    var q = $('pSearch').value.trim().toLowerCase(), st = $('pStatus').value, run = $('pRun').value;
    return P.filter(function (p) {
      if (st && p.status !== st) return false;
      if (run && p.run !== run) return false;
      if (q && (p.run + ' ' + p.prompt_id + ' ' + p.person_id + ' ' + p.question_id + ' ' + p.condition + ' ' + variantText(p.variant)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function renderTable() {
    var list = filtered();
    var head = '<thead><tr><th></th><th>Prompt</th><th>Status</th><th>Depth</th><th>Variant</th><th class="r">Predicted</th><th class="r">True</th><th class="r">Error</th><th class="r">Confidence</th><th class="r">Time</th></tr></thead>';
    if (!list.length) {
      $('pTable').innerHTML = head + '<tbody><tr><td colspan="10"><div class="empty"><strong>No prompts match</strong>Change the filters above.</div></td></tr></tbody>';
      $('pCount').textContent = ''; return;
    }
    var body = list.map(function (p) {
      var r = p.result || {}, k = p.run + '/' + p.prompt_id, isOpen = !!open[k], conf = confidence(p);
      var row = '<tr class="pr' + (isOpen ? ' open' : '') + '" data-k="' + esc(k) + '" tabindex="0" role="button" aria-expanded="' + isOpen + '">' +
        '<td><span class="caret">▸</span></td><td class="mono">' + (RUNS.length > 1 ? '<span class="muted">' + esc(p.run) + ' / </span>' : '') + esc(p.prompt_id) + '</td><td>' + chip(p.status) + '</td>' +
        '<td>' + esc(p.condition || '—') + '</td><td class="muted">' + esc(variantText(p.variant) || '—') + '</td>' +
        '<td class="r num">' + (r.predicted_answer != null ? r.predicted_answer : '—') + '</td><td class="r num">' + (r.true_answer != null ? r.true_answer : '—') + '</td>' +
        '<td class="r num">' + errCell(p) + '</td><td class="r num">' + (conf != null && scored(p) ? pc(conf) : '—') + '</td><td class="r num">' + dur(p.duration_s) + '</td></tr>';
      return row + (isOpen ? '<tr class="detail"><td colspan="10">' + detail(p) + '</td></tr>' : '');
    }).join('');
    $('pTable').innerHTML = head + '<tbody>' + body + '</tbody>';
    $('pCount').textContent = 'Showing ' + list.length + ' of ' + P.length + ' prompts. Click a row for the probabilities and the exact prompt.';
  }

  function renderAll() {
    if (!D) return;
    $('bannerSlot').innerHTML = liveNotice ? '<div class="banner" role="status">' + esc(liveNotice) + '</div>' : '';
    var sel = $('pRun');
    if (RUNS.length > 1) {
      var cur = sel.value;
      sel.innerHTML = '<option value="">All users</option>' + RUNS.map(function (r) { return '<option value="' + esc(r.run_id) + '">' + esc(r.run_id) + '</option>'; }).join('');
      sel.value = cur; if (sel.value !== cur) sel.value = ''; sel.hidden = false;
    } else { sel.innerHTML = ''; sel.hidden = true; }
    renderCollPicker(); renderKPIs(); renderLive(); renderRuns(); renderInsights(); renderAnalysis(); renderFactors(); renderTable();
    $('footText').textContent = D.live
      ? 'Source: Firebase project ' + (D.project || '—') + ', collection ' + (D.coll || '—') + ' · live connection to Firestore, so this page updates the moment the data changes.'
      : 'Source: Firebase project ' + (D.project || '—') + ', collection ' + (D.coll || '—') + ' · snapshot taken ' + fmtExact(D.generated_at) + '. The snapshot is rebuilt every 15 minutes, and this page re-checks every minute.';
    tickRel();
  }

  function clearView(title, text) {       // no data for the selected collection (yet)
    var empty = '<div class="card empty"><strong>' + esc(title) + '</strong>' + esc(text) + '</div>';
    if (selColl) renderCollPicker();
    ['kpis', 'liveGrid', 'runCards', 'insights'].forEach(function (id) { $(id).innerHTML = empty; });
    $('analysis').innerHTML = ''; $('factors').innerHTML = ''; $('pTable').innerHTML = ''; $('pCount').textContent = '';
    $('liveHint').textContent = ''; $('findingsHint').textContent = ''; $('overviewHint').textContent = ''; $('pRun').hidden = true;
  }
  function renderError(msg) {
    $('bannerSlot').innerHTML = [liveNotice, msg].filter(Boolean).map(function (m) { return '<div class="banner" role="status">' + esc(m) + '</div>'; }).join('');
    if (D) return;                       // keep last good data on screen
    clearView('No data', 'Firebase data is not available on this page yet.');
    $('synced').textContent = 'No data';
  }

  function tickRel() {
    var els = document.querySelectorAll('time[data-rel]');
    for (var i = 0; i < els.length; i++) els[i].textContent = (els[i].getAttribute('data-prefix') || '') + rel(els[i].getAttribute('data-rel'));
    if (liveMode) $('synced').innerHTML = '<span class="dot pulse" style="--dc:var(--done)"></span> Live · changed ' + esc(rel(new Date(loadedAt).toISOString()));
    else if (loadedAt) $('synced').textContent = 'Snapshot checked ' + rel(new Date(loadedAt).toISOString());
  }

  function load(manual) {
    if (!manual && (document.hidden || liveMode)) return;   // the snapshot is only the fallback
    var btn = $('refreshBtn'); btn.classList.add('spinning');
    fetch(DATA_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        var cols = {};
        ((j && (j.experiments || j.collections)) || []).forEach(function (c) { if (c && c.name) cols[c.name] = c.runs || []; });
        Object.keys(cols).forEach(function (n) { cols[n].forEach(function (r) { r.prompts = r.prompts || []; }); });
        SNAP = { generated_at: j.generated_at, project: j.project, cols: cols };
        pickDefault();
        if (liveColl && liveColl === selColl && (liveMode || !cols[selColl])) { renderCollPicker(); return; }   // live data wins
        loadedAt = Date.now();
        showSnapshot();
      })
      .catch(function (e) { if (EXPS || liveMode) return; renderError(D ? 'Refresh failed (' + e.message + '). Showing the last data.' : 'Could not load ' + DATA_URL.replace('../', '') + ' (' + e.message + ').'); })
      .then(function () { setTimeout(function () { btn.classList.remove('spinning'); }, 400); });
  }


  /* ---------- real-time Firestore (browser SDK, read-only) ---------- */
  var fsRuns = {}, fsPrompts = {}, fsUnsub = {}, fsUsersUnsub = null, fsExpUnsub = null, fsTimer = null, fsDb = null;
  var liveColl = null;           // experiment the user/prompt listeners are attached to

  function fsIso(v) { return v && typeof v.toDate === 'function' ? v.toDate().toISOString() : v; }
  function fsClean(o) {
    var out = {}; Object.keys(o || {}).forEach(function (k) { out[k] = fsIso(o[k]); }); return out;
  }
  function pick() { for (var i = 0; i < arguments.length; i++) if (arguments[i] != null) return arguments[i]; return null; }
  /* One prompt document -> the page's prompt shape. Accepts the current flat layout (predicted_option,
     human_answer, p1..p5 at the top level) and the older one (result.{predicted_answer, true_answer}, messages). */
  function fsPrompt(doc) {
    var d = doc.data() || {}, res = d.result || {}, msgs = d.messages || [];
    var text = function (role) { var m = msgs.filter(function (x) { return x.role === role; })[0]; return m ? m.content || '' : ''; };
    var r = {
      predicted_answer: pick(res.predicted_answer, d.predicted_option),
      true_answer: pick(res.true_answer, d.human_answer),
      expected_score: pick(res.expected_score, d.expected_option)
    };
    for (var i = 1; i <= 5; i++) r['p' + i] = pick(res['p' + i], d['p' + i]);
    var v = d.variant || {};
    return {
      prompt_id: d.prompt_id || doc.id, person_id: pick(d.person_id, d.persona_id), question_id: d.question_id,
      condition: pick(d.condition, d.depth), variant_id: d.variant_id,
      variant: { model: v.model || d.model_slot, wording: v.wording, order: v.order, perspective: v.perspective,
        symbols: v.symbols || d.symbol_set_id, instruction: v.instruction || d.instruction_id },
      model_id: d.model_id, status: d.status || 'pending', attempts: d.attempts || 0,
      started_at: fsIso(d.started_at), finished_at: fsIso(pick(d.finished_at, d.written_at)), written_at: fsIso(d.written_at),
      committed_at: fsIso(d.committed_at), duration_s: d.duration_s, commit_sha: d.commit_sha, error: d.error, result: r,
      n_prompt_tokens: d.n_prompt_tokens, readout: d.readout,
      system_text: text('system'), prompt_text: text('user')
    };
  }
  /* One user document (persona_runs/{exp}/users/{user}) -> the page's run shape. */
  function fsRun(doc, exp) {
    var d = fsClean(doc.data()), e = (EXPS && EXPS[exp]) || {};
    d.run_id = doc.id;                                // the user id; the doc's own run_id is the experiment
    d.total_prompts = pick(d.selected_prompts, d.total_prompts);
    d.done_count = pick(d.done_in_selection, d.done_count);
    d.committed_count = pick(d.committed_rows, d.committed_count);
    d.github_repo = d.github_repo || e.github_repo;
    d.results_branch = d.results_branch || e.results_branch;
    return d;
  }
  function when(p) { return ts(p.finished_at) || ts(p.started_at) || 0; }
  function fsRebuild() {
    if (!liveMode || liveColl !== selColl) return;
    var runs = Object.keys(fsRuns).map(function (id) {
      var r = fsRuns[id], m = fsPrompts[id] || {};
      r.prompts = Object.keys(m).map(function (k) { return m[k]; })
        .sort(function (a, b) { return (when(a) - when(b)) || (a.prompt_id < b.prompt_id ? -1 : 1); });
      return r;
    }).sort(function (a, b) { return (ts(b.updated_at) || 0) - (ts(a.updated_at) || 0); });
    loadedAt = Date.now();
    setData({ generated_at: new Date().toISOString(), project: window.FIREBASE_WEB_CONFIG.projectId, coll: liveColl, runs: runs, live: true });
  }
  function fsSchedule() { if (fsTimer) return; fsTimer = setTimeout(function () { fsTimer = null; fsRebuild(); }, 200); }
  function fsStopUsers() {
    if (fsUsersUnsub) { fsUsersUnsub(); fsUsersUnsub = null; }
    Object.keys(fsUnsub).forEach(function (k) { fsUnsub[k](); }); fsUnsub = {};
    fsRuns = {}; fsPrompts = {}; liveColl = null; liveMode = false;
  }
  function fsFail(what) {
    return function (err) {
      if (what !== 'root' && liveColl !== what) return;     // an old listener; already replaced
      fsStopUsers();
      if (fsExpUnsub) { fsExpUnsub(); fsExpUnsub = null; }
      EXPS = null;
      liveNotice = 'Live connection to Firebase unavailable (' + ((err && err.code) || 'error') + '). Showing the periodic snapshot instead.';
      if (D) D.live = false;
      load(true);
    };
  }
  function fsListen(exp) {
    fsStopUsers();
    if (!fsDb || !exp) return;
    liveColl = exp;
    var users = fsDb.collection(ROOT).doc(exp).collection('users'), fail = fsFail(exp);
    fsUsersUnsub = users.onSnapshot(function (snap) {
      if (liveColl !== exp) return;
      liveMode = true; liveNotice = '';
      snap.docChanges().forEach(function (ch) {
        var id = ch.doc.id;
        if (ch.type === 'removed') {
          delete fsRuns[id]; delete fsPrompts[id];
          if (fsUnsub[id]) { fsUnsub[id](); delete fsUnsub[id]; }
          return;
        }
        fsRuns[id] = fsRun(ch.doc, exp);
        if (!fsUnsub[id]) {
          fsUnsub[id] = users.doc(id).collection('prompts').orderBy('written_at', 'desc').limit(PROMPTS_PER_USER).onSnapshot(function (ps) {
            if (liveColl !== exp) return;
            var m = {}; ps.forEach(function (d) { m[d.id] = fsPrompt(d); });
            fsPrompts[id] = m; fsSchedule();
          }, fail);
        }
      });
      fsSchedule();
    }, fail);
  }
  function startLive() {
    var cfg = window.FIREBASE_WEB_CONFIG;
    if (!cfg || !cfg.apiKey || !cfg.projectId || !window.firebase || !firebase.firestore) return;
    try {
      firebase.initializeApp(cfg);
      fsDb = firebase.firestore();
    } catch (e) { return; }
    fsExpUnsub = fsDb.collection(ROOT).onSnapshot(function (snap) {   // the experiments = the picker's options
      var m = {}; snap.forEach(function (d) { m[d.id] = fsClean(d.data()); });
      EXPS = m; liveNotice = '';
      pickDefault();
      if (selColl && liveColl !== selColl) {
        fsListen(selColl);
        if (!SNAP || !SNAP.cols[selColl]) { D = null; RUNS = []; P = []; clearView('Loading…', 'Reading ' + ROOT + '/' + selColl + '/users from Firebase.'); }
      }
      if (!selColl) clearView('No experiments yet', 'Nothing is stored in ' + ROOT + ' yet.');
      renderCollPicker();
    }, fsFail('root'));
  }

  /* ---------- wiring ---------- */
  function toggleRow(tr) {
    var k = tr && tr.getAttribute('data-k'); if (!k) return;
    if (open[k]) delete open[k]; else open[k] = true;
    renderTable();
  }
  document.addEventListener('click', function (e) {
    var tr = e.target.closest && e.target.closest('tr.pr');
    if (tr && !e.target.closest('a')) toggleRow(tr);
  });
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr.pr')) { e.preventDefault(); toggleRow(e.target); }
  });
  $('collSel').addEventListener('change', function () {
    var v = this.value; if (!v || v === selColl) return;
    selColl = v; focusKey = null; open = {}; liveNotice = ''; $('pRun').value = '';
    try { localStorage.setItem(SEL_KEY, v); } catch (e) {}
    if (SNAP && SNAP.cols[v]) showSnapshot();       // instant view from the snapshot until live data arrives
    else { D = null; RUNS = []; P = []; clearView('Loading…', 'Reading ' + ROOT + '/' + v + '/users from Firebase.'); }
    if (fsDb) fsListen(v);                          // live listener moves to the new collection
  });
  ['pSearch', 'pStatus', 'pRun'].forEach(function (id) { $(id).addEventListener('input', function () { if (D) renderTable(); }); });
  $('refreshBtn').addEventListener('click', function () { load(true); });
  $('livePrev').addEventListener('click', function () { liveStep(-1); });
  $('liveNext').addEventListener('click', function () { liveStep(1); });
  $('liveFollow').addEventListener('click', function () { focusKey = null; if (D) renderLive(); });
  $('themeBtn').addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme') || (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    var next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('rcs-theme', next); } catch (e) {}
  });

  load(true);                    // fast first paint from the snapshot, and the fallback
  startLive();                   // then switch to real-time when the web config + rules allow it
  setInterval(load, REFRESH_MS);
  setInterval(tickRel, 30000);
})();
