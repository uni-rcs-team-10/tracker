#!/usr/bin/env python3
"""Build data/history.json: cumulative finished prompts per hour, for the "Progress over time" chart.

Source: the experiment repo's git history, read from a local clone. The Kaggle notebook commits every 50 prompts
with a message like
    [kaggle] real_models_v1/shivprasadgaire: 15800/82500 selected prompts done (15800 rows)
The "(N rows)" part is that member's total finished prompts of the run at the commit time (the same number as
`committed_rows` in Firestore), and the commit time says when. Commits live on several branches (main, results,
outputs), so all refs are read and duplicates are harmless (the highest row count per member wins).

Output (data/history.json):
  {"source", "run_id", "generated_at", "last_commit_at", "total_prompts",
   "users": ["run_user", ...],
   "points": [{"t": "2026-12-02T17:00:00Z", "total": 1234, "users": {"run_user": rows, ...}}, ...]}
One point at the end of every full UTC hour from the first commit on, plus a last point at the latest commit
time. Values are cumulative; the page derives prompts per hour from the differences.

Usage: git -C ../rcs-group10-lm-psychometrics pull        (get the newest commits first; `git fetch --all` also works)
       python3 scripts/import_history.py [path/to/rcs-group10-lm-psychometrics]
       (default: ../rcs-group10-lm-psychometrics next to this repo). Then commit and push data/history.json.
"""
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "history.json")
SOURCE = "uni-rcs-team-10/rcs-group10-lm-psychometrics (git log)"
MSG = re.compile(r"^\[kaggle\] ([^/\s]+)/(\S+): \d+/\d+ selected prompts done \((\d+) rows\)")


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def main():
    repo = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(ROOT), "rcs-group10-lm-psychometrics")
    if not os.path.isdir(os.path.join(repo, ".git")):
        sys.exit(f"{repo} is not a git clone. Pass the path to a clone of the experiment repo.")

    with open(os.path.join(ROOT, "data", "config.json"), encoding="utf-8") as f:
        run_id = json.load(f)["firebase"]["run_id"]
    with open(os.path.join(ROOT, "data", "workload.json"), encoding="utf-8") as f:
        total_prompts = json.load(f)["total_prompts"]

    log = subprocess.run(["git", "-C", repo, "log", "--all", "--format=%cI|%s"],
                         capture_output=True, text=True, check=True).stdout
    events = {}  # run_user -> [(time, rows)]
    for line in log.splitlines():
        when, _, subject = line.partition("|")
        m = MSG.match(subject)
        if not m or m.group(1) != run_id:
            continue
        events.setdefault(m.group(2), []).append((datetime.fromisoformat(when), int(m.group(3))))
    if not events:
        sys.exit(f"No '[kaggle] {run_id}/...' commits found in {repo}. Fetch all branches first (git fetch --all).")

    for evs in events.values():
        evs.sort()
        best = 0  # rows only grow within a run; a stale duplicate must not lower the curve
        for i, (t, rows) in enumerate(evs):
            best = max(best, rows)
            evs[i] = (t, best)

    first = min(evs[0][0] for evs in events.values())
    last = max(evs[-1][0] for evs in events.values())
    users = sorted(events, key=str.lower)

    def rows_at(user, when):
        n = 0
        for t, rows in events[user]:
            if t > when:
                break
            n = rows
        return n

    def point(when):
        per = {u: rows_at(u, when) for u in users}
        return {"t": iso(when), "total": sum(per.values()), "users": per}

    points = []
    t = first.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    while t <= last:
        points.append(point(t))
        t += timedelta(hours=1)
    points.append(point(last))

    out = {
        "source": SOURCE,
        "run_id": run_id,
        "generated_at": iso(datetime.now(timezone.utc)),
        "last_commit_at": iso(last),
        "total_prompts": total_prompts,
        "users": users,
        "points": points,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")
    print(f"history.json: {len(users)} users, {len(points)} points, {points[-1]['total']:,} prompts at {iso(last)}")


if __name__ == "__main__":
    main()
