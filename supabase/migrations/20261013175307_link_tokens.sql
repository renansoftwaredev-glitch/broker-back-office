-- Task 84c (Ruling EN153): only the server issues the tokens of document, offer and stip links. Until now the member-callable
-- document_link_create, offer_publish and stip_ask_client took a caller-chosen p_token_hash, and a member could insert a link row with
-- a hash of their choosing: whoever chose the token held a working /d/ link and could act as the client (upload, authorize, accept or
-- decline an offer). As Task 84a did for signer links (review C1):
--  * the three functions are dropped and re-created without p_token_hash, from their newest bodies, every check unchanged; each stores
--    a hash nobody holds. offer_publish and stip_ask_client return the new link's id (null when the request went on the deal's open
--    link) instead of true/false, so the server can issue its token; offer_publish's "no expiry, no new link" stands for the old "no
--    token, no new link".
--  * the link guard gives every link a member inserts (directly or through these functions) a hash nobody holds, and lets the hash
--    change only inside document_link_issue_token, never in a member's session.
--  * public.document_link_issue_token, for the service role only, sets the hash of a token only the server saw.
-- Stored links keep their hashes, so every link already sent keeps working.

-- ---------------------------------------------------------------- the link guard

-- As 20261009222445_document_link_guards_null_safe.sql, plus: a member's new link gets a hash nobody holds, and the hash changes only
-- in document_link_issue_token (its trifecta.link_token marker, outside a member's session).
create or replace function private.document_links_guard_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
begin
  if tg_op = 'INSERT' then
    if v_member then
      if new.reminder_task_id is not null then
        raise exception 'A link''s reminder is set by document_link_create only.' using errcode = '42501';
      end if;
      new.created_at := now();
      new.token_hash := extensions.digest(extensions.gen_random_bytes(32), 'sha256'); -- EN153: a hash nobody holds; the server issues the token
    end if;
    return new;
  end if;
  if (new.client_id, new.contact_id, new.created_by, new.created_at)
       is distinct from (old.client_id, old.contact_id, old.created_by, old.created_at)
     -- EN153: the hash changes only in document_link_issue_token (its marker), never in a member's session
     or (new.token_hash is distinct from old.token_hash
         and (v_member or coalesce(current_setting('trifecta.link_token', true), '') <> new.id::text))
     or (new.opportunity_id is distinct from old.opportunity_id and new.opportunity_id is not null)
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or (new.uploads is distinct from old.uploads and v_member)
     or (old.reminder_task_id is not null and new.reminder_task_id is distinct from old.reminder_task_id and new.reminder_task_id is not null)
     or (v_member and new.reminder_task_id is distinct from old.reminder_task_id
         -- the foreign key's set-null, under the delete of the task: nested, and the task is gone
         and not (new.reminder_task_id is null and pg_trigger_depth() > 1
                  and not exists (select 1 from public.tasks t where t.client_id = old.client_id and t.id = old.reminder_task_id))
         -- document_link_create giving its new link the reminder it just made (the marker is unset in a cold session: '')
         and not (old.reminder_task_id is null and coalesce(current_setting('trifecta.link_reminder', true), '') = new.id::text)) then
    raise exception 'Only a link''s expiry changes, and a turned-off link stays off.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_links_guard_update() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the document link

drop function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz);

