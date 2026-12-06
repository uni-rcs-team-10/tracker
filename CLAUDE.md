# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A static dashboard ("RCS Tracker") for a 9-person Universität Trier research team (Group 10, supervisor Nils Schwager) running prompt-variant experiments on the Twin-2K-500 dataset in Kaggle. It is a **separate utility**, hosted in its own public repo `uni-rcs-team-10/tracker` (a free GitHub org) and published on GitHub Pages at https://uni-rcs-team-10.github.io/tracker/. The team's experiment code lives in the org's **private** repo `uni-rcs-team-10/rcs-group10-lm-psychometrics`. The tracker never writes there or to Firebase. `config.json`'s `repo` points to that private repo only to build commit links, which work only for its collaborators.

Hard constraints (keep them):
- Static files only: `index.html` (markup), `css/styles.css`, `js/*.js`, `data/*.json`. No build step, no frameworks, no backend.
- JS files are **plain classic scripts, not ES modules**, loaded in order at the end of `index.html`: Firebase compat SDK (app + firestore) → `config.js` → `utils.js` → `render.js` → `drawer.js` → `live.js` → `app.js` (startup code is at the bottom of `app.js`). They share the global scope, so a function in one file can be called from another. Keep that load order, and avoid new top-level names that could clash. `js/theme-init.js` is loaded in `<head>` to apply the saved theme before first paint.
- The only allowed external resources are Google Fonts (Inter, JetBrains Mono) and the Firebase web SDK from gstatic.com (read-only Firestore reads, no listener). No chart libraries: bars and heatmap cells are plain styled elements.
- No console errors. `localStorage` and clipboard access are always wrapped in try/catch.

## Running / testing

There is no build, lint or test tooling. To preview, serve the folder over HTTP so `fetch` works. Opening the file directly via `file://` makes the fetch fail, so the page shows a "No data" state:

```sh
python3 -m http.server 8000   # then open http://localhost:8000/
```

Check syntax with `for f in js/*.js; do node --check $f; done`. To test time-dependent states without a real run, set `S.live.users['<run_user>'] = {status: 'running', committed_rows: N, updated_at: <ISO>}` in the console and call `renderAll()`.

## Data flow

Static content is in `data/*.json`; live progress comes from Firestore. The code holds no data, only file paths and timing (`CONFIG` in `js/config.js`) plus UI labels.

| Source | Shape | Holds |
|---|---|---|
| `data/config.json` | object | `generated_at`, `subtitle`, `repo`, `drive_url`, `dataset` (footer credit), `firebase` (`run_id` + public web config: `apiKey`, `authDomain`, `projectId`, `appId`) |
| `data/members.json` | `{members: [...]}` | **Source of truth for every member field**: `id`, `name`, `run_user` (Firestore user doc id = `ASSIGNED_USER` in the notebook = `user` in `dataset/users.csv`), `github`, `avatar_url`, `objective` (or `group`, any case: `"o1a"` → `O1A`), `onboarding.{github_invite: accepted\|pending\|not_sent, kaggle_linked, drive_access}` |
| `data/workload.json` | object | **Generated, do not hand-edit:** `scripts/import_workload.py <experiment-repo clone>` builds it from the experiment repo's `dataset/` (`users.csv`, `models.csv`, `tasks.csv`). `total_prompts`, `models: [{slot, hf_id}]`, `users: [{user, prompts, personas, batches: [{id: "M1-P005", model, persona, prompts}]}]`, batches in run order. The only part of the dataset kept in this repo. |
| `data/history.json` | object | **Generated, do not hand-edit:** `scripts/import_history.py <experiment-repo clone>` reads the clone's git log (all branches) for the notebook's `[kaggle] <run_id>/<user>: N/T selected prompts done (M rows)` commits (every 50 prompts) and writes cumulative finished prompts per member at the end of every UTC hour, plus a last point at the latest commit: `run_id`, `generated_at`, `last_commit_at`, `total_prompts`, `users`, `points: [{t, total, users: {run_user: rows}}]`. Feeds the Progress chart. **Refreshed by hand:** `git -C ../rcs-group10-lm-psychometrics pull`, then the script, then commit and push `data/history.json` (CI cannot read the private repo). Optional: if it fails to load, the chart shows an empty state. |
| Firestore `persona_runs/{run_id}/users/{run_user}` | doc per member | Written by the Kaggle notebook (Admin SDK) at session start/end and after every GitHub commit (every 50 prompts): `status` (`running`/`complete`/`partial`/`error`), `committed_rows` (all finished prompts of this run_id), `done_in_selection`/`selected_prompts` (current session), `share_prompts`, `updated_at`, `session_started_at`, `last_commit_sha`/`last_commit_at`, `github_repo`, `output_path` |

