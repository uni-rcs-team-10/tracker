/* RCS Tracker — live progress from Firestore. Plain script (no modules) so it also works on GitHub Pages without a build; files share the global scope and are loaded in order by index.html.
   Listens (read-only, Firebase web SDK) to persona_runs/{run_id}/users: one small document per member that the
   Kaggle notebook updates with every GitHub commit (status, committed_rows, done_in_selection, updated_at, ...).
   Only these few documents are read, never the per-prompt documents, so the page stays far inside the free
   Spark read quota. firestore.rules allows public reads of persona_runs/** and nothing else. */
'use strict';

var LIVE = { db: null, unsub: null, timer: null };

function liveIso(v) { return v && typeof v.toDate === 'function' ? v.toDate().toISOString() : v; }
function liveClean(o) {
  var out = {};
  Object.keys(o || {}).forEach(function (k) { out[k] = liveIso(o[k]); });
  return out;
}
function liveRender() {          // batch bursts of snapshot events into one render
  if (LIVE.timer) return;
  LIVE.timer = setTimeout(function () { LIVE.timer = null; if (S.data) renderAll(); }, 150);
}

/* Called after every config.json load; (re)attaches the listener when the run id changes. */
function startLive(fb) {
  var runId = fb && fb.run_id;
  if (!fb || !fb.apiKey || !fb.projectId || !runId) {
    if (LIVE.unsub) { LIVE.unsub(); LIVE.unsub = null; }
    S.live.state = 'unconfigured'; S.live.runId = ''; S.live.users = {};
    return;
  }
  if (LIVE.unsub && S.live.runId === runId) return;
  if (!LIVE.db) {
    if (!window.firebase || !firebase.firestore) { S.live.state = 'error'; S.live.error = 'Firebase SDK did not load'; return; }
    try {
      firebase.initializeApp({ apiKey: fb.apiKey, authDomain: fb.authDomain, projectId: fb.projectId, appId: fb.appId });
      LIVE.db = firebase.firestore();
    } catch (e) { S.live.state = 'error'; S.live.error = 'Firebase init failed'; return; }
  }
  if (LIVE.unsub) { LIVE.unsub(); LIVE.unsub = null; }
  if (S.live.runId !== runId) { S.live.users = {}; S.live.state = 'connecting'; }   // a retry keeps the last data
  S.live.runId = runId; S.live.error = '';
  try {
    LIVE.unsub = LIVE.db.collection(CONFIG.liveRoot).doc(runId).collection('users').onSnapshot(function (snap) {
      if (S.live.runId !== runId) return;
      var users = {};
      snap.forEach(function (d) { users[d.id] = liveClean(d.data()); });
      S.live.users = users; S.live.state = 'live'; S.live.error = ''; S.live.changedAt = Date.now();
      liveRender();
    }, function (err) {
      if (S.live.runId !== runId) return;
      LIVE.unsub = null;
      S.live.state = 'error'; S.live.error = (err && err.code) || 'error';
      liveRender();
    });
  } catch (e) { S.live.state = 'error'; S.live.error = 'listener failed'; }
}
