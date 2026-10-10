-- Funding & Credit pack Task 25 (spec §5.6, §7; rulings FR47, FR48): the client's offers on the link, stips asked of the client, and
-- the clocks of a submission. Earlier migrations stay as committed; every changed function is a create or replace (or, for a new
-- signature, a drop and create) with its security mode, search_path, revokes and grants restated.
--  * Clocks (carry 10): submissions keep offer_at (the first offer, acceptance or funding) and funded_at, beside submitted_at and
--    decided_at, so submit -> decision and offer -> funded are read from stored times.
--  * FR47: submission_set_status refuses accepted (22023) until an offer of that submission carries the client's choice "accepted". With
--    FR46b (funded only from accepted), a funded submission always has the client's recorded choice.
--  * Carry 3: offer_publish takes the token hash of a link it may make. When the deal has no open link it makes one (the deal's contact,
--    the caller, the expiry given, no reminder: it asks for no document) before the offer request goes on it, and returns true; false
--    when an open link was used, or when no token was given (then, as before, no request). A deal with no contact gets no link (22023).
--  * stip_ask_client: a stip goes on the deal's newest open link as a stip request (title, business_document, the stip's id) and the stip
--    is asked_of_client; with no open link, a new one on the caller's token, with its reminder, as document_link_create makes it. Invoker:
--    it writes only what members may write.
--  * Carry 4: a link's "Documents still missing" reminder also follows a document or stip request added or deleted (it was retitled on a
--    status change only).
--  * A stip whose request the client answered (received) is marked received.
--  * The link's two offer functions (service role, definer: FC1, the disclosure's key is in private.vault_secrets), each bound to the
--    token's hash and to a published offer of the link's deal; any other offer (unpublished, another deal's, another client's, none) is
--    the same 22023 "offer not found" (no oracle, carry 5):
--      link_disclosure_open  logs a download with no user (the link), then returns the disclosure's path, wrapped key and key version
--      link_offer_choice     records the client's choice once (client_choice, chosen_at, chosen_user_agent cut to 300 characters);
--                            FR48: an offer with a disclosure only after that disclosure was opened through the link (a download row
--                            with no user, which only link_disclosure_open writes). It never changes the submission (FR47).

-- ---------------------------------------------------------------- clocks

alter table public.submissions add column offer_at timestamptz, add column funded_at timestamptz;

-- As 20261010063056_submissions_status_rule.sql, plus FR47 (accepted needs the client's choice) and the clock times.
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
       when p_status = 'funded' then v_status = 'accepted'
       when p_status = 'in_underwriting' and v_status = 'stips_requested' then true
       else array_position(v_chain, p_status) > array_position(v_chain, v_status)
     end, false) then
    raise exception 'A submission cannot go from % to %.', replace(v_status, '_', ' '), replace(p_status, '_', ' ') using errcode = '22023';
  end if;
  if p_status = 'accepted'
     and not exists (select 1 from public.offers o
                     where o.client_id = v_client_id and o.submission_id = p_submission_id and o.client_choice = 'accepted') then
    raise exception 'Record the client''s choice first: they choose the offer on their link.' using errcode = '22023';
  end if;
  update public.submissions s
  set status = p_status, decline_code = p_decline_code,
      decided_at = case when p_status in ('offer', 'declined', 'accepted', 'funded') then coalesce(s.decided_at, now()) else s.decided_at end,
      offer_at = case when p_status in ('offer', 'accepted', 'funded') then coalesce(s.offer_at, now()) else s.offer_at end,
      funded_at = case when p_status = 'funded' then now() else s.funded_at end
  where s.id = p_submission_id;
end;
$$;