- `load()` fetches the four JSON files in parallel (cache-busted) on load and every 60 s, skipping refreshes while the tab is hidden. `members.json` is the only required file (`history.json` is optional). If it fails, every section shows a "No data" state (`renderLoadError`). If another file fails, an amber banner names it and its last good copy is kept.
- `startLive(fb, manual)` (`js/live.js`) is called after every config load. It is **not real time** (an `onSnapshot` listener used up the Spark daily read quota): it does a one-shot `get()` of `persona_runs/{run_id}/users` on page load, when `run_id` changes, when the last fetch is older than `CONFIG.liveRefreshMs` (10 min; hidden tabs never load, so never fetch), or on the refresh button if the last fetch is older than `CONFIG.liveMinGapMs` (60 s). Each fetch costs one read per member doc. Docs are stored, Timestamps converted to ISO strings, in `S.live.users`. It never reads the per-prompt `prompts` subcollection. `firestore.rules` allows public reads of `persona_runs/**` only.
- Every count and percentage is computed client-side by `derive()` (`js/utils.js`). Nothing aggregated is read.

## Progress model (`derive()`)

- Per member: total = workload `prompts` (fallback `share_prompts`); done = `max(committed_rows, done_in_selection)`, capped at total; left = total − done.
- **Running** = the doc's `updated_at` is within `CONFIG.activeMinutes` (10) and `status` is `running` (or missing). Member states: `running`, `idle`, `failed` (last session errored), `finished` (whole share done), `new` (no doc yet).
- **Batches** = one model × persona (3,750 prompts), 200 in total. They are filled in run order from the member's done count: full → `done`; the first unfinished batch → `running` if the member is running, `failed` if their last session errored, `stale` (label "Paused") if partly done, else `pending` ("Not started"). This is an inference from run order, not a per-batch Firestore count.
- **Estimated finish** (`etaCard` in `render.js`, `speedRecord`/`speedOf` in `live.js`): run docs hold only totals (a resumed session starts with its earlier prompts counted), so speed is measured across fetches. Each fetch stores an `(updated_at, done)` reading per member in `localStorage['rcs-speed']` (kept `CONFIG.speedKeepMin`, reset when `session_started_at` changes). A member's speed is the done growth between their oldest and newest reading (at least `CONFIG.speedMinSpanMin` apart). Team speed = sum over running members, with unmeasured running members counted at the measured average. Finish time = now + prompts left / team speed. It shows "Measuring…" until a second reading exists.
- `tickRel()` (every 30 s) re-derives and calls `renderAll()` only when a member's state changed (`runSig`), so people cross the 10-minute mark without a reload.

## JS architecture (`js/`)

