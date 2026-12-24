#!/usr/bin/env python3
"""Phase 1 database security tests against a throwaway local PostgreSQL.

Starts a real PostgreSQL server in a temp directory (via the `pgserver`
pip package -- no Supabase link, no remote project is touched), applies
tests/database/harness.sql (Supabase-shaped auth/storage stubs), then
every migration in supabase/migrations/ in order, then runs the RLS role
matrix, sharing/revocation, quota accounting and true two-connection
concurrency tests.

Usage:
    python3 tests/database/run_local_tests.py
    # or, with environment setup handled for you:
    tests/database/run.sh

Exit code 0 only if every check passes. A JSON summary is written to
tests/database/last-run.json and a human-readable one printed to stdout.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import traceback
import uuid
from pathlib import Path

import pgserver
import psycopg

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "supabase" / "migrations"
HARNESS = Path(__file__).resolve().parent / "harness.sql"

# Fixed actor ids so the matrix is readable in failure output.
ALICE = uuid.UUID("11111111-1111-1111-1111-111111111111")  # track owner / group owner
BOB = uuid.UUID("22222222-2222-2222-2222-222222222222")    # group member (friend)
CAROL = uuid.UUID("33333333-3333-3333-3333-333333333333")  # group admin
DAVE = uuid.UUID("44444444-4444-4444-4444-444444444444")   # outsider (authenticated)
EVE = uuid.UUID("55555555-5555-5555-5555-555555555555")    # platform admin, not in group
FRANK = uuid.UUID("66666666-6666-6666-6666-666666666666")  # spare user
GINA = uuid.UUID("77777777-7777-7777-7777-777777777777")   # concurrency round 1
HENRY = uuid.UUID("88888888-8888-8888-8888-888888888888")  # concurrency round 1
IVAN = uuid.UUID("99999999-9999-9999-9999-999999999999")   # concurrency round 2

MIB = 1024 * 1024
TEN_MIB = 10 * MIB

RESULTS: list[dict] = []
FIXTURE: dict = {}


def check(name: str, fn) -> None:
    try:
        fn()
    except Exception as exc:  # noqa: BLE001 - record and continue the matrix
        RESULTS.append({"name": name, "status": "FAIL", "detail": f"{type(exc).__name__}: {exc}"})
        print(f"FAIL  {name}\n      {type(exc).__name__}: {exc}")
    else:
        RESULTS.append({"name": name, "status": "PASS"})
        print(f"PASS  {name}")


def require(cond: bool, message: str) -> None:
    if not cond:
        raise AssertionError(message)


def expect_denied(fn, needle: str | None = None, label: str = "") -> str:
    """Run fn; it must raise a database error (optionally matching text)."""
    try:
        fn()
    except psycopg.Error as exc:
        text = str(exc)
        if needle is not None:
            require(needle in text, f"expected error containing {needle!r}, got: {text}")
        return text
    raise AssertionError(f"expected denial [{label}], but the statement succeeded")


class Actor:
    """One database connection impersonating a Supabase role + JWT."""

    def __init__(self, uri: str, role: str, user_id: uuid.UUID | None):
        self.conn = psycopg.connect(uri, autocommit=True)
        self.conn.execute(f"set role {role}")
        if user_id is not None:
            claims = json.dumps({"sub": str(user_id), "role": role})
        else:
            claims = "{}"
        self.conn.execute("select set_config('request.jwt.claims', %s, false)", (claims,))

    def one(self, sql: str, params=()):
        row = self.conn.execute(sql, params).fetchone()
        return row[0] if row else None

    def all(self, sql: str, params=()):
        return self.conn.execute(sql, params).fetchall()

    def exec(self, sql: str, params=()):
        return self.conn.execute(sql, params)


def make_track(owner: Actor, owner_id: uuid.UUID, track_id: uuid.UUID,
               size: int, title: str) -> None:
    """Full Phase 1 upload flow: reserve -> storage object -> track row."""
    owner.exec("select public.reserve_storage(%s, %s)", (str(track_id), size))
    path = f"{owner_id}/{track_id}"
    owner.exec(
        "insert into storage.objects (bucket_id, name, owner, metadata) "
        "values ('music', %s, %s, jsonb_build_object('size', %s))",
        (path, str(owner_id), size),
    )
    owner.exec(
        "insert into public.tracks (id, owner_id, title, mime_type, file_name, "
        "file_size_bytes, storage_path) values (%s, %s, %s, 'audio/mpeg', %s, %s, %s)",
        (str(track_id), str(owner_id), title, f"{title}.mp3", size, path),
    )


def counter_for(admin: Actor, user_id: uuid.UUID) -> tuple[int, int]:
    row = admin.one(
        "select (reserved_bytes, used_bytes)::text from public.quota_counters where user_id = %s",
        (str(user_id),),
    )
    vals = row.strip("()").split(",")
    return int(vals[0]), int(vals[1])


def main() -> int:
    tmpdir = tempfile.mkdtemp(prefix="mymusic-pg-")
    server = pgserver.get_server(tmpdir)
    uri = server.get_uri()
    print(f"Local PostgreSQL up at {uri}\n")

    # Harness stubs first, then the real migrations in order. ON_ERROR_STOP
    # makes any migration error abort the run loudly instead of silently
    # leaving a half-applied schema behind.
    server.psql("\\set ON_ERROR_STOP on\n" + HARNESS.read_text())
    # 0001_init.sql is the standalone SQL-editor script for the owner-public
    # model (public-read bucket). It intentionally conflicts with the
    # legacy private-sharing history below, so it is not part of it.
    migration_files = sorted(
        p for p in MIGRATIONS.glob("*.sql") if p.name != "0001_init.sql"
    )
    require(bool(migration_files), "no migrations found")
    for path in migration_files:
        print(f"applying {path.name}")
        server.psql("\\set ON_ERROR_STOP on\n" + path.read_text())

    # Admin connection: plain superuser (no SET ROLE), bypasses RLS like
    # the `postgres` role does in Supabase. Used for fixture setup and for
    # asserting ground-truth counters/config.
    admin_conn = psycopg.connect(uri, autocommit=True)
    admin = Actor.__new__(Actor)
    admin.conn = admin_conn

    actors = {
        "alice": Actor(uri, "authenticated", ALICE),
        "bob": Actor(uri, "authenticated", BOB),
        "carol": Actor(uri, "authenticated", CAROL),
        "dave": Actor(uri, "authenticated", DAVE),
        "eve": Actor(uri, "authenticated", EVE),
        "frank": Actor(uri, "authenticated", FRANK),
        "anon": Actor(uri, "anon", None),
    }
    alice, bob, carol, dave, eve = (actors[k] for k in ("alice", "bob", "carol", "dave", "eve"))

    def setup_users() -> None:
        for uid, name in [
            (ALICE, "alice"), (BOB, "bob"), (CAROL, "carol"), (DAVE, "dave"),
            (EVE, "eve"), (FRANK, "frank"), (GINA, "gina"), (HENRY, "henry"),
            (IVAN, "ivan"),
        ]:
            admin.exec(
                "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
                (str(uid), f"{name}@example.test", json.dumps({"display_name": name.title()})),
            )
        # Eve is a platform admin. The flag must grant her nothing (below).
        admin.exec("update public.profiles set is_platform_admin = true where id = %s", (str(EVE),))
        # Auth trigger created profiles + quota counters for everyone.
        require(admin.one("select count(*) from public.profiles") == 9, "expected 9 profiles")
        require(admin.one("select count(*) from public.quota_counters") == 9, "expected 9 quota counters")

    def setup_group_and_tracks() -> None:
        gid = uuid.UUID("a1111111-1111-1111-1111-111111111111")
        alice.exec(
            "insert into public.groups (id, name, owner_id) values (%s, 'Road trip crew', %s)",
            (str(gid), str(ALICE)),
        )
        alice.exec(
            "insert into public.group_members (group_id, user_id, role, invited_by) "
            "values (%s, %s, 'member', %s), (%s, %s, 'admin', %s)",
            (str(gid), str(BOB), str(ALICE), str(gid), str(CAROL), str(ALICE)),
        )

        t_priv = uuid.UUID("b1111111-1111-1111-1111-111111111111")
        t_shared = uuid.UUID("b2222222-2222-2222-2222-222222222222")
        make_track(alice, ALICE, t_priv, TEN_MIB, "Private demo")
        make_track(alice, ALICE, t_shared, TEN_MIB, "Shared anthem")
        FIXTURE.update(group_id=gid, t_priv=t_priv, t_shared=t_shared)

        alice.exec(
            "insert into public.group_song_access (track_id, group_id, shared_by) values (%s, %s, %s)",
            (str(t_shared), str(gid), str(ALICE)),
        )

    def visible_track_ids(actor: Actor) -> set[str]:
        try:
            rows = actor.all("select id::text from public.tracks")
        except psycopg.Error:
            return set()
        return {r[0] for r in rows}

    def visible_object_names(actor: Actor) -> set[str]:
        try:
            rows = actor.all("select name from storage.objects where bucket_id = 'music'")
        except psycopg.Error:
            return set()
        return {r[0] for r in rows}

    # ------------------------------------------------------------------
    check("setup: auth users get profiles + quota counters via triggers", setup_users)
    check("setup: group, owner membership, tracks, no-copy share", setup_group_and_tracks)

    def t_private_track_isolation():
        priv, shared = str(FIXTURE["t_priv"]), str(FIXTURE["t_shared"])
        require(visible_track_ids(alice) == {priv, shared}, "owner must see both tracks")
        require(visible_track_ids(bob) == {shared}, "group member sees only shared track")
        require(visible_track_ids(carol) == {shared}, "group admin sees only shared track")
        require(visible_track_ids(dave) == set(), "outsider sees no tracks")
        require(visible_track_ids(eve) == set(), "platform admin sees no tracks")
        require(visible_track_ids(actors["anon"]) == set(), "anon sees no tracks")

    check("rls: private track readable only by its owner", t_private_track_isolation)

    def t_storage_object_isolation():
        priv_path = f"{ALICE}/{FIXTURE['t_priv']}"
        shared_path = f"{ALICE}/{FIXTURE['t_shared']}"
        require(visible_object_names(alice) == {priv_path, shared_path}, "owner sees both objects")
        require(visible_object_names(bob) == {shared_path}, "member sees shared object only")
        require(visible_object_names(carol) == {shared_path}, "group admin sees shared object only")
        require(visible_object_names(dave) == set(), "outsider sees no objects")
        require(visible_object_names(eve) == set(), "platform admin sees no objects")
        require(visible_object_names(actors["anon"]) == set(), "anon sees no objects")

    check("storage rls: private objects readable only by owner / share members", t_storage_object_isolation)

    def t_no_copy_sharing():
        require(admin.one("select count(*) from public.tracks") == 2, "sharing must not create track rows")
        require(admin.one("select count(*) from storage.objects where bucket_id = 'music'") == 2,
                "sharing must not create storage objects")
        require(admin.one("select count(*) from public.group_song_access") == 1, "one share row expected")

    check("sharing is no-copy (no extra track or object rows)", t_no_copy_sharing)

    def t_admin_cannot_share_or_take():
        gid, priv = str(FIXTURE["group_id"]), str(FIXTURE["t_priv"])
        # Group admin (carol) cannot share alice's private track.
        expect_denied(lambda: carol.exec(
            "insert into public.group_song_access (track_id, group_id, shared_by) values (%s, %s, %s)",
            (priv, gid, str(CAROL))))
        # Friend/member (bob) cannot share it either.
        expect_denied(lambda: bob.exec(
            "insert into public.group_song_access (track_id, group_id, shared_by) values (%s, %s, %s)",
            (priv, gid, str(BOB))))
        # Platform admin (eve) cannot read or delete it.
        require(eve.one("select count(*) from public.tracks where id = %s", (priv,)) == 0,
                "platform admin read a private track")
        cur = eve.exec("delete from public.tracks where id = %s", (priv,))
        require(cur.rowcount == 0, "platform admin deleted a private track")
        # Group admin cannot delete the owner's group (owner-only).
        cur = carol.exec("delete from public.groups where id = %s", (gid,))
        require(cur.rowcount == 0, "group admin deleted someone else's group")

    check("admins (group + platform) cannot read/share/delete friends' private songs", t_admin_cannot_share_or_take)

    def t_group_roster_rules():
        gid = str(FIXTURE["group_id"])
        require(bob.one("select count(*) from public.groups where id = %s", (gid,)) == 1, "member must see group")
        require(dave.one("select count(*) from public.groups where id = %s", (gid,)) == 0, "outsider must not see group")
        require(eve.one("select count(*) from public.groups where id = %s", (gid,)) == 0, "platform admin must not see group")
        # Outsider cannot add members; member cannot remove the admin.
        expect_denied(lambda: dave.exec(
            "insert into public.group_members (group_id, user_id, role, invited_by) values (%s, %s, 'member', %s)",
            (gid, str(FRANK), str(DAVE))), label="outsider adds member")
        cur = bob.exec("delete from public.group_members where group_id = %s and user_id = %s", (gid, str(CAROL)))
        require(cur.rowcount == 0, "plain member removed the group admin")
        # Owner cannot delete/demote their own owner membership (trigger).
        expect_denied(lambda: alice.exec(
            "delete from public.group_members where group_id = %s and user_id = %s", (gid, str(ALICE))), label="owner deletes own owner row")
        expect_denied(lambda: alice.exec(
            "update public.group_members set role = 'owner' where group_id = %s and user_id = %s", (gid, str(BOB))))
        # Non-owner cannot flip own profile into a platform admin.
        expect_denied(lambda: dave.exec("update public.profiles set is_platform_admin = true where id = %s", (str(DAVE),)))
        expect_denied(lambda: eve.exec("update public.profiles set is_platform_admin = false where id = %s", (str(EVE),)))

    check("groups: roster visibility, owner-only admin, protected owner row, no self-promotion", t_group_roster_rules)

    def t_favorites_and_history():
        shared, priv = str(FIXTURE["t_shared"]), str(FIXTURE["t_priv"])
        bob.exec("insert into public.favorites (user_id, track_id) values (%s, %s)", (str(BOB), shared))
        alice.exec("insert into public.favorites (user_id, track_id) values (%s, %s)", (str(ALICE), priv))
        expect_denied(lambda: bob.exec(
            "insert into public.favorites (user_id, track_id) values (%s, %s)", (str(BOB), priv)))
        expect_denied(lambda: dave.exec(
            "insert into public.favorites (user_id, track_id) values (%s, %s)", (str(DAVE), shared)))
        require(bob.one("select count(*) from public.favorites") == 1, "bob must see only his favorites")
        require(alice.one("select count(*) from public.favorites") == 1, "alice must see only her favorites")

        bob.exec("insert into public.listening_history (user_id, track_id) values (%s, %s)", (str(BOB), shared))
        alice.exec("insert into public.listening_history (user_id, track_id) values (%s, %s)", (str(ALICE), priv))
        expect_denied(lambda: bob.exec(
            "insert into public.listening_history (user_id, track_id) values (%s, %s)", (str(BOB), priv)))
        require(bob.one("select count(*) from public.listening_history") == 1, "bob must see only his history")
        require(carol.one("select count(*) from public.listening_history") == 0, "group admin must not see others' history")

    check("favorites + listening history: own rows only, insert requires track visibility", t_favorites_and_history)

    def t_revocation_and_reshare():
        gid, shared = str(FIXTURE["group_id"]), str(FIXTURE["t_shared"])
        alice.exec("delete from public.group_song_access where track_id = %s and group_id = %s", (shared, gid))
        require(str(FIXTURE["t_shared"]) not in visible_track_ids(bob), "revoked share must hide the track")
        require(f"{ALICE}/{shared}" not in visible_object_names(bob), "revoked share must hide the object")
        expect_denied(lambda: bob.exec(
            "insert into public.favorites (user_id, track_id) values (%s, %s)", (str(BOB), shared)))
        alice.exec(
            "insert into public.group_song_access (track_id, group_id, shared_by) values (%s, %s, %s)",
            (shared, gid, str(ALICE)))
        require(str(FIXTURE["t_shared"]) in visible_track_ids(bob), "re-share must restore access")

    check("revocation takes effect immediately; re-share restores access", t_revocation_and_reshare)

    def t_storage_write_requires_reservation():
        # No reservation -> object insert denied.
        ghost = uuid.uuid4()
        expect_denied(lambda: alice.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('music', %s, %s, jsonb_build_object('size', 1000))",
            (f"{ALICE}/{ghost}", str(ALICE))))
        # Someone else's prefix -> denied even with a reservation of their own.
        other = uuid.uuid4()
        bob.exec("select public.reserve_storage(%s, 1000)", (str(other),))
        expect_denied(lambda: bob.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('music', %s, %s, jsonb_build_object('size', 1000))",
            (f"{ALICE}/{other}", str(BOB))))
        require(bob.exec("select public.release_reservation(%s)", (str(other),)).fetchone()[0] is True,
                "bob should release his reservation")
        # Reservation size must match the object size.
        t3 = uuid.uuid4()
        alice.exec("select public.reserve_storage(%s, 2000)", (str(t3),))
        expect_denied(lambda: alice.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('music', %s, %s, jsonb_build_object('size', 9999))",
            (f"{ALICE}/{t3}", str(ALICE))))
        alice.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('music', %s, %s, jsonb_build_object('size', 2000))",
            (f"{ALICE}/{t3}", str(ALICE)))
        require(alice.exec("select public.release_reservation(%s)", (str(t3),)).fetchone()[0] is True,
                "alice should release the unused reservation")
        FIXTURE["t_orphan_path"] = f"{ALICE}/{t3}"

    check("storage writes: own prefix + held reservation + matching size required", t_storage_write_requires_reservation)

    def t_track_insert_requires_reservation():
        # Insert without reserving first.
        tid = uuid.uuid4()
        expect_denied(lambda: alice.exec(
            "insert into public.tracks (id, owner_id, title, mime_type, file_name, file_size_bytes, storage_path) "
            "values (%s, %s, 'No reservation', 'audio/mpeg', 'x.mp3', 1000, %s)",
            (str(tid), str(ALICE), f"{ALICE}/{tid}")), needle="reservation")
        # Size mismatch against the reservation.
        tid2 = uuid.uuid4()
        alice.exec("select public.reserve_storage(%s, 1000)", (str(tid2),))
        expect_denied(lambda: alice.exec(
            "insert into public.tracks (id, owner_id, title, mime_type, file_name, file_size_bytes, storage_path) "
            "values (%s, %s, 'Wrong size', 'audio/mpeg', 'y.mp3', 1001, %s)",
            (str(tid2), str(ALICE), f"{ALICE}/{tid2}")))
        alice.exec("select public.release_reservation(%s)", (str(tid2),))
        # Another user cannot spend alice's reservation.
        tid3 = uuid.uuid4()
        alice.exec("select public.reserve_storage(%s, 1000)", (str(tid3),))
        expect_denied(lambda: bob.exec(
            "insert into public.tracks (id, owner_id, title, mime_type, file_name, file_size_bytes, storage_path) "
            "values (%s, %s, 'Stolen slot', 'audio/mpeg', 'z.mp3', 1000, %s)",
            (str(tid3), str(BOB), f"{BOB}/{tid3}")))
        require(alice.exec("select public.release_reservation(%s)", (str(tid3),)).fetchone()[0] is True,
                "alice releases tid3")

    check("track insert: committed only against caller's own matching reservation", t_track_insert_requires_reservation)

    def t_quota_counters_not_client_writable():
        expect_denied(lambda: alice.exec("update public.quota_counters set used_bytes = 0 where user_id = %s", (str(ALICE),)))
        expect_denied(lambda: alice.exec(
            "insert into public.storage_reservations (user_id, track_id, size_bytes, expires_at) "
            "values (%s, %s, 1000, now() + interval '5 minutes')", (str(ALICE), str(uuid.uuid4()))))
        expect_denied(lambda: alice.exec("update public.app_config set personal_quota_bytes = 999999999999 where id"))
        expect_denied(lambda: alice.exec("select public.commit_reservation(%s, %s, 1000)", (str(uuid.uuid4()), str(ALICE))))

    check("quota tables + commit function are not client-writable", t_quota_counters_not_client_writable)

    def t_quota_boundaries_and_release():
        cfg = admin.all(
            "select provider_storage_limit_bytes, provider_headroom_bytes, max_file_bytes, "
            "personal_quota_bytes, shared_quota_bytes from public.app_config where id"
        )[0]
        limit, headroom, max_file, personal, _shared = cfg
        require(limit == 1073741824, f"provider limit must be 1 GiB, got {limit}")
        require(max_file == 52428800, f"max file must be 50 MiB, got {max_file}")
        require(personal == 209715200, f"free personal quota must be 200 MiB, got {personal}")
        # Oversize single file is rejected before any counter moves.
        expect_denied(lambda: alice.exec("select public.reserve_storage(%s, %s)", (str(uuid.uuid4()), max_file + 1)),
                      needle="max_file_bytes")
        reserved, used = counter_for(admin, ALICE)
        remaining = personal - reserved - used
        # A single reservation cannot exceed max_file_bytes, so fill the
        # quota in max-size chunks plus one exact-fit remainder chunk.
        exact_ids: list[uuid.UUID] = []
        left = remaining
        while left > 0:
            chunk = min(left, max_file)
            tid = uuid.uuid4()
            alice.exec("select public.reserve_storage(%s, %s)", (str(tid), chunk))
            exact_ids.append(tid)
            left -= chunk
        reserved2, _ = counter_for(admin, ALICE)
        require(reserved2 == reserved + remaining, "exact-fit reservations must succeed and count")
        expect_denied(lambda: alice.exec("select public.reserve_storage(%s, 1)", (str(uuid.uuid4()),)),
                      needle="personal_quota_exceeded")
        for tid in exact_ids:
            require(alice.exec("select public.release_reservation(%s)", (str(tid),)).fetchone()[0] is True,
                    "release of held reservation")
        reserved3, _ = counter_for(admin, ALICE)
        require(reserved3 == reserved, "release must return held bytes")
        # Releasing again is an idempotent no-op.
        require(alice.exec("select public.release_reservation(%s)", (str(exact_ids[0]),)).fetchone()[0] is False,
                "second release must be a no-op")

    check("quota: max-file, exact personal-quota boundary, release frees bytes", t_quota_boundaries_and_release)

    def t_track_delete_releases_used():
        before_res, before_used = counter_for(admin, ALICE)
        tid = uuid.uuid4()
        make_track(alice, ALICE, tid, 3000, "Ephemeral")
        _, mid_used = counter_for(admin, ALICE)
        require(mid_used == before_used + 3000, "committed upload must count as used")
        alice.exec("delete from public.tracks where id = %s", (str(tid),))
        after_res, after_used = counter_for(admin, ALICE)
        require(after_used == before_used and after_res == before_res,
                "deleting a track must release its used bytes")

    check("track delete releases used quota", t_track_delete_releases_used)

    def t_reservation_expiry():
        tid = uuid.uuid4()
        alice.exec("select public.reserve_storage(%s, 4000)", (str(tid),))
        reserved, _ = counter_for(admin, ALICE)
        require(reserved >= 4000, "hold must be counted")
        admin.exec("update public.storage_reservations set expires_at = now() - interval '1 minute' "
                   "where track_id = %s and status = 'held'", (str(tid),))
        # Next reserve sweeps the expired hold.
        tid2 = uuid.uuid4()
        alice.exec("select public.reserve_storage(%s, 5000)", (str(tid2),))
        status = admin.one("select status from public.storage_reservations where track_id = %s", (str(tid),))
        require(status == "expired", f"overdue hold must expire, got {status}")
        # An expired slot can no longer create a track.
        expect_denied(lambda: alice.exec(
            "insert into public.tracks (id, owner_id, title, mime_type, file_name, file_size_bytes, storage_path) "
            "values (%s, %s, 'Too late', 'audio/mpeg', 'late.mp3', 4000, %s)",
            (str(tid), str(ALICE), f"{ALICE}/{tid}")))
        alice.exec("select public.release_reservation(%s)", (str(tid2),))

    check("reservations expire and cannot be committed late", t_reservation_expiry)

    def t_expire_stale_not_user_callable():
        # S6 (migration 07): signed-in users must NOT be able to execute the
        # privileged reservation sweep directly or force the config lock.
        err = expect_denied(
            lambda: alice.exec("select public.expire_stale_reservations()"),
            needle="permission denied",
            label="authenticated direct expire_stale_reservations",
        )
        require("expire_stale_reservations" in err or "permission" in err, f"unexpected error: {err}")
        expect_denied(
            lambda: bob.exec("select public.expire_stale_reservations()"),
            needle="permission denied",
            label="authenticated direct expire_stale_reservations (bob)",
        )
        # Internal expiry still works: reserve_storage sweeps overdue holds
        # via the SECURITY DEFINER call (proved behaviourally here again).
        tid = uuid.uuid4()
        alice.exec("select public.reserve_storage(%s, 3000)", (str(tid),))
        admin.exec("update public.storage_reservations set expires_at = now() - interval '1 minute' "
                   "where track_id = %s and status = 'held'", (str(tid),))
        tid2 = uuid.uuid4()
        alice.exec("select public.reserve_storage(%s, 3000)", (str(tid2),))
        status = admin.one("select status from public.storage_reservations where track_id = %s", (str(tid),))
        require(status == "expired", f"internal sweep must still expire overdue holds, got {status}")
        alice.exec("select public.release_reservation(%s)", (str(tid2),))

    check("S6: users cannot execute expire_stale_reservations directly, internal sweep intact", t_expire_stale_not_user_callable)

    def t_provider_guard_config():
        cap = admin.one("select provider_storage_limit_bytes - provider_headroom_bytes from public.app_config where id")
        # Configured app limits may never exceed provider capacity.
        expect_denied(lambda: admin.exec("update public.app_config set max_file_bytes = %s where id", (cap + 1,)))
        expect_denied(lambda: admin.exec("update public.app_config set personal_quota_bytes = %s where id", (cap + 1,)))
        expect_denied(lambda: admin.exec("update public.app_config set shared_quota_bytes = %s where id", (cap + 1,)))
        expect_denied(lambda: admin.exec("update public.app_config set provider_used_bytes = %s where id", (cap + 1,)))
        # Nor may production targets (2 GiB / 5 GiB / 250 MiB) be entered
        # on this 1 GiB FREE project.
        expect_denied(lambda: admin.exec("update public.app_config set personal_quota_bytes = %s where id", (2 * 1024 ** 3,)))
        expect_denied(lambda: admin.exec("update public.app_config set max_file_bytes = %s where id", (250 * MIB,)))

    check("provider guard: app limits and counters can never exceed FREE capacity", t_provider_guard_config)

    def t_shared_quota():
        gid = str(FIXTURE["group_id"])
        admin.exec("update public.app_config set shared_quota_bytes = %s where id", (15 * MIB,))
        try:
            # Group already holds the 10 MiB shared track; +10 MiB exceeds 15 MiB.
            expect_denied(lambda: alice.exec(
                "insert into public.group_song_access (track_id, group_id, shared_by) values (%s, %s, %s)",
                (str(FIXTURE["t_priv"]), gid, str(ALICE))), needle="shared_quota_exceeded")
            tid = uuid.uuid4()
            make_track(alice, ALICE, tid, 4 * MIB, "Small share")
            alice.exec(
                "insert into public.group_song_access (track_id, group_id, shared_by) values (%s, %s, %s)",
                (str(tid), gid, str(ALICE)))
            require(tid is not None, "4 MiB share within 15 MiB total must succeed")
        finally:
            admin.exec("update public.app_config set shared_quota_bytes = 268435456 where id")

    check("shared quota caps distinct bytes shared into a group", t_shared_quota)

    def t_bucket_is_private():
        row = admin.all("select public, file_size_limit from storage.buckets where id = 'music'")[0]
        require(row[0] is False, "music bucket must be private")
        require(row[1] == 52428800, "music bucket limit must be 50 MiB")
        anon_policies = admin.one(
            "select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' "
            "and 'anon' = any (roles)")
        require(anon_policies == 0, "no storage policy may grant the anon role")

    check("bucket: private, 50 MiB cap, no anon storage policies", t_bucket_is_private)

    def t_counter_invariants():
        track_bytes = admin.one("select coalesce(sum(file_size_bytes), 0) from public.tracks")
        provider_used = admin.one("select provider_used_bytes from public.app_config where id")
        require(provider_used == track_bytes,
                f"provider_used {provider_used} != sum(track sizes) {track_bytes}")
        held = admin.one("select coalesce(sum(size_bytes), 0) from public.storage_reservations where status = 'held'")
        provider_reserved = admin.one("select provider_reserved_bytes from public.app_config where id")
        require(provider_reserved == held,
                f"provider_reserved {provider_reserved} != sum(held) {held}")
        for uid in (ALICE, BOB, CAROL):
            res, used = counter_for(admin, uid)
            own_used = admin.one("select coalesce(sum(file_size_bytes), 0) from public.tracks where owner_id = %s", (str(uid),))
            own_held = admin.one(
                "select coalesce(sum(size_bytes), 0) from public.storage_reservations where status = 'held' and user_id = %s",
                (str(uid),))
            require(used == own_used and res == own_held,
                    f"counters drift for {uid}: used {used} vs {own_used}, reserved {res} vs {own_held}")


    def t_friends_system():
        kate_id = uuid.UUID("c1111111-1111-1111-1111-111111111111")
        liam_id = uuid.UUID("d2222222-2222-2222-2222-222222222222")
        admin.exec(
            "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
            (str(kate_id), "kate@example.test", json.dumps({"display_name": "Kate", "username": "Kate_99"})),
        )
        admin.exec(
            "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
            (str(liam_id), "liam@example.test", json.dumps({"display_name": "Liam", "username": "kate_99"})),
        )
        kate = Actor(uri, "authenticated", kate_id)
        liam = Actor(uri, "authenticated", liam_id)

        # Username claimed at signup (lowercased); a colliding claim falls
        # back to a generated handle instead of failing signup.
        kate_username = admin.one("select username from public.profiles where id = %s", (str(kate_id),))
        liam_username = admin.one("select username from public.profiles where id = %s", (str(liam_id),))
        require(kate_username == "kate_99", f"kate username must be lowercased claim, got {kate_username}")
        require(liam_username != "kate_99" and len(liam_username) >= 3,
                f"liam must get a distinct fallback username, got {liam_username}")

        # Profile visibility tightened: no relation -> no profile row;
        # co-group-member -> visible.
        require(dave.one("select count(*) from public.profiles where id = %s", (str(ALICE),)) == 0,
                "unrelated user must not read alice's profile row")
        require(bob.one("select count(*) from public.profiles where id = %s", (str(ALICE),)) == 1,
                "co-group-member must read alice's profile row")

        # Username search: controlled columns/state, min length, blocks excluded later.
        search_prefix = liam_username.split("_")[0]
        found = {r[0]: r[1] for r in kate.all(
            "select username, friendship_state from public.search_users_by_username(%s)", (search_prefix,))}
        require(found.get(liam_username) == "none", f"search must find liam with state none, got {found}")
        require(liam.all("select username from public.search_users_by_username('x')") == [],
                "single-character search must return nothing")
        liam_view = {r[0]: r[1] for r in liam.all(
            "select username, friendship_state from public.search_users_by_username('kate')")}
        require(liam_view.get("kate_99") == "none", f"liam must see kate as none, got {liam_view}")

        # Request lifecycle: third party cannot respond; reject then re-send then accept.
        req_id = kate.one(
            "insert into public.friend_requests (sender_id, recipient_id) values (%s, %s) returning id",
            (str(kate_id), str(liam_id)))
        expect_denied(lambda: actors["frank"].exec(
            "select public.respond_to_friend_request(%s, 'accept')", (req_id,)), label="third party accepts")
        expect_denied(lambda: kate.exec(
            "select public.respond_to_friend_request(%s, 'accept')", (req_id,)), label="sender accepts own request")
        rejected = liam.exec("select status from public.respond_to_friend_request(%s, 'reject')", (req_id,)).fetchone()[0]
        require(rejected == "rejected", f"reject must be recorded, got {rejected}")
        require(admin.one("select public.are_friends(%s, %s)", (str(kate_id), str(liam_id))) is False,
                "rejected request must not create a friendship")
        req2 = kate.one(
            "insert into public.friend_requests (sender_id, recipient_id) values (%s, %s) returning id",
            (str(kate_id), str(liam_id)))
        accepted = liam.exec("select status from public.respond_to_friend_request(%s, 'accept')", (req2,)).fetchone()[0]
        require(accepted == "accepted", f"accept must be recorded, got {accepted}")
        require(admin.one("select public.are_friends(%s, %s)", (str(kate_id), str(liam_id))) is True,
                "accept must create the friendship atomically")
        expect_denied(lambda: kate.exec(
            "insert into public.friend_requests (sender_id, recipient_id) values (%s, %s)",
            (str(kate_id), str(liam_id))), label="request while already friends")

        # Alice <-> Bob friendship, then friends-only visibility.
        req3 = alice.one(
            "insert into public.friend_requests (sender_id, recipient_id) values (%s, %s) returning id",
            (str(ALICE), str(BOB)))
        bob.exec("select public.respond_to_friend_request(%s, 'accept')", (req3,))
        alice.exec("update public.tracks set friend_visibility = 'all_friends' where id = %s",
                   (str(FIXTURE["t_priv"]),))
        require(str(FIXTURE["t_priv"]) in visible_track_ids(bob), "friend must read all_friends track")
        require(str(FIXTURE["t_priv"]) not in visible_track_ids(carol), "non-friend group admin must not read all_friends track")
        require(str(FIXTURE["t_priv"]) not in visible_track_ids(dave), "outsider must not read all_friends track")
        cur = carol.exec("update public.tracks set friend_visibility = 'private' where id = %s",
                         (str(FIXTURE["t_priv"]),))
        require(cur.rowcount == 0, "non-owner must not change friend_visibility")

        # Selected-friend share: alice befriends dave, shares only to dave.
        req4 = alice.one(
            "insert into public.friend_requests (sender_id, recipient_id) values (%s, %s) returning id",
            (str(ALICE), str(DAVE)))
        dave.exec("select public.respond_to_friend_request(%s, 'accept')", (req4,))
        alice.exec("update public.tracks set friend_visibility = 'private' where id = %s",
                   (str(FIXTURE["t_priv"]),))
        alice.exec(
            "insert into public.friend_song_access (track_id, user_id, shared_by) values (%s, %s, %s)",
            (str(FIXTURE["t_priv"]), str(DAVE), str(ALICE)))
        require(str(FIXTURE["t_priv"]) in visible_track_ids(dave), "selected friend must read the track")
        require(str(FIXTURE["t_priv"]) not in visible_track_ids(carol), "unselected user must not read the track")
        expect_denied(lambda: bob.exec(
            "insert into public.friend_song_access (track_id, user_id, shared_by) values (%s, %s, %s)",
            (str(FIXTURE["t_priv"]), str(CAROL), str(BOB))), label="non-owner selected-friend share")

        # Unfriending revokes selected-friend access immediately.
        cur = dave.exec(
            "delete from public.friendships where user_a_id = least(%s, %s) and user_b_id = greatest(%s, %s)",
            (ALICE, DAVE, ALICE, DAVE))
        require(cur.rowcount == 1, "dave should be able to unfriend alice")
        require(str(FIXTURE["t_priv"]) not in visible_track_ids(dave), "ex-friend must lose selected-friend access")

        # Blocking severs friendship and group-read access; unblock restores group access only.
        alice.exec("insert into public.blocks (blocker_id, blocked_id) values (%s, %s)", (str(ALICE), str(BOB)))
        require(admin.one("select public.are_friends(%s, %s)", (str(ALICE), str(BOB))) is False,
                "block must sever the friendship")
        require(str(FIXTURE["t_shared"]) not in visible_track_ids(bob),
                "blocked user must lose even group-shared reads from the blocker")
        expect_denied(lambda: bob.exec(
            "insert into public.friend_requests (sender_id, recipient_id) values (%s, %s)",
            (str(BOB), str(ALICE))), label="blocked user sends request")
        kate.exec("insert into public.blocks (blocker_id, blocked_id) values (%s, %s)", (str(kate_id), str(liam_id)))
        require(all(r[0] != "kate_99" for r in liam.all(
            "select username from public.search_users_by_username('kate')")),
            "blocked user must be excluded from search")
        alice.exec("delete from public.blocks where blocker_id = %s and blocked_id = %s", (str(ALICE), str(BOB)))
        require(str(FIXTURE["t_shared"]) in visible_track_ids(bob), "unblock restores group-shared read")
        require(str(FIXTURE["t_priv"]) not in visible_track_ids(bob), "unblock does not restore private track")

        # Shared With Me RPC tags the group route.
        shared_rows = bob.all("select id::text, via from public.list_shared_with_me()")
        require(any(r[0] == str(FIXTURE["t_shared"]) and r[1] == "group" for r in shared_rows),
                f"shared-with-me must include the group track, got {shared_rows}")

        # Reservation refresh extends the TTL on idempotent re-reserve.
        frank = actors["frank"]
        hold_track = uuid.uuid4()
        frank.exec("select public.reserve_storage(%s, 1234)", (str(hold_track),))
        admin.exec("update public.storage_reservations set expires_at = now() + interval '1 minute' "
                   "where track_id = %s and status = 'held'", (str(hold_track),))
        frank.exec("select public.reserve_storage(%s, 1234)", (str(hold_track),))
        require(admin.one("select expires_at > now() + interval '10 minutes' from public.storage_reservations "
                          "where track_id = %s and status = 'held'", (str(hold_track),)) is True,
                "re-reserve must extend the hold TTL")
        require(frank.exec("select public.release_reservation(%s)", (str(hold_track),)).fetchone()[0] is True,
                "frank releases refreshed hold")

        # Avatars bucket: private, 2 MiB, own-prefix image keys only.
        bucket = admin.all("select public, file_size_limit from storage.buckets where id = 'avatars'")[0]
        require(bucket[0] is False and bucket[1] == 2097152, f"avatars bucket must be private/2MiB, got {bucket}")
        kate.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('avatars', %s, %s, jsonb_build_object('size', 100))",
            (f"{kate_id}/avatar.jpg", str(kate_id)))
        expect_denied(lambda: liam.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('avatars', %s, %s, jsonb_build_object('size', 100))",
            (f"{kate_id}/avatar.jpg", str(liam_id))), label="writing another user's avatar")
        expect_denied(lambda: kate.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) values ('avatars', %s, %s, jsonb_build_object('size', 100))",
            (f"{kate_id}/avatar.gif", str(kate_id))), label="non-allowlisted avatar extension")

    check("friends: usernames, search, requests, blocks, friend sharing, avatars, reservation refresh", t_friends_system)

    check("counter invariants: provider + per-user counters match ground truth", t_counter_invariants)

    def concurrent_reserve_round(uids, size, label):
        """Two users race to reserve `size` each; exactly one may succeed."""
        outcomes: dict[str, str] = {}
        barrier = threading.Barrier(2)
        track_ids = {uid: uuid.uuid4() for uid in uids}

        def worker(uid):
            conn = psycopg.connect(uri, autocommit=True)
            try:
                conn.execute("set role authenticated")
                conn.execute("select set_config('request.jwt.claims', %s, false)",
                             (json.dumps({"sub": str(uid), "role": "authenticated"}),))
                barrier.wait(timeout=10)
                try:
                    conn.execute("select public.reserve_storage(%s, %s)", (str(track_ids[uid]), size))
                    outcomes[str(uid)] = "ok"
                except psycopg.Error as exc:
                    outcomes[str(uid)] = f"denied: {exc}"
            finally:
                conn.close()

        threads = [threading.Thread(target=worker, args=(uid,)) for uid in uids]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=30)
        require(all(not t.is_alive() for t in threads), f"{label}: worker thread hung")
        require(len(outcomes) == 2, f"{label}: missing outcomes {outcomes}")
        winners = [u for u, o in outcomes.items() if o == "ok"]
        require(len(winners) == 1, f"{label}: expected exactly one winner, got {outcomes}")
        winner = uids[0] if str(uids[0]) == winners[0] else uids[1]
        # The loser must have been stopped by the provider/personal check
        # inside the serialised reservation, not by a crash.
        loser_outcome = [o for u, o in outcomes.items() if o != "ok"][0]
        require("exceeded" in loser_outcome, f"{label}: loser outcome unexpected: {loser_outcome}")
        return winner, track_ids[winner]

    def t_concurrent_provider_capacity():
        cap = admin.one("select provider_storage_limit_bytes - provider_headroom_bytes from public.app_config where id")
        used_before = admin.one("select provider_used_bytes from public.app_config where id")
        # Leave room for exactly one 40 MiB reservation. (Actual track
        # bytes are restored right after, along with releasing the hold.)
        admin.exec("update public.app_config set provider_used_bytes = %s, provider_reserved_bytes = 0 where id",
                   (cap - 40 * MIB,))
        try:
            winner, winner_track = concurrent_reserve_round([GINA, HENRY], 40 * MIB, "provider race")
            reserved_now = admin.one("select provider_reserved_bytes from public.app_config where id")
            require(reserved_now == 40 * MIB,
                    f"provider reserved must be exactly one hold (40 MiB), got {reserved_now}")
            winner_actor = Actor(uri, "authenticated", winner)
            require(winner_actor.exec("select public.release_reservation(%s)",
                                      (str(winner_track),)).fetchone()[0] is True,
                    "winner releases its hold")
        finally:
            admin.exec("update public.app_config set provider_used_bytes = %s, provider_reserved_bytes = 0 where id",
                       (used_before,))
        require(admin.one("select provider_reserved_bytes from public.app_config where id") == 0,
                "provider reserved must return to its ground-truth value")

    check("concurrency: two racing reservations cannot both pass the provider guard", t_concurrent_provider_capacity)

    def t_concurrent_personal_quota():
        personal_before = admin.one("select personal_quota_bytes from public.app_config where id")
        admin.exec("update public.app_config set personal_quota_bytes = %s where id", (30 * MIB,))
        try:
            # Same user, two connections, two 20 MiB holds, 30 MiB quota.
            outcomes: dict[int, str] = {}
            barrier = threading.Barrier(2)
            track_ids = [uuid.uuid4(), uuid.uuid4()]

            def worker(index):
                conn = psycopg.connect(uri, autocommit=True)
                try:
                    conn.execute("set role authenticated")
                    conn.execute("select set_config('request.jwt.claims', %s, false)",
                                 (json.dumps({"sub": str(IVAN), "role": "authenticated"}),))
                    barrier.wait(timeout=10)
                    try:
                        conn.execute("select public.reserve_storage(%s, %s)", (str(track_ids[index]), 20 * MIB))
                        outcomes[index] = "ok"
                    except psycopg.Error as exc:
                        outcomes[index] = f"denied: {exc}"
                finally:
                    conn.close()

            threads = [threading.Thread(target=worker, args=(i,)) for i in (0, 1)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=30)
            require(list(outcomes.values()).count("ok") == 1,
                    f"same-user race must have exactly one winner, got {outcomes}")
            res, _used = counter_for(admin, IVAN)
            require(res == 20 * MIB, f"ivan reserved must be exactly 20 MiB, got {res}")
            ivan = Actor(uri, "authenticated", IVAN)
            winner_track = track_ids[0] if outcomes.get(0) == "ok" else track_ids[1]
            require(ivan.exec("select public.release_reservation(%s)", (str(winner_track),)).fetchone()[0] is True,
                    "ivan releases his hold")
        finally:
            admin.exec("update public.app_config set personal_quota_bytes = %s where id", (personal_before,))

    check("concurrency: same user racing two connections cannot double-spend personal quota", t_concurrent_personal_quota)

    check("counter invariants still hold after concurrency rounds", t_counter_invariants)

    def t_account_deletion():
        # Minimal-design account deletion: self only, counters consistent.
        jack_id = uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
        admin.exec(
            "insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
            (str(jack_id), "jack@example.test", json.dumps({"display_name": "Jack"})),
        )
        jack = Actor(uri, "authenticated", jack_id)
        track_id = uuid.uuid4()
        make_track(jack, jack_id, track_id, TEN_MIB, "Jack song")
        # A held (uncommitted) reservation + an avatar object row.
        held_id = uuid.uuid4()
        jack.exec("select public.reserve_storage(%s, %s)", (str(held_id), 7 * MIB))
        jack.exec(
            "insert into storage.objects (bucket_id, name, owner, metadata) "
            "values ('avatars', %s, %s, '{}'::jsonb)",
            (f"{jack_id}/avatar-1.jpg", str(jack_id)),
        )
        # Anon / signed-out call must be denied.
        expect_denied(lambda: actors["anon"].exec("select public.delete_my_account()"),
                      needle="permission denied", label="anon delete_my_account")
        provider_before = admin.one("select provider_used_bytes from public.app_config")
        reserved_before = admin.one("select provider_reserved_bytes from public.app_config")
        jack.exec("select public.delete_my_account()")
        # Everything Jack-owned is gone...
        require(admin.one("select count(*) from auth.users where id = %s", (str(jack_id),)) == 0, "auth user must be deleted")
        require(admin.one("select count(*) from public.profiles where id = %s", (str(jack_id),)) == 0, "profile must cascade-delete")
        require(admin.one("select count(*) from public.tracks where id = %s", (str(track_id),)) == 0, "track must cascade-delete")
        require(admin.one("select count(*) from storage.objects where name like %s", (f"{jack_id}/%",)) == 0, "own storage rows must be removed")
        # ...counters are handed back (used via track triggers, reserved manually)...
        require(admin.one("select provider_used_bytes from public.app_config") == provider_before - TEN_MIB,
                "provider_used_bytes must drop by the deleted track size")
        require(admin.one("select provider_reserved_bytes from public.app_config") == reserved_before - 7 * MIB,
                "provider_reserved_bytes must drop by the held reservation size")
        # ...and nobody else is affected.
        require(admin.one("select count(*) from public.profiles where id = %s", (str(ALICE),)) == 1, "other users must be untouched")

    check("account deletion: self-delete cascades, counters consistent, others untouched", t_account_deletion)
    check("counter invariants still hold after account deletion", t_counter_invariants)

    pg_version_row = admin_conn.execute("select version()").fetchone()
    pg_version = (pg_version_row[0].split(" on ")[0] if pg_version_row else "unknown")

    passed = sum(1 for r in RESULTS if r["status"] == "PASS")
    failed = [r for r in RESULTS if r["status"] == "FAIL"]
    summary = {
        "total": len(RESULTS),
        "passed": passed,
        "failed": len(failed),
        "results": RESULTS,
        "postgres_version": pg_version,
        "postgres_tmpdir": tmpdir,
        "note": "Local throwaway PostgreSQL (pgserver). Remote Supabase project utjosyrvntjlvnjqvarf was not linked or touched.",
    }
    out = Path(__file__).resolve().parent / "last-run.json"
    out.write_text(json.dumps(summary, indent=2))
    print(f"\n{passed}/{len(RESULTS)} checks passed. Summary written to {out}")
    for r in failed:
        print(f"  FAILED: {r['name']} -- {r.get('detail')}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
