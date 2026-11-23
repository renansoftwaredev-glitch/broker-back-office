-- Grant intelligence Phase 3 Task 15, fix round 1 (task-15-review.md; rulings T15-e to T15-g). 20261124000049 is unchanged; each function
-- re-created here carries its full body, security settings, revokes and grants. The gate (grant_ai_drafting_scope, grant_ai_drafting_require)
-- and private.grant_fold are unchanged.
--  * I-1: a quote, and a disclosure text, match only on word boundaries: the text's edge or a character that is neither a letter nor a digit on
--    each side, so "acceptable uses ..." is not found in "Unacceptable uses ...".
--  * I-2: a cited section must be in its item's current version, and approval runs the whole citation check again.
--  * M-1: no citation from a revoked, excluded, sample_application or reported (spec §4.2) item, nor from a test-data item for a live grant or
--    funder.
--  * M-2: a program-level rule cites only its grant's own items; a funder-level rule only global- or funder-scope items of that funder or an
--    ancestor.
--  * M-3: disclosure_text is checked as the quote is, in any stored section of the cited item's current version.
--  * T15-e: every rule names its cited item (item_id). A link_only item stores no text, so it can back only prohibited or no_substantial_ai; such
--    a rule cites the item with no section, and its quote is attested by the recorder (attested true, with recorded_by and recorded_at).
--    allowed and both disclosure rules always need stored text, so the gate never opens drafting on an unchecked quote; citing a link_only
--    item for one of them raises its own code, GR048 (ruling T15-h). A quote not found stays GR031.
--  * M-6, in part: the supersede audit row says the replacement was approved.

-- ---------------------------------------------------------------- the cited item; attested quotes (T15-e)

alter table public.grant_ai_use_rules
  add column item_id bigint references public.grant_knowledge_items (id), -- the cited item; a cited item is never deleted under a rule
  add column attested boolean not null default false, -- true: a link_only item's quote, attested by the recorder, not checked by code
  alter column section_id drop not null;
update public.grant_ai_use_rules r set item_id = s.item_id from public.grant_knowledge_sections s where s.id = r.section_id;
alter table public.grant_ai_use_rules
  alter column item_id set not null,
  add constraint grant_ai_use_rules_citation_check check ((section_id is null) = attested),
  add constraint grant_ai_use_rules_attested_check check (not attested or rule in ('prohibited', 'no_substantial_ai'));
create index grant_ai_use_rules_item_idx on public.grant_ai_use_rules (item_id);

-- ---------------------------------------------------------------- the citation

-- Whether p_quote, folded, is in p_text, folded, with the text's edge or a character that is neither a letter nor a digit on each side (I-1).
-- Every character of the quote but letters, digits and spaces is escaped (in a regular expression a backslash before such a character is
-- that character), so the quote is matched as written.
create function private.grant_ai_quote_in(p_text text, p_quote text) returns boolean
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.grant_fold(p_text)
         ~ ('(^|[^[:alnum:]])' || regexp_replace(private.grant_fold(p_quote), '([^[:alnum:][:space:]])', '\\\1', 'g') || '($|[^[:alnum:]])');
$$;
revoke execute on function private.grant_ai_quote_in(text, text) from public, anon, authenticated, service_role;

drop function private.grant_ai_rule_source(bigint, bigint, bigint, bigint, text);

