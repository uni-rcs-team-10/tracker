/* RCS Tracker — data loading, theme, section nav, event wiring and startup. Plain script (no modules) so it also works on GitHub Pages without a build; files share the global scope and are loaded in order by index.html. */
'use strict';

/* ================= Relative-time tick ================= */
function tickRel() {
  document.querySelectorAll('[data-rel]').forEach(function (el) {
    el.textContent = (el.getAttribute('data-prefix') || '') + rel(el.getAttribute('data-rel'));
  });
  // "Running now" depends on the clock: re-render once someone crosses the CONFIG.activeMinutes mark.
  if (S.data && runSig(derive()) !== S.runSig) renderAll();
}

/* ================= Loading ================= */
function load(manual) {
  if (S.loading) return;
  S.loading = true;
  $('refreshBtn').classList.add('spinning');
  function getJSON(url) {
    try {
      return fetch(url + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    } catch (e) { return Promise.reject(e); }
  }
  function list(j, key) { return Array.isArray(j) ? j : (j && Array.isArray(j[key]) ? j[key] : null); }
  var F = CONFIG.files, failed = [];
  function opt(url, name) { return getJSON(url).catch(function () { failed.push(name); return null; }); }
  var p = Promise.all([opt(F.config, 'config.json'), opt(F.members, 'members.json'), opt(F.workload, 'workload.json'), opt(F.history, 'history.json')])
  .then(function (r) {
    var cfg = r[0] || {}, members = list(r[1], 'members');
    if (!members) throw new Error('members.json missing or invalid');
    S.loadErrors = failed;
    // A failed optional file keeps its last good copy.
    var prev = S.data || {};
    if (!r[0] && S.data) cfg = prev;
    S.data = normalize({
      subtitle: cfg.subtitle || '', repo: cfg.repo || '', drive_url: cfg.drive_url || '', dataset: cfg.dataset || '',
      firebase: cfg.firebase || null, members: members, workload: r[2] || prev.workload || null, history: r[3] || prev.history || null
    });
    startLive(S.data.firebase, manual);
  });
  p.catch(function () {
    S.loadErrors = failed.length ? failed : ['members.json'];
    if (S.data && manual) toast('Refresh failed — showing last data');
  }).then(function () {
    if (!S.data) { renderLoadError(); return; }
    renderAll();
    if (manual) toast('Data refreshed');
  }).catch(function () { /* render errors are not expected; keep console clean */ })
    .then(function () {
      S.loading = false;
      setTimeout(function () { $('refreshBtn').classList.remove('spinning'); }, 300);
    });
}

/* ================= Theme ================= */
function currentTheme() {
  var t = document.documentElement.getAttribute('data-theme');
  if (t) return t;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function toggleTheme() {
  var next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('rcs-theme', next); } catch (e) {}
  $('themeBtn').setAttribute('aria-label', next === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
}

/* ================= Section nav ================= */
function setupNav() {
  var links = document.querySelectorAll('#secnav a');
  links.forEach(function (a) {
    a.addEventListener('click', function (e) {
      var sec = $(a.getAttribute('data-sec'));
      if (!sec) return;
      e.preventDefault();
      sec.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
      try { history.replaceState(null, '', '#' + sec.id); } catch (err) {}
      setActive(sec.id);
    });
  });
  function setActive(id) {
    links.forEach(function (a) {
      var on = a.getAttribute('data-sec') === id;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
    var act = document.querySelector('#secnav a.active');
    if (act && act.scrollIntoView && window.innerWidth < 768) {
      var nav = $('secnav');
      nav.scrollLeft = act.offsetLeft - 16;
    }
  }
  if (!('IntersectionObserver' in window)) { setActive('overview'); return; }
  var visible = {};
  var ids = ['overview', 'progress', 'team', 'batches'];
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) { visible[en.target.id] = en.isIntersecting; });
    var atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    if (atBottom) { setActive('batches'); return; }
    for (var i = 0; i < ids.length; i++) if (visible[ids[i]]) { setActive(ids[i]); return; }
  }, { rootMargin: '-120px 0px -55% 0px', threshold: 0 });
  ids.forEach(function (id) { io.observe($(id)); });
  window.addEventListener('scroll', function () {
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) setActive('batches');
  }, { passive: true });
  setActive('overview');
}

