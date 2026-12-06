/* RCS Tracker — section renderers. Plain script (no modules) so it also works on GitHub Pages without a build; files share the global scope and are loaded in order by index.html. */
'use strict';

/* ================= Rendering ================= */
function renderBanner() {
  var msgs = [];
  var errs = S.loadErrors || [];
  if (errs.length) msgs.push('Could not load ' + errs.map(function (f) { return '<span class="mono" style="font-size:12px">data/' + esc(f) + '</span>'; }).join(', ') + ' — some numbers may be missing.');
  if (S.live.state === 'error') msgs.push('Live progress from Firebase is unavailable (' + esc(S.live.error || 'error') + '). Prompt counts below are not up to date.');
  else if (S.live.state === 'unconfigured') msgs.push('Firebase is not configured in <span class="mono" style="font-size:12px">data/config.json</span>, so no live progress is shown.');
  $('bannerSlot').innerHTML = msgs.map(function (m) { return '<div class="banner" role="status"><span aria-hidden="true">⚠</span> ' + m + '</div>'; }).join('');
}

function renderMeta() {
  $('subtitle').textContent = S.data.subtitle || '';
  [['driveBtn', driveUrl()], ['repoBtn', repoUrl()]].forEach(function (p) {
    var el = $(p[0]);
    if (p[1]) { el.href = p[1]; el.hidden = false; } else { el.removeAttribute('href'); el.hidden = true; }
  });
}
function renderLoadError() {
  renderBanner();
  var msg = '<div class="empty"><strong>No data</strong>data/members.json could not be loaded. Serve this folder over HTTP (not file://) and check the JSON is valid.</div>';
  $('kpis').innerHTML = '';
  $('teamBody').innerHTML = msg;
  $('board').innerHTML = msg;
  $('synced').textContent = '';
  $('footer').textContent = '';
}
/* Top-right indicator: Firestore fetch state + time of the latest change in any run document. */
function renderSynced(v) {
  var el = $('synced'), st = S.live.state;
  el.removeAttribute('data-rel'); el.removeAttribute('datetime');
  if (st === 'live') {
    var last = null;
    v.members.forEach(function (m) { var t = ts(m._p.lastActive); if (t != null && (last == null || t > last.t)) last = { t: t, v: m._p.lastActive }; });
    el.title = 'From Firebase: persona_runs/' + S.live.runId + ' · fetched ' + fmtExact(new Date(S.live.changedAt).toISOString()) +
      ' (every ' + Math.round(CONFIG.liveRefreshMs / 60000) + ' min, or with the refresh button)' + (last ? ' · last change ' + fmtExact(last.v) : '');
    el.innerHTML = '<span class="dot s-done' + (v.running.length ? ' pulse' : '') + '"></span> Synced' +
      (last ? ' · ' + relEl(last.v, 'updated ') : '');
  } else {
    el.title = '';
    el.textContent = st === 'connecting' ? 'Connecting…' : st === 'error' ? 'Offline' : '';
  }
}

