-- Grant intelligence Task 23b fix round 1 (spec §3.3, §8, §10; review 1 M-1, M-2; rulings T23-c, T23-e). 20261124000020 is applied, so each
-- function changed here is re-created with its full body and its grants.
--  * M-2 (§8: the UI only hides what the database refuses): a judgement is recorded, confirmed or rejected only while its application is open
--    (not submitted, awarded, declined or withdrawn) and its grant is not certainly closed (T23-c); otherwise 22023, "This application has
--    ended or its grant is closed, so its judgements no longer change." grant_judgement_add's GR006 for a closed grant becomes that 22023.
--    A fact with a key, and a judgement whose rule is gone (no application to read), are unaffected.
--  * M-1 (§3.3, §10: the Review page lists everything waiting for an owner or admin): public.grant_judgements_waiting(p_client_id,
--    p_workspace_id) lists the judgements waiting for one: unconfirmed, on a rule not rejected, on an open application of an active
--    workspace whose grant is not certainly closed, each with its application, rule, grant, note and author. It reads through the caller's
--    reach (staff: their workspaces only, R1), so the overview and the customers list count them as the Review page does.
--    public.grant_review_counts counts them as `judgements` (the Review menu's count).
--  * The notices about a judgement link to its finding on the application (#judge-<requirement id>).

-- ---------------------------------------------------------------- recording (M-2)

-- As 20261124000020; new: 22023 (not GR006) for a certainly closed grant, and 22023 for an application that is not open; the owners' notice
-- links to the finding. 42501 for an application the caller does not reach (or none) and for a requirement that is not an `other` rule of
-- its grant the agency reads (a rejected rule is none); 22023 for an archived workspace and a missing note; 23514 for an outcome other than
-- met or not_met and a note over 1,000 characters (the table's checks). Audited; the agency's owners and admins are told (not the caller).
create or replace function public.grant_judgement_add(p_application_id bigint, p_requirement_id bigint, p_outcome text, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_agency bigint;
  v_status text;
  v_title text;
  v_note text := nullif(btrim(p_note), '');
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  select w.status, c.agency_id into v_status, v_agency
  from public.grant_workspaces w join public.clients c on c.id = w.client_id where w.id = v_app.workspace_id;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.grant_requirements q
                 where q.id = p_requirement_id and q.opportunity_id = v_app.opportunity_id and q.kind = 'other' and q.review_state <> 'rejected'
                   and (q.owner_agency_id is null or q.owner_agency_id = v_agency)) then
    raise exception 'requirement not found' using errcode = '42501';
  end if;
  if v_note is null then
    raise exception 'Say what the judgement rests on.' using errcode = '22023';
  end if;
  if not private.grant_stage_open(v_app.stage) or private.grant_application_closed(v_app.id) then
    raise exception 'This application has ended or its grant is closed, so its judgements no longer change.' using errcode = '22023'; -- M-2, T23-c
  end if;

  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, requirement_id, created_by)
  values (v_app.client_id, v_app.workspace_id, null, v_note, jsonb_build_object('outcome', p_outcome), 'staff_entry', p_requirement_id, v_me)
  returning id into v_id;
  perform private.audit(v_agency, v_app.client_id, 'grant_fact.judge', 'grant_fact', v_id::text, null,
    jsonb_build_object('workspace_id', v_app.workspace_id, 'application_id', v_app.id, 'requirement_id', p_requirement_id, 'state', 'unconfirmed'), v_me);

  begin
    select left(btrim(o.title), 150) into v_title from public.grant_opportunities o where o.id = v_app.opportunity_id;
    perform private.grant_notify(v_app.client_id, array(select u from unnest(private.grant_admins(v_app.client_id)) u where u is distinct from v_me),
      'A staff judgement on ' || v_title || ' waits for an owner or admin to confirm it.',
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '#judge-' || p_requirement_id, 'grant_judgement:' || v_id);
  exception when others then
    raise warning 'grant_judgement_add: judgement % not reported: %', v_id, sqlstate;
  end;
  return v_id;
end;
$$;
revoke execute on function public.grant_judgement_add(bigint, bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_judgement_add(bigint, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- confirming and rejecting (M-2)

-- As 20261124000020; new: a judgement whose application is not open, or whose grant is certainly closed, is not confirmed (22023). Every
-- other line is unchanged.
create or replace function public.grant_fact_confirm(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_workspace bigint;
  v_state text;
  v_status text;
  v_judgement boolean;
  v_requirement bigint;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.workspace_id, f.state, w.status, f.field_key is null and f.value is not null, f.requirement_id
    into v_client, v_workspace, v_state, v_status, v_judgement, v_requirement
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_judgement and not private.is_agency_admin((select c.agency_id from public.clients c where c.id = v_client)) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004'; -- T23-e
  end if;
  if v_judgement and exists (
       select 1 from public.grant_requirements q
       join public.grant_applications a on a.workspace_id = v_workspace and a.opportunity_id = q.opportunity_id
       where q.id = v_requirement and (not private.grant_stage_open(a.stage) or private.grant_application_closed(a.id))) then
    raise exception 'This application has ended or its grant is closed, so its judgements no longer change.' using errcode = '22023'; -- M-2
  end if;
  if v_note is null then
    raise exception 'Say what the fact was checked against to confirm it.' using errcode = '22023';
  end if;
  if v_state <> 'unconfirmed' then
    raise exception 'Only an unconfirmed fact can be confirmed.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_facts n where n.workspace_id = v_workspace and n.supersedes_id = p_fact_id) then
    raise exception 'This fact was replaced by a newer version.' using errcode = '22023';
  end if;

  update public.grant_facts f
  set state = 'confirmed', confirmed_by = (select auth.uid()), confirmed_at = now(), confirm_note = v_note, checked_on = current_date
  where f.id = p_fact_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_fact.confirm', 'grant_fact',
    p_fact_id::text, '{"state": "unconfirmed"}', '{"state": "confirmed"}', (select auth.uid()));
end;
$$;

-- As 20261124000020; new: a judgement whose application is not open, or whose grant is certainly closed, is not rejected (22023); its
-- author's notice links to the finding. Every other line is unchanged.
create or replace function public.grant_fact_reject(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_workspace bigint;
  v_state text;
  v_status text;
  v_judgement boolean;
  v_author uuid;
  v_requirement bigint;
  v_app record;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.workspace_id, f.state, w.status, f.field_key is null and f.value is not null, f.created_by, f.requirement_id
    into v_client, v_workspace, v_state, v_status, v_judgement, v_author, v_requirement
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_judgement and not private.is_agency_admin((select c.agency_id from public.clients c where c.id = v_client)) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004'; -- T23-e
  end if;
  if v_judgement and exists (
       select 1 from public.grant_requirements q
       join public.grant_applications a on a.workspace_id = v_workspace and a.opportunity_id = q.opportunity_id
       where q.id = v_requirement and (not private.grant_stage_open(a.stage) or private.grant_application_closed(a.id))) then
    raise exception 'This application has ended or its grant is closed, so its judgements no longer change.' using errcode = '22023'; -- M-2
  end if;
  if v_state not in ('unconfirmed', 'confirmed') then
    raise exception 'Only an unconfirmed or confirmed fact can be rejected.' using errcode = '22023';
  end if;
  if v_state = 'confirmed' and v_note is null then
    raise exception 'Say why a confirmed fact is wrong to reject it.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_facts n where n.workspace_id = v_workspace and n.supersedes_id = p_fact_id) then
    raise exception 'This fact was replaced by a newer version.' using errcode = '22023';
  end if;

  update public.grant_facts f
  set state = 'rejected', rejected_by = (select auth.uid()), rejected_at = now(), reject_note = v_note
  where f.id = p_fact_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_fact.reject', 'grant_fact',
    p_fact_id::text, jsonb_build_object('state', v_state), '{"state": "rejected"}', (select auth.uid()));

  if v_judgement and v_requirement is not null then
    begin
      select a.id, left(btrim(o.title), 150) as title into v_app
      from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
      join public.grant_applications a on a.workspace_id = v_workspace and a.opportunity_id = q.opportunity_id
      where q.id = v_requirement;
      if found and v_author is distinct from (select auth.uid()) then
        perform private.grant_notify(v_client, array[v_author], 'A judgement you recorded on ' || v_app.title || ' was rejected. Its application shows why.',
          '/clients/' || v_client || '/grants/applications/' || v_app.id || '#judge-' || v_requirement, 'grant_judgement_rejected:' || p_fact_id);
      end if;
    exception when others then
      raise warning 'grant_fact_reject: judgement % not reported: %', p_fact_id, sqlstate;
    end;
  end if;
end;
$$;

revoke execute on function public.grant_fact_confirm(bigint, text), public.grant_fact_reject(bigint, text) from public, anon, service_role;
grant execute on function public.grant_fact_confirm(bigint, text), public.grant_fact_reject(bigint, text) to authenticated;

-- ---------------------------------------------------------------- what waits for an owner or admin (M-1)

-- The judgements of p_client_id's workspaces (or of p_workspace_id only) waiting for an owner or admin, oldest first: unconfirmed, on a rule
-- not rejected, on an open application of an active workspace whose grant is not certainly closed (the ones grant_fact_confirm takes).
-- Through the caller's reach: owners and admins every workspace of the client, staff their own (R1). 42501 for a client the caller does
-- not reach (or none).
create function public.grant_judgements_waiting(p_client_id bigint, p_workspace_id bigint default null)
returns table (fact_id bigint, workspace_id bigint, application_id bigint, requirement_id bigint, requirement_text text, title text, claim text,
               created_by uuid, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  return query
  select f.id, f.workspace_id, a.id, q.id, q.requirement_text, o.title, f.claim, f.created_by, f.created_at
  from public.grant_facts f
  join public.grant_workspaces w on w.id = f.workspace_id
  join public.grant_requirements q on q.id = f.requirement_id
  join public.grant_opportunities o on o.id = q.opportunity_id
  join public.grant_applications a on a.workspace_id = f.workspace_id and a.opportunity_id = q.opportunity_id
  where f.client_id = p_client_id and (p_workspace_id is null or f.workspace_id = p_workspace_id)
    and f.workspace_id in (select private.grant_workspace_ids())
    and f.state = 'unconfirmed' and f.field_key is null and f.value is not null
    and w.status = 'active' and q.review_state <> 'rejected'
    and private.grant_stage_open(a.stage) and not private.grant_application_closed(a.id)
  order by f.created_at, f.id;
end;
$$;
revoke execute on function public.grant_judgements_waiting(bigint, bigint) from public, anon, service_role;
grant execute on function public.grant_judgements_waiting(bigint, bigint) to authenticated;

-- As 20261124000018_grants_review_fix.sql; new: `judgements`, the judgements waiting for an owner or admin (grant_judgements_waiting). Every
-- other line is unchanged.
create or replace function public.grant_review_counts(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids());
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return jsonb_build_object(
    'grants', (select count(*) from public.grant_opportunities o where o.owner_agency_id = v_agency and o.review_state = 'pending'),
    'rules', (select count(*) from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
              where q.owner_agency_id = v_agency and q.origin = 'staff' and o.review_state is distinct from 'rejected'
                and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))),
    'reviews', (select count(*) from public.grant_requirement_reviews r
                join public.grant_opportunities o on o.id = r.opportunity_id and o.content_hash = r.content_hash
                where r.owner_agency_id = v_agency and r.approved_at is null and o.review_state is distinct from 'rejected'),
    'rechecks', (select count(*) from public.grant_opportunities o
                 where o.owner_agency_id = v_agency and o.review_state = 'approved' and o.recheck_due <= now()),
    'disposals', (select count(*) from public.grant_retention_documents(p_client_id) d where d.due),
    'judgements', (select count(*) from public.grant_judgements_waiting(p_client_id, null)));
end;
$$;

revoke execute on function public.grant_review_counts(bigint) from public, anon, service_role;
grant execute on function public.grant_review_counts(bigint) to authenticated;
