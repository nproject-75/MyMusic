-- MyMusic V2, Phase 1 — Migration 01: profiles and groups
--
-- Scope: identity profile linked 1:1 to Supabase Auth, plus user groups and
-- memberships. No audio, no sharing and no quota logic live here yet.
--
-- Security notes
--   * Row Level Security is enabled on every table in this migration before
--     any policy is created; there is no window in which a table is exposed.
--   * `is_platform_admin` is an operational flag only. No policy in Phase 1
--     references it, so it grants no access to any track, group or object
--     (see the RLS test matrix: a platform admin who is not a group member
--     still cannot read another user's private songs).
--   * Helper functions are SECURITY DEFINER with a pinned search_path so
--     policy predicates can be evaluated without recursive-RLS surprises.
--     They return a boolean only and never rows.

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null
    constraint profiles_display_name_len
    check (char_length(btrim(display_name)) between 1 and 80),
  avatar_path text
    constraint profiles_avatar_path_owner_scoped
    check (
      avatar_path is null
      or starts_with(avatar_path, id::text || '/')
    ),
  -- Operational flag only; deliberately never used by any RLS policy.
  is_platform_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.profiles.is_platform_admin is
  'Operational flag only. Grants no data access; no RLS policy references this column (Phase 1 requirement: admins cannot read friends'' private songs).';

alter table public.profiles enable row level security;

revoke all on table public.profiles from public, anon;
grant select, insert, update, delete on table public.profiles to authenticated;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- Guards: id is immutable; the admin flag may only be changed by a
-- privileged database role (postgres / service_role in Supabase), never by
-- the row owner through the API.
-- Deliberately SECURITY INVOKER (the default): the check inspects
-- current_user, which inside a SECURITY DEFINER function would always be
-- the function owner and the guard could never fire.
create or replace function public.guard_profile_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id then
    raise exception 'profiles.id is immutable' using errcode = '42501';
  end if;
  if new.is_platform_admin is distinct from old.is_platform_admin
     and current_user not in ('postgres', 'supabase_admin', 'service_role') then
    raise exception 'profiles.is_platform_admin may only be changed by a privileged role'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_profile_update() from public;

create trigger profiles_guard_update
before update on public.profiles
for each row execute function public.guard_profile_update();

-- Every authenticated user can read profiles they need for group UI
-- (display names). Profile rows contain no secrets and no storage paths
-- beyond the avatar object key.
create policy profiles_select_authenticated
on public.profiles
for select
to authenticated
using (true);

create policy profiles_insert_own
on public.profiles
for insert
to authenticated
with check (id = (select auth.uid()));

create policy profiles_update_own
on public.profiles
for update
to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

create policy profiles_delete_own
on public.profiles
for delete
to authenticated
using (id = (select auth.uid()));

-- Auto-create a profile (and, from migration 04, a quota counter) for every
-- new Auth user. SECURITY DEFINER: Auth signup itself must not need RLS
-- write access to public.profiles from the anon key.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(split_part(new.email, '@', 1), ''),
      'MyMusic user'
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- Backfill for users created before this migration ran.
insert into public.profiles (id, display_name)
select
  u.id,
  coalesce(
    nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(u.email, '@', 1), ''),
    'MyMusic user'
  )
from auth.users as u
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- groups
-- ---------------------------------------------------------------------------

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null
    constraint groups_name_len
    check (char_length(btrim(name)) between 1 and 100),
  description text
    constraint groups_description_len
    check (description is null or char_length(description) <= 500),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.groups is
  'A sharing circle. Only the owner and members can see a group row. Group admins have no special rights over other members'' tracks.';

alter table public.groups enable row level security;

revoke all on table public.groups from public, anon;
grant select, insert, update, delete on table public.groups to authenticated;

create trigger groups_set_updated_at
before update on public.groups
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- group_members
-- ---------------------------------------------------------------------------

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member'
    constraint group_members_role_check
    check (role in ('owner', 'admin', 'member')),
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

comment on table public.group_members is
  'Membership rows. Exactly one row per group has role ''owner'' (the groups.owner_id user). ''admin'' members administer the roster only; the role grants no access to other members'' tracks.';

alter table public.group_members enable row level security;

revoke all on table public.group_members from public, anon;
grant select, insert, update, delete on table public.group_members to authenticated;

