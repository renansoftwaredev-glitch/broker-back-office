-- Funding & Credit pack Task 23, fix round 1 (review of 0384997). 20261010053620_submissions.sql stays as committed; every changed
-- function is a create or replace that keeps its security mode and search_path, with its revokes and grants restated.
--  * I1: a deal with a send record cannot be deleted (55000): a submission no longer "packaged", or a published offer. The send log and
--    what the client was shown are records (as ruling PG10 keeps a sent proposal). A client or agency delete still takes them.
--  * M1: marking a package sent runs the package check again (CR022 when it fails: a consent revoked, the lender paused, ...), and the
--    submission then records the grants in force at the send.
--  * M2: a stip whose request the client already answered (received or later, or a file begun) cannot be deleted (22023); it is cleared
--    instead. A stip still only asked can be, and its request goes with it.
--  * M3, M4 (ruling FR46): a submission can be withdrawn, and statuses move forward only:
--      packaged -> submitted (submission_mark_sent only) -> acknowledged -> in_underwriting -> stips_requested <-> in_underwriting
--      -> offer -> accepted -> funded; a later status may be reached directly (a lender may skip a step);
--      declined from any sent status before funded, final; withdrawn from packaged, submitted, acknowledged, in_underwriting or
--      stips_requested, final. Any other move: 22023 "A submission cannot go from <a> to <b>." A withdrawn submission is closed: it
--      counts for stacking no more than a declined or funded one.
--  * M5: on a published offer, a writer that is not a member (the link's service role, Task 25) changes only the client's choice
--    (client_choice, chosen_at, chosen_user_agent), and each only from null to a value; nothing else changes, for any writer (42501).
--  * M6: a stip stays on its client and submission (42501).

-- ---------------------------------------------------------------- I1: a deal with a send record stays

-- As 20261009025432_proposal_tables_guards.sql, plus the send record: a submission no longer "packaged" (sent, decided or withdrawn)
-- or a published offer refuses the delete with 55000. A delete that cascades from the client (or the agency) is let through:
-- by then the client row is already gone.
create or replace function private.guard_deal_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and exists (select 1
                 from public.proposals p
                 join public.proposal_versions v on v.client_id = p.client_id and v.proposal_id = p.id
                 where p.client_id = old.client_id and p.opportunity_id = old.id) then
    raise exception 'This deal has a sent proposal and cannot be deleted' using errcode = 'PR004';
  end if;
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and (exists (select 1 from public.submissions s
                  where s.client_id = old.client_id and s.opportunity_id = old.id and s.status <> 'packaged')
          or exists (select 1 from public.offers o
                     where o.client_id = old.client_id and o.opportunity_id = old.id and o.published_at is not null)) then
    raise exception 'This deal has submissions or a published offer on record and cannot be deleted. Move it to a closed stage instead.'
      using errcode = '55000';
  end if;
  return old;
end;
$$;

revoke execute on function private.guard_deal_delete() from public, anon, authenticated;

-- ---------------------------------------------------------------- M3: withdrawn

alter table public.submissions drop constraint submissions_status_check;
alter table public.submissions add constraint submissions_status_check check (status in ('packaged', 'submitted', 'acknowledged',
  'in_underwriting', 'stips_requested', 'offer', 'declined', 'accepted', 'funded', 'withdrawn'));
-- a package withdrawn before it was sent has no send time
alter table public.submissions drop constraint submissions_sent_check;
alter table public.submissions add constraint submissions_sent_check check (status in ('packaged', 'withdrawn') or submitted_at is not null);

-- As 20261010053620_submissions.sql, except that a withdrawn submission is closed for the stacking rule, like a declined or funded one.
create or replace function public.submission_package(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text, p_channel text,
  p_stacking_ack boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_check jsonb;
  v_stacking boolean;
  v_id bigint;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id);
  if coalesce(p_channel, '') not in ('portal', 'email', 'api', 'online_application') then
    raise exception 'a channel the lenders use' using errcode = '22023';
  end if;
  v_check := public.package_check(p_opportunity_id, p_lender_id, p_product, p_issuer); -- locks the deal
  if not (v_check -> 'ok')::boolean then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
  end if;

  select coalesce(l.bans_double_funding, false)
         and (coalesce(case when jsonb_typeof(o.custom -> 'positions') = 'number' then (o.custom ->> 'positions')::numeric end, 0) > 0
              or exists (select 1 from public.submissions s
                         where s.client_id = o.client_id and s.opportunity_id = o.id and s.lender_id <> l.id
                           and s.status not in ('declined', 'funded', 'withdrawn')))
    into v_stacking
  from public.opportunities o
  join public.lenders l on l.client_id = o.client_id and l.id = p_lender_id
  where o.id = p_opportunity_id;
  if v_stacking and not coalesce(p_stacking_ack, false) then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
  end if;

  insert into public.submissions (client_id, opportunity_id, lender_id, product, issuer, channel, authorization_ids, stacking_ack_by,
                                  stacking_ack_at)
  values (v_client_id, p_opportunity_id, p_lender_id, p_product, nullif(btrim(p_issuer), ''), p_channel,
          array(select e::bigint from jsonb_array_elements_text(v_check -> 'authorization_ids') e),
          case when v_stacking then (select auth.uid()) end, case when v_stacking then now() end)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.submission_package(bigint, bigint, text, text, text, boolean) from public, anon;
grant execute on function public.submission_package(bigint, bigint, text, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------- M1: the check again at the send

-- As 20261010053620_submissions.sql, plus: after the document and key checks, package_check runs again for the submission's deal,
-- lender, product and issuer; when it does not pass (a consent revoked or withdrawn, the lender paused or its agreement ended, ...) the
-- send is refused with CR022, and when it passes the submission records the grants in force now (authorization_ids).
create or replace function public.submission_mark_sent(p_submission_id bigint, p_document_ids bigint[], p_field_keys text[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_sub public.submissions;
  v_check jsonb;
  v_lender public.lenders;
  v_tz text;
  v_due timestamptz;
  v_contact_id bigint;
  v_owner uuid;
  v_from_stage_id bigint;
  v_from_position int;
  v_from_kind text;
  v_to_stage_id bigint;
  v_to_position int;
  v_task_id bigint;
begin
  select s.client_id into v_client_id from public.submissions s where s.id = p_submission_id;
  perform private.require_client_access(v_client_id);
  select * into v_sub from public.submissions s where s.id = p_submission_id for update;
  if v_sub.status <> 'packaged' then
    raise exception 'This submission was already sent.' using errcode = '22023';
  end if;
  if p_document_ids is null or p_field_keys is null or cardinality(p_document_ids) > 100 or cardinality(p_field_keys) > 200
     or exists (select 1 from unnest(p_field_keys) k where k is null or char_length(btrim(k)) not between 1 and 100)
     or exists (select 1 from unnest(p_document_ids) i
                where not exists (select 1 from public.vault_documents d where d.client_id = v_client_id and d.id = i and d.status = 'stored')) then
    raise exception 'the documents are this client''s stored files, and each field key 1 to 100 characters' using errcode = '22023';
  end if;
  v_check := public.package_check(v_sub.opportunity_id, v_sub.lender_id, v_sub.product, v_sub.issuer); -- locks the deal
  if not (v_check -> 'ok')::boolean then
    raise exception 'The package check did not pass. Open the deal to see what is missing.' using errcode = 'CR022';
  end if;

  select * into v_lender from public.lenders l where l.client_id = v_client_id and l.id = v_sub.lender_id;
  select c.timezone into v_tz from public.clients c where c.id = v_client_id;
  v_due := case
    when v_lender.turn_time_hours is not null then now() + make_interval(hours => v_lender.turn_time_hours)
    else (private.add_business_days((now() at time zone v_tz)::date, 3) + time '17:00') at time zone v_tz -- NO_REPLY_BUSINESS_DAYS
  end;

  select o.contact_id, o.owner_user_id, o.stage_id, cur.position, cur.kind, s.id, s.position
    into v_contact_id, v_owner, v_from_stage_id, v_from_position, v_from_kind, v_to_stage_id, v_to_position
  from public.opportunities o
  join public.pipeline_stages cur on cur.pipeline_id = o.pipeline_id and cur.id = o.stage_id
  left join lateral (select st.id, st.position from public.pipeline_stages st
                     where st.pipeline_id = o.pipeline_id and st.key in ('submitted', 'applied')
                     order by st.key = 'submitted' desc
                     limit 1) s on true
  where o.client_id = v_client_id and o.id = v_sub.opportunity_id
  for update of o;

  insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
  values (v_client_id, v_contact_id, v_sub.opportunity_id, format('Follow up: %s, %s submission', v_lender.name, v_sub.product), v_due,
          coalesce(v_owner, (select auth.uid())))
  returning id into v_task_id;

  update public.submissions
  set status = 'submitted', submitted_at = now(), submitted_by = (select auth.uid()), document_ids = p_document_ids, field_keys = p_field_keys,
      follow_up_due_at = v_due, follow_up_task_id = v_task_id,
      authorization_ids = array(select e::bigint from jsonb_array_elements_text(v_check -> 'authorization_ids') e)
  where id = p_submission_id;

  if v_to_stage_id is not null and v_from_kind = 'open' and v_from_position < v_to_position then
    update public.opportunities set stage_id = v_to_stage_id where id = v_sub.opportunity_id;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (v_client_id, v_contact_id, v_sub.opportunity_id, 'stage_change',
            jsonb_build_object('from_stage_id', v_from_stage_id, 'to_stage_id', v_to_stage_id), (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.submission_mark_sent(bigint, bigint[], text[]) from public, anon;
grant execute on function public.submission_mark_sent(bigint, bigint[], text[]) to authenticated;

-- ---------------------------------------------------------------- M3, M4: withdraw, and forward only (FR46)

-- As 20261010053620_submissions.sql, except the moves allowed (see the header): a later status of the chain (or stips_requested back to
-- in_underwriting), declined from a sent status before funded, withdrawn from packaged or a sent status before an offer. A decline still
-- needs its code, and only a decline carries one; decided_at is still the first decision's time.
create or replace function public.submission_set_status(p_submission_id bigint, p_status text, p_decline_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_status text;
  v_chain text[] := array['submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'accepted', 'funded'];
begin
  select s.client_id into v_client_id from public.submissions s where s.id = p_submission_id;
  perform private.require_client_access(v_client_id);
  select s.status into v_status from public.submissions s where s.id = p_submission_id for update;
  if coalesce(p_status, '') not in ('acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'declined', 'accepted', 'funded', 'withdrawn')
     or (p_status = 'declined') <> (p_decline_code is not null)
     or coalesce(p_decline_code, 'other') not in ('credit', 'cash_flow', 'time_in_business', 'industry', 'state', 'stacking', 'incomplete', 'other') then
    raise exception 'Choose a status after sending; a decline needs its reason code.' using errcode = '22023';
  end if;
  if not coalesce(case
       when p_status = 'declined' then v_status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'accepted')
       when p_status = 'withdrawn' then v_status in ('packaged', 'submitted', 'acknowledged', 'in_underwriting', 'stips_requested')
       when p_status = 'in_underwriting' and v_status = 'stips_requested' then true
       else array_position(v_chain, p_status) > array_position(v_chain, v_status)
     end, false) then
    raise exception 'A submission cannot go from % to %.', replace(v_status, '_', ' '), replace(p_status, '_', ' ') using errcode = '22023';
  end if;
  update public.submissions s
  set status = p_status, decline_code = p_decline_code,
      decided_at = case when p_status in ('offer', 'declined', 'accepted', 'funded') then coalesce(s.decided_at, now()) else s.decided_at end
  where s.id = p_submission_id;
end;
$$;

revoke execute on function public.submission_set_status(bigint, text, text) from public, anon;
grant execute on function public.submission_set_status(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- M5: a published offer, for every writer

-- As 20261010053620_submissions.sql, except a published offer: no writer changes anything but the client's choice (client_choice,
-- chosen_at, chosen_user_agent), and each of those only from null to a value. Unpublished offers keep the member rules.
create or replace function private.offers_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
  v_publishing boolean := coalesce(current_setting('trifecta.offer_publish', true), '') = new.id::text;
  v_choice text[] := array['client_choice', 'chosen_at', 'chosen_user_agent', 'updated_at'];
begin
  if tg_op = 'INSERT' then
    if v_member and num_nonnulls(new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at,
                                 new.client_choice, new.chosen_at, new.chosen_user_agent) > 0 then
      raise exception 'An offer is published with offer_publish.' using errcode = '42501';
    end if;
    return new;
  end if;
  if (new.client_id, new.submission_id, new.opportunity_id) is distinct from (old.client_id, old.submission_id, old.opportunity_id)
     or (old.published_at is not null
         and (to_jsonb(new) - v_choice is distinct from to_jsonb(old) - v_choice
              or (new.client_choice is distinct from old.client_choice and (old.client_choice is not null or new.client_choice is null))
              or (new.chosen_at is distinct from old.chosen_at and (old.chosen_at is not null or new.chosen_at is null))
              or (new.chosen_user_agent is distinct from old.chosen_user_agent
                  and (old.chosen_user_agent is not null or new.chosen_user_agent is null))))
     or (v_member and not v_publishing
         and (new.disclosure_document_id, new.disclosure_sent_at, new.no_disclosure_reason, new.published_at, new.client_choice, new.chosen_at,
              new.chosen_user_agent)
             is distinct from
             (old.disclosure_document_id, old.disclosure_sent_at, old.no_disclosure_reason, old.published_at, old.client_choice, old.chosen_at,
              old.chosen_user_agent)) then
    raise exception 'A published offer does not change, and an offer is published with offer_publish.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.offers_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M2, M6: stips

-- Before a stip is deleted: when the client already answered its request on the link (received, accepted, asked to replace, or a file
-- begun), 22023; it is marked cleared instead. A delete cascading from the client is let through (the client row is gone). After an
-- insert, a stip keeps its client and submission (42501), so a request naming it stays on its deal. Security definer, owned by postgres,
-- called only as triggers (FC1).
create function private.submission_stips_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.client_id, new.submission_id) is distinct from (old.client_id, old.submission_id) then
      raise exception 'A stip stays on its submission.' using errcode = '42501';
    end if;
    return new;
  end if;
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and exists (select 1 from public.document_requests r
                 where r.client_id = old.client_id and r.stip_id = old.id and (r.status <> 'needed' or r.vault_document_id is not null)) then
    raise exception 'The client already sent a file for this condition. Mark it cleared instead.' using errcode = '22023';
  end if;
  return old;
end;
$$;

revoke execute on function private.submission_stips_guard() from public, anon, authenticated, service_role;

create trigger submission_stips_guard before update or delete on public.submission_stips
  for each row execute function private.submission_stips_guard();
