"""Mukh Drishti server: stores cases and follow-up events, and serves the web pages.

Phones work offline and send what they have when they get a signal. Cases and
events are only ever added, never edited, so sending the same thing twice is safe.
"""
import mimetypes
import os
import re
import secrets
from base64 import b64decode
from datetime import datetime
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, Response
from fastapi.security import APIKeyHeader
from fastapi.staticfiles import StaticFiles
from pydantic import AwareDatetime, BaseModel, Field, field_validator, model_validator
from sqlalchemy import JSON, Column, MetaData, String, Table, Text, create_engine, select

# Windows can map these to the wrong type, which stops the browser loading them.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")

ACCESS_CODE = os.environ.get("ACCESS_CODE", "demo")
DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///mukh_drishti.db")
# Render gives postgres:// but SQLAlchemy needs the driver named.
DATABASE_URL = re.sub(r"^postgres(ql)?://", "postgresql+psycopg://", DATABASE_URL)

engine = create_engine(DATABASE_URL, pool_pre_ping=True)
meta = MetaData()
cases = Table("cases", meta, Column("id", String(36), primary_key=True), Column("data", JSON, nullable=False),
              Column("photo", Text, nullable=False))
events = Table("events", meta, Column("id", String(36), primary_key=True), Column("data", JSON, nullable=False))
meta.create_all(engine)

PHOTO = re.compile(r"data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}")
REASONS = {"cost", "travel", "fear", "family", "work", "other"}


class Case(BaseModel):
    id: UUID
    number: str = Field(pattern=r"^MD-[A-Z0-9]{6}$")
    created_at: AwareDatetime
    consent: Literal[True]
    age: int = Field(ge=1, le=120)
    tobacco: bool
    result: Literal["green", "amber", "red", "unclear"]
    score: float | None = Field(default=None, ge=0, le=1)
    referred: bool
    previous_id: UUID | None = None
    photo: str = Field(max_length=400_000)

    @field_validator("photo")
    @classmethod
    def photo_is_jpeg(cls, v):
        if not PHOTO.fullmatch(v):
            raise ValueError("photo must be a JPEG data URL")
        return v

    @model_validator(mode="after")
    def red_is_always_referred(self):
        if self.result in ("red", "unclear") and not self.referred:
            raise ValueError("red and unclear results must be referred")
        return self


class Event(BaseModel):
    id: UUID
    case_id: UUID
    type: Literal["reason", "plan", "seen"]
    value: str = Field(default="", max_length=300)
    at: AwareDatetime

    @model_validator(mode="after")
    def known_reason(self):
        if self.type == "reason" and self.value not in REASONS:
            raise ValueError("unknown reason")
        return self


class Batch(BaseModel):
    cases: list[Case] = Field(default=[], max_length=50)
    events: list[Event] = Field(default=[], max_length=500)


def check_code(code: str = Depends(APIKeyHeader(name="X-Access-Code"))):
    if not secrets.compare_digest(code.encode(), ACCESS_CODE.encode()):
        raise HTTPException(401, "Wrong access code")


app = FastAPI(title="Mukh Drishti")


@app.middleware("http")
async def isolate(request, call_next):
    """Browsers only allow several cores for the model on pages with these headers."""
    response = await call_next(request)
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
    return response


@app.post("/api/sync", dependencies=[Depends(check_code)])
def sync(batch: Batch):
    """Store anything new, then return every case (without photos) and event."""
    with engine.begin() as db:
        for table, items in ((cases, batch.cases), (events, batch.events)):
            new = {str(i.id): i.model_dump(mode="json") for i in items}
            if not new:
                continue
            for known in db.scalars(select(table.c.id).where(table.c.id.in_(new))):
                del new[known]
            for key, data in new.items():
                row = {"id": key, "photo": data.pop("photo")} if table is cases else {"id": key}
                db.execute(table.insert().values(data=data, **row))
        return {
            "cases": list(db.scalars(select(cases.c.data))),
            "events": sorted(db.scalars(select(events.c.data)), key=lambda e: datetime.fromisoformat(e["at"])),
        }


@app.get("/api/photo/{case_id}", dependencies=[Depends(check_code)])
def photo(case_id: UUID):
    with engine.connect() as db:
        data = db.scalar(select(cases.c.photo).where(cases.c.id == str(case_id)))
    if data is None:
        raise HTTPException(404, "No such case")
    return Response(b64decode(data.split(",", 1)[1]), media_type="image/jpeg", headers={"Cache-Control": "no-store"})


app.mount("/", StaticFiles(directory=Path(__file__).parent / "web", html=True))
