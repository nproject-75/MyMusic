-- MyMusic V2 — Phase 2: self-service account deletion (minimal design).
--
-- A signed-in user deletes exactly their own account via
-- public.delete_my_account(). No service-role key is involved and no
-- client can name another user: the target is always auth.uid().
--
-- Steps (SECURITY DEFINER, owner postgres):
--   1. Release the caller's HELD reservations against the provider-wide
--      counter first. (Committed holds are settled by the tracks DELETE
--      trigger during the cascade in step 3; released/expired holds need
--      nothing. FK cascades alone would leak provider_reserved_bytes.)
--   2. Remove the caller's storage.object ROWS in the private buckets
--      (own '<uid>/…' prefix only, both buckets).
--   3. Delete the auth.users row. Every public table FK-references
--      profiles with ON DELETE CASCADE, so profiles, tracks, shares,
--      friendships, requests, blocks, favorites, history, quota counters
--      and groups owned by the user all go with it. Track DELETE triggers
--      fire during the cascade and decrement provider_used_bytes, so the
--      provider-wide counters stay consistent.
--
-- KNOWN LIMITATION (documented, follow-up): deleting storage.objects
-- rows does not remove the underlying bytes from the hosted Storage
-- backend, so provider *disk* usage lags DB counters until a periodic
-- service-role orphan reaper (bucket listing vs. rows) reclaims them.
-- App-visible quotas are consistent immediately after deletion.

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_held bigint;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- 1. Held reservations: hand their bytes back to the provider counter
  --    before the cascade removes the reservation rows themselves.
  select coalesce(sum(size_bytes), 0) into v_held
  from public.storage_reservations
  where user_id = v_uid and status = 'held';

  if v_held > 0 then
    update public.app_config
    set provider_reserved_bytes = greatest(provider_reserved_bytes - v_held, 0)
    where id;
  end if;

  -- 2. Own storage rows only (music objects are '<uid>/<track_id>',
  --    avatars are '<uid>/avatar…'; both scoped by first path segment).
  delete from storage.objects as o
  where o.bucket_id in ('music', 'avatars')
    and split_part(o.name, '/', 1) = v_uid::text;

  -- 3. Cascade: auth.users -> profiles -> everything owned/shared.
  delete from auth.users where id = v_uid;
end;
$$;

comment on function public.delete_my_account() is
  'Deletes the caller''s own account (auth.uid() only): releases held provider reservations, removes own storage object rows, then deletes auth.users so all profiles/tracks/shares cascade. Underlying Storage bytes are reclaimed by a follow-up orphan reaper.';

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
