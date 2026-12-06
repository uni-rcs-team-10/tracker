/* RCS Tracker — member drawer, heatmap tooltip and toast. Plain script (no modules) so it also works on GitHub Pages without a build; files share the global scope and are loaded in order by index.html. */
'use strict';

/* ================= Drawer ================= */
function openDrawer(memberId, batchId) {
  var m = S.memberById[memberId];
  if (!m) return;
  var wasOpen = !!S.drawer;
  S.drawer = { memberId: memberId, batchId: batchId || null, returnFocus: wasOpen ? S.drawer.returnFocus : document.activeElement };
  renderDrawer(false);
  var d = $('drawer');
  d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
  $('overlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  hideTip();
  setTimeout(function () {
    var close = d.querySelector('[data-close]');
    (close || d).focus();
    var hl = d.querySelector('tr.hl');
    if (hl) hl.scrollIntoView({ block: 'center', behavior: REDUCED ? 'auto' : 'smooth' });
  }, 30);
}
function closeDrawer() {
  if (!S.drawer) return;
  var rf = S.drawer.returnFocus;
  S.drawer = null;
  var d = $('drawer');
  d.classList.remove('open'); d.setAttribute('aria-hidden', 'true');
  $('overlay').classList.remove('open');
  document.body.style.overflow = '';
  if (rf && document.body.contains(rf) && rf.focus) rf.focus();
}
function renderDrawer(keepScroll) {
  var d = $('drawer'), top = d.scrollTop;
  var m = S.memberById[S.drawer.memberId];
  if (!m || !m._p) { closeDrawer(); return; }
  var p = m._p, doc = p.doc || {}, ob = m.onboarding;
  var focus = S.drawer.batchId ? S.batchById[S.drawer.batchId] : null;
  var ghState = { accepted: 'Accepted', pending: 'Invite pending', not_sent: 'Invite not sent' }[ob.github_invite] || 'Unknown';
  var sha = doc.last_commit_sha, cu = commitUrl(sha, doc.github_repo);

  var focusBlock = '';
  if (focus && focus.member_id === m.id) {
    focusBlock = '<div class="d-sec"><h4>Batch ' + esc(focus.batch_id) + '</h4><dl class="d-list">' +
      '<dt>Status</dt><dd>' + statusChip(focus._st) + '</dd>' +
      '<dt>Model</dt><dd><span class="mono">' + esc(focus.model) + '</span> <span class="muted">' + esc(modelName(focus.model)) + '</span></dd>' +
      '<dt>Persona</dt><dd class="mono">' + esc(focus.persona) + '</dd>' +
      '<dt>Prompts</dt><dd class="num">' + fmtN(focus.prompts_done) + ' / ' + fmtN(focus.prompts_total) + '</dd>' +
      '</dl></div>';
  }

  $('drawerBody').innerHTML =
    '<div class="d-head ' + objClass(m.objective) + '">' + avatar(m, 48) +
      '<div class="m-id" style="flex:1;min-width:0"><h3 id="drawerTitle">' + esc(m.name) + '</h3>' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="mono muted">' + esc(m.run_user || '—') + '</span>' + objChip(m.objective) + memberChip(p.state) + '</div></div>' +
      '<button type="button" class="icon-btn" data-close aria-label="Close details">' + ICON.close + '</button></div>' +
    '<div class="d-sec"><div class="d-stats">' +
      '<div class="d-stat"><b>' + fmtN(p.done) + '</b><span>of ' + fmtN(p.total) + ' prompts done</span></div>' +
      '<div class="d-stat"><b>' + fmtN(p.left) + '</b><span>prompts left</span></div>' +
      '<div class="d-stat"><b>' + p.c.done + '/' + p.batches.length + '</b><span>batches done</span></div>' +
    '</div><div class="bar" style="margin-top:12px;--bc:var(--done)"><i style="width:' + p.pct.toFixed(2) + '%"></i></div></div>' +
    focusBlock +
    '<div class="d-sec"><h4>Live run</h4>' + (p.doc ? '<dl class="d-list">' +
      '<dt>Status</dt><dd>' + memberChip(p.state) + (doc.status ? ' <span class="muted mono">' + esc(doc.status) + '</span>' : '') + '</dd>' +
      '<dt>Last active</dt><dd>' + relEl(p.lastActive) + '</dd>' +
      '<dt>Session started</dt><dd>' + (doc.session_started_at ? esc(fmtExact(doc.session_started_at)) : '—') + '</dd>' +
      '<dt>Current batch</dt><dd class="mono">' + (p.current ? esc(p.current.batch_id) : '—') + '</dd>' +
      '<dt>This session</dt><dd class="num">' + (doc.selected_prompts != null ? fmtN(doc.done_in_selection) + ' / ' + fmtN(doc.selected_prompts) + ' selected prompts' : '—') + '</dd>' +
      '<dt>Last commit</dt><dd>' + (cu ? '<a class="mono" href="' + esc(cu) + '" target="_blank" rel="noopener">' + esc(String(sha).slice(0, 7)) + ' ↗</a> ' : '—') +
        (doc.last_commit_at ? '<span class="muted">' + relEl(doc.last_commit_at) + '</span>' : '') + '</dd>' +
      (doc.output_path ? '<dt>Output</dt><dd class="mono" style="white-space:normal;word-break:break-all">' + esc(doc.output_path) + '</dd>' : '') +
      '</dl>' : '<div class="muted">No run in <span class="mono">persona_runs/' + esc(S.live.runId || '…') + '</span> yet.</div>') + '</div>' +
    '<div class="d-sec"><h4>Batches</h4>' +
      (p.batches.length ? '<div class="tbl-wrap"><table><thead><tr><th>Batch</th><th>Model</th><th>Status</th><th>Prompts</th></tr></thead><tbody>' +
        p.batches.map(function (b) {
          return '<tr' + (focus && focus.batch_id === b.batch_id ? ' class="hl"' : '') + '><td class="mono">' + esc(b.batch_id) + '</td>' +
            '<td class="mono" title="' + esc(modelName(b.model)) + '">' + esc(b.model) + '</td><td>' + statusChip(b._st) + '</td>' +
            '<td class="num">' + fmtN(b.prompts_done) + ' / ' + fmtN(b.prompts_total) + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<div class="muted">No batches for this member in data/workload.json.</div>') +
    '</div>' +
    '<div class="d-sec"><h4>Onboarding</h4><dl class="d-list">' +
      '<dt>GitHub</dt><dd>' + ghBadge(ob.github_invite) + ' <span class="muted">' + ghState + '</span></dd>' +
      '<dt>Kaggle</dt><dd>' + boolBadge('Kaggle', ob.kaggle_linked) + ' <span class="muted">' + (ob.kaggle_linked ? 'Linked' : 'Not linked') + '</span></dd>' +
      '<dt>Drive</dt><dd>' + boolBadge('Drive', ob.drive_access) + ' <span class="muted">' + (ob.drive_access ? 'Has access' : 'No access yet') + '</span></dd>' +
    '</dl></div>';
  if (keepScroll) d.scrollTop = top;
}

/* ================= Tooltip ================= */
function showTip(el) {
  var b = S.batchById[el.getAttribute('data-batch')];
  if (!b) return;
  var tip = $('tip');
  tip.innerHTML = '<div class="mono">' + esc(b.batch_id) + ' · ' + STATUS_LABEL[b._st] + '</div>' +
    '<div>' + esc(modelName(b.model)) + '</div><div>Prompts ' + fmtN(b.prompts_done) + ' / ' + fmtN(b.prompts_total) + '</div>';
  tip.hidden = false;
  var r = el.getBoundingClientRect(), tr = tip.getBoundingClientRect();
  var x = Math.max(8, Math.min(window.innerWidth - tr.width - 8, r.left + r.width / 2 - tr.width / 2));
  var y = r.top - tr.height - 8;
  if (y < 116) y = r.bottom + 8;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
/* Progress chart tooltip: one point of S.progressPts. */
function showPointTip(el, ev) {
  var p = (S.progressPts || [])[+el.getAttribute('data-pt')];
  if (!p) return;
  var hour = S.chartMode === 'hour', tip = $('tip');
  var f = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
  var when = hour ? new Date(p.from).toLocaleString(undefined, f) + ' – ' + new Date(p.t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : new Date(p.t).toLocaleString(undefined, f);
  if (S.chartMode === 'user') {
    tip.innerHTML = '<div class="mono">' + esc(when) + '</div>' + (S.progressUsers || []).map(function (x, i) { return { x: x, i: i, v: p.users[x.u] || 0 }; })
      .sort(function (a, b) { return b.v - a.v || a.i - b.i; })   // leader at this moment first (ties keep the final order)
      .map(function (r, rank) { var x = r.x;
      return '<div class="tip-row"><b class="tip-rank num">' + (rank + 1) + '</b><i style="background:' + x.c + '"></i><span>' + esc(x.name) + '</span><b class="num">' + fmtN(p.users[x.u] || 0) + '</b></div>';
    }).join('') + '<div class="tip-row tip-sum"><span>Total</span><b class="num">' + fmtN(p.total) + '</b></div>';
  } else tip.innerHTML = '<div class="mono">' + esc(when) + '</div>' +
    (hour ? '<div>' + fmtN(p.y) + ' prompts in this hour</div><div>' + fmtN(p.total) + ' in total</div>'
      : '<div>' + fmtN(p.total) + ' prompts in total</div><div>+' + fmtN(p.delta) + (p.from ? ' since ' + esc(new Date(p.from).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })) : '') + '</div>');
  tip.hidden = false;
  placePointTip(el, ev);
}
/* To the right of the pointer (flips to the left near the screen edge); for keyboard focus, beside the column. */
function placePointTip(el, ev) {
  var tip = $('tip'), tr = tip.getBoundingClientRect(), r = el.getBoundingClientRect();
  var px = ev && ev.clientX != null ? ev.clientX : r.right, py = ev && ev.clientY != null ? ev.clientY : r.top + 40, gap = 16;
  var x = px + gap;
  if (x + tr.width > window.innerWidth - 8) x = Math.max(8, px - gap - tr.width);
  var y = Math.max(8, Math.min(window.innerHeight - tr.height - 8, py - tr.height / 2));
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
function hideTip() { $('tip').hidden = true; }

/* ================= Toast ================= */
var toastTimer;
function toast(msg) {
  var t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1800);
}
