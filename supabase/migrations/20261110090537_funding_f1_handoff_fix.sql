-- Task F1-2h fix round 2 (ruling EN751; task-f1-2h-rereview.md R1, R2; R3 accepted as rare, no change). The committed migrations stay
-- as they are.
--  * R1: a shared request (C474) is handed on whatever its status, so one received or accepted when its owning lender ended reaches a live
--    condition, and a later Please replace still shows the card, emails the item and lets Remind work:
--      - private.stip_request_handoff: re-created from its newest body (20261110084637_funding_f1_followups_fix.sql): any stip request
--        whose owner is cleared or whose submission ended passes to a sharer that is not cleared and whose submission is live (an asked
--        one first, then the earliest due date, then the lowest id);
--      - the submission_stips trigger now fires when a condition is cleared, from any status (a received owner can be cleared too);
--      - private.stip_request_received: re-created from its newest body (20261110064901_funding_f1_one_request_per_key.sql): Please
--        replace sets the conditions the file answered (the owner and its sharers, those received) back to asked_of_client, so the email
--        and Remind ask for the new file (before, a received condition read the request as received at send, shared or not); its trigger
--        fires on replace too.
--  * R2: private.submission_stips_guard: re-created from its newest body (20261010061300_submissions_fixes.sql), every guard kept: the
--    condition that owns a request cannot be deleted while another lender's live condition shares it ("Another lender is waiting for this
--    item. Mark it cleared instead."); clearing it hands the request on.
-- Every function keeps search_path '' and no API role's execute; the triggers' functions are security definer, owned by postgres.

create or replace function private.stip_request_handoff(p_client_id bigint, p_opportunity_id bigint) returns void
language plpgsql set search_path = ''
as $$
declare
  v record;
begin
  for v in
    select q.id as request_id, w.id as stip_id
    from public.document_requests q
    join public.document_links l on l.client_id = q.client_id and l.id = q.link_id
    join public.submission_stips p on p.client_id = q.client_id and p.id = q.stip_id
    -- fix round 2 (R1): any sharer whose submission is live and which is not cleared, an asked one first
    cross join lateral (select x.id from public.submission_stips x
                        where x.client_id = q.client_id and x.shared_request_id = q.id and x.status <> 'cleared'
                          and private.funding_stip_asked(x.client_id, x.id)
                        order by x.status = 'asked_of_client' desc, x.due_on nulls last, x.id
                        limit 1) w
    -- fix round 2 (R1): whatever the request's status (received or accepted too, so a later Please replace reaches a live condition); its
    -- owner stopped waiting when it is cleared or its submission ended (C442)
    where q.client_id = p_client_id and l.opportunity_id = p_opportunity_id and q.kind = 'stip'
      and (p.status = 'cleared' or not private.funding_stip_asked(q.client_id, q.stip_id))
    for update of q
  loop
    perform set_config('trifecta.stip_handoff', v.request_id::text, true);
    update public.document_requests set stip_id = v.stip_id where client_id = p_client_id and id = v.request_id;
    perform set_config('trifecta.stip_handoff', '', true);
    update public.submission_stips set shared_request_id = null where client_id = p_client_id and id = v.stip_id;
  end loop;
end;
$$;
revoke execute on function private.stip_request_handoff(bigint, bigint) from public, anon, authenticated, service_role;

create or replace function private.stip_request_received() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'replace' then
    -- fix round 2 (R1): Please replace: the conditions the file answered owe a new one, so they are asked again (the email and Remind ask)
    update public.submission_stips s set status = 'asked_of_client'
    where s.client_id = new.client_id and (s.id = new.stip_id or s.shared_request_id = new.id) and s.status = 'received';
  else
    update public.submission_stips s set status = 'received'
    where s.client_id = new.client_id and (s.id = new.stip_id or s.shared_request_id = new.id) and s.status in ('requested', 'asked_of_client');
  end if;
  return null;
end;
$$;
revoke execute on function private.stip_request_received() from public, anon, authenticated, service_role;

create or replace function private.submission_stips_guard() returns trigger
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
  -- fix round 2 (R2): the request it owns would go with it (on delete cascade) while another lender's live condition shares it (C474);
  -- clearing it instead hands the request on
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and exists (select 1 from public.document_requests r
                 join public.submission_stips x on x.client_id = r.client_id and x.shared_request_id = r.id
                 where r.client_id = old.client_id and r.stip_id = old.id and x.id <> old.id and x.status <> 'cleared'
                   and private.funding_stip_asked(x.client_id, x.id)) then
    raise exception 'Another lender is waiting for this item. Mark it cleared instead.' using errcode = '22023';
  end if;
  return old;
end;
$$;

revoke execute on function private.submission_stips_guard() from public, anon, authenticated, service_role;

drop trigger submission_stips_handoff on public.submission_stips;
create trigger submission_stips_handoff after update of status on public.submission_stips
  for each row when (new.status = 'cleared' and old.status is distinct from new.status) execute function private.stip_request_handoff_fire();

drop trigger stip_request_received on public.document_requests;
create trigger stip_request_received after update of status on public.document_requests
  for each row when (new.stip_id is not null and new.status in ('received', 'accepted', 'replace') and old.status is distinct from new.status)
  execute function private.stip_request_received();
