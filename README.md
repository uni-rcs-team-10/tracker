# RCS Tracker — Group 10

Live progress dashboard for the Group 10 prompt-variant experiments on the Twin-2K-500 dataset (Universität Trier).

**Dashboard:** https://uni-rcs-team-10.github.io/tracker/

The experiment code lives in the private repo [`uni-rcs-team-10/rcs-group10-lm-psychometrics`](https://github.com/uni-rcs-team-10/rcs-group10-lm-psychometrics). This repo holds only the dashboard. Nothing here writes to the experiment repo or to Firebase.

---

## What the dashboard shows

- **Overview:** batches done out of all batches, prompts completed and prompts left out of the whole workload, and how many members are running right now.
- **Team:** one row per member with their prompts done / left, batches done and status.
- **Batch board:** every member's batches as squares, with how many they have finished.

A **batch** is one model × persona (3,750 prompts). There are 200 in total: each member has 22 (24 for a member with 12 personas). The notebook runs a member's share in a fixed order (model M1 for all their personas, then M2), so the dashboard fills the batches in that order from the member's finished-prompt count.

A member counts as **running** when their notebook reported progress in the last 10 minutes (`CONFIG.activeMinutes` in `js/config.js`). The notebook reports after every GitHub commit (every 50 prompts). A started batch that nobody is running shows as **paused**.

## For team members

There is nothing to set up. The experiment notebook already writes your progress to Firebase (`persona_runs/<RUN_ID>/users/<ASSIGNED_USER>`), and the dashboard reads it every 10 minutes. Two things must match:
- `ASSIGNED_USER` in the notebook is your `run_user` in [`data/members.json`](data/members.json) (your row in `dataset/users.csv`).
- `RUN_ID` in the notebook is `firebase.run_id` in [`data/config.json`](data/config.json) (currently `real_models_v1`).

---

## Onboarding (automatic)

The onboarding badges in each member's details are kept in `members.json`. The GitHub one is synced by CI on every build:

| Badge | Becomes ✔ when |
|---|---|
| GitHub | The member has accepted their invite and can access the experiment repo. Shows "pending" while the org or repo invite is open. Needs their `github` handle in `members.json`. |
| Kaggle, Drive | Set by hand in `members.json` |

---

## For maintainers

| File | Edit by hand? | Purpose |
|---|---|---|
| `data/members.json` | yes: names, `run_user`, `github` handles, groups | Team members. `run_user` links a member to their Firestore run document. |
| `data/config.json` | yes | Subtitle, experiment repo, Drive link, `firebase` (public web config + `run_id`) |
| `data/workload.json` | no | Each member's share and batches, imported from the experiment repo's `dataset/` |

**Workload:** `data/workload.json` is the only part of the experiment dataset kept here (users, models, and each member's batches in run order). After `dataset/` changes in the experiment repo, pull your clone and run:
```sh
python3 scripts/import_workload.py ../rcs-group10-lm-psychometrics
```

**Live progress (Firebase):** the page reads `persona_runs/<run_id>/users` with the Firebase web SDK, using the public web config in `data/config.json`. It is not real time: it fetches once on load, then every 10 minutes while the tab is visible, and on the refresh button (at most once a minute). Each fetch reads only the small per-member documents (one read each), never the per-prompt ones, so it stays inside the free Spark daily read quota. `firestore.rules` allows anyone to read `persona_runs/**` and nothing else (the notebooks write via the Admin SDK, which ignores rules). Deploy rule changes in the Firebase Console (Firestore, Rules) or with `firebase deploy --only firestore:rules`. To follow a new experiment run, change `firebase.run_id` in `data/config.json`.

**Admin token (one-time, by an org owner):** the build needs a repo secret called `GH_ADMIN_TOKEN` to read the GitHub invite status.
1. Create a fine-grained token with Resource owner **uni-rcs-team-10** and Repository access **All repositories**.
   - Repository permissions: **Contents: Read-only**, **Administration: Read-only** (Metadata is added automatically)
   - Organization permissions: **Members: Read-only**
2. Save it in the tracker repo under **Settings → Secrets and variables → Actions → New repository secret**, with the name `GH_ADMIN_TOKEN`.

Without this secret the dashboard still works. GitHub invite status stays as written in `members.json`.

**Deploy:** every push to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which syncs onboarding and publishes to GitHub Pages. A scheduled run also deploys every 15 minutes. One-time setup: **Settings → Pages → Source = GitHub Actions**.

**Local preview:**
```sh
python3 scripts/build_data.py
python3 -m http.server 8000   # open http://localhost:8000/
```
