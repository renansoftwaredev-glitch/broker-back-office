-- move_opportunity: raise its two expected errors with their own SQLSTATE, so the server action tells them apart
-- by code and not by message text (review of the first version). The body is unchanged otherwise.
--   CR001  opportunity not found (also: hidden by row-level security, or no MFA)
--   CR002  stage does not belong to the opportunity's pipeline
-- create or replace keeps the grants of the first migration (execute for authenticated only; the pgTAP file checks it).

create or replace function public.move_opportunity(p_opportunity_id bigint, p_stage_id bigint) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_pipeline_id bigint;
  v_from_stage_id bigint;
  v_kind text;
begin
  -- Lock the deal so two moves run one after the other and each activity names the stage it really left.
  -- Row-level security hides other agencies' deals, and deals the caller has no MFA access to, from this select.
  select client_id, contact_id, pipeline_id, stage_id
    into v_client_id, v_contact_id, v_pipeline_id, v_from_stage_id
  from public.opportunities
  where id = p_opportunity_id
  for update;
  if not found then
    raise exception 'opportunity not found' using errcode = 'CR001';
  end if;

  select kind into v_kind
  from public.pipeline_stages
  where id = p_stage_id and pipeline_id = v_pipeline_id;
  if not found then
    raise exception 'stage does not belong to the opportunity''s pipeline' using errcode = 'CR002';
  end if;

  -- Already there: nothing changes, so no activity and closed_at keeps the day the deal really closed.
  if v_from_stage_id = p_stage_id then
    return;
  end if;

  update public.opportunities
  set stage_id = p_stage_id,
      status = v_kind, -- stage kinds and deal statuses share the same three values
      closed_at = case when v_kind = 'open' then null else now() end
  where id = p_opportunity_id;

  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (
    v_client_id, v_contact_id, p_opportunity_id, 'stage_change',
    jsonb_build_object('from_stage_id', v_from_stage_id, 'to_stage_id', p_stage_id),
    (select auth.uid()));
end;
$$;
