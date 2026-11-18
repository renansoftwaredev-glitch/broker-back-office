-- Grant intelligence Phase 3 Task 16 (task-16-carries.md items 1 and 5; rulings T15-g, T15-i). 20261115001510 is unchanged; each function
-- re-created here carries its full body, security settings, revokes and grants.
--  * Carry 5: on the stored-text path the cited item's licence must allow quoting (private.grant_knowledge_allows(item, 'quote'), the rule the
--    knowledge search uses: always for public_domain_us_gov and agency_owned, every use for open_licence, 'quote' in licence_scope for
--    licensed and permission_on_file), and the quote and the disclosure text are at most the item's max_quote_words when it has a limit. Both
--    refuse with GR032 (a licence limit, not a missing quote). The link_only path (an attested quote, no stored text) is unchanged.
--  * Carry 1 (T15-g M-6): a supersede tells the owners and admins of the rule's agency (a funder-level rule: the platform's), as a record
--    does. The replacement is approved by the person who replaces it (decision 2 of Task 15, confirmed), so the notice says it was replaced,
--    not that it waits.

-- As 20261115001510; new: the licence check on the stored-text path (carry 5).
create or replace function private.grant_ai_rule_cite(p_funder_id bigint, p_opportunity_id bigint, p_agency_id bigint, p_rule text, p_item_id bigint,
                                                      p_section_id bigint, p_quote text, p_disclosure_text text)
returns table (item_id bigint, section_id bigint, source_url text, attested boolean)
language plpgsql stable set search_path = ''
as $$
declare
  v_quote text := private.grant_fold(p_quote);
  v_disclosure text := private.grant_fold(p_disclosure_text);
  v_target_live boolean;
  v_item public.grant_knowledge_items;
begin
  if coalesce(char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4, true)
     or (v_disclosure is not null and (char_length(v_disclosure) < 30 or cardinality(string_to_array(v_disclosure, ' ')) < 4)) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;
  v_target_live := coalesce((select f.data_origin = 'live' from public.grant_funders f where f.id = p_funder_id),
                            (select o.data_origin = 'live' from public.grant_opportunities o where o.id = p_opportunity_id), true);
  select i.* into v_item
  from public.grant_knowledge_items i
  left join public.grant_knowledge_versions v on v.id = i.current_version_id
  where i.id = coalesce(p_item_id, (select s.item_id from public.grant_knowledge_sections s where s.id = p_section_id))
    and i.source_url is not null and i.superseded_by is null and i.revoked_at is null
    and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application' and i.evidence_label <> 'reported'
    and (i.owner_agency_id is null or i.owner_agency_id = p_agency_id)
    and case when p_opportunity_id is not null then i.opportunity_id = p_opportunity_id
             else i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(p_funder_id)) end
    and (not v_target_live or (i.data_origin = 'live' and coalesce(v.data_origin, 'live') = 'live'));
  if not found then
    raise exception 'These words were not found in the stored text of the official document. Copy the sentence exactly as it is written.'
      using errcode = 'GR031';
  end if;

  if v_item.licence_status = 'link_only' then
    if p_rule not in ('prohibited', 'no_substantial_ai') or p_disclosure_text is not null then
      raise exception 'This document''s text is not stored, so the quote cannot be checked. Only a rule that limits AI can be recorded from it.'
        using errcode = 'GR048';
    end if;
    return query select v_item.id, null::bigint, v_item.source_url, true;
    return;
  end if;

  -- carry 5: the licence lets us quote it, and the quoted words stay within its limit (words as the fold leaves them, one space apart)
  if not private.grant_knowledge_allows(v_item, 'quote')
     or (v_item.max_quote_words is not null
         and (cardinality(string_to_array(v_quote, ' ')) > v_item.max_quote_words
              or (v_disclosure is not null and cardinality(string_to_array(v_disclosure, ' ')) > v_item.max_quote_words))) then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;

  if not exists (select 1 from public.grant_knowledge_sections s
                 where s.id = p_section_id and s.item_id = v_item.id and s.version_id = v_item.current_version_id and s.text is not null
                   and private.grant_ai_quote_in(s.text, p_quote))
     or (p_disclosure_text is not null and not exists (
           select 1 from public.grant_knowledge_sections s
           where s.item_id = v_item.id and s.version_id = v_item.current_version_id and s.text is not null
             and private.grant_ai_quote_in(s.text, p_disclosure_text))) then
    raise exception 'These words were not found in the stored text of the official document. Copy the sentence exactly as it is written.'
      using errcode = 'GR031';
  end if;
  return query select v_item.id, p_section_id, v_item.source_url, false;
