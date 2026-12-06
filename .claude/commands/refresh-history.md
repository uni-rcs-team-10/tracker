---
description: Pull the latest experiment-repo commits and rebuild data/history.json for the Race track chart
---

Refresh the Race track data from the experiment repo (sibling clone at `../rcs-group10-lm-psychometrics`):

1. `git -C ../rcs-group10-lm-psychometrics fetch --all --prune` then `git -C ../rcs-group10-lm-psychometrics pull --ff-only` (the kaggle commits are spread over several branches, and the script reads all refs, so the fetch matters).
2. `python3 scripts/import_history.py` (rewrites `data/history.json`).
3. If the pull changed `dataset/` (check `git -C ../rcs-group10-lm-psychometrics diff --stat ORIG_HEAD HEAD -- dataset`), also run `python3 scripts/import_workload.py`.
4. Report: the script's output line (members, points, total prompts, last commit time) and how many prompts were added since the previous `data/history.json` (compare with `git show HEAD:data/history.json`).
5. Do NOT commit or push. Say the files changed and ask whether to commit and push (the push redeploys GitHub Pages).
