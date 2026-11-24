-- Grant intelligence Phase 3 FR-7 (ruling FR-bg; task-fr7-brief.md §1). Phase 4's WL2 on EPA-OLEM-OBLR-26-02 drafted each entry of the
-- notice's who-may-apply list as its own hard rule (10 of them), and the definition of a local government as a rule too. The engine requires
-- every approved hard rule on its own (eligibility/decide.ts), so approving one entry refused every other type of applicant. 20261124000211 is
-- unchanged; each function re-created here carries its full body from its newest migration with only the changes named, its security setting,
-- empty search_path, revokes and grants.
--  * private.grant_is_definition (new): a statement that says what a term means ("Local government means ...") drafts no rule.
--  * private.grant_profile_drafts (as 20261124000107, dropped and created again: it returns item_ids too): the applicant types of one list
--    draft ONE applicant_type rule over every code they name, which the engine already reads as any of them (comparators.ts byCodes); a list
--    with an entry no code names adds 25 ("Others: see the eligibility text"), so a type the codes miss is checked by hand, never refused. The
--    rule quotes the funder's words from the list's first entry to its last. The applicant types of one quoted sentence draft one rule too.
--  * public.grant_profile_item_remove (as 20261124000207): the rule a removed statement drafted is found by the statements behind it
--    (item_ids), so removing any entry of a list resets the list's rule, as removing a statement resets its own rule (ruling T28a-a I-A).

-- ---------------------------------------------------------------- a definition

-- Whether p_quote opens by saying what a term means: an optional "For purposes of ...," and "The term", then up to eight words with no
-- comma or full stop and none of the words a rule's own sentence uses (must, may, which ...), then "means", "shall mean", "is defined as" or
-- "has the meaning". "Located in an area that means ..." or "as defined in section 45D" is not one. No API role calls it.
create function private.grant_is_definition(p_quote text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_quote ~* ('^\s*(for (the )?purposes? of [^,]{1,150},\s*)?(the terms?\s+)?'
    || '((?!(must|shall|may|will|would|should|can|cannot|could|not|only|what|which|that|who|whose)\M)[^\s.;:,]+\s+){1,8}'
    || '(means|shall mean|is defined as|are defined as|has the meaning|have the meaning)\M'), false);
