begin;
-- Only the app-facing invoker views and receipt RPC belong in the API schema.
create schema plg_internal;
revoke all on schema plg_internal from public;
grant usage on schema plg_internal to anon, authenticated;
alter view public.published_listings set schema plg_internal;
alter view public.published_copy set schema plg_internal;
create view public.published_listings with (security_invoker=true) as
  select id,address,property_type,created_at,beds,baths,price,mls_number,status
  from plg_internal.published_listings;
create view public.published_copy with (security_invoker=true) as
  select property_id,copy_type,content from plg_internal.published_copy;
revoke all on public.published_listings,public.published_copy from public,anon,authenticated;
grant select on public.published_listings,public.published_copy to anon,authenticated;

alter function public.guest_result(uuid,text) set schema plg_internal;
create function public.guest_result(listing uuid,token text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select plg_internal.guest_result(listing,token)
$$;
revoke all on function public.guest_result(uuid,text) from public;
grant execute on function public.guest_result(uuid,text) to anon,authenticated;
revoke execute on function public.guard_guest_quota() from public,anon,authenticated;
alter function public.guard_guest_quota() set schema plg_internal;

-- Serializing each individual photo can still split a batch into two paid regenerations.
-- The Edge Function authenticates the caller. Recheck ownership, entitlements and paths
-- at claim time, including for legacy records. Return only rows this worker claimed.
alter table public.property_photos add column claimed_at timestamptz;
create function public.claim_listing_photos(listing uuid, owner_id uuid, batch_limit int)
returns table(id uuid, storage_path text)
language plpgsql security invoker set search_path='' as $$
begin
  if not pg_try_advisory_xact_lock(hashtextextended(listing::text, 1)) then return; end if;
  if not exists (
    select from public.properties p join public.subscriptions s on s.user_id=p.user_id
    where p.id=listing and p.user_id=owner_id and s.status in ('active','trialing')
    and lower(trim(s.plan)) like 'elite%'
  ) then return; end if;
  if exists (select from public.property_photos ph where ph.property_id=listing
             and ph.user_id=owner_id and ph.status='analyzing' and ph.claimed_at>now()-interval '10 minutes') then return; end if;
  return query
  with candidates as (
    select ph.id from public.property_photos ph
    where ph.property_id=listing and ph.user_id=owner_id and ph.status='pending'
      and ph.storage_path ~ ('^'||owner_id::text||'/'||listing::text||'/[A-Za-z0-9_-][A-Za-z0-9_.-]*$')
      and not exists (select from public.property_photos prior
        where prior.property_id=listing and prior.user_id=owner_id and prior.storage_path=ph.storage_path
        and (prior.status='complete' or (prior.status='pending' and (prior.created_at,prior.id)<(ph.created_at,ph.id))))
    order by ph.created_at,ph.id limit greatest(0, least(batch_limit,5)) for update
  )
  update public.property_photos t set status='analyzing',claimed_at=now()
    from candidates where t.id=candidates.id and t.status='pending'
    returning t.id,t.storage_path;
end $$;
revoke all on function public.claim_listing_photos(uuid,uuid,int) from public,anon,authenticated;
grant execute on function public.claim_listing_photos(uuid,uuid,int) to service_role;
commit;
