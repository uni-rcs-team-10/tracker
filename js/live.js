/* RCS Tracker — progress from Firestore. Plain script (no modules) so it also works on GitHub Pages without a build; files share the global scope and are loaded in order by index.html.
   Reads (read-only, Firebase web SDK) persona_runs/{run_id}/users: one small document per member that the
   Kaggle notebook updates with every GitHub commit (status, committed_rows, done_in_selection, updated_at, ...).
   Not real time: no onSnapshot listener. The collection is fetched once on page load, then at most every
   CONFIG.liveRefreshMs while the tab is visible, and on the refresh button (at most every CONFIG.liveMinGapMs).
   Each fetch costs one read per member document, and the per-prompt documents are never read, so the page
   stays inside the free Spark daily read quota. firestore.rules allows public reads of persona_runs/** only. */
'use strict';

var LIVE = { db: null, timer: null, busy: false, lastAt: 0 };

function liveIso(v) { return v && typeof v.toDate === 'function' ? v.toDate().toISOString() : v; }
function liveClean(o) {
  var out = {};
  Object.keys(o || {}).forEach(function (k) { out[k] = liveIso(o[k]); });
  return out;
}
function liveRender() {          // batch bursts of updates into one render
  if (LIVE.timer) return;
  LIVE.timer = setTimeout(function () { LIVE.timer = null; if (S.data) renderAll(); }, 150);
}

/* Called after every config.json load (every CONFIG.refreshMs while visible). Fetches the run docs when the
   run id changed, or when the last fetch is older than liveRefreshMs (liveMinGapMs for a manual refresh). */
function startLive(fb, manual) {
  var runId = fb && fb.run_id;
  if (!fb || !fb.apiKey || !fb.projectId || !runId) {
    S.live.state = 'unconfigured'; S.live.runId = ''; S.live.users = {};
    return;
  }
  if (!LIVE.db) {
    if (!window.firebase || !firebase.firestore) { S.live.state = 'error'; S.live.error = 'Firebase SDK did not load'; return; }
    try {
      firebase.initializeApp({ apiKey: fb.apiKey, authDomain: fb.authDomain, projectId: fb.projectId, appId: fb.appId });
      LIVE.db = firebase.firestore();
    } catch (e) { S.live.state = 'error'; S.live.error = 'Firebase init failed'; return; }
  }
  var changed = S.live.runId !== runId, now = Date.now();
  if (!changed && (LIVE.busy || now - LIVE.lastAt < (manual ? CONFIG.liveMinGapMs : CONFIG.liveRefreshMs))) return;
  if (changed) { S.live.users = {}; S.live.state = 'connecting'; }   // an error retry keeps the last data
  S.live.runId = runId; LIVE.busy = true; LIVE.lastAt = now;
  try {
    LIVE.db.collection(CONFIG.liveRoot).doc(runId).collection('users').get().then(function (snap) {
      if (S.live.runId !== runId) return;
      var users = {};
      snap.forEach(function (d) { users[d.id] = liveClean(d.data()); });
      S.live.users = users; S.live.state = 'live'; S.live.error = ''; S.live.changedAt = Date.now();
    }, function (err) {
      if (S.live.runId !== runId) return;
      S.live.state = 'error'; S.live.error = (err && err.code) || 'error';
    }).then(function () {
      if (S.live.runId === runId) LIVE.busy = false;
      liveRender();
    });
  } catch (e) { LIVE.busy = false; S.live.state = 'error'; S.live.error = 'fetch failed'; }
}