/* ================= Events ================= */
function bind() {
  $('themeBtn').setAttribute('aria-label', currentTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  $('themeBtn').addEventListener('click', toggleTheme);
  $('refreshBtn').addEventListener('click', function () { load(true); });
  $('search').addEventListener('input', function (e) { S.search = e.target.value; if (S.data) renderTeam(derive()); });
  $('overlay').addEventListener('click', closeDrawer);

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target : e.target.parentElement;
    if (!t) return;
    var el;
    if ((el = t.closest('[data-chart]'))) { S.chartMode = el.getAttribute('data-chart'); renderProgress(); return; }
    if ((el = t.closest('[data-status]'))) { S.status = el.getAttribute('data-status'); renderBoard(derive()); return; }
    if ((el = t.closest('[data-close]'))) { closeDrawer(); return; }
    if ((el = t.closest('[data-batch]')) && !t.closest('#drawer')) {
      var bb = S.batchById[el.getAttribute('data-batch')];
      if (bb) openDrawer(bb.member_id, bb.batch_id);
      return;
    }
    if ((el = t.closest('[data-member]'))) { openDrawer(el.getAttribute('data-member')); }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S.drawer) { e.preventDefault(); closeDrawer(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-member][role="button"]')) {
      e.preventDefault(); openDrawer(e.target.getAttribute('data-member'));
    }
  });

  // Focus trap inside the drawer
  $('drawer').addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') return;
    var f = Array.prototype.filter.call(
      this.querySelectorAll('a[href], button:not([disabled]), input, select, [tabindex]:not([tabindex="-1"])'),
      function (n) { return n.offsetParent !== null; });
    if (!f.length) { e.preventDefault(); return; }
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === this)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  // Heatmap tooltips (hover + keyboard focus)
  var board = $('board');
  board.addEventListener('mouseover', function (e) { var c = e.target.closest && e.target.closest('.cell'); if (c) showTip(c); });
  board.addEventListener('mouseout', function (e) { var c = e.target.closest && e.target.closest('.cell'); if (c) hideTip(); });
  board.addEventListener('focusin', function (e) { if (e.target.classList.contains('cell')) showTip(e.target); });
  board.addEventListener('focusout', hideTip);
  board.addEventListener('scroll', hideTip, { passive: true });
  window.addEventListener('scroll', hideTip, { passive: true });

  // Progress chart: hover/focus tooltip, redraw on resize
  var pc = $('progressBody');
  pc.addEventListener('mouseover', function (e) { var c = e.target.closest && e.target.closest('[data-pt]'); if (c) showPointTip(c, e); });
  pc.addEventListener('mousemove', function (e) { var c = e.target.closest && e.target.closest('[data-pt]'); if (c && !$('tip').hidden) placePointTip(c, e); });
  pc.addEventListener('mouseout', function (e) { var c = e.target.closest && e.target.closest('[data-pt]'); if (c) hideTip(); });
  pc.addEventListener('focusin', function (e) { if (e.target.hasAttribute && e.target.hasAttribute('data-pt')) showPointTip(e.target); });
  pc.addEventListener('focusout', hideTip);
  var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (S.data) renderProgress(); }, 150); });
}

/* ================= Init ================= */
bind();
setupNav();
load(false);
setInterval(function () { if (!document.hidden) load(false); }, CONFIG.refreshMs);
setInterval(tickRel, CONFIG.relTickMs);
document.addEventListener('visibilitychange', function () { if (!document.hidden) tickRel(); });
