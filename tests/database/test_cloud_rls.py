#!/usr/bin/env python3
"""Behavioural RLS proof for the owner-public catalogue (0001_init.sql).

Starts a throwaway local PostgreSQL (via the `pgserver` pip package —
no Supabase project is touched), applies the Supabase-shaped stubs in
harness.sql plus the real 0001_init migration, then verifies the role
matrix against public.cloud_tracks and storage.objects:

  anon                 SELECT only; every write is denied by grant/RLS
  authenticated        SELECT; INSERT denied by RLS, UPDATE/DELETE of an
                       owner row affect 0 rows (no owner claim in JWT)
  authenticated+owner  INSERT/UPDATE/DELETE succeed (app_metadata.role)

Usage:  python3 tests/database/test_cloud_rls.py
Exit code 0 only if every check passes.
"""

from __future__ import annotations

import json
import sys
import tempfile
import uuid
from pathlib import Path

import pgserver
import psycopg

ROOT = Path(__file__).resolve().parents[2]
HARNESS = Path(__file__).resolve().parent / "harness.sql"
INIT = ROOT / "supabase" / "migrations" / "0001_init.sql"

OWNER_ID = uuid.UUID("11111111-1111-4111-8111-111111111111")
VISITOR_ID = uuid.UUID("22222222-2222-4222-8222-222222222222")
TRACK_ID = uuid.UUID("33333333-3333-4333-8333-333333333333")
TRACK2_ID = uuid.UUID("44444444-4444-4444-8444-444444444444")
STORAGE_PATH = f"{TRACK_ID}.mp3"

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, fn) -> None:
    try:
        fn()
    except Exception as exc:  # noqa: BLE001 - report and continue
        RESULTS.append((name, False, f"{type(exc).__name__}: {exc}"))
        print(f"FAIL  {name}\n      {type(exc).__name__}: {exc}")
    else:
        RESULTS.append((name, True, ""))
        print(f"PASS  {name}")


def require(cond: bool, message: str) -> None:
    if not cond:
        raise AssertionError(message)


def expect_denied(fn, label: str = "") -> str:
    try:
        fn()
    except psycopg.Error as exc:
        return str(exc)
    raise AssertionError(f"expected denial [{label}], but the statement succeeded")


class Actor:
    """One connection impersonating a Supabase role + JWT claims."""

    def __init__(self, uri: str, role: str, claims: dict):
        self.conn = psycopg.connect(uri, autocommit=True)
        self.conn.execute(f"set role {role}")
        self.conn.execute(
            "select set_config('request.jwt.claims', %s, false)", (json.dumps(claims),)
        )

    def one(self, sql: str, params=()):
        row = self.conn.execute(sql, params).fetchone()
        return row[0] if row else None

    def exec(self, sql: str, params=()):
        return self.conn.execute(sql, params)


def insert_track_sql(track_id: uuid.UUID = TRACK_ID) -> str:
    return (
        "insert into public.cloud_tracks (id, title, artist, album, fingerprint, "
        f"file_size, storage_path) values ('{track_id}', 'RLS Probe', 'Tester', "
        f"'Matrix', 'fp-{track_id}', 1024, '{track_id}.mp3')"
    )


