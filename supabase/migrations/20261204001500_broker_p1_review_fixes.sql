-- Broker P1 final review, fix pass.
--   Important 1: the finish of an agent's upload looks up only the caller's own pending upload (partner_upload_path), so another agent's
--     upload id, or no session, reads the same as a missing one, before Storage is asked.
--   Important 6: the Send a file page asks whether the agent may send (partner_can_send) and shows the reason instead of the form.

create function public.partner_upload_path(p_code text, p_session_hash bytea, p_document_id bigint)
returns table (client_id bigint, storage_path text)
language sql stable security definer set search_path = ''
as $$
  select d.client_id, d.storage_path
  from public.partner_programs p
  join public.clients c on c.id = p.client_id and c.deleted_at is null
  join public.partner_sessions s on s.client_id = p.client_id and s.id_hash = p_session_hash and s.expires_at > now()
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id and x.status = 'active'
  join public.referrals r on r.client_id = x.client_id and r.partner_id = x.id
  join public.partner_uploads pu on pu.client_id = r.client_id and pu.referral_id = r.id and pu.vault_document_id = p_document_id
  join public.vault_documents d on d.client_id = pu.client_id and d.id = pu.vault_document_id and d.status = 'pending'
  where p.code = p_code;
$$;

-- 'ok', 'agreement' (no signed agreement), 'w9' (an agent who earns commission without the W-9 or the taxpayer ID), or 'session'.
create function public.partner_can_send(p_code text, p_session_hash bytea) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_on record;
begin
  select x.* into v_partner
  from public.partner_programs p
  join public.clients c on c.id = p.client_id and c.deleted_at is null
  join public.partner_sessions s on s.client_id = p.client_id and s.id_hash = p_session_hash and s.expires_at > now()
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id and x.status = 'active'
  where p.code = p_code;
  if not found then
    return 'session';
  end if;
  v_on := private.partner_on_file(v_partner.client_id, v_partner.id);
  if not coalesce(v_on.agreement, false) then
    return 'agreement';
  end if;
  if v_partner.earns_commission and not (coalesce(v_on.w9, false) and coalesce(v_on.tin, false)) then
    return 'w9';
  end if;
  return 'ok';
end;
$$;

revoke execute on function public.partner_upload_path(text, bytea, bigint), public.partner_can_send(text, bytea) from public, anon, authenticated;
grant execute on function public.partner_upload_path(text, bytea, bigint), public.partner_can_send(text, bytea) to service_role;

