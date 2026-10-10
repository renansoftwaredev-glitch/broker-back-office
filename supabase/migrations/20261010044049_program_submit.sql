-- Funding & Credit pack Task 22: "Mark submitted" on a lender program (spec §5.2). Renan applies on the lender's own site, then marks the
-- program submitted here: its tracker deal (lender_programs.opportunity_id, a deal in the funding pack's Lender programs pipeline that
-- startProgram makes at Applying) moves to Submitted, and a follow-up task is made, due
--  * at the lender's stated reply time in hours when it states one (Fora 4 hours, Celtic Bank about 48 hours; DL §2.4);
--  * 1 business day after today, at 17:00 client-local, when the stated reply time is the text "1 business day" (Greenbox; DL §2.4);
--  * otherwise NO_REPLY_BUSINESS_DAYS = 3 business days after today, at 17:00 client-local [A] (src/lib/funding/thresholds.ts; spec §9.3).
-- "Today" and 17:00 are the client's (clients.timezone); business days are private.add_business_days' (Monday to Friday without federal
-- holidays [A]).

-- Returns the follow-up task's id. Security definer, owned by postgres: it calls private.require_client_access and
-- private.add_business_days, which the private schema closes to members (FC1).
--  * The program is read once, locked, before the access check (as lender_set_status): two presses run one after the other. A program of
--    another agency and an id that does not exist both reach require_client_access(null or a client out of reach): 42501 "client not
--    found" for both, so the answer tells nothing about other agencies' programs (Task 18 C1).
--  * No tracker deal, or one no longer in the Lender programs pipeline: 22023 "Start the application first."
--  * Pressed again on a deal already at Submitted, it returns the open follow-up it made and adds nothing.
--  * The stage change is recorded as move_opportunity records one (a stage_change activity); the task goes to the deal's owner, else to
--    whoever marked it.
create function public.program_mark_submitted(p_program_id bigint) returns bigint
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
  v_to_stage_id bigint;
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

  select o.contact_id, o.owner_user_id, o.stage_id, s.id
    into v_contact_id, v_owner, v_from_stage_id, v_to_stage_id
  from public.opportunities o
  join public.pipelines pl on pl.id = o.pipeline_id and pl.key = 'lender_programs'
  join public.pipeline_stages s on s.pipeline_id = pl.id and s.key = 'submitted'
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
