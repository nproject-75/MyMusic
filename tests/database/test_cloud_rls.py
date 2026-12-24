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
STORAGE1 = ROOT / "supabase" / "migrations" / "0001_storage.sql"
STORAGE2 = ROOT / "supabase" / "migrations" / "0002_storage.sql"
FRIENDS = ROOT / "supabase" / "migrations" / "0002_friend_accounts.sql"
SOCIAL = ROOT / "supabase" / "migrations" / "0003_friend_social.sql"

OWNER_ID = uuid.UUID("11111111-1111-4111-8111-111111111111")
VISITOR_ID = uuid.UUID("22222222-2222-4222-8222-222222222222")
TRACK_ID = uuid.UUID("33333333-3333-4333-8333-333333333333")
TRACK2_ID = uuid.UUID("44444444-4444-4444-8444-444444444444")
STORAGE_PATH = f"{TRACK_ID}.mp3"
ALICE = uuid.UUID("55555555-5555-4555-8555-555555555555")
BOB = uuid.UUID("66666666-6666-4666-8666-666666666666")
CAROL = uuid.UUID("77777777-7777-4777-8777-777777777777")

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
    # Storage DDL is split into its own guarded files (hosted postgres
    # cannot CREATE POLICY on storage.objects — 42501). Locally the
    # superuser SET LOCAL ROLEs to supabase_storage_admin, so these run.
    server.psql("\\set ON_ERROR_STOP on\n" + STORAGE1.read_text())
    # 0002 adds friend accounts AFTER 0001 without altering B tables.
    server.psql("\\set ON_ERROR_STOP on\n" + FRIENDS.read_text())
    server.psql("\\set ON_ERROR_STOP on\n" + STORAGE2.read_text())
    server.psql("\\set ON_ERROR_STOP on\n" + SOCIAL.read_text())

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

    alice = Actor(uri, "authenticated", {"sub": str(ALICE), "role": "authenticated"})
    bob = Actor(uri, "authenticated", {"sub": str(BOB), "role": "authenticated"})
    carol = Actor(uri, "authenticated", {"sub": str(CAROL), "role": "authenticated"})

    # Auth users inserted as superuser; the 0002 trigger auto-creates
    # profiles (alice/bob carry usernames in metadata, carol does not).
    sup.exec(
        "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
        (str(ALICE), "alice@example.test", json.dumps({"username": "alice", "display_name": "Alice A"})),
    )
    sup.exec(
        "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
        (str(BOB), "bob@example.test", json.dumps({"username": "bob", "display_name": "Bob B"})),
    )
    sup.exec(
        "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
        (str(CAROL), "carol@example.test", json.dumps({})),
    )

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


    # ---------------- 0002: friend accounts foundation ----------------

    NEW_TABLES = ["profiles", "user_favorites", "user_playlists", "listening_history",
                  "friendships", "friend_requests", "blocks"]

    def f_trigger_creates_profiles():
        rows = {str(k): v for k, v in sup.exec("select id, username from public.profiles").fetchall()}
        require(rows.get(str(ALICE)) == "alice", f"alice username from metadata: {rows}")
        require(rows.get(str(BOB)) == "bob", f"bob username from metadata: {rows}")
        carol_name = rows.get(str(CAROL), "")
        require(carol_name.startswith("user_") and len(carol_name) == 13,
                f"carol fallback handle expected, got {carol_name!r}")

    def f_anon_denied_new_tables():
        for table in NEW_TABLES:
            expect_denied(lambda t=table: anon.exec(f"select * from public.{t}"), f"anon select {table}")
            expect_denied(lambda t=table: anon.exec(f"insert into public.{t} default values"), f"anon insert {table}")

    def f_profile_isolation():
        seen = bob.exec("select username from public.profiles").fetchall()
        require(len(seen) >= 3, f"authenticated can read profiles for discovery: {seen}")
        cur = alice.exec("update public.profiles set display_name = 'Alice2' where id = %s", (str(ALICE),))
        require(cur.rowcount == 1, "alice updates own profile")
        cur = alice.exec("update public.profiles set display_name = 'Hacked' where id = %s", (str(BOB),))
        require(cur.rowcount == 0, "alice cannot update bob's profile")

    def f_profile_insert_own_only():
        sup.exec("delete from public.profiles where id = %s", (str(ALICE),))
        alice.exec("insert into public.profiles (id, username) values (%s, 'alice2')", (str(ALICE),))
        expect_denied(
            lambda: alice.exec(
                "insert into public.profiles (id, username) values (%s, 'alice3')", (str(BOB),)),
            "alice inserting bob's profile")

    def f_username_rules():
        expect_denied(lambda: alice.exec(
            "update public.profiles set username = 'bob' where id = %s", (str(ALICE),)), "duplicate username")
        expect_denied(lambda: alice.exec(
            "update public.profiles set username = 'Ab' where id = %s", (str(ALICE),)), "short/uppercase username")
        expect_denied(lambda: alice.exec(
            "update public.profiles set username = 'bad-name!' where id = %s", (str(ALICE),)), "illegal chars")

    def f_favorites_isolation():
        alice.exec("insert into public.user_favorites (user_id, track_ref) values (%s, 'cloud:t1')", (str(ALICE),))
        require(bob.exec("select count(*) from public.user_favorites").fetchone()[0] == 0,
                "bob sees none of alice's favorites")
        cur = bob.exec("update public.user_favorites set deleted_at = now() where track_ref = 'cloud:t1'")
        require(cur.rowcount == 0, "bob cannot tombstone alice's favorite")
        cur = alice.exec("update public.user_favorites set deleted_at = now() where track_ref = 'cloud:t1'")
        require(cur.rowcount == 1, "alice tombstones her own favorite")

    def f_playlists_and_history_isolation():
        alice.exec("insert into public.user_playlists (user_id, name, track_refs) values (%s, 'Mix', ARRAY['cloud:t1'])", (str(ALICE),))
        require(bob.exec("select count(*) from public.user_playlists").fetchone()[0] == 0,
                "bob sees none of alice's playlists")
        cur = bob.exec("update public.user_playlists set name = 'Hacked'")
        require(cur.rowcount == 0, "bob cannot update alice's playlist")
        alice.exec("insert into public.listening_history (user_id, track_ref, seconds) values (%s, 'cloud:t1', 42)", (str(ALICE),))
        expect_denied(lambda: alice.exec(
            "insert into public.listening_history (user_id, track_ref) values (%s, 'cloud:t2')", (str(BOB),)),
            "alice forging bob history row")
        require(bob.exec("select count(*) from public.listening_history").fetchone()[0] == 0,
                "bob history still empty")

    def f_request_accept_flow():
        rid = alice.exec(
            "insert into public.friend_requests (from_id, to_id) values (%s, %s) returning id",
            (str(ALICE), str(BOB))).fetchone()[0]
        expect_denied(lambda: alice.exec("select public.respond_request(%s, true)", (str(rid),)),
                      "sender cannot accept own request")
        outcome = bob.exec("select public.respond_request(%s, true)", (str(rid),)).fetchone()[0]
        require(outcome == "accepted", f"expected accepted, got {outcome}")
        lo, hi = (str(ALICE), str(BOB)) if str(ALICE) < str(BOB) else (str(BOB), str(ALICE))
        rows = bob.exec("select user_id, friend_id from public.friendships").fetchall()
        require([(str(a), str(b)) for a, b in rows] == [(lo, hi)], f"canonical friendship row: {rows}")
        expect_denied(lambda: bob.exec("select public.respond_request(%s, true)", (str(rid),)),
                      "responding twice")

    def f_request_decline_flow():
        rid = carol.exec(
            "insert into public.friend_requests (from_id, to_id) values (%s, %s) returning id",
            (str(CAROL), str(ALICE))).fetchone()[0]
        outcome = alice.exec("select public.respond_request(%s, false)", (str(rid),)).fetchone()[0]
        require(outcome == "declined", f"expected declined, got {outcome}")
        n = sup.one("select count(*) from public.friendships where user_id in (%s, %s) and friend_id in (%s, %s)",
                    (str(ALICE), str(CAROL), str(ALICE), str(CAROL)))
        require(n == 0, "decline creates no friendship")

    def f_block_severs_friendship():
        alice.exec("insert into public.blocks (blocker_id, blocked_id) values (%s, %s)", (str(ALICE), str(BOB)))
        n = sup.one("select count(*) from public.friendships")
        require(n == 0, f"block must sever the friendship, {n} rows remain")
        # A pending request from a blocked user cannot be accepted.
        rid = carol.exec(
            "insert into public.friend_requests (from_id, to_id) values (%s, %s) returning id",
            (str(CAROL), str(BOB))).fetchone()[0]
        bob.exec("insert into public.blocks (blocker_id, blocked_id) values (%s, %s)", (str(BOB), str(CAROL)))
        outcome = bob.exec("select public.respond_request(%s, true)", (str(rid),)).fetchone()[0]
        require(outcome == "blocked", f"expected blocked, got {outcome}")
        status = sup.one("select status from public.friend_requests where id = %s", (str(rid),))
        require(status == "declined", f"blocked request ends declined, got {status}")

    def f_avatars_bucket():
        alice.exec(
            "insert into storage.objects (bucket_id, name, owner) values ('avatars', %s, %s)",
            (f"{ALICE}/me.png", str(ALICE)))
        expect_denied(lambda: alice.exec(
            "insert into storage.objects (bucket_id, name, owner) values ('avatars', %s, %s)",
            (f"{BOB}/me.png", str(ALICE))), "writing under bob's prefix")
        expect_denied(lambda: anon.exec(
            "insert into storage.objects (bucket_id, name, owner) values ('avatars', %s, %s)",
            (f"{ALICE}/evil.png", str(ALICE))), "anon avatar write")
        visible = bob.exec("select name from storage.objects where bucket_id = 'avatars'").fetchall()
        require(len(visible) >= 1, "authenticated users can read avatars")
        anon_visible = anon.exec("select name from storage.objects where bucket_id = 'avatars'").fetchall()
        require(anon_visible == [], "anon cannot read the private avatars bucket")

    def f_delete_my_account_cascades():
        expect_denied(lambda: anon.exec("select public.delete_my_account()"), "anon delete_my_account")
        carol.exec("insert into public.user_favorites (user_id, track_ref) values (%s, 'cloud:gone')", (str(CAROL),))
        carol.exec("insert into public.user_playlists (user_id, name) values (%s, 'Gone')", (str(CAROL),))
        carol.exec("insert into public.listening_history (user_id, track_ref) values (%s, 'cloud:gone')", (str(CAROL),))
        carol.exec("select public.delete_my_account()")
        require(sup.one("select count(*) from auth.users where id = %s", (str(CAROL),)) == 0, "auth row deleted")
        for table in ["profiles", "user_favorites", "user_playlists", "listening_history", "friend_requests", "blocks"]:
            col = "id" if table == "profiles" else ("blocker_id" if table == "blocks" else
                  "from_id" if table == "friend_requests" else "user_id")
            n = sup.one(f"select count(*) from public.{table} where {col} = %s", (str(CAROL),))
            require(n == 0, f"{table} rows cascaded for carol, found {n}")

    for name, fn in [
        ("0002 trigger auto-creates profiles (metadata + fallback handle)", f_trigger_creates_profiles),
        ("anon denied on SELECT/INSERT for every 0002 table", f_anon_denied_new_tables),
        ("profiles: authenticated read, own-row update only", f_profile_isolation),
        ("profiles: INSERT own row only", f_profile_insert_own_only),
        ("profiles: username uniqueness + shape CHECK", f_username_rules),
        ("user_favorites: own-row isolation + tombstone", f_favorites_isolation),
        ("user_playlists/listening_history: own-row isolation", f_playlists_and_history_isolation),
        ("friend requests: recipient-only atomic accept + canonical pair", f_request_accept_flow),
        ("friend requests: decline creates no friendship", f_request_decline_flow),
        ("blocks sever friendship (trigger + respond RPC)", f_block_severs_friendship),
        ("avatars bucket: private, authenticated read, own-prefix writes", f_avatars_bucket),
        ("delete_my_account: anon denied, cascades all user rows", f_delete_my_account_cascades),
    ]:
        check(name, fn)


    # ---------------- 0003: friends social layer ----------------

    DAVE = uuid.UUID("88888888-8888-4888-8888-888888888888")
    ERIN = uuid.UUID("99999999-9999-4999-8999-999999999999")
    sup.exec(
        "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
        (str(DAVE), "dave@example.test", json.dumps({"username": "dave", "display_name": "Dave D"})),
    )
    sup.exec(
        "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
        (str(ERIN), "erin@example.test", json.dumps({"username": "erin", "display_name": "Erin E"})),
    )
    dave = Actor(uri, "authenticated", {"sub": str(DAVE), "role": "authenticated"})
    erin = Actor(uri, "authenticated", {"sub": str(ERIN), "role": "authenticated"})

    def search_state(actor, query, target_id):
        rows = actor.exec("select id, is_self, friendship_state from public.search_users_by_username(%s)", (query,)).fetchall()
        for rid, is_self, state in rows:
            if str(rid) == str(target_id):
                return is_self, state
        return None

    def s_search_rpc_states():
        expect_denied(lambda: anon.exec("select * from public.search_users_by_username('dav')"), "anon search RPC")
        require(alice.exec("select * from public.search_users_by_username('a')").fetchall() == [],
                "query shorter than 2 chars returns nothing")
        require(search_state(alice, "dav", DAVE) == (False, "none"), "dave starts as none for alice")
        require(search_state(alice, "ali", ALICE) == (True, "self"), "alice finds herself as self")
        # dave -> alice request flips both sides' states.
        rid = dave.exec(
            "insert into public.friend_requests (from_id, to_id) values (%s, %s) returning id",
            (str(DAVE), str(ALICE))).fetchone()[0]
        require(search_state(alice, "dav", DAVE) == (False, "request_received"), "alice sees request_received")
        require(search_state(dave, "ali", ALICE) == (False, "request_sent"), "dave sees request_sent")
        globals()["DAVE_REQ"] = rid

    def s_request_lifecycle_and_play_count():
        rid = globals()["DAVE_REQ"]
        # dave plays 3 songs; alice (not yet friends) cannot see the count.
        for i in range(3):
            dave.exec("insert into public.listening_history (user_id, track_ref) values (%s, %s)", (str(DAVE), f"cloud:p{i}"))
        expect_denied(lambda: alice.exec("select public.friend_play_count(%s)", (str(DAVE),)), "non-friend play count")
        require(dave.one("select public.friend_play_count(%s)", (str(DAVE),)) == 3, "self play count = 3")
        outcome = alice.exec("select public.respond_request(%s, true)", (str(rid),)).fetchone()[0]
        require(outcome == "accepted", f"accept outcome {outcome}")
        require(search_state(alice, "dav", DAVE) == (False, "friends"), "state friends after accept")
        require(alice.one("select public.friend_play_count(%s)", (str(DAVE),)) == 3, "friend play count = 3")

    def s_cancel_rules():
        rid = erin.exec(
            "insert into public.friend_requests (from_id, to_id) values (%s, %s) returning id",
            (str(ERIN), str(ALICE))).fetchone()[0]
        expect_denied(lambda: alice.exec("select public.cancel_friend_request(%s)", (str(rid),)), "recipient cannot cancel")
        expect_denied(lambda: anon.exec("select public.cancel_friend_request(%s)", (str(rid),)), "anon cannot cancel")
        # An already-handled (accepted) request cannot be cancelled either.
        expect_denied(lambda: dave.exec("select public.cancel_friend_request(%s)", (str(globals()["DAVE_REQ"]),)),
                      "cancel of accepted request")
        outcome = erin.exec("select public.cancel_friend_request(%s)", (str(rid),)).fetchone()[0]
        require(outcome == "cancelled", f"cancel outcome {outcome}")
        require(sup.one("select status from public.friend_requests where id = %s", (str(rid),)) == "declined",
                "cancelled request ends declined")
        expect_denied(lambda: erin.exec("select public.cancel_friend_request(%s)", (str(rid),)), "double cancel")
        require(search_state(alice, "eri", ERIN) == (False, "none"), "state back to none after cancel")

    def s_block_severs_and_hides_count():
        alice.exec("insert into public.blocks (blocker_id, blocked_id) values (%s, %s)", (str(ALICE), str(DAVE)))
        require(sup.one("select count(*) from public.friendships where (user_id=%s and friend_id=%s) or (user_id=%s and friend_id=%s)",
                        (str(ALICE), str(DAVE), str(DAVE), str(ALICE))) == 0, "block severs friendship")
        require(search_state(alice, "dav", DAVE) == (False, "blocked"), "search reports blocked")
        expect_denied(lambda: alice.exec("select public.friend_play_count(%s)", (str(DAVE),)), "ex-friend play count after block")

    def s_anon_denied_new_rpcs():
        expect_denied(lambda: anon.exec("select public.friend_play_count(%s)", (str(DAVE),)), "anon play count")
        expect_denied(lambda: anon.exec("select public.cancel_friend_request(%s)", (str(globals()["DAVE_REQ"]),)), "anon cancel")

    for name, fn in [
        ("0003 search RPC: states self/none/received/sent, min-2, anon denied", s_search_rpc_states),
        ("0003 lifecycle: accept -> friends; play count friends-only", s_request_lifecycle_and_play_count),
        ("0003 cancel: sender-only pending; recipient/anon/double denied", s_cancel_rules),
        ("0003 block severs friendship, hides play count, search=blocked", s_block_severs_and_hides_count),
        ("0003 anon denied on cancel/play-count RPCs", s_anon_denied_new_rpcs),
    ]:
        check(name, fn)

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