-- Important 2: an "Another document" upload (p_request_id null) makes no request when it begins; partner_upload_complete makes its
-- received "From the agent" item once the file arrived, so a failed or abandoned try leaves nothing open on the owner's link. As in
-- 20261204001100_broker_p1_agent_files.sql otherwise.
create or replace function public.partner_upload_begin(p_code text, p_session_hash bytea, p_referral_id bigint, p_request_id bigint, p_mime text, p_size integer,
  p_wrapped_key bytea, p_kek_version text) returns table (id bigint, storage_path text, class text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ext text := case p_mime when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/heic' then 'heic' end;
  v_agent record;
  v_ref public.referrals;
  v_link public.document_links;
  v_class text := 'broker_file';
  v_n bigint;
  v_doc public.vault_documents;
begin
  v_agent := private.agent_take(p_code, p_session_hash, true);
  v_ref := private.agent_file(v_agent.client_id, v_agent.partner_id, p_referral_id);
  select l.* into v_link from public.document_links l
  where l.client_id = v_ref.client_id and l.opportunity_id = v_ref.opportunity_id and l.revoked_at is null
  order by l.id desc limit 1
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if v_ext is null then
    raise exception 'unknown file type' using errcode = '22023';
  end if;
  if v_link.uploads >= 50 then -- LINK_MAX_FILES
    raise exception 'upload limit' using errcode = '22023';
  end if;
  if p_request_id is not null then
    select r.class into v_class from public.document_requests r
    where r.client_id = v_link.client_id and r.link_id = v_link.id and r.id = p_request_id and r.kind in ('document', 'stip') and r.status in ('needed', 'replace')
    for update;
    if not found then
      raise exception 'request not found' using errcode = '22023';
    end if;
  end if;
  update public.document_links l set uploads = l.uploads + 1 where l.id = v_link.id;
  select count(*) + 1 into v_n from public.vault_documents d
  where d.client_id = v_link.client_id and d.class = v_class and d.opportunity_id = v_link.opportunity_id;
  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  values (v_link.client_id, v_link.contact_id, v_link.opportunity_id, v_class, replace(v_class, '_', '-') || '-' || v_n || '.' || v_ext, p_mime, p_size,
          'pending', 'link', null, v_link.client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (v_link.client_id, v_doc.id, p_wrapped_key, p_kek_version);
  if p_request_id is not null then
    update public.document_requests r set vault_document_id = v_doc.id where r.id = p_request_id;
  end if;
  insert into public.partner_uploads (client_id, referral_id, partner_user_id, vault_document_id) values (v_link.client_id, v_ref.id, v_agent.user_id, v_doc.id);
  return query select v_doc.id, v_doc.storage_path, v_doc.class;
end;
$$;

create or replace function public.partner_upload_complete(p_code text, p_session_hash bytea, p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agent record;
  v_upload public.partner_uploads;
  v_request bigint;
  v_link public.document_links;
begin
  v_agent := private.agent_take(p_code, p_session_hash, true);
  select pu.* into v_upload from public.partner_uploads pu
  join public.referrals f on f.client_id = pu.client_id and f.id = pu.referral_id and f.partner_id = v_agent.partner_id
  where pu.client_id = v_agent.client_id and pu.vault_document_id = p_document_id;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  select r.id into v_request from public.document_requests r
  where r.client_id = v_upload.client_id and r.vault_document_id = p_document_id and r.status in ('needed', 'replace')
  for update;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.client_id = v_upload.client_id and d.id = p_document_id and d.status = 'pending';
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if v_request is not null then
    update public.document_requests r set status = 'received', received_at = now() where r.id = v_request;
  elsif not exists (select 1 from public.document_requests r where r.client_id = v_upload.client_id and r.vault_document_id = p_document_id) then
    -- an extra document: its item appears only now, already received
    select l.* into v_link from public.document_links l join public.referrals f on f.client_id = l.client_id and f.opportunity_id = l.opportunity_id
    where f.client_id = v_upload.client_id and f.id = v_upload.referral_id and l.revoked_at is null order by l.id desc limit 1;
    if v_link.id is null or (select coalesce(max(r.position), 0) from public.document_requests r where r.client_id = v_link.client_id and r.link_id = v_link.id) >= 50 then
      raise exception 'upload limit' using errcode = '22023';
    end if;
    insert into public.document_requests (client_id, link_id, kind, position, title, class, status, received_at, vault_document_id)
    select v_link.client_id, v_link.id, 'document', coalesce(max(r.position), 0) + 1, 'From the agent', 'broker_file', 'received', now(), p_document_id
    from public.document_requests r where r.client_id = v_link.client_id and r.link_id = v_link.id;
  else
    raise exception 'request not found' using errcode = '22023';
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (v_upload.client_id, null, 'document', p_document_id, 'upload');
end;
$$;

-- Important 3: a confirm makes a request wait only when the email has no other waiting request and belongs to nobody in the program yet, so
-- two confirmed links for one email never make two requests (nor a decline email to someone approved through the other). As in
-- 20261204001000_broker_p1_agent_signup.sql otherwise.
create or replace function public.partner_application_confirm(p_code text, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.partner_applications;
  v_program public.partner_programs;
  v_link text;
begin
  select p.* into v_program from public.partner_programs p join public.clients c on c.id = p.client_id
  where p.code = p_code and c.deleted_at is null
  for update of p; -- one confirm at a time per program, so the duplicate check below holds
  if not found then
    return null;
  end if;
  select a.* into v_app from public.partner_applications a
  where a.client_id = v_program.client_id and a.token_hash = p_token_hash and a.status = 'unconfirmed' and a.token_expires_at > now()
  for update;
  if not found
     or exists (select 1 from public.partner_applications a where a.client_id = v_app.client_id and a.email = v_app.email and a.status = 'waiting')
     or exists (select 1 from public.partner_users u where u.client_id = v_app.client_id and u.email = v_app.email) then
    return null;
  end if;
  update public.partner_applications a set status = 'waiting', confirmed_at = now(), token_hash = null, token_expires_at = null
  where a.id = v_app.id;
  -- the email's other unconfirmed links stop working
  update public.partner_applications a set token_hash = null, token_expires_at = null
  where a.client_id = v_app.client_id and a.email = v_app.email and a.status = 'unconfirmed';
  v_link := '/clients/' || v_app.client_id || '/funding/partners';
  insert into public.tasks (client_id, title, due_at, engine_key)
  values (v_app.client_id, left('Approve or decline the partner request from ' || v_app.name, 300), now(), 'partner_request:' || v_app.id)
  on conflict (client_id, engine_key) do nothing;
  perform public.notification_add(v_app.client_id, m.user_id, left('New partner request: ' || v_app.name || ', ' || v_app.company, 300), v_link,
                                  'partner_request:' || v_app.id || ':' || m.user_id)
  from public.agency_members m join public.clients c on c.agency_id = m.agency_id
  where c.id = v_app.client_id and m.role in ('owner', 'admin');
  return jsonb_build_object('application_id', v_app.id, 'client_id', v_app.client_id, 'name', v_app.name, 'company', v_app.company,
                            'email', v_app.email, 'phone', v_app.phone, 'program', v_program.name);
end;
$$;

-- Important 4: a paused agent's file emails are dropped (left with PARTNER_PAUSED) before the claim; a commission paid still goes. As in
-- 20261204001400_broker_p1_agent_notices.sql otherwise.
create or replace function public.partner_notices_claim(p_limit integer)
returns table (id bigint, client_id bigint, referral_id bigint, kind text, detail jsonb, to_email text, person text, business text, program text, code text)
language plpgsql security definer set search_path = ''
as $$
begin
  update public.partner_notices n set tries = 5, last_error = 'PARTNER_PAUSED', locked_until = null
  from public.referrals r join public.partners x on x.client_id = r.client_id and x.id = r.partner_id
  where n.sent_at is null and n.tries < 5 and n.kind <> 'commission_paid'
    and r.client_id = n.client_id and r.id = n.referral_id and x.status <> 'active';
  return query
  with due as (
    select n.id from public.partner_notices n
    where n.sent_at is null and n.tries < 5 and (n.locked_until is null or n.locked_until < now())
    order by n.created_at, n.id
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
    for update skip locked
  ), leased as (
    update public.partner_notices n set locked_until = now() + interval '2 minutes' from due where n.id = due.id returning n.*
  )
  select l.id, l.client_id, l.referral_id, l.kind, l.detail, u.email, u.name, r.business_name, p.name, p.code
  from leased l
  join public.referrals r on r.client_id = l.client_id and r.id = l.referral_id
  join public.partner_users u on u.client_id = r.client_id and u.id = r.partner_user_id
  join public.partner_programs p on p.client_id = l.client_id;
end;
$$;

-- Important 5: the "received" notice says whether the business was already known ({known}), so its email never claims the owner was
-- emailed. As in 20261204001400_broker_p1_agent_notices.sql otherwise.
create or replace function private.partner_notice_referral() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.partner_notice(new.client_id, new.id, 'received', jsonb_build_object('known', new.opportunity_id is null), 'received:' || new.id);
  elsif new.funded_at is not null and old.funded_at is null and new.opportunity_id is not null then
    perform private.partner_notice(new.client_id, new.id, 'funded',
      jsonb_build_object('amount_cents', (select (o.custom ->> 'funded_amount')::bigint from public.opportunities o where o.client_id = new.client_id and o.id = new.opportunity_id)),
      'funded:' || new.id);
  end if;
  return null;
end;
$$;
