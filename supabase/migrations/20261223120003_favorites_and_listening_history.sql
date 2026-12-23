-- MyMusic V2, Phase 1 — Migration 03: favorites and listening history
--
-- Both tables are strictly per-user. A user may favorite / log a play for a
-- track they can read (their own, or one shared with a group they belong
-- to), but can only ever read, change or delete their own favorite/history
-- rows. Nobody — including group admins and platform admins — can read
-- another user's favorites or history through the API.

create table public.favorites (
  user_id uuid not null references public.profiles (id) on delete cascade,
  track_id uuid not null references public.tracks (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, track_id)
);

comment on table public.favorites is
  'Per-user favorite markers. SELECT/DELETE are own-rows-only; INSERT additionally requires the track to be readable by the user at insert time.';

create index favorites_track_id_idx on public.favorites (track_id);

alter table public.favorites enable row level security;

revoke all on table public.favorites from public, anon;
grant select, insert, delete on table public.favorites to authenticated;

create policy favorites_select_own
on public.favorites
for select
to authenticated
using (user_id = (select auth.uid()));

create policy favorites_insert_own_visible
on public.favorites
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and public.can_read_track(track_id, (select auth.uid()))
);

create policy favorites_delete_own
on public.favorites
for delete
to authenticated
using (user_id = (select auth.uid()));

-- No UPDATE policy: favorite rows are immutable markers.

create table public.listening_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  track_id uuid not null references public.tracks (id) on delete cascade,
  played_at timestamptz not null default now(),
  duration_played_seconds integer
    constraint listening_history_duration_nonneg
    check (duration_played_seconds is null or duration_played_seconds >= 0),
  created_at timestamptz not null default now()
);

comment on table public.listening_history is
  'Append-only per-user play log. Rows are never shared; if a track share is revoked later, past history rows remain visible only to the user who logged them (they hold no track content).';

create index listening_history_user_played_idx
  on public.listening_history (user_id, played_at desc);
create index listening_history_track_id_idx
  on public.listening_history (track_id);

alter table public.listening_history enable row level security;

revoke all on table public.listening_history from public, anon;
grant select, insert, delete on table public.listening_history to authenticated;

create policy listening_history_select_own
on public.listening_history
for select
to authenticated
using (user_id = (select auth.uid()));

create policy listening_history_insert_own_visible
on public.listening_history
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and public.can_read_track(track_id, (select auth.uid()))
);

create policy listening_history_delete_own
on public.listening_history
for delete
to authenticated
using (user_id = (select auth.uid()));

-- No UPDATE policy: history is append-only in Phase 1.
