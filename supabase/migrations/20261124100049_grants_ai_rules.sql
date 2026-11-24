-- Grant intelligence Phase 3 Task 15 (spec §4.4.1, §8.4, §13.3, §14, §15.10; rulings P7, T15-a to T15-d): funder and program AI-use rules,
-- each backed by a quote verified against an official document's stored text, and the drafting gate.
--  * grant_ai_use_rules: exactly one of funder_id (a funder-level rule, shared, owner_agency_id null) or opportunity_id (a program-level rule,
--    owner_agency_id the recording agency). Select: a funder-level row, any agency member; a program-level row, its own agency's members while
--    its grant is visible. No insert, update or delete grant or policy for any role: the writers below are the only way in, and no row is
--    ever deleted (a change is a supersede, which keeps the old row).
--  * private.grant_fold: the SQL twin of fold (src/lib/grants/research/split.ts, FOLD_VERSION 1).
--  * Members: grant_ai_rule_record (staff for a program-level rule, the platform owner for a funder-level one, GR030; the quote is checked
--    against the cited section, GR031; owners and admins are told "An AI rule is waiting for approval"), grant_ai_rule_approve (an owner or
--    admin, GR004; the platform owner for a funder-level rule, GR030) and grant_ai_rule_supersede (the same people; a newer cited rule and a
--    note). Audited as grant_ai_rule.record, .approve and .supersede on the rule's agency (a funder-level rule: the platform's own).
--  * The gate: public.grant_ai_drafting_scope (security invoker; the agency filter is in its body, so a security definer caller gets the same
--    answer) and private.grant_ai_drafting_require (GR043, GR046), which every Phase 4 writer of drafted section text calls.

-- ---------------------------------------------------------------- the fold (T15-a)