-- As 20261009221504_document_link_reminder_guard.sql, without p_token_hash: the link's hash is one nobody holds (EN153).
create function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_scope jsonb;
  v_link_id bigint;
  v_documents bigint;
  v_task_id bigint;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
  values (p_client_id, p_contact_id, p_opportunity_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
  returning id into v_link_id;

  if not (p_expires_at > now()) then
    raise exception 'a link expires in the future' using errcode = '22023';
  end if;
  if p_opportunity_id is not null
     and not exists (select 1 from public.opportunities o
                     where o.client_id = p_client_id and o.id = p_opportunity_id and o.contact_id = p_contact_id) then
    raise exception 'the deal is not the contact''s' using errcode = '22023';
  end if;
  if coalesce(case when jsonb_typeof(p_items) = 'array' then jsonb_array_length(p_items) end, 0) not between 1 and 50 then
    raise exception 'a link asks for 1 to 50 items' using errcode = '22023';
  end if;

  for v_item in select e from jsonb_array_elements(p_items) e loop
    if coalesce(v_item ->> 'kind', '') not in ('document', 'stip', 'authorization') then
      raise exception 'a link asks for documents, stips and authorizations' using errcode = '22023';
    end if;
    if v_item ->> 'kind' = 'authorization'
       and not exists (select 1 from public.authorization_texts t where t.client_id = p_client_id and t.kind = v_item ->> 'authorization_kind') then
      raise exception 'no published text for this authorization' using errcode = '22023';
    end if;
    v_scope := coalesce(v_item -> 'scope', '{}');
    if jsonb_typeof(v_scope) <> 'object' then
      raise exception 'a scope is an object' using errcode = '22023';
    end if;
    if v_scope - public.authorization_scope_keys(case when v_item ->> 'kind' = 'authorization' then v_item ->> 'authorization_kind' end)
       <> '{}'::jsonb then
      raise exception 'a scope key that is not on the list for this item' using errcode = '22023';
    end if;
    if v_scope -> 'attested' is not null and p_opportunity_id is null then
      raise exception 'attested figures need the deal they are for' using errcode = '22023';
    end if;
  end loop;

  insert into public.document_requests (client_id, link_id, kind, position, title, class, authorization_kind, text_id, scope)
  select p_client_id, v_link_id, i.e ->> 'kind',
         row_number() over (order by i.e ->> 'kind' = 'authorization',
                                     array_position(array['e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts',
                                                          'privacy_notice', 'report_import', 'share_summary'], i.e ->> 'authorization_kind'),
                                     i.n),
         case when i.e ->> 'kind' = 'authorization' then t.title else nullif(btrim(i.e ->> 'title'), '') end, -- an authorization: its text's
         i.e ->> 'class', i.e ->> 'authorization_kind', t.id,
         coalesce(i.e -> 'scope', '{}')
  from jsonb_array_elements(p_items) with ordinality i (e, n)
  left join lateral (select t.id, t.title from public.authorization_texts t
                     where i.e ->> 'kind' = 'authorization' and t.client_id = p_client_id and t.kind = i.e ->> 'authorization_kind'
                     order by t.version desc
                     limit 1) t on true;

  select count(*) into v_documents from public.document_requests r where r.link_id = v_link_id and r.kind in ('document', 'stip');
  if v_documents > 0 then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (p_client_id, p_contact_id, p_opportunity_id, format('Documents still missing: %s of %s', v_documents, v_documents), p_due_at,
            (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;
  return v_link_id;
end;
$$;

revoke execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the stip link

drop function public.stip_ask_client(bigint, bytea, timestamptz, timestamptz);

-- As 20261010171544_funding_polish.sql, without p_token_hash: a new link's hash is one nobody holds, and the new link's id is
-- returned (null when the stip went on the deal's open link) for the server to issue its token (EN153).
create function public.stip_ask_client(p_stip_id bigint, p_expires_at timestamptz, p_due_at timestamptz) returns bigint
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
  where l.client_id = v_stip.client_id and l.opportunity_id = v_deal_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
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
  return case when v_made then v_link_id end;
end;
$$;

revoke execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the offer link

drop function public.offer_publish(bigint, bigint, text, bytea, timestamptz);

-- As 20261011025921_plans_final_fixes.sql, without p_token_hash: a new link (made only when an expiry is given, as before only when a
-- token was) has a hash nobody holds, and its id is returned (null when none was made) for the server to issue its token (EN153).
create function public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text,
  p_expires_at timestamptz default null) returns bigint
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
  perform private.require_module(v_client_id, 'lender_hub'); -- the lender hub (plans spec §9.4; PL1c): PL001 when the plan lacks it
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
  where l.client_id = v_client_id and l.opportunity_id = v_offer.opportunity_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null and p_expires_at is not null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client sees the offer on a link.' using errcode = '22023';
    end if;
    if not coalesce(p_expires_at > now(), false) then
      raise exception 'a link expires in the future' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_client_id, v_contact_id, v_offer.opportunity_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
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
  return case when v_made then v_link_id end;
end;
$$;

revoke execute on function public.offer_publish(bigint, bigint, text, timestamptz) from public, anon;
grant execute on function public.offer_publish(bigint, bigint, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the server issues the token

-- The SHA-256 of a token only the server saw becomes the link's (the earlier token, if any, stops working), with the expiry the link
-- had at creation (in the future; at most a year after creation, document_links_expiry_ceiling_check). The link must be the client's
-- and not turned off. For the service role only: the app calls it through scopedDb right after a member made the link.
create function public.document_link_issue_token(p_client_id bigint, p_link_id bigint, p_token_hash bytea, p_expires_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if not coalesce(p_expires_at > now(), false) then
    raise exception 'a link expires in the future' using errcode = '22023';
  end if;
  perform set_config('trifecta.link_token', p_link_id::text, true);
  update public.document_links l set token_hash = p_token_hash, expires_at = p_expires_at
  where l.client_id = p_client_id and l.id = p_link_id and l.revoked_at is null;
  if not found then
    raise exception 'not an open link of this client' using errcode = '22023';
  end if;
  perform set_config('trifecta.link_token', '', true);
end;
$$;
revoke execute on function public.document_link_issue_token(bigint, bigint, bytea, timestamptz) from public, anon, authenticated;
grant execute on function public.document_link_issue_token(bigint, bigint, bytea, timestamptz) to service_role;
