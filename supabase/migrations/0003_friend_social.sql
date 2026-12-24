-- =====================================================================
-- MyMusic — 0003: friends as a SOCIAL layer (search / cancel / counts)
-- =====================================================================
-- Apply AFTER 0002_friend_accounts.sql. Purely additive: three new RPCs
-- over the 0002 tables. NO private sharing is introduced — the public
-- cloud library (0001) stays public to everyone, there are no groups
-- and no share grants. Friendships here are social only.
--
--   * search_users_by_username(p_query) — ported from architecture A
--     (min 2 chars, capped, signed-in only) adapted to 0002 columns;
--     returns each match plus the caller's friendship state toward them.
--   * cancel_friend_request(p_request_id) — the SENDER can cancel their
--     own pending request (the 0002 recipient-only update policy made
--     this impossible before).
--   * friend_play_count(p_user_id) — total listening-history count,
--     disclosed ONLY to friends (or self); the raw history rows stay
--     private under 0002 RLS.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Username search for signed-in users
-- ---------------------------------------------------------------------

create or replace function public.search_users_by_username(p_query text)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_url text,
  is_self boolean,
  friendship_state text
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select auth.uid() as uid
  )
  select
    p.id,
    p.username,
    p.display_name,
    p.avatar_url,
    p.id = me.uid,
    case
      when p.id = me.uid then 'self'
      when exists (
        select 1 from public.blocks b
        where (b.blocker_id = me.uid and b.blocked_id = p.id)
           or (b.blocker_id = p.id and b.blocked_id = me.uid)
      ) then 'blocked'
      when exists (
        select 1 from public.friendships f
        where f.user_id = least(me.uid, p.id)
          and f.friend_id = greatest(me.uid, p.id)
      ) then 'friends'
      when exists (
        select 1 from public.friend_requests fr
        where fr.status = 'pending'
          and fr.from_id = me.uid and fr.to_id = p.id
      ) then 'request_sent'
      when exists (
        select 1 from public.friend_requests fr
        where fr.status = 'pending'
          and fr.from_id = p.id and fr.to_id = me.uid
      ) then 'request_received'
      else 'none'
    end
  from public.profiles as p, me
  where me.uid is not null
    and char_length(btrim(coalesce(p_query, ''))) >= 2
    and p.username ilike '%' || btrim(p_query) || '%'
  order by p.username
  limit 20;
$$;

comment on function public.search_users_by_username(text) is
  'Substring username search for signed-in users (min 2 chars, capped at 20). Returns minimal profile columns plus is_self and friendship_state (self|blocked|friends|request_sent|request_received|none).';

revoke all on function public.search_users_by_username(text) from public;
revoke all on function public.search_users_by_username(text) from anon;
grant execute on function public.search_users_by_username(text) to authenticated;

-- ---------------------------------------------------------------------
-- Cancel a sent friend request (sender only, pending only)
-- ---------------------------------------------------------------------

create or replace function public.cancel_friend_request(p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.friend_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_req
  from public.friend_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'friend request not found' using errcode = 'P0002';
  end if;

  if v_req.from_id <> v_uid then
    raise exception 'only the sender can cancel this request' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'friend request already handled' using errcode = '22023';
  end if;

  update public.friend_requests
    set status = 'declined', responded_at = now()
    where id = p_request_id;
  return 'cancelled';
end;
$$;

comment on function public.cancel_friend_request(uuid) is
  'Sender-only cancellation of a pending friend request (marks it declined). Recipients use respond_request instead.';

revoke all on function public.cancel_friend_request(uuid) from public;
revoke all on function public.cancel_friend_request(uuid) from anon;
grant execute on function public.cancel_friend_request(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Total play count for a friend profile (count only, never the rows)
-- ---------------------------------------------------------------------

create or replace function public.friend_play_count(p_user_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user id is required' using errcode = '22023';
  end if;
  if p_user_id <> v_uid and not exists (
    select 1 from public.friendships f
    where f.user_id = least(v_uid, p_user_id)
      and f.friend_id = greatest(v_uid, p_user_id)
  ) then
    raise exception 'play counts are visible to friends only' using errcode = '42501';
  end if;
  return (select count(*) from public.listening_history h where h.user_id = p_user_id);
end;
$$;

comment on function public.friend_play_count(uuid) is
  'Total listening-history count for a friend (or self). Raises 42501 for non-friends; individual history rows remain private.';

revoke all on function public.friend_play_count(uuid) from public;
revoke all on function public.friend_play_count(uuid) from anon;
grant execute on function public.friend_play_count(uuid) to authenticated;
