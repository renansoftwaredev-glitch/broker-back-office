-- Grant intelligence Phase 3 Task 43b fix round 1 (task-43b-review.md; ruling T43b-e). 20261124000144 is unchanged; each function re-created here
-- carries its full newest body with only the change named, its security setting, an empty search path, its revokes and its grants.
--  * I-1: private.grant_program_evidence (from 004350) treats a check whose re-check is already due as missing (`stale`), so
--    public.grant_opportunity_review refuses it instead of approving a grant that still shows Unverified.
--  * I-2: public.grant_opportunity_review (from 004350) refuses an Upcoming grant without its evidence with GR056, "A program can be marked upcoming
--    only with its official page, the sentence that gives its dates, and the date you saw it." (GR056 was free; CODE_MESSAGES has its words).
--  * M-2: private.grant_review_notices (from 004350): the rejection names only what is truly missing, calls a grant entered by hand a grant and keeps
--    its Phase 2 step.
--  * M-5: private.grant_staff_recheck_notices (from 20261124000143): the daily re-check notice of an Open or Upcoming grant entered by hand says a
--    new check of its official page comes first.

-- ---------------------------------------------------------------- I-1: old evidence is no evidence

-- As 20261124000144; new (fix round 1, I-1): `stale` when the official pages' date seen gives a re-check already due
-- (private.grant_program_recheck_due), so approval refuses old evidence instead of approving a grant that still shows Unverified. Its comment in
-- 4350 holds the rest. No API role calls it.
create or replace function private.grant_program_evidence(p_opportunity_id bigint, out missing text[], out seen_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_opp public.grant_opportunities;
  v_ver public.grant_program_verifications;
  v_flagged timestamptz;
  v_pages jsonb;
  v_newer boolean;
begin
  missing := '{}';
  select * into v_opp from public.grant_opportunities o where o.id = p_opportunity_id;
  if not found or v_opp.source_key <> 'staff' or v_opp.source_status not in ('open', 'upcoming') then
    return;
  end if;
  select * into v_ver from public.grant_program_verifications v where v.opportunity_id = p_opportunity_id order by v.verified_at desc, v.id desc limit 1;
  v_flagged := (select d.flagged_at from public.grant_program_details d where d.opportunity_id = p_opportunity_id);
  v_pages := case when v_ver.status_set = v_opp.source_status then
               (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(v_ver.evidence) e
                where private.grant_page_host(btrim(e ->> 'url')) = private.grant_page_host(v_opp.official_url))
             else '[]' end;
  if jsonb_array_length(v_pages) = 0 then
    missing := array_append(missing, 'page');
  end if;
  if not exists (select 1 from jsonb_array_elements(v_pages) e where nullif(btrim(e ->> 'quote'), '') is not null) then
    missing := array_append(missing, 'sentence');
  end if;
  seen_at := (select min((e ->> 'seen_at')::timestamptz) from jsonb_array_elements(v_pages) e
              where nullif(btrim(e ->> 'quote'), '') is not null and e ->> 'seen_at' is not null);
  -- the date belongs to the page with the sentence; a page with a date and no sentence lacks the sentence only
  if seen_at is null and ('sentence' <> all (missing) or not exists (select 1 from jsonb_array_elements(v_pages) e where e ->> 'seen_at' is not null)) then
    missing := array_append(missing, 'seen');
  end if;
  v_newer := v_flagged is not null and (v_ver.id is null or v_ver.verified_at <= v_flagged);
  -- fix round 1 (I-1): a check whose re-check window has passed shows the grant Unverified, so it is no evidence (spec §12.3: only a fresh check
  -- moves a program up); a flagged page already asks for a newer check
  if seen_at is not null and not v_newer
     and private.grant_program_recheck_due(v_opp.source_status, seen_at, v_opp.close_date, v_opp.open_date) <= now() then
    missing := array_append(missing, 'stale');
  end if;
  if v_opp.source_status = 'open' and (v_ver.status_set is distinct from 'open' or v_ver.for_profit_quote is null) then
    missing := array_append(missing, 'who');
  end if;
  if v_newer then
    missing := array_append(missing, 'newer');
  end if;
end;
$$;
revoke execute on function private.grant_program_evidence(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I-2: Upcoming has its own words

-- As 20261124000144; new (fix round 1, I-2): an Upcoming staff grant without its evidence is refused with GR056, in words about its dates; Open keeps
-- GR039. The evidence now also refuses a check past its re-check (private.grant_program_evidence, I-1). Its comment in 4350 holds the rest.
create or replace function public.grant_opportunity_review(p_id bigint, p_state text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_opp public.grant_opportunities;
  v_missing text[] := '{}';
  v_seen timestamptz;
  v_me uuid := (select auth.uid());
begin
  select o.owner_agency_id into v_agency from public.grant_opportunities o where o.id = p_id;
  if v_agency is null or not private.is_agency_member(v_agency) then
    raise exception 'grant not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_state is null or p_state not in ('approved', 'rejected') then
    raise exception 'A review approves or rejects.' using errcode = '22023';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'A review needs its note.' using errcode = '22023';
  end if;

  -- for update: grant_program_verify and grant_program_flag lock the grant first too, so no check or flag lands between the test and the write
  select * into v_opp from public.grant_opportunities o where o.id = p_id for update;
  if p_state = 'approved' then
    select e.missing, e.seen_at into v_missing, v_seen from private.grant_program_evidence(p_id) e;
    if cardinality(v_missing) > 0 then
      -- fix round 1 (I-2): Upcoming has words of its own (GR039's are about Open)
      if v_opp.source_status = 'upcoming' then
        raise exception 'A program can be marked upcoming only with its official page, the sentence that gives its dates, and the date you saw it.'
          using errcode = 'GR056';
      end if;
      raise exception 'A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.'
        using errcode = 'GR039';
    end if;
  end if;
  update public.grant_opportunities o
  set review_state = p_state, reviewed_by = v_me, reviewed_at = now(), review_note = btrim(p_note),
      recheck_due = case when p_state <> 'approved' then null
                         when v_seen is not null then private.grant_program_recheck_due(o.source_status, v_seen, o.close_date, o.open_date)
                         else now() + interval '30 days' end,
      last_verified_at = case when p_state = 'approved' and o.data_origin = 'live' then now() end
  where o.id = p_id;
  if p_state = 'approved' then
    -- flagged_at is cleared only by an approval with newer evidence (spec §4.6); a try that could not verify it is no evidence
    update public.grant_program_details d set flagged_at = null, flags = '{}'
    where d.opportunity_id = p_id and d.flagged_at is not null
      and exists (select 1 from public.grant_program_verifications v
                  where v.opportunity_id = p_id and v.verified_at > d.flagged_at and v.status_set <> 'unverifiable');
  end if;
  perform private.audit(v_agency, null, 'grant_opportunity.review', 'grant_opportunity', p_id::text,
    jsonb_build_object('review_state', v_opp.review_state), jsonb_build_object('review_state', p_state, 'note', btrim(p_note)), v_me);
end;
$$;
revoke execute on function public.grant_opportunity_review(bigint, text, text) from public, anon;
grant execute on function public.grant_opportunity_review(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- M-2: the rejection's words

-- As 20261124000144; new (fix round 1, M-2): the rejection names only what is truly missing (with no check at all, the check of the official
-- page and what it holds), calls a grant entered by hand a grant, and keeps its Phase 2 step "add it again with the correction"; a program's
-- step is to check its official page again; and (I-1) a check past its re-check asks for a new one. Otherwise as 4350 (who is told: 2210).
create or replace function private.grant_review_notices() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_title text;
  v_missing text[];
  v_words text[];
  v_n int;
  v_program boolean;
  v_none boolean;
  v_list text;
  v_rest text;
  v_cap int;
begin
  if tg_table_name = 'grant_opportunities' then
    v_title := left(btrim(new.title), 150);
    if tg_op = 'INSERT' then
      perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
        'A grant is waiting for review: ' || v_title || '.', '/review', 'grant_review:grant:' || new.id);
    else
      v_missing := (private.grant_program_evidence(new.id)).missing;
      -- fix round 1 (M-2): a program (it has program details) or a grant entered by hand, each with its own next step (a grant's is the Phase 2
      -- step); with no check of the official page at all, the check is what is missing, with what it holds (the address was entered on the form)
      v_program := exists (select 1 from public.grant_program_details d where d.opportunity_id = new.id);
      v_none := 'page' = any (v_missing);
      v_words := array(select case m
                                when 'sentence' then case new.source_status when 'open' then 'the sentence saying it is open' else 'the sentence giving its dates' end
                                when 'seen' then 'the date you saw the page'
                                when 'stale' then 'a new check, as the last one is out of date'
                                when 'who' then 'the sentence on who may apply'
                                when 'newer' then 'a new check, as its official page changed after the last one' end
                       from unnest(v_missing) with ordinality x (m, n) where m <> 'page' and not (v_none and m = 'newer') order by n);
      v_n := cardinality(v_words);
      v_list := case when v_none then 'a check of its official page: ' else '' end
                || case when v_n = 1 then v_words[1] else array_to_string(v_words[1:v_n - 1], ', ') || ' and ' || v_words[v_n] end;
      v_rest := ' was rejected in review.' || case when v_n > 0 then ' To show as ' || initcap(new.source_status) || ' it needs ' || v_list || '.' else '' end
                || ' Open it to read the reviewer''s note, then ' || case when v_program then 'check its official page again' else 'add it again with the correction' end || '.';
      -- a notice holds 300 characters: the words are kept whole, and a title too long to fit beside them is cut with an ellipsis
      v_cap := least(150, 300 - char_length(v_rest));
      perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
        case when char_length(btrim(new.title)) <= v_cap then btrim(new.title) else left(btrim(new.title), v_cap - 1) || '…' end || v_rest,
        '/' || new.id, 'grant_review:grant_rejected:' || new.id);
    end if;
  elsif tg_table_name = 'grant_requirements' then
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
      'A rule you wrote for ' || v_title || ' was rejected. Its requirement review shows why.', '/' || new.opportunity_id || '/requirements',
      'grant_review:rule_rejected:' || new.id);
  else
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
      'A requirement review is waiting for approval: ' || v_title || '.', '/review', 'grant_review:review:' || new.id);
  end if;
  return null;
exception when others then
  raise warning 'grant_review_notices: % % not reported: %', tg_table_name, new.id, sqlstate;
  return null;
end;
$$;
revoke execute on function private.grant_review_notices() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M-5: the daily re-check of a grant entered by hand

-- As 20261124000143; new (fix round 1, M-5): an Open or Upcoming grant entered by hand is told that a new check of its official page comes first,
-- as approving it again now needs one (Task 43b); a Closed one keeps the Phase 2 words. Otherwise as 4310 (programs are left to
-- private.grant_programs_daily; those already told are left out before the 500 limit).
create or replace function private.grant_staff_recheck_notices() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select o.id, o.owner_agency_id, o.created_by, o.title, o.source_status, 'grant_review:recheck:' || o.id || ':' || (o.recheck_due at time zone 'UTC')::date as key
    from public.grant_opportunities o
    where o.source_key = 'staff' and o.review_state = 'approved' and o.recheck_due <= now() and o.created_by is not null
      -- Task 43a fix round 1 (M-5): a program's reminder is private.grant_programs_daily's, its author's included
      and not exists (select 1 from public.grant_program_details d where d.opportunity_id = o.id)
      and not exists (select 1 from public.notifications n
                      where n.user_id = o.created_by
                        and n.engine_key = 'grant_review:recheck:' || o.id || ':' || (o.recheck_due at time zone 'UTC')::date || ':' || o.created_by)
    order by o.recheck_due, o.id
    limit 500
  loop
    perform private.grant_review_notify(v.owner_agency_id, array[v.created_by],
      left(btrim(v.title), 150) || case when v.source_status in ('open', 'upcoming')
        -- fix round 1 (M-5): Open or Upcoming is approved again only with a new check of its official page (Task 43b)
        then ' is due for its re-check. Staff check its official page again and record what it says; an owner or admin then approves it on Review.'
        else ' is due for its 30-day re-check. Check its official page; an owner or admin approves it again on Review.' end,
      '/' || v.id, v.key);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_staff_recheck_notices() from public, anon, authenticated, service_role;
