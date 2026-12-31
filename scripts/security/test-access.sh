#!/usr/bin/env bash
# Run from repo root. Private, disposable local PostgreSQL only.
set -euo pipefail
dir=$(mktemp -d /tmp/plg-db.XXXXXXXX)
initdb -D "$dir/db" -A trust -U postgres >/dev/null
pg_ctl -D "$dir/db" -l "$dir/log" -o "-k $dir -c listen_addresses=''" -w start
trap 'pg_ctl -D "$dir/db" -m fast -w stop && rm -rf "$dir"' EXIT
psql -X -h "$dir" -U postgres -v ON_ERROR_STOP=1 -q <<'SQL'
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$select '10000000-0000-0000-0000-000000000001'::uuid$$;
grant usage on schema auth to authenticated;
\i supabase/migrations/20250624000000_initial_schema.sql
alter table properties add is_public boolean default false, add mls_number text, add fha_violations jsonb,
 add fha_compliant_listing_parts jsonb, add existing_listing_raw text, add listing_agent text,
 add listing_office text,add fha_compliance_score int,add fha_categories jsonb;
alter table enrichments add key_sources jsonb;
create table subscriptions(user_id uuid,plan text,status text);
create table api_keys(id uuid);
create table elite_waitlist(email text);
create table property_photos(user_id uuid,property_id uuid,storage_path text,status text,analysis jsonb);
create table brand_profiles(user_id uuid);
create policy own on brand_profiles using(user_id=auth.uid());
create table mls_rules(active boolean);
create policy read_rules on mls_rules for select using(true);
grant all on all tables in schema public to anon,authenticated;
\i supabase/migrations/20261231144843_private_results.sql
insert into auth.users values(auth.uid()),('20000000-0000-0000-0000-000000000002');
insert into properties(id,address,status,user_id,is_public) select id,'fixture','complete',id,id<>auth.uid() from auth.users;
insert into enrichments(property_id) select id from properties;
insert into copy_generations(property_id,copy_type,content) select id,'mls','fixture' from properties;
insert into mls_rules values(true),(false);
insert into properties(id,address,ip_hash,guest_digest)
 values('30000000-0000-0000-0000-000000000003','guest','ip',encode(sha256(convert_to(repeat('x',36),'UTF8')),'hex'));
insert into properties(address,ip_hash,guest_digest) select 'guest','ip','test' from generate_series(1,4);
do $$begin
 begin
  insert into properties(address,ip_hash,guest_digest) values('guest','ip','test');
  raise exception 'quota missed';
 exception when raise_exception then if sqlerrm <> 'guest_limit_exceeded' then raise; end if; end;
end$$;
set role anon;
do $$declare gid uuid:='30000000-0000-0000-0000-000000000003';begin
 assert not has_table_privilege('properties','select');
 assert not has_table_privilege('elite_waitlist','insert');
 assert (select count(*) from published_listings)=1;
 assert (select count(*) from published_copy)=1;
 assert (select count(*) from mls_rules)=1;
 assert guest_result(gid,repeat('y',36)) is null;
 assert guest_result(gid,repeat('x',36))#>>'{property,address}'='guest';
 assert not (guest_result(gid,repeat('x',36))->'property' ? 'ip_hash');
end$$;
set role authenticated;
do $$begin
 assert (select count(id) from properties)=1;
 assert (select count(id) from copy_generations)=1;
 assert (select count(property_id) from enrichments)=0;
 assert not has_column_privilege('properties','ip_hash','select');
 assert not has_column_privilege('enrichments','perplexity_raw_response','select');
 assert not has_table_privilege('api_keys','update');
 assert not has_column_privilege('property_photos','analysis','insert');
 begin insert into brand_profiles values(auth.uid()); raise exception 'free brand'; exception when insufficient_privilege then null; end;
end$$;
reset role;
insert into subscriptions values(auth.uid(),'elite','trialing');
set role authenticated;
insert into brand_profiles values(auth.uid());
do $$declare path text:=auth.uid()||'/'||auth.uid()||'/a.jpg';begin
 assert (select count(property_id) from enrichments)=1;
 insert into property_photos(user_id,property_id,storage_path,status) values(auth.uid(),auth.uid(),path,'pending');
 begin insert into property_photos(user_id,property_id,storage_path,status) values(auth.uid(),auth.uid(),path||'/../b','pending');
 raise exception 'bad path'; exception when insufficient_privilege then null; end;
end$$;
SQL
