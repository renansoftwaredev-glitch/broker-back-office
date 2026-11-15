-- Grant intelligence Task 23b (spec §7.1, §8, §9.6; R2; rulings T22-b, T23-c, T23-e): the staff judgement of an `other` rule, a
-- requirement that fits no standard kind ("the project must be in a rural area"). Spec §7.1: staff judge it by hand, cite the fact, and the
-- judgement is stored as a confirmed fact.
--  * A judgement is a grant fact (ruling T23-e): source staff_entry, field_key null, value {"outcome": "met" | "not_met"}, the staff
--    member's note as its claim, linked to its requirement by the new grant_facts.requirement_id (on delete set null: a rule rebuilt under
--    a new id needs a new judgement, and the old one stays as history). It is the one kind of fact with no key and a value: the value check
--    allows that shape for a staff entry with no document only, and a before-insert trigger (private.grant_judgement_guard) lets a row
--    with that value in only with its requirement, so no other writer (grant_fact_add, grant_fact_edit, the extraction) can make one. A
--    judgement is never edited (22023): staff record a new one.
--  * public.grant_judgement_add(p_application_id, p_requirement_id, p_outcome, p_note): staff (and owners and admins) who reach the
--    application's workspace record one, unconfirmed, on an `other` rule of the application's grant that the agency reads and has not
--    rejected; never on a certainly closed grant (GR006, ruling T23-c). Audited (grant_fact.judge). Who is told: the agency's owners and
--    admins, a notice linking to the application (a failure is a warning; the judgement stands).
--  * public.grant_fact_confirm and public.grant_fact_reject are re-created with their full bodies from 20261114001000 (grants kept by create
--    or replace); new: a judgement is confirmed or rejected by an owner or admin only (GR004), and a rejected judgement's author is told,
--    pointed to the application that shows why.
--  * Re-checks: confirming or rejecting a judgement changes a fact's state, which the existing statement triggers on grant_facts
--    (private.grant_facts_recheck, 20261114002000) turn into one re-check of each open application of the workspace; recording one
--    (unconfirmed) queues none (ruling T20-c). private.grant_recheck_enqueue skips a certainly closed grant (T23-c).

-- ---------------------------------------------------------------- the column and its checks

alter table public.grant_facts add column requirement_id bigint references public.grant_requirements (id) on delete set null;
create index grant_facts_requirement_idx on public.grant_facts (requirement_id) where requirement_id is not null; -- the foreign key's delete

alter table public.grant_facts drop constraint grant_facts_value_check,
  -- a catalogue key has a value and a free claim none; a judgement is the one keyless fact with a value, and only this one
  add constraint grant_facts_value_check check ((field_key is null) = (value is null)
    or (field_key is null and source = 'staff_entry' and document_id is null and value in ('{"outcome": "met"}'::jsonb, '{"outcome": "not_met"}'::jsonb))),
  add constraint grant_facts_judgement_check check (requirement_id is null or (field_key is null and value is not null));

-- A row with a judgement's value comes in only with its requirement (grant_judgement_add's insert), and a judgement is never edited.
create function private.grant_judgement_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.supersedes_id is not null and exists (
       select 1 from public.grant_facts f where f.workspace_id = new.workspace_id and f.id = new.supersedes_id and f.field_key is null and f.value is not null) then
    raise exception 'A judgement is not edited: record a new one.' using errcode = '22023';
  end if;
  if new.field_key is null and new.value is not null and new.requirement_id is null then
    raise exception 'A fact with no question has no value.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_judgement_guard() from public, anon, authenticated, service_role;
create trigger grant_facts_judgement_guard before insert on public.grant_facts
  for each row execute function private.grant_judgement_guard();

-- ---------------------------------------------------------------- recording a judgement

-- Records a staff judgement of the application's `other` rule p_requirement_id and returns its fact id: unconfirmed, with the note as its
-- claim. 42501 for an application the caller does not reach (or none) and for a requirement that is not an `other` rule of its grant the
-- agency reads (a rejected rule is none); 22023 for an archived workspace and a missing note; GR006 for a certainly closed grant (T23-c);
-- 23514 for an outcome other than met or not_met and a note over 1,000 characters (the table's checks). Audited; the agency's owners and
-- admins are told (not the caller).
create function public.grant_judgement_add(p_application_id bigint, p_requirement_id bigint, p_outcome text, p_note text) returns bigint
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
  if private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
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
      '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id, 'grant_judgement:' || v_id);
  exception when others then
    raise warning 'grant_judgement_add: judgement % not reported: %', v_id, sqlstate;
  end;
  return v_id;
end;
$$;
revoke execute on function public.grant_judgement_add(bigint, bigint, text, text) from public, anon, service_role;
grant execute on function public.grant_judgement_add(bigint, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- confirming and rejecting (owners and admins, for a judgement)

-- As 20261114001000_grants_fact_edit_confirm.sql; new: a judgement (a keyless fact with a value) is confirmed by an owner or admin only
-- (GR004). Every other line is unchanged.
create or replace function public.grant_fact_confirm(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_workspace bigint;
  v_state text;
  v_status text;
  v_judgement boolean;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.workspace_id, f.state, w.status, f.field_key is null and f.value is not null
    into v_client, v_workspace, v_state, v_status, v_judgement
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

-- As 20261114001000_grants_fact_edit_confirm.sql; new: a judgement is rejected by an owner or admin only (GR004), and its author is told,
-- pointed to the application that shows the note (a failure is a warning; the rejection stands). Every other line is unchanged.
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
          '/clients/' || v_client || '/grants/applications/' || v_app.id, 'grant_judgement_rejected:' || p_fact_id);
      end if;
    exception when others then
      raise warning 'grant_fact_reject: judgement % not reported: %', p_fact_id, sqlstate;
    end;
  end if;
end;
$$;

revoke execute on function public.grant_fact_confirm(bigint, text), public.grant_fact_reject(bigint, text) from public, anon, service_role;
grant execute on function public.grant_fact_confirm(bigint, text), public.grant_fact_reject(bigint, text) to authenticated;