$$;
revoke execute on function private.grant_is_definition(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the drafts, one rule per list

drop function private.grant_profile_drafts(bigint, bigint);

-- The rules p_agency_id's approval of p_profile_id drafts: each eligibility statement the agency kept (its own included; a removed one, and
-- any whose builds_on chain reaches one, left out), an official requirement with its quote, but a definition. A kind spec §8.3 does not map,
-- or a value that does not fit its kind (private.grant_rule_fits), is `other` with no parameters. As 20261124000106's insert. FR-7:
--  * A list entry is an applicant_type statement, or an `other` one that sets no condition of its own (no must, shall, required, needs,
--    ineligible, only, unless, cannot or not); a bulleted one is one whose quote follows a bullet, a dash or "(a)", "1.", "iv)" in its section.
--  * The statements of a section in document order make runs of entries; any other statement, or a colon between two entries (a new
--    lead-in), ends a run. A run's list is from its first bulleted entry to its last, all between included (a note inside a bullet), when it
--    has two bulleted entries and an applicant type. Those draft one applicant_type rule over every code they name, plus 25 when one is
--    `other`, quoting the section's text from the first entry to the last (cut to 5,000 characters).
--  * Outside a list, applicant_type statements of one quote (one sentence naming several types) draft one rule over their codes.
--  * item_id is the first statement in document order; item_ids lists every statement behind the rule. No API role calls it.
create function private.grant_profile_drafts(p_profile_id bigint, p_agency_id bigint)
returns table (item_id bigint, kind text, rule jsonb, quote text, citation_url text, citation_section text, item_ids bigint[])
language sql stable set search_path = ''
as $$
  with e as (
    select i.id, i.section_id, i.char_start, i.char_end, i.quote, case when d.fits then i.value ->> 'kind' else 'other' end as kind,
           case when d.fits then i.value -> 'rule' else '{}'::jsonb end as rule, coalesce(k.source_url, o.official_url) as url,
           left(concat_ws(', ', coalesce(nullif(btrim(s.heading), ''), k.title), 'page ' || i.page), 300) as cite, s.text as s_text, s.char_start as s_start
    from public.grant_funder_profiles f
    join public.grant_opportunities o on o.id = f.opportunity_id
    cross join lateral public.grant_profile_visible_items(f.id, p_agency_id) i
    join public.grant_knowledge_sections s on s.id = i.section_id
    join public.grant_knowledge_items k on k.id = s.item_id
    cross join lateral (select private.grant_rule_fits(i.value ->> 'kind', i.value -> 'rule') as fits) d
    where f.id = p_profile_id and i.part = 'eligibility' and i.claim_type = 'official_requirement' and not private.grant_is_definition(i.quote)
  ), m as (
    select e.*,
      e.char_start is not null and e.s_text is not null
        and (e.kind = 'applicant_type' or (e.kind = 'other' and e.quote !~* '\m(must|shall|requires?|required|needs?|ineligible|only|unless|cannot|not)\M'))
        as entry,
      coalesce(right(left(e.s_text, e.char_start - e.s_start), 40)
        ~ '(^|\s)([•●○◦▪▫■□‣⁃∙·➢►▶✓✔❖*–—-]||\(?([0-9]{1,2}|[a-zA-Z]|[ivxIVX]{1,4})[.)])\s*$', false) as bulleted
    from e
  ), p as (
    select m.*, lag(m.entry) over w as prev_entry, lag(m.char_end) over w as prev_end
    from m window w as (partition by m.section_id order by m.char_start, m.id)
  ), r as (
    select p.*, sum(case when not p.entry or not coalesce(p.prev_entry, false)
                           or substr(p.s_text, p.prev_end - p.s_start + 1, greatest(p.char_start - p.prev_end, 0)) like '%:%' then 1 else 0 end)
                over (partition by p.section_id order by p.char_start, p.id) as run
    from p
  ), l as (
    select r.*, count(*) filter (where r.bulleted and r.entry) over w as bullets,
           min(r.char_start) filter (where r.bulleted and r.entry) over w as b0, max(r.char_start) filter (where r.bulleted and r.entry) over w as b1
    from r window w as (partition by r.section_id, r.run)
  ), t as (
    select l.*, l.entry and l.bullets >= 2 and l.char_start between l.b0 and l.b1 as listed from l
  ), g as (
    select t.*, case
        when t.listed and bool_or(t.kind = 'applicant_type') filter (where t.listed) over (partition by t.section_id, t.run) then 'l' || t.section_id || ':' || t.run
        when t.kind = 'applicant_type' and t.char_start is not null then 'q' || t.section_id || ':' || t.char_start || ':' || t.char_end
        else 'i' || t.id end as key
    from t
  ), a as (
    select array_agg(g.id order by g.char_start, g.id) as ids, count(*) as n, bool_or(g.key like 'l%') as list,
           (array_agg(g.kind order by g.char_start, g.id))[1] as kind, (array_agg(g.rule order by g.char_start, g.id))[1] as rule,
           (array_agg(g.quote order by g.char_start, g.id))[1] as quote, (array_agg(g.url order by g.char_start, g.id))[1] as url,
           (array_agg(g.cite order by g.char_start, g.id))[1] as cite, (array_agg(g.s_text))[1] as s_text, min(g.s_start) as s_start,
           min(g.char_start) as c0, max(g.char_end) as c1, array_agg(g.quote order by g.char_start, g.id) as quotes,
           array_agg(g.rule) filter (where g.kind = 'applicant_type') as codes_of, bool_or(g.kind = 'other') as others
    from g group by g.key
  ), x as (
    select a.*, case when a.list then coalesce(nullif(btrim(substr(a.s_text, a.c0 - a.s_start + 1, a.c1 - a.c0)), ''), array_to_string(a.quotes, ' '))
                     else a.quote end as words
    from a
  )
  select x.ids[1],
         case when x.n = 1 then x.kind else 'applicant_type' end,
         case when x.n = 1 then x.rule
              else jsonb_build_object('codes', (select jsonb_agg(u.c order by u.c) from (
                     select jsonb_array_elements_text(c.r -> 'codes') from unnest(x.codes_of) c (r)
                     union select '25' where x.others) u (c))) end,
         -- shortcut: a list longer than grant_requirements' 5,000 characters is cut with an ellipsis; quote each entry if one ever passes it
         case when x.n = 1 or char_length(x.words) <= 5000 then x.words else left(x.words, 4999) || '…' end,
         x.url, x.cite, (select array_agg(i order by i) from unnest(x.ids) i)
  from x;
$$;
revoke execute on function private.grant_profile_drafts(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- removing a statement resets the rule it is behind

-- As 20261124000207, and (FR-7) the rule the statement drafted is the one whose item_ids hold it, reset with that rule's own quote (a list's
-- rule quotes the whole list). Its comment in 20261124000111 holds the rest.
create or replace function public.grant_profile_item_remove(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_item public.grant_profile_items;
  v_prof public.grant_funder_profiles;
  v_kind text;
  v_rule jsonb;
  v_quote text;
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
  -- the rule the statement is behind, read before it is hidden (none for a statement that drafts no rule, or one removed already)
  select d.kind, d.rule, d.quote into v_kind, v_rule, v_quote from private.grant_profile_drafts(v_prof.id, v_agency) d where v_item.id = any(d.item_ids);

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, changed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash, array[v_item.id], jsonb_build_object(v_item.id::text, btrim(p_note)), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes, approved_by = null, approved_at = null, changed_at = excluded.changed_at;
  perform private.audit(v_agency, null, 'grant_profile_item.remove', 'grant_profile_item', v_item.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', v_item.part, 'origin', v_item.origin, 'note', btrim(p_note)), (select auth.uid()));
  if v_kind is not null then
    perform private.grant_drafted_rules_reset(v_prof.id, v_agency, v_kind, v_rule, v_quote);
  end if;
end;
$$;
revoke execute on function public.grant_profile_item_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_profile_item_remove(bigint, text) to authenticated;
