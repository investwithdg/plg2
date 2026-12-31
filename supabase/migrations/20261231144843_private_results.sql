begin;
alter table public.properties add column guest_digest text;
alter table public.property_photos add column verified_analysis boolean not null default false;

-- Replace all historical permissive policies on the result tables.
do $$
declare pol record;
begin
  for pol in select * from pg_policies where schemaname='public'
    and tablename in ('properties','copy_generations','enrichments','property_photos')
  loop
    execute format('drop policy %I on public.%I',pol.policyname,pol.tablename);
  end loop;
end $$;

alter table public.properties enable row level security;
alter table public.copy_generations enable row level security;
alter table public.enrichments enable row level security;
alter table public.property_photos enable row level security;
revoke all on public.properties, public.copy_generations, public.enrichments,
 public.property_photos, public.api_keys from public, anon, authenticated;
-- Some deployments have the legacy waitlist, absent in clean installs.
do $$ begin
 if to_regclass('public.elite_waitlist') is not null then
   revoke all on public.elite_waitlist from public,anon,authenticated;
 end if;
end $$;
revoke insert,update,delete,truncate on public.subscriptions from public,anon,authenticated;
grant select(id,user_id,address,property_type,status,enrichment_step,extraction_status,failed_step,
 beds,baths,sqft,price,fha_violations,fha_compliant_listing_parts,existing_listing_raw,
 listing_agent,listing_office,fha_compliance_score,fha_categories,created_at) on public.properties to authenticated;
grant select(id,property_id,copy_type,content,created_at) on public.copy_generations to authenticated;
grant select(property_id,schools,transit_options,nearby_amenities,walkability_score,market_overview,
 median_home_value,key_sources) on public.enrichments to authenticated;
create policy own_listing on public.properties for select to authenticated using(user_id=auth.uid());
create policy own_copy on public.copy_generations for select to authenticated using
 (exists(select from public.properties p where p.id=property_id and p.user_id=auth.uid()));
create policy paid_research on public.enrichments for select to authenticated using
 (exists(select from public.properties p where p.id=property_id and p.user_id=auth.uid())
 and exists(select from public.subscriptions s where s.user_id=auth.uid()
 and s.status in ('active','trialing') and lower(trim(s.plan)) ~ '^(pro|elite)'));

-- Owner-executed projections deliberately expose only opted-in finished listings.
create view public.published_listings with (security_barrier=true) as
 select id,address,property_type,created_at,beds,baths,price,mls_number,status
 from public.properties where is_public is true and status='complete';
create view public.published_copy with (security_barrier=true) as
 select c.property_id,c.copy_type,c.content from public.copy_generations c
 join public.published_listings p on p.id=c.property_id where c.copy_type in ('mls','social','email');
revoke all on public.published_listings,public.published_copy from public,anon,authenticated;
grant select on public.published_listings,public.published_copy to anon,authenticated;

create function public.guest_result(listing uuid, token text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('property',to_jsonb(r),'copies',
   (select jsonb_agg(to_jsonb(x) order by x.created_at desc) from
    (select id,copy_type,content,created_at from public.copy_generations
     where property_id=r.id and r.status='complete') x))
 from (select id,address,property_type,status,enrichment_step,extraction_status,failed_step,
 beds,baths,sqft,price,fha_violations,fha_compliant_listing_parts,existing_listing_raw,
 listing_agent,listing_office,fha_compliance_score,fha_categories,created_at
 from public.properties where id=listing and user_id is null
 and created_at>now()-interval '1 hour' and length(token)=36
 and guest_digest=encode(sha256(convert_to(token,'UTF8')),'hex')) r
$$;
revoke all on function public.guest_result(uuid,text) from public;
grant execute on function public.guest_result(uuid,text) to anon,authenticated;

-- Serialize the final insert across browser IDs sharing an ingress IP.
create function public.guard_guest_quota() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.user_id is null then
   if new.ip_hash is null or new.guest_digest is null then raise exception 'missing guest credentials'; end if;
   perform pg_advisory_xact_lock(hashtextextended(new.ip_hash,0));
   if (select count(*) from public.properties where ip_hash=new.ip_hash and user_id is null
       and status<>'error' and created_at>=date_trunc('month',now(),'UTC'))>=5
      or (new.property_type not in ('sfr','fsbo','row') and exists(
        select from public.properties where ip_hash=new.ip_hash and user_id is null
        and status<>'error' and property_type not in ('sfr','fsbo','row')
        and created_at>=date_trunc('month',now(),'UTC')))
   then raise exception 'guest_limit_exceeded'; end if;
 end if;
 return new;
end $$;
create trigger guard_guest before insert on public.properties for each row execute function public.guard_guest_quota();

grant select,insert(property_id,user_id,storage_path,status) on public.property_photos to authenticated;
create policy own_photos on public.property_photos for select to authenticated using(user_id=auth.uid());
create policy add_photo on public.property_photos for insert to authenticated with check
 (user_id=auth.uid() and status='pending' and analysis is null and not verified_analysis
 and storage_path ~ ('^'||user_id::text||'/'||property_id::text||'/[A-Za-z0-9_-][A-Za-z0-9_.-]*$')
 and exists(select from public.properties p where p.id=property_id and p.user_id=auth.uid())
 and exists(select from public.subscriptions s where s.user_id=auth.uid()
 and s.status in ('active','trialing') and lower(trim(s.plan)) like 'elite%'));
alter table public.brand_profiles enable row level security;
create policy elite_brand on public.brand_profiles as restrictive for all to public using
 (user_id=auth.uid() and exists(select from public.subscriptions s where s.user_id=auth.uid()
 and s.status in ('active','trialing') and lower(trim(s.plan)) like 'elite%'));
alter table public.mls_rules enable row level security;
create policy active_only on public.mls_rules as restrictive for select to public using(active);
commit;