revoke execute on function public.submission_set_status(bigint, text, text) from public, anon;
grant execute on function public.submission_set_status(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- carry 3: publishing makes the link when none is open

drop function public.offer_publish(bigint, bigint, text);

-- As 20261010053620_submissions.sql, except the link: the deal's newest open link, else (with p_token_hash) a new link of the deal's
-- contact made here before the offer is published, else no request. Returns whether it made the link.
create function public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text,
  p_token_hash bytea default null, p_expires_at timestamptz default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_offer public.offers;
  v_kind text;
  v_state text;
  v_contact_id bigint;
  v_rule public.state_rules;
  v_link_id bigint;
  v_made boolean := false;
  v_position int;
begin
  select o.client_id into v_client_id from public.offers o where o.id = p_offer_id;
  perform private.require_client_access(v_client_id);
  select * into v_offer from public.offers o where o.id = p_offer_id for update;
  if v_offer.published_at is not null then
    raise exception 'This offer is already published.' using errcode = '22023';
  end if;
  if p_disclosure_document_id is not null and p_no_disclosure_reason is not null
     or p_no_disclosure_reason not in ('bank_financer', 'over_threshold', 'small_provider', 'no_state_rule') then
    raise exception 'a disclosure or a reason it is not needed, not both' using errcode = '22023';
  end if;

  select private.product_kind(s.product), o.custom ->> 'state', o.contact_id into v_kind, v_state, v_contact_id
  from public.submissions s
  join public.opportunities o on o.client_id = s.client_id and o.id = s.opportunity_id
  where s.client_id = v_client_id and s.id = v_offer.submission_id;
  select r.* into v_rule
  from public.state_rules r
  join public.clients c on c.agency_id = r.agency_id
  where c.id = v_client_id and v_kind is not null and r.state = v_state and r.products @> array[v_kind];

  if p_disclosure_document_id is null and p_no_disclosure_reason is null
     or (p_disclosure_document_id is not null
         and not exists (select 1 from public.vault_documents d
                         where d.client_id = v_client_id and d.id = p_disclosure_document_id and d.class = 'lender_disclosure'
                           and d.status = 'stored' and d.opportunity_id = v_offer.opportunity_id))
     or (p_no_disclosure_reason = 'over_threshold'
         and (v_rule.id is null or v_rule.max_amount_cents is null or v_offer.basis_amount_cents is null
              or v_offer.basis_amount_cents < v_rule.max_amount_cents
              or (v_offer.basis_amount_cents = v_rule.max_amount_cents and v_rule.max_inclusive)))
     or (p_no_disclosure_reason = 'no_state_rule' and v_kind is not null and (v_state is null or v_rule.id is not null)) then
    raise exception 'Attach the lender''s disclosure, or choose why none is needed, before the client sees this offer.' using errcode = 'CR023';
  end if;

  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_client_id and l.opportunity_id = v_offer.opportunity_id and l.revoked_at is null and l.expires_at > now()
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null and p_token_hash is not null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client sees the offer on a link.' using errcode = '22023';
    end if;
    if not coalesce(p_expires_at > now(), false) then
      raise exception 'a link expires in the future' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_client_id, v_contact_id, v_offer.opportunity_id, p_token_hash, p_expires_at, (select auth.uid()))
    returning id into v_link_id;
    v_made := true;
  end if;

  perform set_config('trifecta.offer_publish', p_offer_id::text, true);
  update public.offers
  set disclosure_document_id = p_disclosure_document_id, disclosure_sent_at = case when p_disclosure_document_id is not null then now() end,
      no_disclosure_reason = p_no_disclosure_reason, published_at = now()
  where id = p_offer_id;

  if v_link_id is not null then
    select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_client_id and r.link_id = v_link_id;
    if v_position > 50 then -- LINK_MAX_ITEMS
      raise exception 'This link already asks for 50 items. Make a new link for the offer.' using errcode = '22023';
    end if;
    insert into public.document_requests (client_id, link_id, kind, position, offer_id) values (v_client_id, v_link_id, 'offer', v_position, p_offer_id);
  end if;
  perform set_config('trifecta.offer_publish', '', true);
  return v_made;
end;
$$;

revoke execute on function public.offer_publish(bigint, bigint, text, bytea, timestamptz) from public, anon;
grant execute on function public.offer_publish(bigint, bigint, text, bytea, timestamptz) to authenticated;

-- ---------------------------------------------------------------- stips asked of the client

