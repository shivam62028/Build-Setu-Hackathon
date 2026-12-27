"""Fill a running server with made-up patients so the follow-up list has something to show.

    python demo_cases.py ../ml/data http://127.0.0.1:8000 demo

Photos come from the public Oral Images Dataset (CC BY 4.0). Ages, dates and
reasons are invented. The colours are chosen for the demo, not model results.
"""
import base64
import csv
import json
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen

data, server, code = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
with open(data / "manifest.csv", encoding="utf8") as f:
    rows = list(csv.DictReader(f))
files = {c: [r["file"] for r in rows if r["label"] == c] for c in "01"}
now = datetime.now(timezone.utc)
cases, events = [], []


def add(label, result, days, age, tobacco, previous=None, **follow_up):
    cid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"mukh-drishti-demo-{len(cases)}"))
    at = now - timedelta(days=days)
    photo = base64.b64encode((data / "images" / files[label][len(cases) * 7]).read_bytes()).decode()
    cases.append({"id": cid, "number": "MD-" + cid[:6].upper(), "created_at": at.isoformat(), "consent": True, "age": age,
                  "tobacco": tobacco, "result": result, "score": None, "referred": result in ("red", "unclear"),
                  "previous_id": previous, "photo": "data:image/jpeg;base64," + photo})
    for n, (kind, value) in enumerate(follow_up.items()):
        events.append({"id": str(uuid.uuid5(uuid.NAMESPACE_URL, cid + kind)), "case_id": cid, "type": kind, "value": value,
                       "at": (at + timedelta(days=min(days, 8), minutes=n)).isoformat()})
    return cid


add("1", "red", 12, 54, True, reason="travel")
add("1", "red", 9, 47, True, reason="cost", plan="Free check-up camp on Saturday, ask for transport money")
add("1", "red", 8, 61, True)
add("1", "red", 3, 39, True)
add("0", "unclear", 1, 66, False)
add("0", "amber", 15, 42, True)
add("0", "green", 5, 35, False)
add("1", "red", 20, 58, True, seen="")
body = json.dumps({"cases": cases, "events": events}).encode()
with urlopen(Request(server + "/api/sync", body, {"Content-Type": "application/json", "X-Access-Code": code})) as r:
    print("stored", len(json.load(r)["cases"]), "cases")