-- The cited item, its section (null when attested), its official address and whether the quote is attested; or GR031 (GR048 for a
-- link_only item cited for a rule that does not limit AI).
-- * The quote, and a disclosure text, are at least QUOTE_MIN_CHARS (30) characters and QUOTE_MIN_WORDS (4) words once folded (spec §6.4).
-- * The item (p_item_id, else the section's): the grant's own (a program-level rule), or a global- or funder-scope item of the funder or an
--   ancestor (a funder-level rule); shared or the recording agency's; with an official address; not replaced, revoked, excluded, a sample or
--   reported; and live, with a live current version, unless the rule's grant or funder is itself test data.
-- * A link_only item: only prohibited or no_substantial_ai, with no disclosure text; the item is cited with no section, and the quote is
--   attested by the recorder.
-- * Any other item: the section is in the item's current version and holds the quote; a disclosure text is in one of that version's sections;
--   both folded and word-bounded.
-- Every miss but the two named reads as not found, so another agency's private document looks like a missing one.
create function private.grant_ai_rule_cite(p_funder_id bigint, p_opportunity_id bigint, p_agency_id bigint, p_rule text, p_item_id bigint,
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

-- ---------------------------------------------------------------- member writers (P7)

-- As 20261124000049; new: p takes section_id (a stored-text citation) or item_id (a link_only item, T15-e), exactly one, and the citation is
-- private.grant_ai_rule_cite. A rule as the official source states it. p: funder_id (a funder-level rule: the platform owner, GR030) or
-- opportunity_id with agency_id (a program-level rule: any member of that agency, 42501 otherwise; another agency's private grant is GR021);
-- rule; section_id or item_id, and quote (the citation, GR031); disclosure_text (optional). It waits for approval, and the owners and admins
-- of the rule's agency are told. Returns its id.
create or replace function public.grant_ai_rule_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_funder bigint;
  v_opportunity bigint;
  v_agency bigint;
  v_name text;
  v_cite record;
  v public.grant_ai_use_rules;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'funder_id', 'opportunity_id', 'agency_id', 'rule', 'section_id', 'item_id', 'quote', 'disclosure_text'))
     or num_nonnulls(p ->> 'funder_id', p ->> 'opportunity_id') <> 1
     or num_nonnulls(p ->> 'section_id', p ->> 'item_id') <> 1
     or (p ->> 'funder_id' is not null and p ->> 'agency_id' is not null)
     or coalesce(p ->> 'rule', '') not in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')
     or char_length(p ->> 'quote') > 2000 or char_length(p ->> 'disclosure_text') > 2000 then
    raise exception 'An AI rule takes its funder or its grant and agency, the rule, the cited section or document and its quote.' using errcode = '22023';
  end if;
  v_funder := (p ->> 'funder_id')::bigint;
  v_opportunity := (p ->> 'opportunity_id')::bigint;
  if v_funder is not null then
    if not public.is_platform_owner() then
      raise exception 'Only the platform owner can do this.' using errcode = 'GR030';
    end if;
    select f.name into v_name from public.grant_funders f where f.id = v_funder;
    if not found then
      raise exception 'No such funder.' using errcode = 'P0002';
    end if;
  else
    v_agency := (p ->> 'agency_id')::bigint;
    if not private.is_agency_member(v_agency) then
      raise exception 'agency not found' using errcode = '42501';
    end if;
    perform private.grant_knowledge_require_grant(v_opportunity, v_agency);
    select o.title into v_name from public.grant_opportunities o where o.id = v_opportunity;
  end if;

  select c.* into v_cite from private.grant_ai_rule_cite(v_funder, v_opportunity, v_agency, p ->> 'rule', (p ->> 'item_id')::bigint,
    (p ->> 'section_id')::bigint, p ->> 'quote', nullif(btrim(p ->> 'disclosure_text'), '')) c;
  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text,
                                         attested, recorded_by)
  values (v_funder, v_opportunity, v_agency, p ->> 'rule', v_cite.item_id, v_cite.section_id, btrim(p ->> 'quote'), v_cite.source_url,
          nullif(btrim(p ->> 'disclosure_text'), ''), v_cite.attested, auth.uid())
  returning * into v;

  perform private.audit(coalesce(v_agency, private.platform_agency_id()), null, 'grant_ai_rule.record', 'grant_ai_use_rule', v.id::text, null,
    jsonb_build_object('rule', v.rule, 'funder_id', v.funder_id, 'opportunity_id', v.opportunity_id, 'item_id', v.item_id,
                       'section_id', v.section_id, 'source_url', v.source_url, 'attested', v.attested), auth.uid());
  perform private.grant_review_notify(coalesce(v_agency, private.platform_agency_id()),
    private.grant_agency_admins(coalesce(v_agency, private.platform_agency_id())),
    'An AI rule is waiting for approval: ' || left(v_name, 200) || '.',
    case when v_opportunity is null then '/sources' else '/' || v_opportunity || '/research' end, 'grant_ai_rule_review:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_record(jsonb) from public, anon, service_role;
grant execute on function public.grant_ai_rule_record(jsonb) to authenticated;

-- As 20261124000049; new: the whole citation check runs again before approval (I-2), so a rule whose item was replaced, revoked or fetched
-- again since it was recorded is refused (GR031) and must be recorded again. Only an approved rule counts. A replaced rule cannot be approved
-- (22023); approving an approved rule changes nothing.
create or replace function public.grant_ai_rule_approve(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.grant_ai_use_rules := private.grant_ai_rule_reach(p_id);
begin
  if v.superseded_at is not null then
    raise exception 'This AI rule was replaced. Approve the rule that replaced it.' using errcode = '22023';
  end if;
  if v.approved_at is not null then
    return;
  end if;
  perform private.grant_ai_rule_cite(v.funder_id, v.opportunity_id, v.owner_agency_id, v.rule, v.item_id, v.section_id, v.quote, v.disclosure_text);
  update public.grant_ai_use_rules set approved_by = auth.uid(), approved_at = now() where id = v.id;
  perform private.audit(coalesce(v.owner_agency_id, private.platform_agency_id()), null, 'grant_ai_rule.approve', 'grant_ai_use_rule', v.id::text,
    null, jsonb_build_object('rule', v.rule, 'funder_id', v.funder_id, 'opportunity_id', v.opportunity_id), auth.uid());
end;
$$;
revoke execute on function public.grant_ai_rule_approve(bigint) from public, anon, service_role;
grant execute on function public.grant_ai_rule_approve(bigint) to authenticated;

-- As 20261124000049; new: p_new takes section_id or item_id (exactly one) and is cited by private.grant_ai_rule_cite; the audit row says the
-- replacement was approved. The only way to change or remove a rule (T15-d): in one transaction the newer cited rule (p_new: rule, section_id
-- or item_id, quote, disclosure_text; the same funder or grant and agency as the old one) is recorded, approved by the person superseding (who
-- holds the approving role), and the old row is marked superseded by it with the note. The old row stays. Returns the new rule's id.
create or replace function public.grant_ai_rule_supersede(p_id bigint, p_new jsonb, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_ai_use_rules;
  v_cite record;
  v public.grant_ai_use_rules;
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
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) to authenticated;
