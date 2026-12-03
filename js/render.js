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
        : 'Nobody active in the last ' + CONFIG.activeMinutes + ' min') + '</div></div>';

  if (S.first && S.live.state === 'live') {
    if (!REDUCED) $('kpis').querySelectorAll('[data-to]').forEach(countUp);
    S.first = false;
  }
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
  renderKPIs(v); renderTeam(v); renderBoard(v); renderFooter();
  $('overviewHint').textContent = S.live.state === 'live' ? 'A member counts as running if their notebook reported progress in the last ' + CONFIG.activeMinutes + ' min' : '';
  if (S.drawer) renderDrawer(true);
}
/* Re-render only when the time-dependent states change (someone crosses the 10-minute mark). */
function runSig(v) { return v.members.map(function (m) { return m.id + ':' + m._p.state; }).join('|'); }