function renderKPIs(v) {
  var c = countBy(v.batches), total = v.batches.length;
  var pDone = 0, pTot = 0;
  v.members.forEach(function (m) { pDone += m._p.done; pTot += m._p.total; });
  var pLeft = Math.max(0, pTot - pDone), pp = pct(pDone, pTot);
  var started = c.running + c.stale + c.failed;
  var run = v.running;
  $('kpis').innerHTML =
    '<div class="card kpi"><div class="kpi-label">Batches done</div>' +
      '<div class="kpi-num"><span data-to="' + c.done + '">' + fmtN(c.done) + '</span> <small>/ ' + fmtN(total) + '</small></div>' +
      '<div class="bar thin"><i style="width:' + pct(c.done, total).toFixed(1) + '%;--bc:var(--done)"></i></div>' +
      '<div class="kpi-foot">' + fmtN(total) + ' batches to do · ' + started + ' in progress · ' + fmtN(c.pending) + ' not started</div></div>' +
    '<div class="card kpi"><div class="kpi-label">Prompts completed</div>' +
      '<div class="kpi-num"><span data-to="' + pDone + '">' + fmtN(pDone) + '</span> <small>/ ' + fmtN(pTot) + '</small></div>' +
      '<div class="bar thin"><i style="width:' + pp.toFixed(2) + '%;--bc:var(--done)"></i></div>' +
      '<div class="kpi-foot num">' + (pp > 0 && pp < 0.1 ? '<0.1' : pp.toFixed(1)) + '% of all prompts</div></div>' +
    '<div class="card kpi"><div class="kpi-label">Prompts left</div>' +
      '<div class="kpi-num"><span data-to="' + pLeft + '">' + fmtN(pLeft) + '</span></div>' +
      '<div class="kpi-foot num">' + (100 - pp).toFixed(1) + '% of ' + fmtN(pTot) + ' still to run</div></div>' +
    '<div class="card kpi"><div class="kpi-label"><span class="dot s-running' + (run.length ? ' pulse' : '') + '"></span>Running now</div>' +
      '<div class="kpi-num"><span data-to="' + run.length + '">' + run.length + '</span> <small>/ ' + v.members.length + ' members</small></div>' +
      '<div class="kpi-foot">' + (run.length ? stack(run, 9) + ' <span class="sr-only">' + esc(run.map(function (m) { return m.name; }).join(', ')) + '</span>'
        : 'Nobody active in the last ' + CONFIG.activeMinutes + ' min') + '</div></div>' +
    etaCard(run, pLeft);

  if (S.first && S.live.state === 'live') {
    if (!REDUCED) $('kpis').querySelectorAll('[data-to]').forEach(countUp);
    S.first = false;
  }
}
/* Estimated finish: prompts left / the summed current speed of the members running now. Running members
   without a measured speed yet are counted at the measured members' average. */
