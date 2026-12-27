import os
import sys
import uuid
from pathlib import Path

import pytest

os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["ACCESS_CODE"] = "test-code"
sys.path.insert(0, str(Path(__file__).parents[1]))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402

import server  # noqa: E402

HEAD = {"X-Access-Code": "test-code"}


@pytest.fixture
def client(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    server.meta.create_all(engine)
    monkeypatch.setattr(server, "engine", engine)
    return TestClient(server.app)


def case(**change):
    return {"id": str(uuid.uuid4()), "number": "MD-ABC123", "created_at": "2027-01-02T10:00:00Z", "age": 50,
            "consent": True, "tobacco": True, "result": "red", "score": 0.9, "referred": True,
            "photo": "data:image/jpeg;base64,/9j/4AAQ", **change}


def event(case_id, **change):
    return {"id": str(uuid.uuid4()), "case_id": case_id, "type": "reason", "value": "travel",
            "at": "2027-01-10T10:00:00Z", **change}


def test_needs_the_right_code(client):
    assert client.post("/api/sync", json={}).status_code in (401, 403)
    assert client.post("/api/sync", json={}, headers={"X-Access-Code": "nope"}).status_code == 401
    assert client.get(f"/api/photo/{uuid.uuid4()}").status_code in (401, 403)


def test_sync_twice_stores_once_and_hides_photo(client):
    c = case()
    body = {"cases": [c], "events": [event(c["id"])]}
    client.post("/api/sync", json=body, headers=HEAD)
    got = client.post("/api/sync", json=body, headers=HEAD).json()
    assert len(got["cases"]) == len(got["events"]) == 1
    assert "photo" not in got["cases"][0]


def test_photo_comes_back(client):
    c = case()
    client.post("/api/sync", json={"cases": [c]}, headers=HEAD)
    r = client.get(f"/api/photo/{c['id']}", headers=HEAD)
    assert r.content[:2] == b"\xff\xd8" and r.headers["content-type"] == "image/jpeg"


@pytest.mark.parametrize("bad", [
    {"photo": "data:text/html;base64,AAAA"}, {"photo": "data:image/jpeg;base64,AA\"onerror=x"}, {"age": 0},
    {"consent": False}, {"referred": False}, {"number": "<b>"}, {"created_at": "2027-01-02T10:00:00"},
])
def test_bad_cases_are_refused(client, bad):
    assert client.post("/api/sync", json={"cases": [case(**bad)]}, headers=HEAD).status_code == 422


def test_unknown_reason_is_refused(client):
    e = event(str(uuid.uuid4()), value="lazy")
    assert client.post("/api/sync", json={"events": [e]}, headers=HEAD).status_code == 422
