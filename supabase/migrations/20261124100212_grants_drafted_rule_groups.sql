-- Grant intelligence Phase 3 FR-7 (rulings FR-bp, FR-br and FR-bs; task-fr7-round8-brief.md).
-- The engine requires every approved hard rule on its own (eligibility/decide.ts), so one rule per entry of a notice's who-may-apply list
-- refused every other listed type (WL2 on EPA-OLEM-OBLR-26-02: 10 rules). A list read from a document now drafts ONE `other` rule, judged by
-- hand, whatever its wording: no wording makes several statements "any of these". An automatic any-of rule comes only from grants.gov's own
-- applicant codes (origin = 'source_field') and, as before, from one applicant_type statement that holds several codes. 20261124100211 is
-- unchanged; each function re-created here carries its full body from its newest migration with only the changes named, its security setting,
-- empty search_path, revokes and grants.
--  * private.grant_is_definition (new): a statement that says what a term means ("Local government means ...").
--  * private.grant_profile_drafts (as 20261124100107, dropped and created again: it returns item_ids too): one rule judged by hand per list,
--    and per quote that several applicant types share; a definition is judged by hand.
--  * private.grant_drafted_rules_reset (as 20261124100112, dropped and created again: p_why) and private.grant_changed_drafts_reset (new): a
--    statement added or removed resets each rule whose words or statements it changed. A list's quote is the document's own, so removing a
--    middle entry leaves the words as they are; the approved rule waits for a person all the same, and the judgements on it expire.
--  * public.grant_profile_item_add (as 20261124100210) and public.grant_profile_item_remove (as 20261124100207): they call it.

-- ---------------------------------------------------------------- a definition

-- Whether p_quote opens by saying what a term means: an optional "For purposes of ...," and "The term", then up to eight words with no
-- comma or full stop and none of the words a rule's own sentence uses (must, may, which ...), then "means", "shall mean", "is defined as" or
-- "has the meaning". "Located in an area that means ..." or "as defined in section 45D" is not one, and neither is a quote that says must or
-- shall anywhere but in "shall mean" ("Eligibility means the applicant must be ..."). No API role calls it.
create function private.grant_is_definition(p_quote text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_quote ~* ('^\s*(for (the )?purposes? of [^,]{1,150},\s*)?(the terms?\s+)?'
    || '((?!(must|shall|may|will|would|should|can|cannot|could|not|only|what|which|that|who|whose)\M)[^\s.;:,]+\s+){1,8}'
    || '(means|shall mean|is defined as|are defined as|has the meaning|have the meaning)\M')
    and p_quote !~* '\mmust\M|\mshall\M(?! mean)', false);
