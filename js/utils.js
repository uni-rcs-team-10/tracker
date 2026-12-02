/* RCS Tracker — formatting helpers, data normalisation and the live-progress model. Plain script (no modules) so it also works on GitHub Pages without a build; files share the global scope and are loaded in order by index.html. */
'use strict';

/* ================= Helpers ================= */
function $(id) { return document.getElementById(id); }
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function ts(v) { var t = v ? new Date(v).getTime() : NaN; return isNaN(t) ? null : t; }
function pct(a, b) { return b > 0 ? (a / b) * 100 : 0; }
function fmtExact(v) {
  var t = ts(v); if (t == null) return '';
  return new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function rel(v) {
  var t = ts(v); if (t == null) return '—';
  var s = Math.round((Date.now() - t) / 1000);
  if (s < 0) s = 0;
  if (s < 45) return 'just now';
  var m = Math.round(s / 60); if (m < 60) return m + ' min ago';
  var h = Math.round(m / 60); if (h < 24) return h + ' h ago';
  var d = Math.round(h / 24); if (d < 30) return d + ' d ago';
  return fmtExact(v);
}
function relEl(v, prefix, cls) {
  if (!ts(v)) return '<span class="' + (cls || '') + '">' + esc(prefix || '') + '—</span>';
  return '<time class="' + (cls || '') + '" datetime="' + esc(v) + '" data-rel="' + esc(v) + '" data-prefix="' + esc(prefix || '') + '" title="' + esc(fmtExact(v)) + '">' + esc((prefix || '') + rel(v)) + '</time>';
}
function initials(name) {
  var p = String(name || '?').trim().split(/\s+/);
  return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
function objClass(o) { return 'o-' + (OBJECTIVES[o] ? o : 'none'); }
function avatar(m, size) {
  var s = size || 32;
  var name = m ? m.name : '?';
  var img = m && m.avatar_url ? '<img src="' + esc(m.avatar_url) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
  return '<span class="av ' + objClass(m && m.objective) + '" style="--s:' + s + 'px" title="' + esc(name) + '" aria-hidden="true">' + esc(initials(name)) + img + '</span>';
}
function stack(members, max) {
  max = max || 5;
  var h = members.slice(0, max).map(function (m) { return avatar(m, 26); }).join('');
  if (members.length > max) h += '<span class="av" style="--s:26px">+' + (members.length - max) + '</span>';
  return '<span class="stack">' + h + '</span>';
}
function objChip(o) { return '<span class="chip ' + objClass(o) + '">' + esc(o || '—') + '</span>'; }
function repoUrl() { return S.data && S.data.repo ? 'https://github.com/' + S.data.repo : null; }
function driveUrl() { return (S.data && S.data.drive_url) || null; }
function commitUrl(sha, repo) { repo = repo || (S.data && S.data.repo); return sha && repo ? 'https://github.com/' + repo + '/commit/' + encodeURIComponent(sha) : null; }
function fmtN(n) { return (+n || 0).toLocaleString(); }

function statusChip(st) {
  return '<span class="chip s-' + st + '"><span class="dot' + (st === 'running' ? ' pulse' : '') + '"></span>' + STATUS_LABEL[st] + '</span>';
}
/* Member state: running (active in the last CONFIG.activeMinutes), idle, failed (last session errored),
   finished (whole share done) or new (no run document yet). */
var MEMBER_STATE = {
  running: ['running', 'Running'], idle: ['pending', 'Idle'], failed: ['failed', 'Error'],
  finished: ['done', 'Finished'], new: ['pending', 'Not started']
};
function memberChip(state) {
  var s = MEMBER_STATE[state] || MEMBER_STATE.idle;
  return '<span class="chip s-' + s[0] + '"><span class="dot' + (state === 'running' ? ' pulse' : '') + '"></span>' + s[1] + '</span>';
}

/* ================= Data ================= */
function normalize(d) {
  d.members = Array.isArray(d.members) ? d.members : [];
  S.memberById = {};
  d.members.forEach(function (m) {
    m.onboarding = m.onboarding || {};
    m.objective = normObjective(m);
    S.memberById[m.id] = m;
  });
  d.workloadByUser = {};
  ((d.workload && d.workload.users) || []).forEach(function (u) { d.workloadByUser[u.user] = u; });
  return d;
}

/* Finished prompts of one run document. committed_rows counts every finished prompt of this run_id
   (updated with each GitHub commit); done_in_selection only the current session's selection. */
function liveDone(doc) { return Math.max(+doc.committed_rows || 0, +doc.done_in_selection || 0); }
function isActive(doc, now) {
  var u = ts(doc && doc.updated_at);
  return u != null && (now || Date.now()) - u <= CONFIG.activeMinutes * 60000;
}

/* Joins members + workload + live Firestore docs into everything the page shows. Batches are filled in run
   order (the notebook runs a share model -> persona), so the first unfinished batch is the current one. */
function derive() {
  var d = S.data, now = Date.now(), all = [], members = [];
  S.batchById = {};
  d.members.forEach(function (m) {
    var w = d.workloadByUser[m.run_user] || null, doc = S.live.users[m.run_user] || null;
    var total = w ? w.prompts : (doc ? +doc.share_prompts || 0 : 0);
    var done = doc ? Math.min(total || Infinity, liveDone(doc)) : 0;
    var running = !!doc && isActive(doc, now) && (!doc.status || doc.status === 'running');
    var state = !doc ? 'new' : running ? 'running' : (total && done >= total) ? 'finished' : doc.status === 'error' ? 'failed' : 'idle';
    var rem = done, current = null;
    var bs = (w ? w.batches : []).map(function (b) {
      var bd = Math.min(b.prompts, rem), st;
      rem -= bd;
      if (bd >= b.prompts) st = 'done';
      else if (!current) st = running ? 'running' : state === 'failed' ? 'failed' : bd > 0 ? 'stale' : 'pending';
      else st = 'pending';
      var x = { batch_id: b.id, member_id: m.id, model: b.model, persona: b.persona, prompts_total: b.prompts, prompts_done: bd, _st: st };
      if (st !== 'done' && !current) current = x;
      S.batchById[x.batch_id] = x;
      all.push(x);
      return x;
    });
    var c = countBy(bs);
    m._p = {
      doc: doc, total: total, done: done, left: Math.max(0, total - done), pct: pct(done, total),
      batches: bs, c: c, state: state, running: running, current: current,
      lastActive: doc ? doc.updated_at || null : null
    };
    members.push(m);
  });
  return { members: members, batches: all, running: members.filter(function (m) { return m._p.running; }) };
}
function countBy(batches) {
  var c = { done: 0, running: 0, failed: 0, stale: 0, pending: 0 };
  batches.forEach(function (b) { c[b._st]++; });
  return c;
}
function modelName(slot) {
  var ms = (S.data && S.data.workload && S.data.workload.models) || [];
  for (var i = 0; i < ms.length; i++) if (ms[i].slot === slot) return ms[i].hf_id;
  return slot;
}