function etaCard(run, left) {
  var speed = 0, n = 0, num, foot, numTitle = '';
  run.forEach(function (m) { var r = speedOf(m.run_user, m._p.doc); if (r) { speed += r; n++; } });
  if (n && n < run.length) speed += (run.length - n) * speed / n;
  if (!left) { num = 'Done'; foot = 'All prompts finished'; }
  else if (S.live.state !== 'live') { num = '—'; foot = 'Waiting for live progress'; }
  else if (!run.length) { num = '—'; foot = 'Nobody running, so no current speed'; }
  else if (!n) { num = 'Measuring…'; foot = 'Needs a second progress reading (the next one comes within ' + Math.round(CONFIG.liveRefreshMs / 60000) + ' min)'; }
  else {
    var ms = left / speed * 60000, at = Date.now() + ms;
    num = fmtEta(at); numTitle = fmtExact(new Date(at).toISOString());
    foot = 'in ~' + esc(fmtDur(ms)) + ' · ' + fmtN(Math.round(speed)) + ' prompts/min from ' + run.length + ' running' + (n < run.length ? ' (' + n + ' measured)' : '');
  }
  return '<div class="card kpi kpi-eta" title="Assumes the members running now keep their current speed until every prompt is done">' +
    '<div class="kpi-label">Estimated finish</div><div class="kpi-num"' + (numTitle ? ' title="' + esc(numTitle) + '"' : '') + '>' + esc(num) + '</div>' +
    '<div class="kpi-foot num">' + foot + '</div></div>';
}
function fmtDur(ms) {
  var m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return m + ' min';
  var h = Math.floor(m / 60);
  if (h < 48) return h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  var d = Math.floor(h / 24);
  return d + ' d' + (h % 24 ? ' ' + (h % 24) + ' h' : '');
}
function fmtEta(t) {
  return new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function countUp(el) {
  var to = parseFloat(el.getAttribute('data-to')) || 0;
  if (!to) return;
  var t0 = performance.now(), dur = 400;
  function step(t) {
    var k = Math.min(1, (t - t0) / dur);
    el.textContent = fmtN(Math.round(to * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  }
  el.textContent = '0';
  requestAnimationFrame(step);
}

function ghBadge(s) {
  if (s === 'accepted') return '<span class="badge ok" title="GitHub invite accepted">GitHub ✓</span>';
  if (s === 'pending') return '<span class="badge warn" title="GitHub invite pending">GitHub ⏳</span>';
  return '<span class="badge" title="GitHub invite not sent">GitHub –</span>';
}
function boolBadge(label, ok) {
  return '<span class="badge ' + (ok ? 'ok' : 'bad') + '" title="' + label + (ok ? ' connected' : ' not connected') + '">' + label + ' ' + (ok ? '✓' : '✗') + '</span>';
}

function lastName(n) { var p = String(n || '').trim().split(/\s+/); return p[p.length - 1] || ''; }
/* Rank: most finished prompts first; ties broken by last name, then full name. */
function rankMembers(members) {
  return members.slice().sort(function (a, b) {
    return b._p.done - a._p.done || lastName(a.name).localeCompare(lastName(b.name)) || a.name.localeCompare(b.name);
  });
}
function renderTeam(v) {
  var q = S.search.trim().toLowerCase();
  var rows = rankMembers(v.members).map(function (m, i) { return { m: m, rank: i + 1 }; }).filter(function (x) {
    var m = x.m;
    return !q || (m.name || '').toLowerCase().indexOf(q) >= 0 || (m.github || '').toLowerCase().indexOf(q) >= 0 ||
      (m.run_user || '').toLowerCase().indexOf(q) >= 0 || String(m.objective).toLowerCase().indexOf(q) >= 0;
  });
  if (!rows.length) {
    $('teamBody').innerHTML = '<div class="card empty"><strong>No members found</strong>' + (q ? 'Try a different search.' : 'No members listed.') + '</div>';
    return;
  }
  $('teamBody').innerHTML = '<div class="card mlist">' +
    '<div class="mrow mhead" aria-hidden="true"><span>#</span><span>Member</span><span class="c-group">Group</span><span>Prompts done / left</span><span class="c-batches">Batches</span><span>Status</span><span class="c-last">Last active</span></div>' +
    rows.map(function (x) { return memberRow(x.m, x.rank); }).join('') + '</div>';
}
function memberRow(m, rank) {
  var p = m._p, c = p.c;
  return '<div class="mrow ' + objClass(m.objective) + '" role="button" tabindex="0" data-member="' + esc(m.id) + '" aria-label="Rank ' + rank + ', ' + esc(m.name) + ', ' +
      fmtN(p.done) + ' of ' + fmtN(p.total) + ' prompts done, ' + fmtN(p.left) + ' left, ' + MEMBER_STATE[p.state][1] + '. Open details">' +
    '<span class="rank num">' + rank + '</span>' +
    '<span class="m-head">' + avatar(m, 32) + '<span class="m-id"><span class="m-name" title="' + esc(m.name) + '">' + esc(m.name) + '</span><span class="m-gh mono">' + esc(m.run_user || '—') + '</span></span></span>' +
    '<span class="c-group">' + objChip(m.objective) + '</span>' +
    '<span class="m-prog"><span class="bar" style="--bc:var(--done)"><i style="width:' + p.pct.toFixed(2) + '%"></i></span>' +
      '<span class="row num"><span><b>' + fmtN(p.done) + '</b> / ' + fmtN(p.total) + ' done</span><span>' + fmtN(p.left) + ' left</span></span></span>' +
    '<span class="c-batches num"><b>' + c.done + '</b>/' + p.batches.length + '</span>' +
    '<span>' + memberChip(p.state) + '</span>' +
    '<span class="c-last">' + relEl(p.lastActive) + '</span>' +
    '</div>';
}

function renderBoard(v) {
  var c = countBy(v.batches);
  var keys = ['all'].concat(STATUSES);
  $('statusFilters').innerHTML = keys.map(function (k) {
    var n = k === 'all' ? v.batches.length : c[k];
    var dot = k === 'all' ? '' : '<span class="dot s-' + k + '"></span>';
    return '<button type="button" class="fchip" data-status="' + k + '" aria-pressed="' + (S.status === k) + '">' + dot + (k === 'all' ? 'All' : STATUS_LABEL[k]) + ' <span class="n">' + n + '</span></button>';
  }).join('');
  var ms = rankMembers(v.members);
  if (!ms.length) { $('board').innerHTML = '<div class="empty"><strong>No batches</strong>No members listed.</div>'; return; }
  $('board').innerHTML = ms.map(function (m) {
    var bs = m._p.batches;
    var cells = bs.length ? bs.map(function (b) {
      var dim = S.status !== 'all' && b._st !== S.status;
      return '<button type="button" class="cell s-' + b._st + (dim ? ' dim' : '') + '" data-batch="' + esc(b.batch_id) + '" aria-label="' +
        esc(b.batch_id + ', ' + STATUS_LABEL[b._st] + ', ' + fmtN(b.prompts_done) + ' of ' + fmtN(b.prompts_total) + ' prompts') + '"></button>';
    }).join('') : '<span class="muted" style="font-size:12.5px;padding:4px 0">No batches in data/workload.json for ' + esc(m.run_user || m.id) + '</span>';
    return '<div class="brow"><div class="bname">' + avatar(m, 28) + '<div class="m-id" style="min-width:0"><div class="m-name" title="' + esc(m.name) + '">' + esc(m.name) + '</div>' +
      '<div class="muted num"><b>' + m._p.c.done + '</b> / ' + bs.length + ' batches done</div></div></div><div class="cells">' + cells + '</div></div>';
  }).join('');
}

function renderFooter() {
  var w = S.data.workload;
  $('footer').innerHTML = (S.live.runId ? 'Progress from Firebase <span class="mono">persona_runs/' + esc(S.live.runId) + '</span>' : 'No live progress') +
    (w && w.generated_at ? ' · workload from <span class="mono">dataset/</span>, imported <time datetime="' + esc(w.generated_at) + '">' + esc(fmtExact(w.generated_at)) + '</time>' : '') +
    (repoUrl() ? ' · <a href="' + esc(repoUrl()) + '" target="_blank" rel="noopener">GitHub repo</a>' : '') +
    (driveUrl() ? ' · <a href="' + esc(driveUrl()) + '" target="_blank" rel="noopener">Drive</a>' : '') +
    (S.data.dataset ? ' · ' + esc(S.data.dataset) : '');
}

function renderAll() {
  if (!S.data) return;
  var v = derive();
  S.runSig = runSig(v);
  renderBanner(); renderSynced(v); renderMeta();
  renderKPIs(v); renderProgress(); renderTeam(v); renderBoard(v); renderFooter();
  $('overviewHint').textContent = S.live.state === 'live' ? 'A member counts as running if their notebook reported progress in the last ' + CONFIG.activeMinutes + ' min' : '';
  $('teamHint').textContent = S.live.state === 'live' ? 'Live' : '';
  if (S.drawer) renderDrawer(true);
}
/* Re-render only when the time-dependent states change (someone crosses the 10-minute mark). */
function runSig(v) { return v.members.map(function (m) { return m.id + ':' + m._p.state; }).join('|'); }

/* ================= Progress over time ================= */
/* Plain SVG chart of data/history.json (cumulative prompts per hour, built from the experiment repo's git log by
   scripts/import_history.py). 'total' = cumulative line, 'hour' = prompts finished in each hour. Sized to the card's
   width on every render (and on resize), so text stays at its real size. */
function niceMax(v) {
  if (v <= 0) return 1;
  var p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10)), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
function fmtK(n) { return n >= 1e6 ? +(n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? +(n / 1e3).toFixed(1) + 'k' : String(n); }
/* Series for the chart: [{t, y, from, total}]. 'hour' mode skips a trailing partial hour (the last commit rarely falls on the hour). */
function progressSeries(h, mode) {
  var pts = h.points, out = [], prev = 0, prevT = null;
  pts.forEach(function (p, i) {
    var t = Date.parse(p.t), partial = i === pts.length - 1 && t % 3600000 !== 0;
    if (mode === 'user') out.push({ t: t, y: Math.max.apply(null, [0].concat(Object.keys(p.users || {}).map(function (u) { return p.users[u]; }))), total: p.total, users: p.users || {}, delta: p.total - prev, from: prevT });
    else if (mode === 'total') out.push({ t: t, y: p.total, total: p.total, delta: p.total - prev, from: prevT });
    else if (!partial) out.push({ t: t, y: p.total - prev, total: p.total, delta: p.total - prev, from: t - 3600000 });
    prev = p.total; prevT = t;
  });
  return out;
}
/* Smooth line through [[x, y], ...] (monotone cubic, Fritsch-Carlson): no overshoot, so flat stretches stay flat
   and a cumulative line never dips. */
function smoothPath(p) {
  var n = p.length, i, d = [], m = [];
  function f(v) { return v.toFixed(1); }
  var out = 'M' + f(p[0][0]) + ' ' + f(p[0][1]);
  if (n < 3) { for (i = 1; i < n; i++) out += 'L' + f(p[i][0]) + ' ' + f(p[i][1]); return out; }
  for (i = 0; i < n - 1; i++) d[i] = (p[i + 1][1] - p[i][1]) / Math.max(1e-9, p[i + 1][0] - p[i][0]);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    var a = m[i] / d[i], b = m[i + 1] / d[i], q = a * a + b * b;
    if (q > 9) { var t = 3 / Math.sqrt(q); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  for (i = 0; i < n - 1; i++) {
    var h = (p[i + 1][0] - p[i][0]) / 3;
    out += 'C' + f(p[i][0] + h) + ' ' + f(p[i][1] + m[i] * h) + ' ' + f(p[i + 1][0] - h) + ' ' + f(p[i + 1][1] - m[i + 1] * h) + ' ' + f(p[i + 1][0]) + ' ' + f(p[i + 1][1]);
  }
  return out;
}
function renderProgress() {
  var body = $('progressBody'), modes = $('chartModes'), hint = $('progressHint');
  var h = S.data && S.data.history;
  if (!h || !h.points || h.points.length < 2) {
    modes.innerHTML = ''; hint.textContent = '';
    body.innerHTML = '<div class="empty"><strong>No history yet</strong>Run <span class="mono">python3 scripts/import_history.py</span> and push <span class="mono">data/history.json</span>.</div>';
    return;
  }
  var mode = S.chartMode === 'hour' || S.chartMode === 'total' ? S.chartMode : 'user';
  modes.innerHTML = [['user', 'Per member'], ['total', 'Total prompts'], ['hour', 'Per hour']].map(function (m) {
    return '<button type="button" class="fchip" data-chart="' + m[0] + '" aria-pressed="' + (mode === m[0]) + '">' + m[1] + '</button>';
  }).join('');
  hint.textContent = 'Not live · last updated ' + fmtExact(h.generated_at);

  var s = progressSeries(h, mode);
  S.progressPts = s;
  var W = Math.max(280, body.clientWidth || 600), H = W < 520 ? 300 : 440;
  var labels = mode === 'user' && W >= 480;
  var m = { l: 46, r: labels ? 132 : 14, t: 14, b: 28 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
  var t0 = Date.parse(h.points[0].t) - (mode === 'hour' ? 3600000 : 0), t1 = s[s.length - 1].t;
  var us = [];
  if (mode === 'user') {
    us = (h.users || []).map(function (u) {
      var mem = (S.data.members || []).filter(function (x) { return x.run_user === u; })[0];
      return { u: u, name: mem ? mem.name : u, last: (h.points[h.points.length - 1].users || {})[u] || 0 };
    }).sort(function (a, b) { return b.last - a.last || (a.name < b.name ? -1 : 1); });
    us.forEach(function (x, i) { x.c = 'var(--s' + (i % 9) + ')'; });
  }
  S.progressUsers = us;
  var ymax = niceMax(Math.max.apply(null, s.map(function (p) { return p.y; })) * 1.05);
  function X(t) { return m.l + (t - t0) / Math.max(1, t1 - t0) * iw; }
  function Y(v) { return m.t + ih - v / ymax * ih; }
  var g = '';
  // y grid + labels
  for (var i = 0; i <= 4; i++) {
    var v = ymax * i / 4, y = Y(v);
    g += '<line class="ch-grid" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y + '" y2="' + y + '"/><text class="ch-tx" x="' + (m.l - 8) + '" y="' + (y + 4) + '" text-anchor="end">' + fmtK(v) + '</text>';
  }
  // x ticks: local-time multiples of a step that leaves ~80px per label
  var steps = [1, 2, 3, 6, 12, 24, 48, 96].map(function (x) { return x * 3600000; }), step = steps[steps.length - 1];
  for (var k = 0; k < steps.length; k++) if ((t1 - t0) / steps[k] <= iw / 80) { step = steps[k]; break; }
  var d = new Date(t0); d.setMinutes(0, 0, 0);
  if (step >= 86400000) d.setHours(0); else d.setHours(Math.floor(d.getHours() / (step / 3600000)) * (step / 3600000));
  var lastTx = -1e9;
  while (d.getTime() <= t1) {
    var tt = d.getTime();
    var edge = X(tt) > W - 34;
    if (tt >= t0 && !(edge && X(tt) - lastTx < 90)) {
      lastTx = X(tt);
      var lab = d.getHours() === 0 || step >= 86400000
        ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
        : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      g += '<line class="ch-tick" x1="' + X(tt) + '" x2="' + X(tt) + '" y1="' + (m.t + ih) + '" y2="' + (m.t + ih + 4) + '"/><text class="ch-tx" x="' + X(tt) + '" y="' + (H - 8) + '" text-anchor="' + (edge ? 'end' : 'middle') + '">' + esc(lab) + '</text>';
    }
    if (step >= 86400000) d.setDate(d.getDate() + step / 86400000); else d.setTime(tt + step);
  }
  // marks
  var marks = '', hits = '';
  if (mode === 'total') {
    var path = smoothPath(s.map(function (p) { return [X(p.t), Y(p.y)]; }));
    marks = '<path class="ch-area" d="' + path + 'L' + X(t1).toFixed(1) + ' ' + (m.t + ih) + 'L' + X(s[0].t).toFixed(1) + ' ' + (m.t + ih) + 'Z"/><path class="ch-line" d="' + path + '"/>';
  }
  if (mode === 'user') {
    marks = us.map(function (x) {
      return '<path class="ch-line ch-ul" style="stroke:' + x.c + '" d="' + smoothPath(s.map(function (p) { return [X(p.t), Y(p.users[x.u] || 0)]; })) + '"/>';
    }).join('');
    if (labels) {
      var ly = us.map(function (x) { return { x: x, y: Y(x.last) }; });  // already ordered top to bottom
      for (var j = 1; j < ly.length; j++) if (ly[j].y - ly[j - 1].y < 12) ly[j].y = ly[j - 1].y + 12;
      marks += ly.map(function (l) {
        var nm = l.x.name.length > 18 ? l.x.name.slice(0, 17) + '…' : l.x.name;
        return '<text class="ch-ln" x="' + (W - m.r + 8) + '" y="' + (l.y + 4).toFixed(1) + '" style="fill:' + l.x.c + '">' + esc(nm) + '</text>';
      }).join('');
    }
  }
  var bw = Math.max(2, Math.min(24, iw / s.length - 2));
  s.forEach(function (p, i) {
    var cx = X(p.t), cy = Y(p.y);
    if (mode === 'hour') marks += '<rect class="ch-bar" x="' + (cx - bw / 2).toFixed(1) + '" y="' + cy.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0, m.t + ih - cy).toFixed(1) + '" rx="2"/>';
    var colW = Math.max(6, iw / s.length);
    hits += '<rect class="ch-hit" data-pt="' + i + '" tabindex="0" x="' + (cx - colW / 2).toFixed(1) + '" y="' + m.t + '" width="' + colW.toFixed(1) + '" height="' + ih + '" aria-label="' + esc(pointLabel(p, mode)) + '"/>' +
      (mode === 'user' ? '' : '<circle class="ch-dot' + (mode === 'total' && i === s.length - 1 ? ' on' : '') + '" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4"/>');
  });
  body.innerHTML = '<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' +
    (mode === 'hour' ? 'Prompts finished per hour' : mode === 'user' ? 'Cumulative prompts finished over time, one line per member' : 'Cumulative prompts finished over time') + '">' + g + marks + hits + '</svg>' +
    (mode === 'user' ? '<div class="ch-legend">' + us.map(function (x) {
      return '<span><i style="background:' + x.c + '"></i>' + esc(x.name) + ' <b class="num">' + fmtN(x.last) + '</b></span>';
    }).join('') + '</div>' : '');
}
function pointLabel(p, mode) {
  var at = new Date(p.t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  if (mode === 'user') return at + ': ' + (S.progressUsers || []).map(function (x) { return x.name + ' ' + fmtN(p.users[x.u] || 0); }).join(', ');
  if (mode === 'hour') return at + ': ' + fmtN(p.y) + ' prompts in the hour before, ' + fmtN(p.total) + ' in total';
  return at + ': ' + fmtN(p.total) + ' prompts in total, ' + (p.delta >= 0 ? '+' : '') + fmtN(p.delta) + ' since the previous point';
}
