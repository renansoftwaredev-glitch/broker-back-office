-- Task F1-2h, C474 (ruling EN747; task-f1-10-rereview.md N1; funding spec §14.2: one upload satisfies an item for every lender that asked
-- for it). Within a link, one item key is one thing to give: two lenders asking for a voided check put one request on the link, not two, so
-- the client's file shows one card, the email counts the item once, and one upload or acceptance answers both conditions, so reminders
-- stop. stips_ask_client and the actions keep their shapes. The committed migrations stay as they are.
--  * submission_stips.shared_request_id (new, bigint, no foreign key: a second link between these two tables would make the API's
--    submission_stips(document_requests(...)) embed ambiguous): the request of another condition this one shares; null with its own. A
--    member may write it as any column of a condition the member reaches, which gives nothing a status update does not.
--  * public.stip_ask_client: re-created from its newest body (20261109170854_funding_f1_stips_ask.sql), every guard kept (security invoker,
--    search_path '', authenticated only). A condition with a catalogue key shares the link's open request of that key when another asked
--    condition, whose submission is still live, put it there; "already asked" also covers the request it shares while that still waits.
--    A shared request whose first condition's submission ends leaves the link (C442), so the other condition can be asked again on its own.
--  * private.stip_request_received: re-created from its only body (20261010081337_offer_choice.sql), every guard kept (security definer,
--    search_path '', no API role's): it marks the request's own condition and every condition sharing it received; its trigger now fires on
--    an acceptance as well as on an upload.

alter table public.submission_stips add column shared_request_id bigint;
comment on column public.submission_stips.shared_request_id is 'C474: the open request of another condition for the same item on the link, which this one shares; null with its own';
create index submission_stips_shared_request_idx on public.submission_stips (client_id, shared_request_id) where shared_request_id is not null;

create or replace function public.stip_ask_client(p_stip_id bigint, p_expires_at timestamptz, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_stip public.submission_stips;
  v_status text;
  v_deal_id bigint;
  v_contact_id bigint;
  v_link_id bigint;
  v_made boolean := false;
  v_position int;
  v_task_id bigint;
  v_shared bigint; -- C474: the open request of this item another condition's ask put on the link, which this one shares
  v_missing bigint;
  v_total bigint;
begin
  select * into v_stip from public.submission_stips s where s.id = p_stip_id for update;
  if not found then
    raise exception 'stip not found' using errcode = '42501';
  end if;
  if v_stip.status <> 'requested'
     -- F1-2g (N1): asked only on links no longer open, and nothing sent there: it is asked again
     and not (v_stip.status = 'asked_of_client'
              and not exists (select 1 from public.document_requests r
                              join public.document_links l on l.client_id = r.client_id and l.id = r.link_id
                              where r.client_id = v_stip.client_id and r.stip_id = v_stip.id
                                and ((l.revoked_at is null and l.expires_at > now()) or r.status not in ('needed', 'replace')))
              -- C474: nor does the request it shares still wait on an open link for a condition still asked (C442's rule, inline: this
              -- function runs as the member, who reads no private function)
              and not exists (select 1 from public.document_requests r
                              join public.document_links l on l.client_id = r.client_id and l.id = r.link_id
                              join public.submission_stips p on p.client_id = r.client_id and p.id = r.stip_id
                              where r.client_id = v_stip.client_id and r.id = v_stip.shared_request_id
                                and l.revoked_at is null and l.expires_at > now() and r.status in ('needed', 'replace')
                                and p.status = 'asked_of_client'
                                and not exists (select 1 from public.submissions u
                                                where u.client_id = p.client_id and u.id = p.submission_id
                                                  and (u.status in ('declined', 'withdrawn')
                                                       or exists (select 1 from public.submissions f
                                                                  where f.client_id = u.client_id and f.opportunity_id = u.opportunity_id
                                                                    and f.status = 'funded' and f.id <> u.id))))) then
    raise exception 'This condition was already asked of the client.' using errcode = '22023';
  end if;
  select u.status, o.id, o.contact_id into v_status, v_deal_id, v_contact_id
  from public.submissions u
  join public.opportunities o on o.client_id = u.client_id and o.id = u.opportunity_id
  where u.client_id = v_stip.client_id and u.id = v_stip.submission_id;
  if v_status in ('declined', 'withdrawn') then
    raise exception 'This submission was declined or withdrawn: nothing more of it goes to the client.' using errcode = '22023';
  end if;

  -- M3: one link per deal, whoever asks or publishes at the same moment
  perform 1 from public.opportunities o where o.client_id = v_stip.client_id and o.id = v_deal_id for update;
  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_stip.client_id and l.opportunity_id = v_deal_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
    -- EN154: a link the server issued, or one made in the last minute whose issue is on its way (M3: calls at once share it)
    and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client answers on a link.' using errcode = '22023';
    end if;
    if not coalesce(p_expires_at > now(), false) then
      raise exception 'a new link needs a future expiry' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_stip.client_id, v_contact_id, v_deal_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
    returning id into v_link_id;
    v_made := true;
  end if;

  -- C474 (ruling EN747): one request per item key on a link. When another lender's condition for the same catalogue item already waits on
  -- this link, this condition shares its request: the client sees one card, the email counts the item once, and one upload or acceptance
  -- answers both (private.stip_request_received). A title-only condition (no key; its request's key is 'other') never shares: each has its
  -- own words.
  if v_stip.item_key is not null then
    select r.id into v_shared
    from public.document_requests r
    join public.submission_stips p on p.client_id = r.client_id and p.id = r.stip_id
    where r.client_id = v_stip.client_id and r.link_id = v_link_id and r.kind = 'stip' and r.item_key = v_stip.item_key
      and r.status in ('needed', 'replace') and p.id <> v_stip.id and p.status = 'asked_of_client'
      and not exists (select 1 from public.submissions u
                  where u.client_id = p.client_id and u.id = p.submission_id
                    and (u.status in ('declined', 'withdrawn')
                         or exists (select 1 from public.submissions f
                                    where f.client_id = u.client_id and f.opportunity_id = u.opportunity_id
                                      and f.status = 'funded' and f.id <> u.id)))
    order by r.position, r.id
    limit 1;
  end if;
  if v_shared is null then
    select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_stip.client_id and r.link_id = v_link_id;
    if v_position > 50 then -- LINK_MAX_ITEMS
      raise exception 'This link already asks for 50 items. Turn it off and ask again: a new link is made.' using errcode = '22023';
    end if;
    insert into public.document_requests (client_id, link_id, kind, position, title, class, stip_id, item_key)
    values (v_stip.client_id, v_link_id, 'stip', v_position, v_stip.title, 'business_document', v_stip.id, coalesce(v_stip.item_key, 'other'));
  end if;

  -- M2: the link's reminder, made as document_link_create makes it (the trifecta.link_reminder marker for the guard)
  select l.reminder_task_id into v_task_id from public.document_links l where l.client_id = v_stip.client_id and l.id = v_link_id;
  if v_task_id is null then
    select count(*) filter (where r.status in ('needed', 'replace')), count(*) into v_missing, v_total
    from public.document_requests r
    where r.client_id = v_stip.client_id and r.link_id = v_link_id and r.kind in ('document', 'stip');
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (v_stip.client_id, v_contact_id, v_deal_id, format('Documents still missing: %s of %s', v_missing, v_total), p_due_at, (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;

  update public.submission_stips set status = 'asked_of_client', shared_request_id = v_shared where id = v_stip.id; -- C474: null with its own request
  return case when v_made then v_link_id end;
end;
$$;
revoke execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) to authenticated;

create or replace function private.stip_request_received() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.submission_stips s set status = 'received'
  where s.client_id = new.client_id and (s.id = new.stip_id or s.shared_request_id = new.id) and s.status in ('requested', 'asked_of_client');
  return null;
end;
$$;
revoke execute on function private.stip_request_received() from public, anon, authenticated, service_role;

drop trigger stip_request_received on public.document_requests;
create trigger stip_request_received after update of status on public.document_requests
  for each row when (new.stip_id is not null and new.status in ('received', 'accepted') and old.status is distinct from new.status)
  execute function private.stip_request_received();
