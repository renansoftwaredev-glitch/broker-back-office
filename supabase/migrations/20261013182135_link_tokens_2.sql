-- Task 84c fix round 1 (Ruling EN154). 20261013175307_link_tokens.sql stays as committed.
--  * Proposal links (/p/) get EN153's rule: proposal_send no longer takes p_new_token_hash (dropped and re-created from its newest body,
--    20261009031131_proposal_functions_hardening.sql, without the PR003 "the first send needs a link" check, which no caller can now
--    fail); the first send stores a hash nobody holds. A guard on proposals gives any hash an owner or admin writes (an insert naming
--    one, the send's first link, "New link") a hash nobody holds, so the old token stops working and no member ever knows one; the hash
--    changes otherwise only in proposal_issue_token (service role), under its marker. The link's expiry stays proposal_send's (the end
--    of the valid-until day); issuing never changes it.
--  * A failed issue step never leaves a reusable dead link: document_links.issued_at is set only by document_link_issue_token (and by
--    the column's default for a link the server itself writes); every link already stored counts as issued (backfilled to created_at).
--    offer_publish and stip_ask_client take as the deal's open link only an issued one, or one made in the last minute (its maker's
--    issue step runs right after; Task 25's M3, "calls at the same moment share one link", needs it). The app also turns a link off
--    when its issue step fails; a link whose issue never came (a crash, a failed turn-off) is never reused after that minute.
--  * M1: document_link_issue_token issues only an open link (not turned off, not expired).

-- ---------------------------------------------------------------- document_links.issued_at

alter table public.document_links add column issued_at timestamptz;
-- every stored link was made with its token (before EN153) or is being issued now: issued when made. updated_at is left as it was.
alter table public.document_links disable trigger set_updated_at;
update public.document_links set issued_at = created_at;
alter table public.document_links enable trigger set_updated_at;
-- a link the server writes itself (the service role names its hash) is issued when written; a member's never is (the guard)
alter table public.document_links alter column issued_at set default now();

-- As 20261013175307_link_tokens.sql, plus: a member's new link is not issued, and issued_at changes only with the hash.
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
      new.issued_at := null; -- EN154: not the deal's open link until the server issues its token
    end if;
    return new;
  end if;
  if (new.client_id, new.contact_id, new.created_by, new.created_at)
       is distinct from (old.client_id, old.contact_id, old.created_by, old.created_at)
     -- EN153, EN154: the hash and the issue time change only in document_link_issue_token (its marker), never in a member's session
     or ((new.token_hash is distinct from old.token_hash or new.issued_at is distinct from old.issued_at)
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

-- ---------------------------------------------------------------- the deal's open link is an issued one

-- As 20261013175307_link_tokens.sql, except that the deal's open link must be issued (EN154).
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

-- As 20261013175307_link_tokens.sql, except that the deal's open link must be issued (EN154).
create or replace function public.offer_publish(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text,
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
    -- EN154: a link the server issued, or one made in the last minute whose issue is on its way (M3: calls at once share it)
    and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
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

-- As 20261013175307_link_tokens.sql, plus: the link must still be open (M1), and issuing marks it issued (EN154).
create or replace function public.document_link_issue_token(p_client_id bigint, p_link_id bigint, p_token_hash bytea, p_expires_at timestamptz) returns void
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
  update public.document_links l set token_hash = p_token_hash, expires_at = p_expires_at, issued_at = now()
  where l.client_id = p_client_id and l.id = p_link_id and l.revoked_at is null and l.expires_at > now(); -- M1: an open link only
  if not found then
    raise exception 'not an open link of this client' using errcode = '22023';
  end if;
  perform set_config('trifecta.link_token', '', true);
end;
$$;
revoke execute on function public.document_link_issue_token(bigint, bigint, bytea, timestamptz) from public, anon, authenticated;
grant execute on function public.document_link_issue_token(bigint, bigint, bytea, timestamptz) to service_role;

-- ---------------------------------------------------------------- proposal links (EN154)

-- Any hash a member (role authenticated) writes on a proposal becomes one nobody holds: an insert naming a hash, proposal_send's first
-- link, "New link" (whose write also kills the old token). A null stays null on insert (not sent yet). Any other change of the hash is
-- proposal_issue_token's only (its marker, outside a member's session). Security definer, owned by postgres, called only as a trigger.
create function private.proposals_guard_token() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
begin
  if tg_op = 'INSERT' then
    if v_member and new.link_token_hash is not null then
      new.link_token_hash := extensions.digest(extensions.gen_random_bytes(32), 'sha256');
    end if;
    return new;
  end if;
  if new.link_token_hash is distinct from old.link_token_hash then
    if v_member then
      new.link_token_hash := extensions.digest(extensions.gen_random_bytes(32), 'sha256');
    elsif coalesce(current_setting('trifecta.proposal_token', true), '') <> new.id::text then
      raise exception 'A proposal link''s token is issued by the server only.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function private.proposals_guard_token() from public, anon, authenticated, service_role;

create trigger proposals_guard_token before insert or update on public.proposals
  for each row execute function private.proposals_guard_token();

drop function public.proposal_send(bigint, jsonb, date, bytea);

-- As 20261009031131_proposal_functions_hardening.sql, without p_new_token_hash and its PR003 check: the first send's hash is one nobody
-- holds, and new_link says the server should issue its token (EN154).
create function public.proposal_send(p_proposal_id bigint, p_content jsonb, p_valid_until date)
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

  select coalesce(max(v.version), 0) + 1 into v_version
  from public.proposal_versions v
  where v.client_id = v_client_id and v.proposal_id = p_proposal_id;

  insert into public.proposal_versions (proposal_id, client_id, version, content, valid_until, sent_by)
  values (p_proposal_id, v_client_id, v_version, p_content, p_valid_until, (select auth.uid()));

  -- The link lives to the end of the valid-until day, client-local. link_revoked_at is untouched: a turned-off link stays off.
  update public.proposals
  set link_expires_at = ((p_valid_until + 1)::timestamp at time zone v_tz),
      link_token_hash = coalesce(link_token_hash, extensions.digest(extensions.gen_random_bytes(32), 'sha256')) -- EN154: the first link's hash is one nobody holds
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

revoke execute on function public.proposal_send(bigint, jsonb, date) from public, anon;
grant execute on function public.proposal_send(bigint, jsonb, date) to authenticated;

-- The SHA-256 of a token only the server saw becomes the sent proposal's link hash (the earlier token stops working). The proposal must
-- be the client's, sent, not turned off and not expired; its expiry is unchanged. For the service role only: the app calls it through
-- scopedDb right after the owner's send or "New link".
create function public.proposal_issue_token(p_client_id bigint, p_proposal_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  perform set_config('trifecta.proposal_token', p_proposal_id::text, true);
  update public.proposals p set link_token_hash = p_token_hash
  where p.client_id = p_client_id and p.id = p_proposal_id and p.link_token_hash is not null and p.link_revoked_at is null
    and p.link_expires_at > now();
  if not found then
    raise exception 'not an open proposal link of this client' using errcode = '22023';
  end if;
  perform set_config('trifecta.proposal_token', '', true);
end;
$$;
revoke execute on function public.proposal_issue_token(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.proposal_issue_token(bigint, bigint, bytea) to service_role;
