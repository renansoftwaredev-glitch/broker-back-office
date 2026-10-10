-- Funding & Credit pack Task 25, fix round 1 (review of 6892cbb). 20261010081337_offer_choice.sql stays as committed; every changed function
-- is a create or replace that keeps its signature, security mode and search_path, with its revokes and grants restated.
--  * I1: an offer of a declined or withdrawn submission has left the client's link. The link functions refuse it with the same 22023 "offer
--    not found" as any other offer the link cannot use (no oracle), and offer_publish and stip_ask_client refuse such a submission (22023).
--  * M8: an offer whose expires_on is before today in the client's time zone is refused the same way.
--  * M4: the link's liveness (not turned off, not expired) is checked in the same one lookup as the offer (pgTAP now pins each).
--  * M1: link_disclosure_key reads the disclosure's key without logging; the route unwraps it and signs the URL, then link_disclosure_open
--    logs the open (FR48's "opened") and only then the client is answered. A key that does not open writes no "opened" row.
--  * M3: offer_publish and stip_ask_client lock the deal row before they look for its open link, so calls at once on a deal with no open
--    link make one link between them.
--  * M2: a stip asked on a link with no reminder (a link made by publishing an offer, or one asking only for authorizations) gives that link
--    its "Documents still missing" reminder.
--  * M6: submissions already at an offer, accepted or funded get their offer time from their decision.

-- ---------------------------------------------------------------- M6

update public.submissions set offer_at = decided_at
where offer_at is null and decided_at is not null and status in ('offer', 'accepted', 'funded');

-- ---------------------------------------------------------------- offer_publish (I1, M3)

-- As 20261010081337_offer_choice.sql, plus: a declined or withdrawn submission's offer is refused (22023), and the deal row is locked
-- before its open link is looked for (M3).
create or replace function public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text,
  p_token_hash bytea default null, p_expires_at timestamptz default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_offer public.offers;
  v_status text;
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

  select s.status, private.product_kind(s.product), o.custom ->> 'state', o.contact_id into v_status, v_kind, v_state, v_contact_id
  from public.submissions s
  join public.opportunities o on o.client_id = s.client_id and o.id = s.opportunity_id
  where s.client_id = v_client_id and s.id = v_offer.submission_id;
  if v_status in ('declined', 'withdrawn') then
    raise exception 'This submission was declined or withdrawn: nothing more of it goes to the client.' using errcode = '22023';
  end if;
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

  -- M3: one link per deal, whoever publishes or asks at the same moment
  perform 1 from public.opportunities o where o.client_id = v_client_id and o.id = v_offer.opportunity_id for update;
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

-- ---------------------------------------------------------------- stip_ask_client (I1, M3, M2)

-- As 20261010081337_offer_choice.sql, plus: a stip of a declined or withdrawn submission is refused (22023); the deal row is locked before
-- its open link is looked for (M3); and a link with no reminder gets one after the stip's request, counting what it asks for (M2: a new link,
-- or a link made by publishing an offer or asking only for authorizations).
create or replace function public.stip_ask_client(p_stip_id bigint, p_token_hash bytea, p_expires_at timestamptz, p_due_at timestamptz) returns boolean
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
  v_missing bigint;
  v_total bigint;
begin
  select * into v_stip from public.submission_stips s where s.id = p_stip_id for update;
  if not found then
    raise exception 'stip not found' using errcode = '42501';
  end if;
  if v_stip.status <> 'requested' then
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

  update public.submission_stips set status = 'asked_of_client' where id = v_stip.id;
  return v_made;
end;
$$;

revoke execute on function public.stip_ask_client(bigint, bytea, timestamptz, timestamptz) from public, anon;
grant execute on function public.stip_ask_client(bigint, bytea, timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the link's offer functions (I1, M8, M4, M1)

-- The disclosure of an offer the link may show: the link is live (not turned off, not expired) and the offer is a published offer of the
-- link's deal, of a submission neither declined nor withdrawn (I1), not past its expiry date in the client's time zone (M8), with a stored
-- disclosure and its key. Returns the document's id, class, storage path, wrapped key (base64) and key version, and logs nothing: the route
-- opens the key and signs the URL first, then link_disclosure_open logs the open (M1). 22023 "offer not found" for everything else.
create function public.link_disclosure_key(p_client_id bigint, p_token_hash bytea, p_offer_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_secret private.vault_secrets;
begin
  select d.* into v_doc
  from public.document_links l
  join public.clients c on c.id = l.client_id
  join public.offers o on o.client_id = l.client_id and o.opportunity_id = l.opportunity_id
  join public.submissions u on u.client_id = o.client_id and u.id = o.submission_id
  join public.vault_documents d on d.client_id = o.client_id and d.id = o.disclosure_document_id
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now()
    and o.id = p_offer_id and o.published_at is not null
    and u.status not in ('declined', 'withdrawn')
    and (o.expires_on is null or o.expires_on >= (now() at time zone c.timezone)::date)
    and d.status = 'stored';
  select * into v_secret from private.vault_secrets s where s.client_id = p_client_id and s.document_id = v_doc.id;
  if v_secret.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  return jsonb_build_object('document_id', v_doc.id, 'class', v_doc.class, 'storage_path', v_doc.storage_path,
                            'wrapped_key', encode(v_secret.wrapped_key, 'base64'), 'kek_version', v_secret.kek_version);
end;
$$;

-- As 20261010081337_offer_choice.sql, except that the offer is found by link_disclosure_key (the same rules), and the open is logged
-- (download, no user) once the route could open the key and sign the URL. Returns what link_disclosure_key returns.
create or replace function public.link_disclosure_open(p_client_id bigint, p_token_hash bytea, p_offer_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_opened jsonb := public.link_disclosure_key(p_client_id, p_token_hash, p_offer_id);
begin
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, null, 'document', (v_opened ->> 'document_id')::bigint, 'download');
  return v_opened;
end;
$$;

-- As 20261010081337_offer_choice.sql, except the offer: found with the link in one lookup, by the rules of link_disclosure_key (a live link;
-- a published offer of its deal; its submission neither declined nor withdrawn; not past its expiry date in the client's time zone).
create or replace function public.link_offer_choice(p_client_id bigint, p_token_hash bytea, p_offer_id bigint, p_choice text, p_user_agent text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_offer public.offers;
begin
  select o.* into v_offer
  from public.document_links l
  join public.clients c on c.id = l.client_id
  join public.offers o on o.client_id = l.client_id and o.opportunity_id = l.opportunity_id
  join public.submissions u on u.client_id = o.client_id and u.id = o.submission_id
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now()
    and o.id = p_offer_id and o.published_at is not null
    and u.status not in ('declined', 'withdrawn')
    and (o.expires_on is null or o.expires_on >= (now() at time zone c.timezone)::date)
  for update of o;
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

revoke execute on function public.link_disclosure_key(bigint, bytea, bigint), public.link_disclosure_open(bigint, bytea, bigint),
  public.link_offer_choice(bigint, bytea, bigint, text, text) from public, anon, authenticated;
grant execute on function public.link_disclosure_key(bigint, bytea, bigint), public.link_disclosure_open(bigint, bytea, bigint),
  public.link_offer_choice(bigint, bytea, bigint, text, text) to service_role;