-- fold in SQL: whitespace runs to one space, trimmed, lower-cased. The class lists JS's \s code point by code point, because Postgres's \s
-- here (ICU en-US) is not JS's: it also matches U+001C-U+001F and U+0085 and misses U+FEFF (Task 11's scan). The shared case table in
-- supabase/tests/grants_p3_ai_rules.test.sql holds this and the TypeScript fold to the same answers.
-- A scan of every code point (2026-11-16) found this class matches exactly the code points JS's \s matches.
-- shortcut: lower() is the database's ICU and toLowerCase is Node's (26.7, ICU 78.3, Unicode 17); the same scan found 55 capitals that only
-- Node lower-cases (U+1C89, U+A7CB-U+A7DC, U+10D50-U+10D65, U+16EA0-U+16EB8: letters new in Unicode 16 and 17), none used in an English
-- official document; re-run the scan if either side's ICU changes.
create function private.grant_fold(t text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select lower(btrim(regexp_replace(t, '[\t\n\v\f\r    -     　﻿]+', ' ', 'g'), ' '));
$$;
revoke execute on function private.grant_fold(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the table

create table public.grant_ai_use_rules (
  id bigint generated always as identity primary key,
  funder_id bigint references public.grant_funders (id),
  opportunity_id bigint references public.grant_opportunities (id) on delete cascade,
  owner_agency_id bigint references public.agencies (id) on delete cascade, -- null: a funder-level rule (shared); set: the recording agency
  rule text not null check (rule in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')),
  section_id bigint not null references public.grant_knowledge_sections (id), -- the citation; a cited section is never deleted under a rule
  quote text not null check (char_length(quote) between 1 and 2000),
  source_url text not null check (private.grant_knowledge_url_ok(source_url)), -- the cited item's official address
  disclosure_text text check (char_length(disclosure_text) between 1 and 2000), -- the funder's own wording for the client; never the model's
  recorded_by uuid, -- no foreign key: the record outlives the account (as reviewed_by)
  recorded_at timestamptz not null default now(),
  approved_by uuid,
  approved_at timestamptz,
  superseded_by bigint references public.grant_ai_use_rules (id) check (superseded_by <> id),
  superseded_at timestamptz,
  superseded_note text check (char_length(superseded_note) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_ai_use_rules_target_check check (num_nonnulls(funder_id, opportunity_id) = 1),
  constraint grant_ai_use_rules_owner_check check ((opportunity_id is null) = (owner_agency_id is null)),
  constraint grant_ai_use_rules_superseded_check check ((superseded_by is null) = (superseded_at is null)
                                                       and (superseded_by is null) = (superseded_note is null))
);
create index grant_ai_use_rules_funder_idx on public.grant_ai_use_rules (funder_id);
create index grant_ai_use_rules_opportunity_idx on public.grant_ai_use_rules (opportunity_id);
create index grant_ai_use_rules_owner_agency_idx on public.grant_ai_use_rules (owner_agency_id);
create index grant_ai_use_rules_section_idx on public.grant_ai_use_rules (section_id);
create index grant_ai_use_rules_superseded_by_idx on public.grant_ai_use_rules (superseded_by);
create trigger set_updated_at before update on public.grant_ai_use_rules for each row execute function private.set_updated_at();

-- the free text a person writes (CR020)
create trigger reject_sensitive_quote before insert or update of quote on public.grant_ai_use_rules
  for each row execute function private.grant_reject_sensitive('quote');
create trigger reject_sensitive_disclosure_text before insert or update of disclosure_text on public.grant_ai_use_rules
  for each row execute function private.grant_reject_sensitive('disclosure_text');
create trigger reject_sensitive_superseded_note before insert or update of superseded_note on public.grant_ai_use_rules
  for each row execute function private.grant_reject_sensitive('superseded_note');

alter table public.grant_ai_use_rules enable row level security;
revoke all on public.grant_ai_use_rules from public, anon, authenticated, service_role;
grant select on public.grant_ai_use_rules to authenticated, service_role;
create policy grant_ai_use_rules_select on public.grant_ai_use_rules for select to authenticated
  using ((owner_agency_id is null and (select private.is_any_agency_member()))
         or (owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff'])))
             and exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)));
-- No insert, update or delete policy and no write grant: the functions below (security definer) write, and nothing deletes.

-- ---------------------------------------------------------------- the citation (T15-b)

-- The official address of the cited item, or GR031. The section must hold stored text of a knowledge item that is the grant's own or belongs
-- to its funder or an ancestor funder (a funder-level rule: that funder or an ancestor), shared or the recording agency's, not replaced by a
-- newer document; and the quote, folded, must be at least QUOTE_MIN_CHARS (30) characters and QUOTE_MIN_WORDS (4) words (spec §6.4) and
-- appear in the folded section text. Every miss is the same GR031, so another agency's private document reads as a missing one.
create function private.grant_ai_rule_source(p_funder_id bigint, p_opportunity_id bigint, p_agency_id bigint, p_section_id bigint, p_quote text)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  v_quote text := private.grant_fold(p_quote);
  v_url text;
begin
  select i.source_url into v_url
  from public.grant_knowledge_sections s
  join public.grant_knowledge_items i on i.id = s.item_id
  where s.id = p_section_id
    and s.text is not null and i.source_url is not null and i.superseded_by is null
    and (i.owner_agency_id is null or i.owner_agency_id = p_agency_id)
    and (i.funder_id = any (public.grant_funder_chain(coalesce(p_funder_id, public.grant_funder_of(p_opportunity_id))))
         or i.opportunity_id = p_opportunity_id)
    and char_length(v_quote) >= 30 and cardinality(string_to_array(v_quote, ' ')) >= 4
    and strpos(private.grant_fold(s.text), v_quote) > 0;
  if v_url is null then
    raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
  end if;
  return v_url;
end;
$$;
revoke execute on function private.grant_ai_rule_source(bigint, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;

-- The rule, locked, for an approval or a supersede: an owner or admin of its agency (GR004), the platform owner for a funder-level rule
-- (GR030). Another agency's rule is not found (P0002).
create function private.grant_ai_rule_reach(p_id bigint) returns public.grant_ai_use_rules
language plpgsql set search_path = ''
as $$
declare
  v public.grant_ai_use_rules;
begin
  select * into v from public.grant_ai_use_rules r where r.id = p_id for update;
  if not found or (v.owner_agency_id is not null and not private.is_agency_member(v.owner_agency_id)) then
    raise exception 'No such AI rule.' using errcode = 'P0002';
  end if;
  perform private.grant_knowledge_require_admin(v.owner_agency_id);
  return v;
end;
$$;
revoke execute on function private.grant_ai_rule_reach(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- member writers (P7)

-- A rule as the official source states it. p: funder_id (a funder-level rule: the platform owner, GR030) or opportunity_id with agency_id (a
-- program-level rule: any member of that agency, 42501 otherwise; another agency's private grant is GR021); rule; section_id and quote (the
-- citation, GR031); disclosure_text (optional). It waits for approval, and the owners and admins of the rule's agency are told. Returns its id.
create function public.grant_ai_rule_record(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_funder bigint;
  v_opportunity bigint;
  v_agency bigint;
  v_name text;
  v public.grant_ai_use_rules;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'funder_id', 'opportunity_id', 'agency_id', 'rule', 'section_id', 'quote', 'disclosure_text'))
     or num_nonnulls(p ->> 'funder_id', p ->> 'opportunity_id') <> 1
     or (p ->> 'funder_id' is not null and p ->> 'agency_id' is not null)
     or coalesce(p ->> 'rule', '') not in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')
     or char_length(p ->> 'quote') > 2000 or char_length(p ->> 'disclosure_text') > 2000 then
    raise exception 'An AI rule takes its funder or its grant and agency, the rule, the cited section and its quote.' using errcode = '22023';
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

  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text, recorded_by)
  values (v_funder, v_opportunity, v_agency, p ->> 'rule', (p ->> 'section_id')::bigint, btrim(p ->> 'quote'),
          private.grant_ai_rule_source(v_funder, v_opportunity, v_agency, (p ->> 'section_id')::bigint, p ->> 'quote'),
          nullif(btrim(p ->> 'disclosure_text'), ''), auth.uid())
  returning * into v;

  perform private.audit(coalesce(v_agency, private.platform_agency_id()), null, 'grant_ai_rule.record', 'grant_ai_use_rule', v.id::text, null,
    jsonb_build_object('rule', v.rule, 'funder_id', v.funder_id, 'opportunity_id', v.opportunity_id, 'section_id', v.section_id,
                       'source_url', v.source_url), auth.uid());
  perform private.grant_review_notify(coalesce(v_agency, private.platform_agency_id()),
    private.grant_agency_admins(coalesce(v_agency, private.platform_agency_id())),
    'An AI rule is waiting for approval: ' || left(v_name, 200) || '.',
    case when v_opportunity is null then '/sources' else '/' || v_opportunity || '/research' end, 'grant_ai_rule_review:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_record(jsonb) from public, anon, service_role;
grant execute on function public.grant_ai_rule_record(jsonb) to authenticated;

-- Only an approved rule counts. A replaced rule cannot be approved (22023); approving an approved rule changes nothing.
create function public.grant_ai_rule_approve(p_id bigint) returns void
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
  update public.grant_ai_use_rules set approved_by = auth.uid(), approved_at = now() where id = v.id;
  perform private.audit(coalesce(v.owner_agency_id, private.platform_agency_id()), null, 'grant_ai_rule.approve', 'grant_ai_use_rule', v.id::text,
    null, jsonb_build_object('rule', v.rule, 'funder_id', v.funder_id, 'opportunity_id', v.opportunity_id), auth.uid());
end;
$$;
revoke execute on function public.grant_ai_rule_approve(bigint) from public, anon, service_role;
grant execute on function public.grant_ai_rule_approve(bigint) to authenticated;

-- The only way to change or remove a rule (T15-d): in one transaction the newer cited rule (p_new: rule, section_id, quote, disclosure_text;
-- the same funder or grant and agency as the old one) is recorded, approved by the person superseding (who holds the approving role), and the
-- old row is marked superseded by it with the note. The old row stays. Returns the new rule's id.
create function public.grant_ai_rule_supersede(p_id bigint, p_new jsonb, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_ai_use_rules;
  v public.grant_ai_use_rules;
begin
  if jsonb_typeof(p_new) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p_new) k where k not in (
       'rule', 'section_id', 'quote', 'disclosure_text'))
     or coalesce(p_new ->> 'rule', '') not in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')
     or char_length(p_new ->> 'quote') > 2000 or char_length(p_new ->> 'disclosure_text') > 2000
     or coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A rule is replaced by a newer cited rule and a note saying why.' using errcode = '22023';
  end if;
  v_old := private.grant_ai_rule_reach(p_id);
  if v_old.superseded_at is not null then
    raise exception 'This AI rule was already replaced.' using errcode = '22023';
  end if;

  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text,
                                         recorded_by, approved_by, approved_at)
  values (v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, p_new ->> 'rule', (p_new ->> 'section_id')::bigint, btrim(p_new ->> 'quote'),
          private.grant_ai_rule_source(v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, (p_new ->> 'section_id')::bigint,
                                       p_new ->> 'quote'),
          nullif(btrim(p_new ->> 'disclosure_text'), ''), auth.uid(), auth.uid(), now())
  returning * into v;
  update public.grant_ai_use_rules set superseded_by = v.id, superseded_at = now(), superseded_note = btrim(p_note) where id = v_old.id;

  perform private.audit(coalesce(v_old.owner_agency_id, private.platform_agency_id()), null, 'grant_ai_rule.supersede', 'grant_ai_use_rule',
    v_old.id::text, jsonb_build_object('rule', v_old.rule, 'section_id', v_old.section_id),
    jsonb_build_object('superseded_by', v.id, 'rule', v.rule, 'section_id', v.section_id, 'source_url', v.source_url, 'note', btrim(p_note)),
    auth.uid());
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- the gate (spec §4.4.1, ruling T15-c)

-- The effective rule of an application and what AI may do for it. It reads every approved, unsuperseded funder-level rule of the grant's
-- funder and each ancestor, and the grant's program-level rules recorded by the application's own agency (the client's): that filter is here,
-- not left to row-level security, so a security definer caller or the service role gets the same answer, and one agency's rule never counts
-- for another. The strictest wins; no rule is not_stated ("check required"). Security invoker: an application the caller cannot read has no
-- grant, so it gives not_stated and nothing else. SQL-standard body: names are bound when it is made.
create function public.grant_ai_drafting_scope(p_application_id bigint)
returns table (scope text, rule text, rule_id bigint)
language sql stable security invoker set search_path = ''
begin atomic
  with app as (
    select a.opportunity_id, c.agency_id, public.grant_funder_chain(public.grant_funder_of(a.opportunity_id)) as funders
    from public.grant_applications a join public.clients c on c.id = a.client_id
    where a.id = p_application_id
  ),
  top as (
    select r.id, r.rule
    from app join public.grant_ai_use_rules r
      on r.funder_id = any (app.funders) or (r.opportunity_id = app.opportunity_id and r.owner_agency_id = app.agency_id)
    where r.approved_at is not null and r.superseded_at is null
    order by array_position(
      -- AI_RULES, strictest first (tests/unit/grants/ai-rule.test.ts compares it with src/lib/grants/research/ai-rule.ts)
      array['prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed'], r.rule), r.id
    limit 1
  )
  select case when t.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed') then 'full_drafting' else 'strategy_outline_review_only' end,
         coalesce(t.rule, 'not_stated'), t.id
  from (select 1) one left join top t on true;
end;
revoke execute on function public.grant_ai_drafting_scope(bigint) from public, anon;
grant execute on function public.grant_ai_drafting_scope(bigint) to authenticated, service_role;

-- Passes only when the scope is full_drafting: GR043 for prohibited and no_substantial_ai, GR046 for anything else (not_stated). Every Phase 4
-- function that saves drafted section text calls it. SQL only.
create function private.grant_ai_drafting_require(p_application_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_scope text;
  v_rule text;
begin
  select s.scope, s.rule into v_scope, v_rule from public.grant_ai_drafting_scope(p_application_id) s;
  if v_scope is distinct from 'full_drafting' then
    if v_rule in ('prohibited', 'no_substantial_ai') then
      raise exception 'This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not.'
        using errcode = 'GR043';
    end if;
    raise exception 'This funder''s rule on AI-written text has not been recorded. Find it in the funder''s documents and record it before drafting sections.'
      using errcode = 'GR046';
  end if;
end;
$$;
revoke execute on function private.grant_ai_drafting_require(bigint) from public, anon, authenticated, service_role;
