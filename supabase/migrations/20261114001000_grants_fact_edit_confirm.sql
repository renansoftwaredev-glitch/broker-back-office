-- Grant intelligence Task 10 fix round 1 (ruling T10-g, spec §9.2; overrides part of T3-a): a changed answer stays unconfirmed until a
-- person ticks Confirmed. grant_fact_edit gains p_confirm (default true, so a call without it behaves as before), in one signature:
--  * p_confirm false: the new row is unconfirmed, with no confirmer and no note needed (none is kept: the note is how a fact was
--    confirmed). Only an unconfirmed fact is replaced so; a confirmed or expired one is replaced by a checked, confirmed answer (22023).
--  * p_confirm true: as before, confirmed by the editor with the note (22023 without one).
--  * Either way the new row keeps the key, is a staff entry and keeps the document, location and quote it corrected (T3-a).
-- Also (ruling T10-h): a rejected fact is not edited (the answer is added again), and a fact an edit replaced is not confirmed or rejected
-- (22023; an edit of it was already refused by the one-edit-per-row key, 23505). grant_fact_confirm and grant_fact_reject are replaced with
-- that one check added; their signatures and grants are unchanged.

drop function public.grant_fact_edit(bigint, text, jsonb, text);

-- Edits a fact: a new row with the new claim and value supersedes it, and the old row is kept as it was. Returns the new id. 42501 for a
-- fact the caller does not reach (or none); 22023 for an archived workspace, a rejected fact, a confirmed edit without a note and an
-- unconfirmed edit of a fact that is not unconfirmed; 23505 for a row already superseded (edit its newest version); 23514 as
-- grant_fact_add. Audited with the state written.
create function public.grant_fact_edit(p_fact_id bigint, p_claim text, p_value jsonb, p_note text, p_confirm boolean default true) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_facts;
  v_status text;
  v_confirm boolean := coalesce(p_confirm, true);
  v_note text := nullif(btrim(p_note), '');
  v_value jsonb := nullif(p_value, 'null'::jsonb);
  v_id bigint;
begin
  select f.* into v_old
  from public.grant_facts f
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  select w.status into v_status from public.grant_workspaces w where w.id = v_old.workspace_id;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_old.state = 'rejected' then
    raise exception 'A rejected fact is not edited. Add the answer again.' using errcode = '22023';
  end if;
  if v_confirm and v_note is null then
    raise exception 'Say what the fact was checked against to change it.' using errcode = '22023';
  end if;
  if not v_confirm and v_old.state <> 'unconfirmed' then
    raise exception 'Only an unconfirmed fact is replaced by an unconfirmed one.' using errcode = '22023';
  end if;

  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by,
                                  confirmed_at, confirm_note, checked_on, valid_until, supersedes_id, created_by)
  values (v_old.client_id, v_old.workspace_id, v_old.field_key, btrim(p_claim), v_value, 'staff_entry', v_old.document_id, v_old.location,
          v_old.quote, case when v_confirm then 'confirmed' else 'unconfirmed' end, case when v_confirm then (select auth.uid()) end,
          case when v_confirm then now() end, case when v_confirm then v_note end, case when v_confirm then current_date end,
          private.grant_fact_valid_until(v_old.field_key, v_value), v_old.id, (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_old.client_id), v_old.client_id, 'grant_fact.edit', 'grant_fact',
    v_id::text, jsonb_build_object('state', v_old.state),
    jsonb_build_object('workspace_id', v_old.workspace_id, 'supersedes_id', v_old.id, 'state', case when v_confirm then 'confirmed' else 'unconfirmed' end),
    (select auth.uid()));
  return v_id;
end;
$$;

revoke execute on function public.grant_fact_edit(bigint, text, jsonb, text, boolean) from public, anon, service_role;
grant execute on function public.grant_fact_edit(bigint, text, jsonb, text, boolean) to authenticated;

-- Task 3's grant_fact_confirm, and a fact an edit replaced is refused (22023).
create or replace function public.grant_fact_confirm(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_workspace bigint;
  v_state text;
  v_status text;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.workspace_id, f.state, w.status into v_client, v_workspace, v_state, v_status
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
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

-- Task 3's grant_fact_reject, and a fact an edit replaced is refused (22023).
create or replace function public.grant_fact_reject(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_workspace bigint;
  v_state text;
  v_status text;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.workspace_id, f.state, w.status into v_client, v_workspace, v_state, v_status
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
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
end;
$$;