end;
$$;
revoke execute on function private.grant_ai_rule_cite(bigint, bigint, bigint, text, bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- As 20261115001510; new: the owners and admins of the rule's agency (a funder-level rule: the platform's) are told that it was replaced
-- (carry 1), with the record's link: the grant's Funder research page, or Sources for a funder-level rule.
create or replace function public.grant_ai_rule_supersede(p_id bigint, p_new jsonb, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_ai_use_rules;
  v_cite record;
  v public.grant_ai_use_rules;
  v_agency bigint;
  v_name text;
begin
  if jsonb_typeof(p_new) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p_new) k where k not in (
       'rule', 'section_id', 'item_id', 'quote', 'disclosure_text'))
     or num_nonnulls(p_new ->> 'section_id', p_new ->> 'item_id') <> 1
     or coalesce(p_new ->> 'rule', '') not in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')
     or char_length(p_new ->> 'quote') > 2000 or char_length(p_new ->> 'disclosure_text') > 2000
     or coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A rule is replaced by a newer cited rule and a note saying why.' using errcode = '22023';
  end if;
  v_old := private.grant_ai_rule_reach(p_id);
  if v_old.superseded_at is not null then
    raise exception 'This AI rule was already replaced.' using errcode = '22023';
  end if;

  select c.* into v_cite from private.grant_ai_rule_cite(v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, p_new ->> 'rule',
    (p_new ->> 'item_id')::bigint, (p_new ->> 'section_id')::bigint, p_new ->> 'quote', nullif(btrim(p_new ->> 'disclosure_text'), '')) c;
  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text,
                                         attested, recorded_by, approved_by, approved_at)
  values (v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, p_new ->> 'rule', v_cite.item_id, v_cite.section_id,
          btrim(p_new ->> 'quote'), v_cite.source_url, nullif(btrim(p_new ->> 'disclosure_text'), ''), v_cite.attested, auth.uid(), auth.uid(), now())
  returning * into v;
  update public.grant_ai_use_rules set superseded_by = v.id, superseded_at = now(), superseded_note = btrim(p_note) where id = v_old.id;

  perform private.audit(coalesce(v_old.owner_agency_id, private.platform_agency_id()), null, 'grant_ai_rule.supersede', 'grant_ai_use_rule',
    v_old.id::text, jsonb_build_object('rule', v_old.rule, 'item_id', v_old.item_id, 'section_id', v_old.section_id),
    jsonb_build_object('superseded_by', v.id, 'rule', v.rule, 'item_id', v.item_id, 'section_id', v.section_id, 'source_url', v.source_url,
                       'attested', v.attested, 'approved', true, 'note', btrim(p_note)),
    auth.uid());
  v_agency := coalesce(v.owner_agency_id, private.platform_agency_id());
  v_name := coalesce((select o.title from public.grant_opportunities o where o.id = v.opportunity_id),
                     (select f.name from public.grant_funders f where f.id = v.funder_id));
  perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
    'An AI rule was replaced: ' || left(v_name, 200) || '.',
    case when v.opportunity_id is null then '/sources' else '/' || v.opportunity_id || '/research' end, 'grant_ai_rule_replaced:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) to authenticated;
