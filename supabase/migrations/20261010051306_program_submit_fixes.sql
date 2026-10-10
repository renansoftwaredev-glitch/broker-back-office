-- Funding & Credit pack Task 22, fix round 1 (review I1). Earlier migrations stay as committed; the changed function is a create or
-- replace that keeps its security mode, search_path and grants (restated).
--  * I1: Mark submitted moves a tracker deal forward only. A deal already past Submitted, at a later stage of the Lender programs
--    pipeline (higher position) or at a won or lost one, is refused with 22023 "This application is already past Submitted." and nothing
--    changes: no stage move, no reopened deal, no erased closed_at, no stage_change activity, no task. The page hides the button there
--    too, but a stale page or a direct call reaches this function.
--  * At Submitted already, a press returns the open follow-up it made; when that follow-up is done (or deleted), a press makes a new one
--    (asking again is a follow-up of its own). The deal does not move.

-- As 20261010044049_program_submit.sql, plus the I1 refusal: the deal's current stage (position, kind) is read with the Submitted stage.
create or replace function public.program_mark_submitted(p_program_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_name text;
  v_deal_id bigint;
  v_reply_hours int;
  v_reply_text text;
  v_contact_id bigint;
  v_owner uuid;
  v_from_stage_id bigint;
  v_from_position int;
  v_from_kind text;
  v_to_stage_id bigint;
  v_to_position int;
  v_tz text;
  v_title text;
  v_task_id bigint;
begin
  select p.client_id, p.name, p.opportunity_id, p.reply_hours, p.reply_text
    into v_client_id, v_name, v_deal_id, v_reply_hours, v_reply_text
  from public.lender_programs p
  where p.id = p_program_id
  for update;
  perform private.require_client_access(v_client_id); -- null (no such program) is refused like a client out of reach

  select o.contact_id, o.owner_user_id, o.stage_id, cur.position, cur.kind, s.id, s.position
    into v_contact_id, v_owner, v_from_stage_id, v_from_position, v_from_kind, v_to_stage_id, v_to_position
  from public.opportunities o
  join public.pipelines pl on pl.id = o.pipeline_id and pl.key = 'lender_programs'
  join public.pipeline_stages s on s.pipeline_id = pl.id and s.key = 'submitted'
  join public.pipeline_stages cur on cur.pipeline_id = o.pipeline_id and cur.id = o.stage_id
  where o.client_id = v_client_id and o.id = v_deal_id
  for update of o;
  if not found then
    raise exception 'Start the application first.' using errcode = '22023';
  end if;

  v_title := 'Follow up: ' || v_name || ' application';
  if v_from_stage_id = v_to_stage_id then
    select t.id into v_task_id
    from public.tasks t
    where t.client_id = v_client_id and t.opportunity_id = v_deal_id and t.title = v_title and t.done_at is null
    order by t.id desc
    limit 1;
    if found then
      return v_task_id;
    end if;
  elsif v_from_kind <> 'open' or v_from_position > v_to_position then
    raise exception 'This application is already past Submitted.' using errcode = '22023';
  else
    update public.opportunities set stage_id = v_to_stage_id, status = 'open', closed_at = null where id = v_deal_id;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (v_client_id, v_contact_id, v_deal_id, 'stage_change',
            jsonb_build_object('from_stage_id', v_from_stage_id, 'to_stage_id', v_to_stage_id), (select auth.uid()));
  end if;

  select c.timezone into v_tz from public.clients c where c.id = v_client_id;
  insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
  values (
    v_client_id, v_contact_id, v_deal_id, v_title,
    case
      when v_reply_hours is not null then now() + make_interval(hours => v_reply_hours)
      when v_reply_text = '1 business day' then (private.add_business_days((now() at time zone v_tz)::date, 1) + time '17:00') at time zone v_tz
      else (private.add_business_days((now() at time zone v_tz)::date, 3) + time '17:00') at time zone v_tz -- NO_REPLY_BUSINESS_DAYS
    end,
    coalesce(v_owner, (select auth.uid())))
  returning id into v_task_id;
  return v_task_id;
end;
$$;

revoke execute on function public.program_mark_submitted(bigint) from public, anon;
grant execute on function public.program_mark_submitted(bigint) to authenticated;
