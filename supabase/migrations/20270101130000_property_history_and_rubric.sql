-- Restore year_built column (referenced by process-property) and add
-- structured property listing history, source citations, and FHA rubric audit data.
alter table public.properties
  add column if not exists year_built integer,
  add column if not exists listing_status text,
  add column if not exists listing_history jsonb,
  add column if not exists source_citations jsonb,
  add column if not exists fha_rubric_report jsonb;

grant select (
  year_built,
  mls_number,
  source_url,
  listing_status,
  listing_history,
  source_citations,
  fha_rubric_report
) on public.properties to authenticated;

create or replace function plg_internal.guest_result(listing uuid, token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'property', to_jsonb(r),
    'copies', (
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from (
        select id, copy_type, content, created_at
        from public.copy_generations
        where property_id = r.id and r.status = 'complete'
      ) x
    )
  )
  from (
    select
      id,
      address,
      property_type,
      status,
      enrichment_step,
      extraction_status,
      failed_step,
      beds,
      baths,
      sqft,
      price,
      year_built,
      mls_number,
      source_url,
      listing_status,
      listing_history,
      source_citations,
      fha_violations,
      fha_compliant_listing_parts,
      existing_listing_raw,
      listing_agent,
      listing_office,
      fha_compliance_score,
      fha_categories,
      fha_rubric_report,
      created_at
    from public.properties
    where id = listing
      and user_id is null
      and created_at > now() - interval '1 hour'
      and length(token) = 36
      and guest_digest = encode(sha256(convert_to(token, 'UTF8')), 'hex')
  ) r
$$;

revoke all on function plg_internal.guest_result(uuid, text) from public;
grant execute on function plg_internal.guest_result(uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
