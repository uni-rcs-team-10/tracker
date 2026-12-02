#!/usr/bin/env python3
"""Snapshot the Firestore experiment-run data into data/firebase_runs.json for the /test page.

Source (Firestore, project of the service account):
  persona_runs/{experiment}                          github_repo, results_branch, updated_at
  persona_runs/{experiment}/users/{user}             one run per user: status, selected_prompts,
                                                     done_in_selection, committed_rows, last_commit_*, ...
  persona_runs/{experiment}/users/{user}/prompts/{id}  one doc per prompt: predicted_option, human_answer,
                                                     p1..p5, model_id, depth, symbol_set_id, instruction_id, ...
Output: {"experiments": [{"name": experiment, "runs": [run, ...]}]}, with runs and prompts already in the
shape the /test page uses (the same mapping as fsRun/fsPrompt in test/test.js). The page's picker shows
one experiment at a time. Only the latest PROMPTS_PER_USER prompts per user are kept.

Auth: a Firebase service account. The key must NEVER be committed or shipped to the browser,
because the site is public. It is only read here, at build time:
  FIREBASE_SERVICE_ACCOUNT        the service-account JSON itself (CI: repo secret)
  FIREBASE_SERVICE_ACCOUNT_FILE   or a path to the JSON file (local use)

Without a key, or if Firestore cannot be reached, this prints a warning and exits 0, leaving any
existing data/firebase_runs.json untouched, so a Firebase problem never blocks the dashboard deploy.

Needs: pip install firebase-admin. Usage: python3 scripts/fetch_firebase.py
"""
import json
import os
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "firebase_runs.json")
PROMPT_TEXT_MAX = 6000
PROMPTS_PER_USER = 150   # same cap as the live page


def warn(msg):
    print(f"::warning::fetch_firebase: {msg}")


def iso(v):
    if isinstance(v, datetime):
        return v.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return v


def clean(v):
    """Make a Firestore value JSON-safe (datetimes -> ISO strings)."""
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [clean(x) for x in v]
    return iso(v)


def credentials_info():
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
    path = os.environ.get("FIREBASE_SERVICE_ACCOUNT_FILE", "").strip()
    if not raw and path:
        with open(path, encoding="utf-8") as f:
            raw = f.read()
    if not raw:
        return None
    return json.loads(raw)


def first(*vals):
    return next((v for v in vals if v is not None), None)


def prompt_row(doc):
    d = doc.to_dict() or {}
    res = d.get("result") or {}
    v = d.get("variant") or {}
    msgs = d.get("messages") or []
    user = next((m.get("content", "") for m in msgs if m.get("role") == "user"), "")
    system = next((m.get("content", "") for m in msgs if m.get("role") == "system"), "")
    result = {
        "predicted_answer": first(res.get("predicted_answer"), d.get("predicted_option")),
        "true_answer": first(res.get("true_answer"), d.get("human_answer")),
        "expected_score": first(res.get("expected_score"), d.get("expected_option")),
    }
    for i in range(1, 6):
        result[f"p{i}"] = first(res.get(f"p{i}"), d.get(f"p{i}"))
    return clean({
        "prompt_id": d.get("prompt_id") or doc.id,
        "person_id": first(d.get("person_id"), d.get("persona_id")),
        "question_id": d.get("question_id"),
        "condition": first(d.get("condition"), d.get("depth")),
        "variant_id": d.get("variant_id"),
        "variant": {
            "model": v.get("model") or d.get("model_slot"),
            "wording": v.get("wording"), "order": v.get("order"), "perspective": v.get("perspective"),
            "symbols": v.get("symbols") or d.get("symbol_set_id"),
            "instruction": v.get("instruction") or d.get("instruction_id"),
        },
        "model_id": d.get("model_id"),
        "status": d.get("status") or "pending",
        "attempts": d.get("attempts") or 0,
        "started_at": d.get("started_at"),
        "finished_at": first(d.get("finished_at"), d.get("written_at")),
        "written_at": d.get("written_at"),
        "committed_at": d.get("committed_at"),
        "duration_s": d.get("duration_s"),
        "commit_sha": d.get("commit_sha"),
        "error": d.get("error"),
        "n_prompt_tokens": d.get("n_prompt_tokens"),
        "readout": d.get("readout"),
        "result": result,
        "system_text": system[:PROMPT_TEXT_MAX],
        "prompt_text": user[:PROMPT_TEXT_MAX],
    })


def run_row(udoc, exp):
    d = clean(udoc.to_dict() or {})
    d["run_id"] = udoc.id  # the user id; the doc's own run_id is the experiment
    d["total_prompts"] = first(d.get("selected_prompts"), d.get("total_prompts"))
    d["done_count"] = first(d.get("done_in_selection"), d.get("done_count"))
    d["committed_count"] = first(d.get("committed_rows"), d.get("committed_count"))
    d["github_repo"] = d.get("github_repo") or exp.get("github_repo")
    d["results_branch"] = d.get("results_branch") or exp.get("results_branch")
    return d


def main():
    try:
        info = credentials_info()
    except (OSError, json.JSONDecodeError) as e:
        warn(f"service account unreadable ({e}); keeping existing data")
        return 0
    if not info:
        print("fetch_firebase: no FIREBASE_SERVICE_ACCOUNT set; skipping (existing data kept)")
        return 0
    try:
        import firebase_admin
        from firebase_admin import credentials, firestore
    except ImportError:
        warn("firebase-admin is not installed (pip install firebase-admin); skipping")
        return 0
    try:
        firebase_admin.initialize_app(credentials.Certificate(info))
        db = firestore.client()
        from google.cloud.firestore import Query
        experiments = []
        for edoc in db.collection("persona_runs").stream():
            exp = clean(edoc.to_dict() or {})
            runs = []
            for udoc in edoc.reference.collection("users").stream():
                run = run_row(udoc, exp)
                q = (udoc.reference.collection("prompts")
                     .order_by("written_at", direction=Query.DESCENDING).limit(PROMPTS_PER_USER))
                run["prompts"] = sorted((prompt_row(p) for p in q.stream()),
                                        key=lambda p: (p.get("finished_at") or "", p["prompt_id"]))
                runs.append(run)
            runs.sort(key=lambda r: r.get("updated_at") or "", reverse=True)
            experiments.append({"name": edoc.id, "updated_at": exp.get("updated_at"), "runs": runs})
        experiments.sort(key=lambda e: e.get("updated_at") or "", reverse=True)
    except Exception as e:  # network, permission, quota...
        warn(f"Firestore read failed ({type(e).__name__}: {str(e)[:200]}); keeping existing data")
        return 0
    out = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "project": info.get("project_id"),
        "experiments": experiments,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
        f.write("\n")
    nr = sum(len(e["runs"]) for e in experiments)
    n = sum(len(r["prompts"]) for e in experiments for r in e["runs"])
    print(f"fetch_firebase: wrote {len(experiments)} experiment(s), {nr} user run(s), {n} prompt(s) -> data/firebase_runs.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