-- Puts a stip on the client's link: the deal's newest open link, else a new one on the caller's token (p_token_hash, live until
-- p_expires_at) with its reminder task due p_due_at, as document_link_create makes it. Only a stip still "requested" is asked (22023
-- after); a deal with no contact gets no link (22023); a full link (50 items, LINK_MAX_ITEMS) refuses it (22023). A stip the caller cannot
-- reach and one that does not exist are the same 42501 "stip not found". Returns whether it made the link.
create function public.stip_ask_client(p_stip_id bigint, p_token_hash bytea, p_expires_at timestamptz, p_due_at timestamptz) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  v_stip public.submission_stips;
  v_deal_id bigint;
  v_contact_id bigint;
  v_link_id bigint;
  v_made boolean := false;
  v_position int;
  v_task_id bigint;
begin
  select * into v_stip from public.submission_stips s where s.id = p_stip_id for update;
  if not found then
    raise exception 'stip not found' using errcode = '42501';
  end if;
  if v_stip.status <> 'requested' then
    raise exception 'This condition was already asked of the client.' using errcode = '22023';
  end if;
  select o.id, o.contact_id into v_deal_id, v_contact_id
  from public.submissions u
  join public.opportunities o on o.client_id = u.client_id and o.id = u.opportunity_id
  where u.client_id = v_stip.client_id and u.id = v_stip.submission_id;

  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_stip.client_id and l.opportunity_id = v_deal_id and l.revoked_at is null and l.expires_at > now()
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client answers on a link.' using errcode = '22023';
    end if;
    if p_token_hash is null or not coalesce(p_expires_at > now(), false) then
      raise exception 'a new link needs its token and a future expiry' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_stip.client_id, v_contact_id, v_deal_id, p_token_hash, p_expires_at, (select auth.uid()))
    returning id into v_link_id;
    v_made := true;
  end if;

  select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_stip.client_id and r.link_id = v_link_id;
  if v_position > 50 then -- LINK_MAX_ITEMS
    raise exception 'This link already asks for 50 items. Turn it off and ask again: a new link is made.' using errcode = '22023';
  end if;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, stip_id)
  values (v_stip.client_id, v_link_id, 'stip', v_position, v_stip.title, 'business_document', v_stip.id);

  if v_made then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (v_stip.client_id, v_contact_id, v_deal_id, 'Documents still missing: 1 of 1', p_due_at, (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;

  update public.submission_stips set status = 'asked_of_client' where id = v_stip.id;
  return v_made;
end;
$$;

revoke execute on function public.stip_ask_client(bigint, bytea, timestamptz, timestamptz) from public, anon;
grant execute on function public.stip_ask_client(bigint, bytea, timestamptz, timestamptz) to authenticated;

-- As 20261009215708_document_link_review_reminder.sql, plus (carry 4) a document or stip request added to a link (it reopens the
-- reminder) or deleted from it (a stip deleted with its request, Task 23 M2). A delete that cascades from the client is let through.
create or replace function private.document_link_reminder_sync() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_link_id bigint;
  v_task_id bigint;
  v_missing bigint;
  v_total bigint;
  v_reopen boolean;
begin
  if tg_op = 'DELETE' then
    v_client_id := old.client_id;
    v_link_id := old.link_id;
    v_reopen := false;
  else
    v_client_id := new.client_id;
    v_link_id := new.link_id;
    v_reopen := tg_op = 'INSERT' or new.status = 'replace';
  end if;
  if not exists (select 1 from public.clients c where c.id = v_client_id) then
    return null; -- a client or agency delete: its tasks go too
  end if;
  select l.reminder_task_id into v_task_id from public.document_links l where l.client_id = v_client_id and l.id = v_link_id;
  if v_task_id is null then
    return null;
  end if;
  perform 1 from public.tasks t where t.client_id = v_client_id and t.id = v_task_id for update;
  select count(*) filter (where r.status in ('needed', 'replace')), count(*) into v_missing, v_total
  from public.document_requests r
  where r.client_id = v_client_id and r.link_id = v_link_id and r.kind in ('document', 'stip');
  update public.tasks t
  set title = format('Documents still missing: %s of %s', v_missing, v_total),
      done_at = case when v_missing = 0 then coalesce(t.done_at, now()) when v_reopen then null else t.done_at end
  where t.client_id = v_client_id and t.id = v_task_id;
  return null;
end;
$$;

revoke execute on function private.document_link_reminder_sync() from public, anon, authenticated, service_role;

create trigger document_link_reminder_sync_insert after insert on public.document_requests
  for each row when (new.kind in ('document', 'stip'))
  execute function private.document_link_reminder_sync();
create trigger document_link_reminder_sync_delete after delete on public.document_requests
  for each row when (old.kind in ('document', 'stip'))
  execute function private.document_link_reminder_sync();

-- After a stip's request is received (the client's file is in), its stip is received, unless staff already moved it on. Security
-- definer, owned by postgres, called only as a trigger (FC1).
create function private.stip_request_received() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.submission_stips s set status = 'received'
  where s.client_id = new.client_id and s.id = new.stip_id and s.status in ('requested', 'asked_of_client');
  return null;
end;
$$;

revoke execute on function private.stip_request_received() from public, anon, authenticated, service_role;

create trigger stip_request_received after update of status on public.document_requests
  for each row when (new.stip_id is not null and new.status = 'received' and old.status is distinct from new.status)
  execute function private.stip_request_received();

-- ---------------------------------------------------------------- the link: the client's offers

-- The disclosure of a published offer of this link's deal: a download logged with no user (the link) before anything is returned, then
-- its id, class, storage path, wrapped key (base64) and key version. 22023 "offer not found" for a dead link, an offer that is not a
-- published offer of the link's deal, or one with no stored disclosure.
create function public.link_disclosure_open(p_client_id bigint, p_token_hash bytea, p_offer_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_deal_id bigint;
  v_doc public.vault_documents;
  v_secret private.vault_secrets;
begin
  select l.opportunity_id into v_deal_id from public.document_links l
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now();
  select d.* into v_doc
  from public.offers o
  join public.vault_documents d on d.client_id = o.client_id and d.id = o.disclosure_document_id
  where o.client_id = p_client_id and o.id = p_offer_id and o.opportunity_id = v_deal_id and o.published_at is not null and d.status = 'stored';
  select * into v_secret from private.vault_secrets s where s.client_id = p_client_id and s.document_id = v_doc.id;
  if v_secret.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'document', v_doc.id, 'download');
  return jsonb_build_object('document_id', v_doc.id, 'class', v_doc.class, 'storage_path', v_doc.storage_path,
                            'wrapped_key', encode(v_secret.wrapped_key, 'base64'), 'kek_version', v_secret.kek_version);
end;
$$;

-- The client's choice on a published offer of this link's deal, once: "accepted" or "declined", now, with the browser's user agent cut to
-- 300 characters. An offer with a disclosure is chosen only after it was opened through the link (FR48). The submission is left as it
-- is: acceptance happens with the lender (FR47). 22023 for each refusal; "offer not found" for every offer but a published one of the
-- link's deal (no oracle).
create function public.link_offer_choice(p_client_id bigint, p_token_hash bytea, p_offer_id bigint, p_choice text, p_user_agent text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_deal_id bigint;
  v_offer public.offers;
begin
  select l.opportunity_id into v_deal_id from public.document_links l
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now();
  select o.* into v_offer from public.offers o
  where o.client_id = p_client_id and o.id = p_offer_id and o.opportunity_id = v_deal_id and o.published_at is not null
  for update;
  if v_offer.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  if coalesce(p_choice, '') not in ('accepted', 'declined') then
    raise exception 'a choice is accepted or declined' using errcode = '22023';
  end if;
  if v_offer.client_choice is not null then
    raise exception 'This offer''s choice is already recorded.' using errcode = '22023';
  end if;
  if v_offer.disclosure_document_id is not null
     and not exists (select 1 from public.vault_access_log g
                     where g.client_id = p_client_id and g.item_kind = 'document' and g.item_id = v_offer.disclosure_document_id
                       and g.action = 'download' and g.user_id is null) then
    raise exception 'Open the disclosure first.' using errcode = '22023';
  end if;
  update public.offers
  set client_choice = p_choice, chosen_at = now(), chosen_user_agent = left(p_user_agent, 300)
  where id = p_offer_id;
end;
$$;

revoke execute on function public.link_disclosure_open(bigint, bytea, bigint), public.link_offer_choice(bigint, bytea, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.link_disclosure_open(bigint, bytea, bigint), public.link_offer_choice(bigint, bytea, bigint, text, text)
  to service_role;
