/* RCS Tracker — paths, timing and app state. Plain script (no modules) so it also works on GitHub Pages without a build; files share the global scope and are loaded in order by index.html. */
'use strict';

/* ================= Config ================= */
/* All content lives in ./data/*.json and Firestore — this file holds only paths and timing. */
var CONFIG = {
  files: {
    config: './data/config.json',            // generated_at, repo, drive_url, dataset, firebase {run_id, web config}
    members: './data/members.json',          // { members: [...] }, each with run_user (Firestore user id)
    workload: './data/workload.json',        // per-user share and batches, from the experiment repo's dataset/
    history: './data/history.json'           // cumulative prompts per hour, from the experiment repo's git log (scripts/import_history.py)
  },
  liveRoot: 'persona_runs',                  // Firestore: persona_runs/{run_id}/users/{run_user}
  refreshMs: 60000,                          // re-read the JSON files
  relTickMs: 30000,                          // relative times + "running now" re-check
  liveRefreshMs: 600000,                     // re-read the Firestore run docs (1 read per member doc), not real time
  liveMinGapMs: 60000,                       // the refresh button re-reads Firestore at most this often
  activeMinutes: 10,                         // a member counts as running if their run doc changed this recently
  speedKeepMin: 60,                          // finish estimate: progress readings kept per member (localStorage)
  speedMinSpanMin: 2                         // ...and the shortest span between two readings that gives a speed
};
var OBJECTIVES = { O1A: true, O1B: true, O1C: true }; // known groups (chip colors)
/* Accepts `objective` or `group` (any case, e.g. "o1a") and returns canonical "O1A". */
function normObjective(m) {
  var o = String(m.objective || m.group || '').toUpperCase();
  return o || 'Unassigned';
}
/* Batch states. 'stale' = started but nobody is running it now (shown as "Paused"). */
var STATUSES = ['done', 'running', 'stale', 'failed', 'pending'];
var STATUS_LABEL = { done: 'Done', running: 'Running', stale: 'Paused', failed: 'Error', pending: 'Not started' };
var REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

var ICON = {
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};

/* ================= State ================= */
var S = {
  data: null, search: '', status: 'all', first: true, loading: false,
  drawer: null, // { memberId, batchId, returnFocus }
  live: { users: {}, state: 'off', error: '', changedAt: 0, runId: '' }, // Firestore run docs keyed by run_user
  memberById: {}, batchById: {}, chartMode: 'user'
};