create index group_members_user_id_idx on public.group_members (user_id);

-- True when p_user_id owns the group or holds a membership row in it.
create or replace function public.is_group_member(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
    and exists (
      select 1
      from public.groups as g
      where g.id = p_group_id
        and (
          g.owner_id = p_user_id
          or exists (
            select 1
            from public.group_members as gm
            where gm.group_id = g.id
              and gm.user_id = p_user_id
          )
        )
    );
$$;

comment on function public.is_group_member(uuid, uuid) is
  'True when the user owns or is a member of the group. SECURITY DEFINER so policy checks do not recurse into RLS.';

revoke all on function public.is_group_member(uuid, uuid) from public;
grant execute on function public.is_group_member(uuid, uuid) to authenticated;

-- Group policies (defined after is_group_member exists).

create policy groups_select_member
on public.groups
for select
to authenticated
using (public.is_group_member(id, (select auth.uid())));

create policy groups_insert_own
on public.groups
for insert
to authenticated
with check (owner_id = (select auth.uid()));

create policy groups_update_owner
on public.groups
for update
to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create policy groups_delete_owner
on public.groups
for delete
to authenticated
using (owner_id = (select auth.uid()));



-- The group creator automatically becomes the owner member.
create or replace function public.add_group_owner_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.group_members (group_id, user_id, role, invited_by)
  values (new.id, new.owner_id, 'owner', new.owner_id)
  on conflict (group_id, user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.add_group_owner_member() from public;

create trigger groups_add_owner_member
after insert on public.groups
for each row execute function public.add_group_owner_member();

-- Roster invariants, enforced in triggers as well as policies:
--   * role 'owner' is reserved for groups.owner_id;
--   * the owner row cannot be demoted, re-pointed, or removed while the
--     group still exists (removal during group deletion cascade is fine,
--     because the parent group row is already gone at that point).
create or replace function public.guard_group_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if tg_op = 'DELETE' then
    if old.role = 'owner' and exists (select 1 from public.groups g where g.id = old.group_id) then
      raise exception 'the group owner membership cannot be removed'
        using errcode = '42501';
    end if;
    return old;
  end if;

  select owner_id into v_owner from public.groups where id = new.group_id;

  if tg_op = 'UPDATE' and old.role = 'owner'
     and (new.role <> 'owner' or new.user_id <> old.user_id or new.group_id <> old.group_id) then
    raise exception 'the group owner membership cannot be changed'
      using errcode = '42501';
  end if;

  if new.role = 'owner' and new.user_id is distinct from v_owner then
    raise exception 'only the group owner may hold the owner role'
      using errcode = '42501';
  end if;

  if new.user_id = v_owner and new.role <> 'owner' then
    raise exception 'the group owner must hold the owner role'
      using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    return new;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_group_member() from public;

create trigger group_members_guard_insert
before insert on public.group_members
for each row execute function public.guard_group_member();

create trigger group_members_guard_update
before update on public.group_members
for each row execute function public.guard_group_member();

create trigger group_members_guard_delete
before delete on public.group_members
for each row execute function public.guard_group_member();

-- SELECT: members of the group can see the roster; a user can always see
-- their own membership rows (needed to discover their groups).
create policy group_members_select
on public.group_members
for select
to authenticated
using (
  user_id = (select auth.uid())
  or public.is_group_member(group_id, (select auth.uid()))
);

-- INSERT: only the group owner adds members in Phase 1 (no invite links).
create policy group_members_insert_owner
on public.group_members
for insert
to authenticated
with check (
  exists (
    select 1 from public.groups g
    where g.id = group_id and g.owner_id = (select auth.uid())
  )
);

-- UPDATE: only the group owner (roster administration, e.g. promoting a
-- member to admin). The owner row itself is protected by trigger.
create policy group_members_update_owner
on public.group_members
for update
to authenticated
using (
  exists (
    select 1 from public.groups g
    where g.id = group_id and g.owner_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1 from public.groups g
    where g.id = group_id and g.owner_id = (select auth.uid())
  )
);

-- DELETE: a member may leave; the group owner may remove other members.
create policy group_members_delete_self_or_owner
on public.group_members
for delete
to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.groups g
    where g.id = group_id and g.owner_id = (select auth.uid())
  )
);