$$;
revoke execute on function private.grant_is_definition(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the drafts, one rule per list

drop function private.grant_profile_drafts(bigint, bigint);

-- The rules p_agency_id's approval of p_profile_id drafts: each eligibility statement the agency kept (its own included; a removed one, and
-- any whose builds_on chain reaches one, left out), an official requirement with its quote. A kind spec §8.3 does not map, or a value that
-- does not fit its kind (private.grant_rule_fits), is `other` with no parameters. As 20261124100106's insert. FR-7:
--  * A definition is an `other` rule, judged by hand, whatever its kind.
--  * A list entry is an applicant_type statement (a definition of applicant types included), or an `other` one that is no definition and sets
--    no condition of its own (none of must, shall, required, needs, ineligible, only, unless, cannot, not, no, at least, more, fewer or less
--    than, minimum, maximum, limited to, except, excluded, prohibited). A bulleted one follows, in its own window's text, a bullet, a dash,
--    the Symbol-font bullet U+F0B7, "(a)", "1." or "iv)", or a line break.
--  * The statements of one document version (all its windows: offsets are the document's) in order make runs of entries. Any other
--    statement ends a run, and so does what lies between two entries: a colon (a new lead-in), more than 400 characters with no statement,
--    text no one window holds, or a heading word (ineligible, not eligible, excluded, partners, subrecipients, subawards, contractors,
--    co-applicants, subgrantees, collaborating, secondary, fiscal agents).
--  * A run with two bulleted entries holds a list: from its first bulleted entry (b0) to its last, all between included (a note inside a
--    bullet), and before b0 the definitions of applicant types and the applicant types whose quote says none of only, must, shall, lead,
--    primary or prime (a sentence of types just before the list). A list with an applicant type drafts ONE `other` rule, judged by hand,
--    that quotes the document from its lead-in's sentence through the last entry's (across two windows when it must). One longer than a
--    rule's 5,000 characters, or with no applicant type, is not grouped: each entry keeps its own rule. A lead-in that would pass them is
--    left out.
--  * Outside a list, several applicant_type statements of one quote draft ONE `other` rule, judged by hand, that quotes the quote's sentence.
--    One alone keeps its codes, however many it holds: an any-of rule.
--  * item_id is the first statement in document order; item_ids lists every statement behind the rule. No API role calls it.
create function private.grant_profile_drafts(p_profile_id bigint, p_agency_id bigint)
returns table (item_id bigint, kind text, rule jsonb, quote text, citation_url text, citation_section text, item_ids bigint[])
language sql stable set search_path = ''
as $$
  with e as (
    -- typed: an applicant type, or a definition of one
    select i.id, s.version_id as doc, i.section_id, i.char_start, i.char_end, i.quote, d.def, d.fits and i.value ->> 'kind' = 'applicant_type' as typed,
           case when d.fits and not d.def then i.value ->> 'kind' else 'other' end as kind,
           case when d.fits and not d.def then i.value -> 'rule' else '{}'::jsonb end as rule, coalesce(k.source_url, o.official_url) as url,
           left(concat_ws(', ', coalesce(nullif(btrim(s.heading), ''), k.title), 'page ' || i.page), 300) as cite, s.text as s_text,
           s.char_start as s_start, s.char_end as s_end
    from public.grant_funder_profiles f
    join public.grant_opportunities o on o.id = f.opportunity_id
    cross join lateral public.grant_profile_visible_items(f.id, p_agency_id) i
    join public.grant_knowledge_sections s on s.id = i.section_id
    join public.grant_knowledge_items k on k.id = s.item_id
    cross join lateral (select private.grant_rule_fits(i.value ->> 'kind', i.value -> 'rule') as fits, private.grant_is_definition(i.quote) as def) d
    where f.id = p_profile_id and i.part = 'eligibility' and i.claim_type = 'official_requirement'
  ), m as (
    select e.*,
      e.char_start is not null and e.s_text is not null
        and (e.typed or (e.kind = 'other' and not e.def and e.quote !~* ('\m(must|shall|requires?|required|needs?|ineligible|only|unless|cannot|not|no|least'
             || '|more than|fewer than|less than|minimum|maximum|limited to|except|exclud\w*|prohibit\w*)\M'))) as entry,
      coalesce(right(left(e.s_text, e.char_start - e.s_start), 40)
        ~ '((^|\s)([•●○◦▪▫■□‣⁃∙·➢►▶✓✔❖*–—\uF0B7-]|\(?([0-9]{1,2}|[a-zA-Z]|[ivxIVX]{1,4})[.)])|[\r\n])\s*$', false) as bulleted
    from e
  ), p as (
    select m.*, lag(m.entry) over w as prev_entry, lag(m.char_end) over w as prev_end, lag(m.s_text) over w as prev_text,
           lag(m.s_start) over w as prev_s_start, lag(m.s_end) over w as prev_s_end
    from m window w as (partition by m.doc order by m.char_start, m.id)
  ), q as (
    -- the text between an entry and the statement before it, from a window that holds all of it (null when none does)
    select p.*, case when p.prev_end is null then null
                     when p.char_start <= p.prev_end then ''
                     when p.s_start <= p.prev_end then substr(p.s_text, p.prev_end - p.s_start + 1, p.char_start - p.prev_end)
                     when p.prev_s_end >= p.char_start then substr(p.prev_text, p.prev_end - p.prev_s_start + 1, p.char_start - p.prev_end) end as gap
    from p
  ), r as (
    select q.*, sum(case when not q.entry or not coalesce(q.prev_entry, false) or q.gap is null or char_length(q.gap) > 400
                           or q.gap ~* ('(:|\m(ineligible|not eligible|excluded|partners?|sub-?recipients?|sub-?awards?|contractors?|co-?applicants?'
                                        || '|sub-?grantees?|collaborat\w*|secondary|fiscal agents?)\M)') then 1 else 0 end)
                over (partition by q.doc order by q.char_start, q.id) as run
    from q
  ), l as (
    select r.*, count(*) filter (where r.bulleted and r.entry) over w as bullets,
           min(r.char_start) filter (where r.bulleted and r.entry) over w as b0, max(r.char_start) filter (where r.bulleted and r.entry) over w as b1
    from r window w as (partition by r.doc, r.run)
  ), u as (
    -- tail: the rest of the quote's sentence ("Counties", then ", provided they have adopted a plan"), up to a full stop before white space, a
    -- bullet, a line break that a capital or digit follows, or 200 characters
    select l.*, l.entry and l.bullets >= 2 and l.char_start <= l.b1
                and (l.char_start >= l.b0 or (l.typed and (l.def or l.quote !~* '\m(only|must|shall|lead|primary|prime)\M'))) as listed,
           case when l.quote ~ '\.\s*$' then '' else coalesce(rtrim(substring(substr(l.s_text, l.char_end - l.s_start + 1, 200)
             from '^(?:[^.\r\n•●○◦▪▫■□‣⁃∙·➢►▶✓✔❖\uF0B7]|\.(?!\s|$)|\r?\n\s*(?=[a-z(]))*')), '') end as tail
    from l
  ), g as (
    -- h: one rule for the list. q: one for the applicant types of one quote. i: the statement's own.
    select u.*, case when u.listed and bool_or(u.kind = 'applicant_type') filter (where u.listed) over w
                          and max(u.char_end + char_length(u.tail)) filter (where u.listed) over w - min(u.char_start) filter (where u.listed) over w <= 5000
                          and sum(char_length(u.quote) + 1) filter (where u.listed) over w <= 5000 -- its quotes, when no two windows hold it
                     then 'h' || u.doc || ':' || u.run
                     when u.typed and u.char_start is not null then 'q' || u.section_id || ':' || u.char_start || ':' || u.char_end
                     else 'i' || u.id end as key
    from u window w as (partition by u.doc, u.run)
  ), a as (
    select array_agg(g.id order by g.char_start, g.id) as ids, bool_or(g.key like 'h%') as list,
           (array_agg(g.kind order by g.char_start, g.id))[1] as kind, (array_agg(g.rule order by g.char_start, g.id))[1] as rule,
           (array_agg(g.quote order by g.char_start, g.id))[1] as quote, (array_agg(g.url order by g.char_start, g.id))[1] as url,
           (array_agg(g.cite order by g.char_start, g.id))[1] as cite, min(g.char_start) as c0, max(g.char_end + char_length(g.tail)) as c1,
           (array_agg(g.s_text order by g.char_start, g.id))[1] as f_text, (array_agg(g.s_start order by g.char_start, g.id))[1] as f_start,
           (array_agg(g.s_end order by g.char_start, g.id))[1] as f_end, (array_agg(g.s_text order by g.char_end desc, g.id))[1] as l_text,
           (array_agg(g.s_start order by g.char_end desc, g.id))[1] as l_start, array_agg(g.quote order by g.char_start, g.id) as quotes
    from g group by g.key
  ), x as (
    -- a grouped rule's words, from its first window, or its last, or the first up to its end and the last after that; and its lead-in, the
    -- mirror of the tail: the rest of the sentence its first statement is in, or for a list the sentence before it, at most 300 characters
    select a.*, case when cardinality(a.ids) = 1 then a.quote
                     else coalesce(nullif(btrim(case when a.c1 <= a.f_end then substr(a.f_text, a.c0 - a.f_start + 1, a.c1 - a.c0)
                                                     when a.l_start <= a.c0 then substr(a.l_text, a.c0 - a.l_start + 1, a.c1 - a.c0)
                                                     when a.l_start <= a.f_end then substr(a.f_text, a.c0 - a.f_start + 1, a.f_end - a.c0)
                                                                                 || substr(a.l_text, a.f_end - a.l_start + 1, a.c1 - a.f_end) end), ''),
                                   array_to_string(a.quotes, ' ')) end as words,
           case when cardinality(a.ids) > 1 then substring(right(left(a.f_text, a.c0 - a.f_start), 300)
             from '(?:[^.\r\n]|\.(?!\s)|\r?\n\s*(?=[a-z(]))*' || case when a.list then
               '\.?\s*(?:[•●○◦▪▫■□‣⁃∙·➢►▶✓✔❖*–—\uF0B7-]|\(?(?:[0-9]{1,2}|[a-zA-Z]|[ivxIVX]{1,4})[.)])?' else '' end || '\s*$') end as lead
    from a
  )
  select x.ids[1], case when cardinality(x.ids) = 1 then x.kind else 'other' end, case when cardinality(x.ids) = 1 then x.rule else '{}'::jsonb end,
         case when char_length(concat(x.lead, x.words)) <= 5000 then btrim(concat(x.lead, x.words), E' \r\n\t') else x.words end,
         x.url, x.cite, (select array_agg(i order by i) from unnest(x.ids) i)
  from x;
$$;
revoke execute on function private.grant_profile_drafts(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- adding or removing a statement resets the rules it is behind

drop function private.grant_drafted_rules_reset(bigint, bigint, text, jsonb, text);

-- As 20261124100112 (its comment there holds the rest), and (FR-7) p_why: what changed in the several statements behind the one rule p_kind,
-- p_rule, p_quote. The rule goes back to pending even when it is still drafted in the same words, its note says p_why too, and the judgements
-- recorded on it expire: once the rule is approved again, staff judge each customer again. Each expiry is audited.
create function private.grant_drafted_rules_reset(p_profile_id bigint, p_agency_id bigint, p_kind text default null, p_rule jsonb default null,
                                                  p_quote text default null, p_why text default null) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_prof public.grant_funder_profiles;
  v_note constant text := concat_ws(' ', 'The funder research changed. Check this rule again.', p_why);
  v_fact public.grant_facts;
  v_reset int;
begin
  select f.* into v_prof from public.grant_funder_profiles f where f.id = p_profile_id;
  if not found or (v_prof.data_origin <> 'live' and (select o.data_origin from public.grant_opportunities o where o.id = v_prof.opportunity_id) = 'live') then
    return 0;
  end if;
  update public.grant_requirements q
  set review_state = 'pending', approved_hash = null, review_note = v_note
  where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = p_agency_id and q.origin = 'document_extract' and q.review_state = 'approved'
    and (p_quote is null or (q.kind = p_kind and q.rule = p_rule and q.requirement_text = p_quote))
    and (p_why is not null
         or not (v_prof.status = 'ready' and exists (select 1 from private.grant_profile_drafts(p_profile_id, p_agency_id) d
                                                     where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text)));
  get diagnostics v_reset = row_count;
  update public.grant_requirements q
  set review_note = v_note
  where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = p_agency_id and q.origin = 'document_extract'
    and q.review_state in ('rejected', 'pending') and q.review_note is distinct from v_note
    and (p_quote is null or (q.kind = p_kind and q.rule = p_rule and q.requirement_text = p_quote))
    and (p_why is not null
         or not (v_prof.status = 'ready' and exists (select 1 from private.grant_profile_drafts(p_profile_id, p_agency_id) d
                                                     where d.kind = q.kind and d.rule = q.rule and d.quote = q.requirement_text)));
  if p_why is not null then
    for v_fact in
      update public.grant_facts f set state = 'expired'
      from public.grant_requirements q
      where q.opportunity_id = v_prof.opportunity_id and q.owner_agency_id = p_agency_id and q.origin = 'document_extract'
        and q.kind = p_kind and q.rule = p_rule and q.requirement_text = p_quote
        and f.requirement_id = q.id and f.state in ('unconfirmed', 'confirmed')
      returning f.*
    loop
      perform private.audit(p_agency_id, v_fact.client_id, 'grant_fact.expire', 'grant_fact', v_fact.id::text, null,
        jsonb_build_object('workspace_id', v_fact.workspace_id, 'requirement_id', v_fact.requirement_id, 'why', p_why), (select auth.uid()));
    end loop;
  end if;
  if v_reset > 0 then
    perform private.grant_review_notify(p_agency_id, private.grant_agency_admins(p_agency_id),
      'Some drafted rules need checking again: the funder research changed.',
      '/' || v_prof.opportunity_id || '/requirements', 'grant_review:drafted_rules_reset:' || p_profile_id);
  end if;
  return v_reset;
end;
$$;
revoke execute on function private.grant_drafted_rules_reset(bigint, bigint, text, jsonb, text, text) from public, anon, authenticated, service_role;

-- After p_agency_id added or removed a statement: the rule of each draft in p_before (private.grant_profile_drafts' rows before it, as a JSON
-- array) that is no longer drafted from the same statements in the same words is reset: with p_why when several statements were behind it, and
-- as before when one was (not while another statement still says the same, T28a-a I-A). No API role calls it.
create function private.grant_changed_drafts_reset(p_profile_id bigint, p_agency_id bigint, p_before jsonb, p_why text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_drafted_rules_reset(p_profile_id, p_agency_id, b ->> 'kind', b -> 'rule', b ->> 'quote',
            case when jsonb_array_length(b -> 'item_ids') > 1 then p_why end)
  from jsonb_array_elements(p_before) b
  where not exists (select 1 from private.grant_profile_drafts(p_profile_id, p_agency_id) d where to_jsonb(d) = b);
end;
$$;
revoke execute on function private.grant_changed_drafts_reset(bigint, bigint, jsonb, text) from public, anon, authenticated, service_role;

-- As 20261124100210 (its comment in 20261124100135 holds the rest), and (FR-7) the rules whose statements the new one changed are reset.
create or replace function public.grant_profile_item_add(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_quote text := private.grant_quote_clean(p ->> 'quote');
  v_section public.grant_knowledge_sections;
  v_item public.grant_knowledge_items;
  v_at int;
  v_start int;
  v_id bigint;
  v_before jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('part', 'text', 'quote', 'section_id', 'value'))
     or p ->> 'section_id' is null or char_length(p ->> 'quote') > 2000 or (p ? 'value' and jsonb_typeof(p -> 'value') not in ('object', 'null')) then
    raise exception 'A statement takes its part, its words, and the quote and section it comes from.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(p ->> 'text') is not null or private.grant_sensitive_kind(p ->> 'quote') is not null
     or exists (select 1 from private.json_strings(p -> 'value') s (value) where private.grant_sensitive_kind(s.value) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if coalesce(char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4, true) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;
  if not private.grant_claim_numbers_in(p ->> 'text', p ->> 'quote') then
    raise exception 'Every number and number word in the statement must be written in its quote.' using errcode = '22023';
  end if;

  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval
  select s.* into v_section
  from public.grant_knowledge_sections s
  join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
  join public.grant_knowledge_versions v on v.id = s.version_id
  where s.id = (p ->> 'section_id')::bigint
    and i.superseded_by is null and i.revoked_at is null and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application'
    and i.evidence_label <> 'reported' and (i.owner_agency_id is null or i.owner_agency_id = v_agency)
    and (i.opportunity_id = v_prof.opportunity_id
         or (i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(v_prof.funder_id))))
    and (v_prof.data_origin <> 'live' or (i.data_origin = 'live' and v.data_origin = 'live'));
  if not found then
    raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
  end if;
  select i.* into v_item from public.grant_knowledge_items i where i.id = v_section.item_id;
  -- carry 2: the licence lets us quote it, within its word limit (none recorded: no limit; a link-only document: 0). The case is in
  -- parentheses: an IF condition ends at its first THEN outside them.
  if not private.grant_knowledge_allows(v_item, 'quote')
     or cardinality(string_to_array(v_quote, ' '))
        > (case when v_item.licence_status = 'link_only' then coalesce(v_item.max_quote_words, 0) else v_item.max_quote_words end) then
    raise exception 'This document''s license does not let us quote these words.' using errcode = 'GR032';
  end if;
  if v_section.text is not null then
    -- the matcher's own position: the section text is normalized, so it is the text's own and the cleaned quote lines up with it
    v_at := private.grant_quote_at(v_section.text, p ->> 'quote');
    if v_at = 0 then
      raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
    end if;
  end if;
  -- Task 42a (Gate 3C I-6): a statement is shared research, so it names none of this agency's customers (a grant workspace's company, or its
  -- confirmed legal name) in its own words. A public record may: the name stands when the quote, found in the stored text, names it too.
  if private.grant_names_customer(p ->> 'text', p ->> 'quote', coalesce(v_at, 0) > 0,
       array(select c.name from public.grant_workspaces w join public.clients k on k.id = w.client_id
             join public.companies c on c.id = w.company_id where k.agency_id = v_agency
             union
             select f.value #>> '{}' from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
             join public.clients k on k.id = w.client_id
             where k.agency_id = v_agency and f.field_key = 'legal_name' and f.state = 'confirmed')) then
    raise exception 'Write only what the funder''s document says. This statement names one of your customers.' using errcode = 'GR053';
  end if;
  v_start := case when v_at > 0 then v_section.char_start + v_at - 1 else v_section.char_start end;

  v_before := (select jsonb_agg(to_jsonb(d)) from private.grant_profile_drafts(v_prof.id, v_agency) d);
  insert into public.grant_profile_items (profile_id, position, owner_agency_id, origin, part, claim_type, text, value, section_id, quote,
                                          char_start, char_end, page, support)
  values (v_prof.id,
          (select coalesce(max(i.position), -1) + 1 from public.grant_profile_items i
           where i.profile_id = v_prof.id and (i.owner_agency_id is null or i.owner_agency_id = v_agency)), v_agency, 'staff',
          p ->> 'part', 'official_requirement', btrim(p ->> 'text'), nullif(p -> 'value', 'null'::jsonb), v_section.id,
          case when v_at > 0 then substr(v_section.text, v_at, char_length(v_quote)) else btrim(p ->> 'quote') end,
          v_start, case when v_at > 0 then v_start + char_length(v_quote) else v_section.char_end end,
          case when v_at > 0 then greatest(1, (select count(*)::int from public.grant_knowledge_versions v, unnest(v.page_starts) x
                                               where v.id = v_section.version_id and x <= v_start))
               else v_section.page_from end,
          case when v_section.text is not null then 'code' else 'staff' end)
  returning id into v_id;
  update public.grant_profile_reviews r set approved_by = null, approved_at = null, changed_at = clock_timestamp()
  where r.owner_agency_id = v_agency and r.profile_id = v_prof.id;
  perform private.audit(v_agency, null, 'grant_profile_item.add', 'grant_profile_item', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', p ->> 'part', 'section_id', v_section.id,
                       'support', case when v_section.text is not null then 'code' else 'staff' end), (select auth.uid()));
  perform private.grant_changed_drafts_reset(v_prof.id, v_agency, v_before, 'Staff added "' || left(btrim(p ->> 'quote'), 300) || '".');
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_item_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_item_add(bigint, jsonb) to authenticated;

-- As 20261124100207 (its comment in 20261124100111 holds the rest), and (FR-7) every rule whose statements the removal changed is reset.
create or replace function public.grant_profile_item_remove(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_item public.grant_profile_items;
  v_prof public.grant_funder_profiles;
  v_before jsonb;
begin
  if coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A statement is removed with a note saying why.' using errcode = '22023';
  end if;
  select i.* into v_item from public.grant_profile_items i where i.id = p_item_id;
  if not found or (v_item.owner_agency_id is not null and v_item.owner_agency_id <> v_agency) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  v_prof := private.grant_profile_reach(v_item.profile_id, v_agency);
  perform private.grant_note_names_check(v_agency, p_note); -- FR-2 L-4: every owner, admin and staff member of the agency reads it
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval
  v_before := (select jsonb_agg(to_jsonb(d)) from private.grant_profile_drafts(v_prof.id, v_agency) d); -- before the statement is hidden

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, changed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash, array[v_item.id], jsonb_build_object(v_item.id::text, btrim(p_note)), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes, approved_by = null, approved_at = null, changed_at = excluded.changed_at;
  perform private.audit(v_agency, null, 'grant_profile_item.remove', 'grant_profile_item', v_item.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', v_item.part, 'origin', v_item.origin, 'note', btrim(p_note)), (select auth.uid()));
  perform private.grant_changed_drafts_reset(v_prof.id, v_agency, v_before, 'Staff removed "' || left(coalesce(v_item.quote, v_item.text), 300) || '": ' || btrim(p_note));
end;
$$;
revoke execute on function public.grant_profile_item_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_profile_item_remove(bigint, text) to authenticated;
