-- Grant intelligence Phase 3 Task 9, fix round 1 (task-9-review.md M1; ruling T9-e: spec §5.8 "No text is copied" and §7.3 "sample_application
-- ... No fetch"). 20261124100033, 510, 520 and 900 are unchanged; the function re-created here carries its full body and its grants.
--  * grant_knowledge_item_review keeps a sample application link only: any other status raises GR032 (its applicant's licence is not
--    recorded, so its text cannot be stored or used). Excluding stays grant_knowledge_item_exclude. The fetch job ends a sample's fetch with
--    no request (neverFetched in src/lib/grants/knowledge/licence.ts), and the review form offers only Link only and Exclude for it.

-- As 20261124100035 (its Needs, codes and defaults are described in 20261124100034); new: a sample application is refused any status but
-- link_only (GR032).
create or replace function public.grant_knowledge_item_review(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.grant_knowledge_items;
  v_after public.grant_knowledge_items;
  v_status text := nullif(btrim(p ->> 'licence_status'), '');
  v_basis text := nullif(btrim(p ->> 'licence_basis'), '');
  v_reference text := nullif(btrim(p ->> 'licence_reference'), '');
  v_attribution text := nullif(btrim(p ->> 'attribution_text'), '');
  v_scope text[] := case when jsonb_typeof(p -> 'licence_scope') = 'array' then array(select jsonb_array_elements_text(p -> 'licence_scope')) end;
  v_expires date := (p ->> 'licence_expires_on')::date;
  v_label text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'licence_status', 'licence_basis', 'licence_reference', 'licence_scope', 'licence_expires_on', 'third_party_flags', 'attribution_text',
       'max_quote_words', 'evidence_label'))
     or (p ? 'licence_scope' and jsonb_typeof(p -> 'licence_scope') not in ('array', 'null'))
     or (p ? 'third_party_flags' and jsonb_typeof(p -> 'third_party_flags') not in ('array', 'null'))
     or (p ? 'evidence_label' and coalesce(p ->> 'evidence_label', '') not in ('verified', 'verified_mirror'))
     or v_status = 'excluded' then
    raise exception 'A licence check takes the licence fields and, once the official page was read, verified or verified_mirror.' using errcode = '22023';
  end if;
  v_before := private.grant_knowledge_reach(p_id);
  if v_before.licence_status = 'excluded' then
    raise exception 'This item is excluded. Take it off the excluded list before its licence check.' using errcode = '22023';
  end if;
  -- ruling T9-e (spec §5.8 "No text is copied", §7.3): a sample application is its applicant's copyrighted work, so it stays link only
  if v_before.doc_type = 'sample_application' and v_status is distinct from 'link_only' then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  v_label := coalesce(p ->> 'evidence_label', v_before.evidence_label);
  if v_label = 'reported' then
    raise exception 'This item was reported by another site. Check it on the official page before it is used.' using errcode = 'GR045';
  end if;
  if v_label = 'verified_mirror' and v_before.mirror_url is null then
    raise exception 'verified_mirror names the mirror that was read, and this item has no mirror address.' using errcode = '22023';
  end if;
  if v_status is null
     or (v_status <> 'link_only' and v_basis is null)
     or (v_status = 'public_domain_us_gov' and (position('17 U.S.C. 105' in v_basis) = 0 or jsonb_typeof(p -> 'third_party_flags') is distinct from 'array'))
     or (v_status = 'open_licence' and (v_reference is null or v_reference !~ '^https://[^[:space:]]+$' or v_attribution is null))
     or (v_status in ('licensed', 'permission_on_file') and (v_reference is null or coalesce(cardinality(v_scope), 0) = 0 or v_expires is null)) then
    raise exception 'This item has no recorded licence, so its text cannot be stored or used.' using errcode = 'GR032';
  end if;
  if v_status = 'open_licence' and coalesce(cardinality(v_scope), 0) > 0 and not v_scope @> array['store', 'quote', 'summarize', 'model_processing'] then
    raise exception 'An open licence allows every use (it permits commercial use and derivatives) or none; record its scope as all four uses or empty.'
      using errcode = '22023';
  end if;
  if v_status in ('licensed', 'permission_on_file') and v_before.owner_agency_id is null then
    raise exception 'A licence or a permission is one agency''s. Record it on the agency''s own item.' using errcode = '22023';
  end if;

  update public.grant_knowledge_items i
  set licence_status = v_status, licence_basis = v_basis, licence_reference = v_reference, licence_scope = v_scope, licence_expires_on = v_expires,
      third_party_flags = array(select jsonb_array_elements_text(case when jsonb_typeof(p -> 'third_party_flags') = 'array' then p -> 'third_party_flags' end)),
      attribution_text = v_attribution, evidence_label = v_label,
      max_quote_words = case when p ? 'max_quote_words' then (p ->> 'max_quote_words')::int
                             when v_status = i.licence_status then i.max_quote_words
                             when v_status = 'link_only' then 0 end,
      reviewed_by = auth.uid(), reviewed_at = now()
  where i.id = p_id
  returning * into v_after;

  perform private.audit(coalesce(v_after.owner_agency_id, private.platform_agency_id()), null, 'grant_knowledge.review', 'grant_knowledge_item',
    p_id::text,
    jsonb_build_object('licence_status', v_before.licence_status, 'licence_basis', v_before.licence_basis, 'licence_scope', v_before.licence_scope,
                       'licence_expires_on', v_before.licence_expires_on, 'evidence_label', v_before.evidence_label, 'reviewed_by', v_before.reviewed_by),
    jsonb_build_object('licence_status', v_after.licence_status, 'licence_basis', v_after.licence_basis, 'licence_scope', v_after.licence_scope,
                       'licence_expires_on', v_after.licence_expires_on, 'licence_reference', v_after.licence_reference,
                       'attribution_text', v_after.attribution_text, 'third_party_flags', v_after.third_party_flags,
                       'evidence_label', v_after.evidence_label, 'max_quote_words', v_after.max_quote_words),
    auth.uid());
end;
$$;
revoke execute on function public.grant_knowledge_item_review(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_review(bigint, jsonb) to authenticated;