- `CONFIG` holds data file paths, the Firestore root (`persona_runs`), refresh intervals and `activeMinutes`. `OBJECTIVES` only lists the known groups for chip colors. Repo, Drive, subtitle and footer values come from `config.json` via `S.data`, and the Drive and GitHub header buttons are hidden when their URL is missing.
- `S` is the single mutable state object: loaded data, search, status filter, drawer state, `live` (`users`, `state`: off/connecting/live/error/unconfigured, `error`, `runId`), plus `memberById`/`batchById` lookup maps (`batchById` is rebuilt by `derive()`).
- The page has four sections: Overview (5 KPI cards: batches done / total, prompts completed, prompts left, members running now, estimated finish), Race track (the progress chart), Team, Batch board, each a full-width card. There are no objective cards, activity, failures or setup sections, and no `/test` page. Groups (O1A/O1B/O1C) appear only as chips.
- **Race track** (titled "Race track"; `renderProgress` in `render.js`, tooltip `showPointTip` in `drawer.js`): plain SVG sized to the card's width and redrawn on resize. Three modes toggled by `data-chart` (`S.chartMode`, default `user`): `total` (cumulative line + area), `user` (one line per member, named by looking up `run_user` in `members.json`, with end-of-line labels on wide screens, a legend, and a tooltip listing every member; colors `--s0`…`--s8`) and `hour` (bars, prompts finished per hour; a trailing partial hour is skipped). It only reaches the latest commit in `history.json`, not live Firestore, and the small hint next to the title says "Not live · last updated <import time>" (`generated_at` of `history.json`), with no other subtitle.
- **Team list** (`rankMembers`/`memberRow`): ordered by prompts done (highest first), ties broken by last name (the final word of `name`) and then full name. Columns: rank, member (`run_user` under the name), group, prompts done/left bar, batches done, status chip, last active. Search matches name, `run_user`, GitHub handle or group.
- Rendering is string-template `innerHTML` per section (`renderKPIs`, `renderTeam`, `renderBoard`, `renderFooter`, plus `renderBanner`/`renderSynced`), all called by `renderAll()`. All interpolated data goes through `esc()`. Re-rendering is a full section replace. The drawer re-renders in place, keeping its scroll position.
- **Events** are delegated through one document click handler keyed on data attributes: `data-status`, `data-close`, `data-batch`, `data-member`. New interactive elements should follow that pattern instead of binding listeners after each render.
- **Relative times** are `<time data-rel=… data-prefix=…>` elements that `tickRel()` updates every 30 s. Use `relEl()` to emit them.
- Commit links are `https://github.com/<github_repo or repo>/commit/<sha>` (`commitUrl`).

## Styling conventions

- Colors are CSS variables on `:root`. Dark mode is defined twice: once under `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` and once under `:root[data-theme="dark"]`. Token changes must go in both places. The theme toggle writes `data-theme` on `<html>` and `localStorage['rcs-theme']`.
- Objective and status colors are applied through modifier classes (`.o-O1A`, `.s-failed`, …) that set `--oc` (base color) and `--oc-t` (darker in light mode, lighter in dark mode, for AA-contrast text). Chips use `color-mix(... 12%)` backgrounds. Status is always shown as a dot plus a text label, never color alone.
- Breakpoints: ≥1200 desktop, 768–1199 tablet (KPI 2×2, team list hides the group and last-active columns, drawer 420px), <768 mobile (one KPI per row, team row = name + status with the progress bar below, full-screen drawer, heatmap scrolls horizontally with a sticky member column). `prefers-reduced-motion` disables all animation and the KPI count-up.

## Refreshing the Race track data

Say **"refresh history"** (or run `/refresh-history`, defined in `.claude/commands/refresh-history.md`). Do this: `git -C ../rcs-group10-lm-psychometrics fetch --all --prune && git -C ../rcs-group10-lm-psychometrics pull --ff-only`, then `python3 scripts/import_history.py` (and `python3 scripts/import_workload.py` only if `dataset/` changed), then report the result. Never commit or push without being asked; pushing `data/history.json` is what updates the live page.

## Deploying

Pages for `uni-rcs-team-10/tracker` is set to Source = "GitHub Actions" (`.github/workflows/deploy.yml`), so every push to `main` redeploys, and so does the 15-minute cron. CI runs `scripts/build_data.py` (stamps `config.json` `generated_at` and syncs `onboarding.github_invite` from the experiment repo's collaborators/invitations when the `GH_ADMIN_TOKEN` secret is set; it still also builds the legacy `batches.json` from the batch plan and `data/runs/`, which the page no longer reads), then deploys `index.html`, `css/`, `js/`, `config.json`, `members.json`, `workload.json` and `history.json`. No Firebase key is used in CI. Locally, serve over HTTP; `file://` won't load the data.
