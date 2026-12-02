#!/usr/bin/env python3
"""Build data/workload.json, the only part of the experiment dataset the dashboard needs.

Source: the experiment repo's dataset/ folder
(https://github.com/uni-rcs-team-10/rcs-group10-lm-psychometrics/tree/main/dataset), read from a local clone:
  dataset/users.csv   one row per team member: user (the notebook's ASSIGNED_USER), n_prompts, persona_ids
  dataset/models.csv  model_slot -> hf_id
  dataset/tasks.csv   every prompt with its assigned_user, in run order (model -> persona -> depth -> ...)

Output (data/workload.json):
  {"source", "generated_at", "total_prompts",
   "models": [{"slot", "hf_id"}],
   "users":  [{"user", "prompts", "personas": [...],
               "batches": [{"id": "M1-P005", "model": "M1", "persona": "P005", "prompts": 3750}, ...]}]}

A batch is one model x persona: the notebook runs a member's share in exactly this order and writes one
predictions_<model>_<persona>.csv per batch. Batches are listed in run order, so the dashboard can fill them
from the member's finished-prompt count.

Usage: python3 scripts/import_workload.py [path/to/rcs-group10-lm-psychometrics]
       (default: ../rcs-group10-lm-psychometrics next to this repo). Re-run whenever dataset/ changes.
"""
import csv
import json
import os
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "workload.json")
SOURCE = "uni-rcs-team-10/rcs-group10-lm-psychometrics/dataset"


def rows(path):
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def main():
    repo = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(ROOT), "rcs-group10-lm-psychometrics")
    ds = os.path.join(repo, "dataset")
    if not os.path.isfile(os.path.join(ds, "tasks.csv")):
        sys.exit(f"dataset/tasks.csv not found under {repo}. Pass the path to a clone of the experiment repo.")

    users = rows(os.path.join(ds, "users.csv"))
    models = [{"slot": m["model_slot"], "hf_id": m["hf_id"]} for m in rows(os.path.join(ds, "models.csv"))]

    batches = {u["user"]: [] for u in users}
    with open(os.path.join(ds, "tasks.csv"), newline="", encoding="utf-8") as f:
        for t in csv.DictReader(f):
            bs = batches.setdefault(t["assigned_user"], [])
            bid = f"{t['model_slot']}-{t['persona_id']}"
            if not bs or bs[-1]["id"] != bid:
                if any(b["id"] == bid for b in bs):
                    sys.exit(f"tasks.csv is not in run order: {bid} of {t['assigned_user']} appears twice.")
                bs.append({"id": bid, "model": t["model_slot"], "persona": t["persona_id"], "prompts": 0})
            bs[-1]["prompts"] += 1

    out_users = []
    for u in users:
        bs = batches.get(u["user"], [])
        n = sum(b["prompts"] for b in bs)
        if n != int(u["n_prompts"]):
            sys.exit(f"{u['user']}: users.csv says {u['n_prompts']} prompts, tasks.csv has {n}.")
        out_users.append({"user": u["user"], "prompts": n, "personas": u["persona_ids"].split(), "batches": bs})

    out = {
        "source": SOURCE,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "total_prompts": sum(u["prompts"] for u in out_users),
        "models": models,
        "users": out_users,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1)
        f.write("\n")
    nb = sum(len(u["batches"]) for u in out_users)
    print(f"workload.json: {len(out_users)} users, {nb} batches, {out['total_prompts']:,} prompts")


if __name__ == "__main__":
    main()
