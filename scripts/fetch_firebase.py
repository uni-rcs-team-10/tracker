#!/usr/bin/env python3
"""Snapshot the Firestore experiment-run data into data/firebase_runs.json for the /test page.

Source (Firestore, project of the service account): every top-level collection, each shaped like
  {collection}/{run_id}                 run summary: status, model_id, done_count, total_prompts, ...
  {collection}/{run_id}/prompts/{id}    one doc per prompt: status, variant, result (answer + p1..p5)
(e.g. persona_runs). The /test page has a picker to show one collection at a time. Optional:
  FIREBASE_COLLECTIONS            comma-separated names to include (default: all top-level collections)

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


def prompt_row(doc):
    d = doc.to_dict() or {}
    res = d.get("result") or {}
    msgs = d.get("messages") or []
    user = next((m.get("content", "") for m in msgs if m.get("role") == "user"), "")
    system = next((m.get("content", "") for m in msgs if m.get("role") == "system"), "")
    return clean({
        "prompt_id": d.get("prompt_id") or doc.id,
        "person_id": d.get("person_id"),
        "question_id": d.get("question_id"),
        "condition": d.get("condition"),
        "variant_id": d.get("variant_id"),
        "variant": d.get("variant") or {},
        "status": d.get("status") or "pending",
        "attempts": d.get("attempts") or 0,
        "started_at": d.get("started_at"),
        "finished_at": d.get("finished_at"),
        "committed_at": d.get("committed_at"),
        "duration_s": d.get("duration_s"),
        "commit_sha": d.get("commit_sha"),
        "error": d.get("error"),
        "result": {k: res.get(k) for k in (
            "predicted_answer", "true_answer", "expected_score", "absolute_error",
            "p1", "p2", "p3", "p4", "p5") if k in res},
        "system_text": system[:PROMPT_TEXT_MAX],
        "prompt_text": user[:PROMPT_TEXT_MAX],
    })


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
        only = [c.strip() for c in os.environ.get("FIREBASE_COLLECTIONS", "").split(",") if c.strip()]
        names = only or sorted(c.id for c in db.collections())
        collections = []
        for name in names:
            runs = []
            for rdoc in db.collection(name).stream():
                run = clean(rdoc.to_dict() or {})
                run["run_id"] = run.get("run_id") or rdoc.id
                run["prompts"] = sorted(
                    (prompt_row(p) for p in rdoc.reference.collection("prompts").stream()),
                    key=lambda p: p["prompt_id"])
                runs.append(run)
            runs.sort(key=lambda r: r.get("updated_at") or "", reverse=True)
            collections.append({"name": name, "runs": runs})
    except Exception as e:  # network, permission, quota...
        warn(f"Firestore read failed ({type(e).__name__}: {str(e)[:200]}); keeping existing data")
        return 0
    out = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "project": info.get("project_id"),
        "collections": collections,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
        f.write("\n")
    nr = sum(len(c["runs"]) for c in collections)
    n = sum(len(r["prompts"]) for c in collections for r in c["runs"])
    print(f"fetch_firebase: wrote {len(collections)} collection(s), {nr} run(s), {n} prompt(s) -> data/firebase_runs.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
