-- Grant intelligence Phase 3 Task 44 fix round 2 (ruling T44-d). 20261124100145 and 004410 are unchanged; each function re-created here carries its
-- whole newest body with only the change named, its security setting, an empty search path, its revokes and its grants.
--  * private.grant_review_notices (from 004360): a staff grant's rejection ends with the one step its page shows, "then check its official page
--    again", for a grant entered by hand and rejected before anyone checked it too; "add it again with the correction" is gone (it made a second
--    record of the same grant). What is missing is named as before; every other notice keeps its words.
--  * public.grant_program_candidate_add (from 004410): a lead always names its client (p.client_id); a call without one is refused with the
--    function's bad-input words (22023), so no path files a lead under the caller's lowest-numbered agency (private.grant_caller_agency).

-- ---------------------------------------------------------------- one step on rejection

-- As 20261124100145; new (Task 44 fix round 2, T44-d): the step after a rejection is the same for every staff grant. Its comments in 4350 and 4360
-- hold the rest (who is told: 2210).
create or replace function private.grant_review_notices() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_title text;
  v_missing text[];
  v_words text[];
  v_n int;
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
      -- fix round 1 (M-2): with no check of the official page at all, the check is what is missing, with what it holds (the address was entered on
      -- the form)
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
                -- Task 44 fix round 2 (T44-d): one step for every staff grant, the one its page shows (adding it again made a second record of it)
                || ' Open it to read the reviewer''s note, then check its official page again.';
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

-- ---------------------------------------------------------------- a lead always names its client

-- As 20261124100147; new (Task 44 fix round 2, T44-d): no client, no lead. Its comments in 4300 and 4410 hold the rest.
create or replace function public.grant_program_candidate_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A program lead takes its name, where it was found and how, and an optional note.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(p) x
             where x.key not in ('client_id', 'title', 'funder_name', 'jurisdiction', 'coverage', 'lead_url', 'lead_source', 'official_url', 'note', 'assigned_to')
                or (x.key = 'client_id' and jsonb_typeof(x.value) not in ('number', 'null'))
                or (x.key <> 'client_id' and jsonb_typeof(x.value) not in ('string', 'null'))) then
    raise exception 'A program lead takes its name, where it was found and how, and an optional note.' using errcode = '22023';
  end if;
  -- fix round 1 (M-7): the client the screen is on decides the agency, so a member of two agencies files the lead where they work on it; fix
  -- round 2 (T44-d): a lead always names its client, so no path files it under the caller's lowest-numbered agency
  if p ->> 'client_id' is null then
    raise exception 'A program lead takes its name, where it was found and how, and an optional note.' using errcode = '22023';
  end if;
  select c.agency_id into v_agency from public.clients c
  where c.id = (p ->> 'client_id')::bigint and c.id in (select private.accessible_client_ids())
    and c.agency_id in (select private.agency_ids_with_role(array['owner', 'admin', 'staff']));
  if v_agency is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.grant_program_assignee_check(v_agency, p ->> 'assigned_to');
  perform private.grant_program_words_check(v_agency, '{}', array[p ->> 'note']);

  insert into public.grant_program_candidates (owner_agency_id, title, funder_name, jurisdiction, coverage, lead_url, lead_source, official_url, note,
                                               created_by, assigned_to)
  values (v_agency, btrim(p ->> 'title'), nullif(btrim(p ->> 'funder_name'), ''), nullif(upper(btrim(p ->> 'jurisdiction')), ''), p ->> 'coverage',
          btrim(p ->> 'lead_url'), p ->> 'lead_source', nullif(btrim(p ->> 'official_url'), ''), nullif(btrim(p ->> 'note'), ''), v_me,
          (p ->> 'assigned_to')::uuid)
  returning id into v_id;
  perform private.audit(v_agency, null, 'grant_program.candidate_add', 'grant_program_candidate', v_id::text, null,
    jsonb_build_object('title', btrim(p ->> 'title'), 'lead_url', btrim(p ->> 'lead_url'), 'lead_source', p ->> 'lead_source'), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_program_candidate_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_program_candidate_add(jsonb) to authenticated;