def main() -> int:
    tmpdir = tempfile.mkdtemp(prefix="mymusic-cloud-rls-")
    server = pgserver.get_server(tmpdir)
    uri = server.get_uri()
    print(f"Local PostgreSQL up at {uri}\n")

    server.psql("\\set ON_ERROR_STOP on\n" + HARNESS.read_text())
    # Real Supabase provides auth.jwt(); the shared harness only stubs
    # auth.uid(), so add theSupabase-shaped jwt() before 0001_init.sql.
    server.psql(
        """
        create or replace function auth.jwt()
        returns jsonb language sql stable
        as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
        grant execute on function auth.jwt() to public;
        """
    )
    server.psql("\\set ON_ERROR_STOP on\n" + INIT.read_text())

    admin = psycopg.connect(uri, autocommit=True)
    sup = Actor.__new__(Actor)
    sup.conn = admin

    anon = Actor(uri, "anon", {})
    visitor = Actor(uri, "authenticated", {"sub": str(VISITOR_ID), "role": "authenticated"})
    owner = Actor(
        uri,
        "authenticated",
        {
            "sub": str(OWNER_ID),
            "role": "authenticated",
            "app_metadata": {"role": "owner"},
        },
    )

    # --- fixtures (superuser bypasses RLS, like the postgres role) ---
    sup.exec(insert_track_sql())

    def t_anon_selects_catalogue():
        rows = anon.exec("select id from public.cloud_tracks").fetchall()
        require(len(rows) == 1, f"anon should read the catalogue, got {rows}")

    def t_anon_cannot_insert_track():
        expect_denied(lambda: anon.exec(insert_track_sql(TRACK2_ID)), "anon insert cloud_tracks")

    def t_anon_cannot_update_track():
        expect_denied(
            lambda: anon.exec("update public.cloud_tracks set title = 'Hacked'"),
            "anon update cloud_tracks",
        )

    def t_anon_cannot_delete_track():
        expect_denied(lambda: anon.exec("delete from public.cloud_tracks"), "anon delete cloud_tracks")

    def t_visitor_cannot_insert_track():
        expect_denied(
            lambda: visitor.exec(insert_track_sql(TRACK2_ID)),
            "non-owner insert cloud_tracks",
        )

    def t_visitor_cannot_update_owner_row():
        cur = visitor.exec("update public.cloud_tracks set title = 'Hacked'")
        require(cur.rowcount == 0, f"non-owner update should touch 0 rows, touched {cur.rowcount}")

    def t_visitor_cannot_delete_owner_row():
        cur = visitor.exec("delete from public.cloud_tracks")
        require(cur.rowcount == 0, f"non-owner delete should touch 0 rows, touched {cur.rowcount}")

    def t_owner_insert_update_delete_track():
        owner.exec(insert_track_sql(TRACK2_ID))
        cur = owner.exec(
            "update public.cloud_tracks set title = 'Renamed' where id = %s", (str(TRACK2_ID),)
        )
        require(cur.rowcount == 1, "owner update should affect 1 row")
        cur = owner.exec("delete from public.cloud_tracks where id = %s", (str(TRACK2_ID),))
        require(cur.rowcount == 1, "owner delete should affect 1 row")

    def t_anon_cannot_write_storage():
        expect_denied(
            lambda: anon.exec(
                "insert into storage.objects (bucket_id, name, owner) values ('music', %s, %s)",
                (STORAGE_PATH, str(VISITOR_ID)),
            ),
            "anon insert storage.objects",
        )

    def t_anon_reads_storage():
        rows = anon.exec("select name from storage.objects where bucket_id = 'music'").fetchall()
        require(rows == [], f"anon storage read should work (empty), got {rows}")

    def t_visitor_cannot_insert_storage():
        expect_denied(
            lambda: visitor.exec(
                "insert into storage.objects (bucket_id, name, owner) values ('music', %s, %s)",
                (STORAGE_PATH, str(VISITOR_ID)),
            ),
            "non-owner insert storage.objects",
        )

    def t_owner_storage_roundtrip():
        owner.exec(
            "insert into storage.objects (bucket_id, name, owner) values ('music', %s, %s)",
            (STORAGE_PATH, str(OWNER_ID)),
        )
        # Non-owner still cannot delete the owner's object.
        cur = visitor.exec("delete from storage.objects where name = %s", (STORAGE_PATH,))
        require(cur.rowcount == 0, "non-owner storage delete should touch 0 rows")
        cur = owner.exec("delete from storage.objects where name = %s", (STORAGE_PATH,))
        require(cur.rowcount == 1, "owner storage delete should affect 1 row")

    def t_catalogue_unchanged_after_attacks():
        titles = sup.exec("select title from public.cloud_tracks order by id").fetchall()
        require(titles == [("RLS Probe",)], f"catalogue mutated by denied writes: {titles}")

    for name, fn in [
        ("anon can SELECT the public catalogue", t_anon_selects_catalogue),
        ("anon cannot INSERT cloud_tracks", t_anon_cannot_insert_track),
        ("anon cannot UPDATE cloud_tracks", t_anon_cannot_update_track),
        ("anon cannot DELETE cloud_tracks", t_anon_cannot_delete_track),
        ("signed-in non-owner cannot INSERT cloud_tracks (RLS)", t_visitor_cannot_insert_track),
        ("signed-in non-owner UPDATE touches 0 owner rows", t_visitor_cannot_update_owner_row),
        ("signed-in non-owner DELETE touches 0 owner rows", t_visitor_cannot_delete_owner_row),
        ("owner (app_metadata.role) can INSERT/UPDATE/DELETE cloud_tracks", t_owner_insert_update_delete_track),
        ("anon cannot INSERT into storage.objects", t_anon_cannot_write_storage),
        ("anon can SELECT storage.objects (public bucket)", t_anon_reads_storage),
        ("signed-in non-owner cannot INSERT storage.objects (RLS)", t_visitor_cannot_insert_storage),
        ("owner storage roundtrip; non-owner delete blocked", t_owner_storage_roundtrip),
        ("catalogue unchanged after all denied writes", t_catalogue_unchanged_after_attacks),
    ]:
        check(name, fn)

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
