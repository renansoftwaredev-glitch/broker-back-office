-- Proposal Generator, hardening of the send and view functions (review of Task 8). 20261009030206_proposal_functions.sql stays as committed.
-- 1. proposal_view re-checks under the row lock that the link is still live (same hash, not turned off, not expired); a link turned
--    off, replaced or expired between the read and the lock returns null and writes nothing.
-- 2. proposal_view reads last_viewed_at without a lock: a repeat inside the 30-minute window returns at once, with no lock and no write.
--    Only an open that may count as a visit locks the row, and the window is checked again under the lock.
-- 3. proposal_send refuses a missing or endless valid-until day with PR002, as it refuses a past one.
-- Error codes are unchanged (PR001–PR003). The grants are restated below and are the same as before.

create or replace function public.proposal_send(p_proposal_id bigint, p_content jsonb, p_valid_until date, p_new_token_hash bytea)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_client_id bigint;
  v_opportunity_id bigint;
  v_contact_id bigint;
  v_tz text;
  v_new_link boolean;
  v_version int;
  v_status text;
  v_current_position int;
  v_target_id bigint;
  v_target_position int;
begin
  -- Lock only the proposal (F23), so two sends of one proposal run one after the other.
  select p.client_id, p.opportunity_id, o.contact_id, c.timezone, p.link_token_hash is null
    into v_client_id, v_opportunity_id, v_contact_id, v_tz, v_new_link
  from public.proposals p
  join public.clients c on c.id = p.client_id
  join public.opportunities o on o.client_id = p.client_id and o.id = p.opportunity_id
  where p.id = p_proposal_id
  for update of p;
  if not found then
    raise exception 'proposal not found' using errcode = 'PR001';
  end if;

  if p_valid_until is null or not isfinite(p_valid_until) or p_valid_until < (now() at time zone v_tz)::date then
    raise exception 'the valid-until day is missing or in the past' using errcode = 'PR002';
  end if;

  if v_new_link and p_new_token_hash is null then
    raise exception 'the first send needs a link' using errcode = 'PR003';
  end if;

  select coalesce(max(v.version), 0) + 1 into v_version
  from public.proposal_versions v
  where v.client_id = v_client_id and v.proposal_id = p_proposal_id;

  insert into public.proposal_versions (proposal_id, client_id, version, content, valid_until, sent_by)
  values (p_proposal_id, v_client_id, v_version, p_content, p_valid_until, (select auth.uid()));

  -- The link lives to the end of the valid-until day, client-local. link_revoked_at is untouched: a turned-off link stays off.
  update public.proposals
  set link_expires_at = ((p_valid_until + 1)::timestamp at time zone v_tz),
      link_token_hash = coalesce(link_token_hash, p_new_token_hash)
  where id = p_proposal_id;

  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (v_client_id, v_contact_id, v_opportunity_id, 'system',
          jsonb_build_object('text', format('Proposal v%s sent', v_version)), (select auth.uid()));

  -- Forward only: an open deal moves to Breakdown delivered or Proposal sent in its own pipeline, never backward.
  -- The deal row is locked here (not in the first select, F23) so a move made at the same moment cannot be undone backward.
  select o.status, cur.position, tgt.id, tgt.position
    into v_status, v_current_position, v_target_id, v_target_position
  from public.opportunities o
  join public.pipeline_stages cur on cur.pipeline_id = o.pipeline_id and cur.id = o.stage_id
  left join public.pipeline_stages tgt on tgt.pipeline_id = o.pipeline_id
    and tgt.key = case when p_content ->> 'mode' = 'breakdown' then 'breakdown_delivered' else 'proposal_sent' end
  where o.client_id = v_client_id and o.id = v_opportunity_id
  for update of o;

  if v_status = 'open' and v_target_id is not null and v_target_position > v_current_position then
    perform public.move_opportunity(v_opportunity_id, v_target_id);
  end if;

  return jsonb_build_object('version', v_version, 'new_link', v_new_link);
end;
$$;

revoke execute on function public.proposal_send(bigint, jsonb, date, bytea) from public, anon;
grant execute on function public.proposal_send(bigint, jsonb, date, bytea) to authenticated;

create or replace function public.proposal_view(p_token text, p_record boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_hash bytea;
  v_proposal_id bigint;
  v_client_id bigint;
  v_opportunity_id bigint;
  v_version int;
  v_content jsonb;
  v_valid_until date;
  v_sent_by uuid;
  v_contact_id bigint;
  v_owner_user_id uuid;
  v_tz text;
  v_last_viewed_at timestamptz;
  v_followup_task_id bigint;
  v_visit_count int;
  v_task_id bigint;
begin
  -- 43 base64url characters (32 random bytes); anything else, null included, is not a link.
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  v_hash := sha256(convert_to(p_token, 'UTF8'));

  select p.id, p.client_id, p.opportunity_id, v.version, v.content, v.valid_until, v.sent_by, o.contact_id, o.owner_user_id, c.timezone,
         p.last_viewed_at
    into v_proposal_id, v_client_id, v_opportunity_id, v_version, v_content, v_valid_until, v_sent_by, v_contact_id, v_owner_user_id, v_tz,
         v_last_viewed_at
  from public.proposals p
  join public.proposal_versions v on v.client_id = p.client_id and v.proposal_id = p.id
  join public.opportunities o on o.client_id = p.client_id and o.id = p.opportunity_id
  join public.clients c on c.id = p.client_id
  where p.link_token_hash = v_hash
    and p.link_revoked_at is null
    and p.link_expires_at > now()
  order by v.version desc
  limit 1;
  if not found then
    return null;
  end if;

  -- An open more than 30 minutes [assumption, spec §8] after the previous one is a visit. A repeat inside the window
  -- returns here, with no lock and no write.
  if p_record and (v_last_viewed_at is null or v_last_viewed_at <= now() - interval '30 minutes') then
    -- Lock, then check again: the link may have been turned off, replaced or expired, or another open counted, since the read.
    select p.last_viewed_at, p.followup_task_id into v_last_viewed_at, v_followup_task_id
    from public.proposals p
    where p.id = v_proposal_id
      and p.link_token_hash = v_hash
      and p.link_revoked_at is null
      and p.link_expires_at > now()
    for update;
    if not found then
      return null;
    end if;

    if v_last_viewed_at is null or v_last_viewed_at <= now() - interval '30 minutes' then
      update public.proposals
      set visit_count = visit_count + 1,
          first_viewed_at = coalesce(first_viewed_at, now()),
          last_viewed_at = now()
      where id = v_proposal_id
      returning visit_count into v_visit_count;

      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (v_client_id, v_contact_id, v_opportunity_id, 'system',
              jsonb_build_object('text', format('Proposal v%s opened (visit %s)', v_version, v_visit_count)), null);

      -- One open follow-up at a time: a new task only when the last one is done or gone.
      if not exists (select 1 from public.tasks t
                     where t.client_id = v_client_id and t.id = v_followup_task_id and t.done_at is null) then
        insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
        values (v_client_id, v_contact_id, v_opportunity_id, 'Proposal opened: follow up',
                ((now() at time zone v_tz)::date + time '23:59') at time zone v_tz, -- today, 23:59 client-local
                coalesce(v_owner_user_id, v_sent_by))
        returning id into v_task_id;

        update public.proposals set followup_task_id = v_task_id where id = v_proposal_id;
      end if;
    end if;
  end if;

  return jsonb_build_object('content', v_content, 'valid_until', v_valid_until);
end;
$$;

revoke execute on function public.proposal_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_view(text, boolean) to anon;
