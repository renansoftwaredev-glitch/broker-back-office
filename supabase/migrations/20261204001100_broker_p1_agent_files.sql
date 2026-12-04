-- Broker P1 Task 4 (spec 6.2): an agent sends a full funding file and uploads documents into it, from the partner portal.
-- partner_file_submit: refused until the agent's partner agreement (and, for an agent who earns commission, the W-9 and taxpayer ID) is on
-- file (PD012, PD015). A new business becomes company, contact, deal (custom.amount_requested in dollars, custom.use_of_funds) and a
-- referral from the agent's form; the owner's application link (source 'partner') is made and its "Finish your application" email queued as
-- a system message. A business the client already has waits as a claim with no deal (the referral review on Partners). 20 an hour per agent.
-- partner_upload_begin/complete: the vault upload of link_document_begin/complete, for a signed-in agent, into their own files only.

alter table public.document_links drop constraint document_links_source_check;
alter table public.document_links add constraint document_links_source_check check (source in ('staff', 'online_application', 'partner'));

-- The partner file's "Finish your application" is the third system email of a link.
alter table public.client_messages drop constraint client_messages_system_check;
alter table public.client_messages add constraint client_messages_system_check
  check ((approval = 'system') = (template in ('application_continue', 'link_new', 'application_from_partner')) and (approval <> 'system' or link_id is not null));

-- As in 20261107135809_funding_f1_intake.sql, with the title for the partner file's email.
create or replace function private.link_system_email(p_link public.document_links, p_template text) returns boolean
language plpgsql volatile set search_path = ''
as $$
begin
  perform 1 from public.document_links l where l.id = p_link.id for update;
  if (select count(*) from public.client_messages m
      where m.client_id = p_link.client_id and m.link_id = p_link.id and m.approval = 'system' and m.created_at > now() - interval '24 hours') >= 3 then
    return false;
  end if;
  insert into public.client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, assignee_user_id, due_at, approval, link_id)
  select p_link.client_id, p_link.contact_id, p_link.opportunity_id, p_template, 'document',
         case p_template when 'application_continue' then 'Send the client: Continue your application'
                         when 'application_from_partner' then 'Send the client: Finish your application'
                         else 'Send the client: Your new link' end,
         (select o.owner_user_id from public.opportunities o where o.client_id = p_link.client_id and o.id = p_link.opportunity_id), now(), 'system', p_link.id;
  return true;
end;
$$;
revoke execute on function private.link_system_email(public.document_links, text) from public, anon, authenticated, service_role;

-- What an agent uploaded, so their file page lists their own uploads (names only; they never download).
create table public.partner_uploads (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  referral_id bigint not null,
  partner_user_id bigint,
  vault_document_id bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (vault_document_id),
  foreign key (client_id, referral_id) references public.referrals (client_id, id) on delete cascade,
  foreign key (client_id, partner_user_id) references public.partner_users (client_id, id) on delete set null (partner_user_id),
  foreign key (client_id, vault_document_id) references public.vault_documents (client_id, id) on delete cascade
);
create index partner_uploads_referral_idx on public.partner_uploads (client_id, referral_id);
create index partner_uploads_user_idx on public.partner_uploads (client_id, partner_user_id);
create index partner_uploads_document_idx on public.partner_uploads (client_id, vault_document_id);
create trigger set_updated_at before update on public.partner_uploads for each row execute function private.set_updated_at();
alter table public.partner_uploads enable row level security;
revoke all on public.partner_uploads from anon, authenticated, service_role;
grant select on public.partner_uploads to authenticated;
grant select, insert, update, delete on public.partner_uploads to service_role;
create policy partner_uploads_select on public.partner_uploads for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- The signed-in agent behind a portal session: an unexpired session of this program, its person, an active partner. 22023 "session not
-- found" for anything else (a paused partner reads as no session). p_gate: PD012 without the agreement, PD015 for an agent who earns
-- commission without the W-9 or the taxpayer ID.
create function private.agent_take(p_code text, p_session_hash bytea, p_gate boolean,
  out client_id bigint, out partner_id bigint, out user_id bigint, out partner_name text, out program_name text, out pipeline_key text)
language plpgsql set search_path = ''
as $$
declare
  v_on record;
  v_earns boolean;
begin
  select u.client_id, u.partner_id, u.id, x.name, p.name, p.pipeline_keys[1], x.earns_commission
  into client_id, partner_id, user_id, partner_name, program_name, pipeline_key, v_earns
  from public.partner_programs p
  join public.clients c on c.id = p.client_id and c.deleted_at is null
  join public.partner_sessions s on s.client_id = p.client_id and s.id_hash = p_session_hash and s.expires_at > now()
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id and x.status = 'active'
  where p.code = p_code;
  if not found then
    raise exception 'session not found' using errcode = '22023';
  end if;
  if p_gate then
    v_on := private.partner_on_file(client_id, partner_id);
    if not coalesce(v_on.agreement, false) then
      raise exception 'Sign your partner agreement first. It is on your Documents page.' using errcode = 'PD012';
    end if;
    if v_earns and not (coalesce(v_on.w9, false) and coalesce(v_on.tin, false)) then
      raise exception 'Sign your partner agreement and W-9 first, and add your taxpayer ID. They are on your Documents page.' using errcode = 'PD015';
    end if;
  end if;
end;
$$;
revoke execute on function private.agent_take(text, bytea, boolean) from public, anon, authenticated, service_role;

-- The agent's own referral with a deal, locked: 22023 "file not found" for another agent's, a claim, or a missing one.
create function private.agent_file(p_client_id bigint, p_partner_id bigint, p_referral_id bigint) returns public.referrals
language plpgsql set search_path = ''
as $$
declare
  v public.referrals;
begin
  select r.* into v from public.referrals r
  where r.client_id = p_client_id and r.id = p_referral_id and r.partner_id = p_partner_id and r.opportunity_id is not null
  for update;
  if not found then
    raise exception 'file not found' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke execute on function private.agent_file(bigint, bigint, bigint) from public, anon, authenticated, service_role;

create function public.partner_file_submit(p_code text, p_session_hash bytea, p_file jsonb, p_consent jsonb, p_ip text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_agent record;
  v_email text := lower(btrim(p_file ->> 'email'));
  v_phone text := btrim(p_file ->> 'phone');
  v_first text := btrim(p_file ->> 'first_name');
  v_last text := btrim(p_file ->> 'last_name');
  v_business text := btrim(p_file ->> 'business_name');
  v_purpose text := btrim(p_file ->> 'purpose');
  v_amount bigint := (p_file ->> 'amount_cents')::bigint;
  v_contact bigint;
  v_company bigint;
  v_deal bigint;
  v_pipeline bigint;
  v_stage bigint;
  v_referral bigint;
  v_link public.document_links;
  v_mailed boolean := false;
begin
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
     or v_phone is null or v_phone !~ '^\+1[2-9][0-9]{9}$' or v_amount is null or v_amount < 100000 or v_amount > 1000000000 then
    raise exception 'invalid file' using errcode = '22023';
  end if;
  v_agent := private.agent_take(p_code, p_session_hash, true);
  perform 1 from public.partners x where x.client_id = v_agent.client_id and x.id = v_agent.partner_id for update; -- the count and the insert, one step
  if (select count(*) from public.referrals r where r.client_id = v_agent.client_id and r.partner_id = v_agent.partner_id and r.source = 'form'
      and r.created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('result', 'limited');
  end if;

  select k.id into v_contact from public.contacts k where k.client_id = v_agent.client_id and k.email_key = v_email order by k.id limit 1;
  if v_contact is null then
    select k.id into v_contact from public.contacts k where k.client_id = v_agent.client_id and k.phone = v_phone order by k.id limit 1;
  end if;

  if v_contact is not null then
    -- a known business is never changed and gets no email: the file waits as a claim (Partners, Referrals to check)
    insert into public.referrals (client_id, partner_id, partner_user_id, source, contact_id, first_name, last_name, business_name, purpose,
                                  outcome, consent_version, consent_sha256, submit_ip)
    values (v_agent.client_id, v_agent.partner_id, v_agent.user_id, 'form', v_contact, v_first, v_last, v_business, v_purpose, 'existing_contact',
            p_consent ->> 'version', p_consent ->> 'sha256', left(nullif(btrim(p_ip), ''), 100))
    returning id into v_referral;
    perform private.engine_emit(v_agent.client_id, 'referral.received', 'contact', v_contact, v_contact,
                                jsonb_build_object('match', jsonb_build_object('source', 'form'), 'vars', jsonb_build_object('partner', v_agent.partner_name)));
    perform private.referral_alert(v_agent.client_id, v_referral,
                                   v_agent.partner_name || ' sent a file for ' || v_business || '. They are already a contact: decide the credit on Partners.',
                                   '/clients/' || v_agent.client_id || '/funding/partners');
    return jsonb_build_object('result', 'existing', 'referral_id', v_referral, 'client_id', v_agent.client_id);
  end if;

  select p.id into v_pipeline from public.pipelines p where p.client_id = v_agent.client_id and p.key = v_agent.pipeline_key;
  select s.id into v_stage from public.pipeline_stages s where s.pipeline_id = v_pipeline order by s.position, s.id limit 1;
  if v_stage is null then
    raise exception 'The program''s pipeline is missing.' using errcode = 'PD008';
  end if;
  insert into public.companies (client_id, name) values (v_agent.client_id, v_business) returning id into v_company;
  insert into public.contacts (client_id, company_id, first_name, last_name, email, phone, source, tags)
  values (v_agent.client_id, v_company, v_first, v_last, v_email, v_phone, 'Partner referral', array['partner_referral'])
  returning id into v_contact;
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, custom)
  values (v_agent.client_id, v_pipeline, v_stage, v_contact, v_company, v_business,
          jsonb_build_object('amount_requested', v_amount / 100.0, 'use_of_funds', v_purpose))
  returning id into v_deal;
  insert into public.referrals (client_id, partner_id, partner_user_id, source, contact_id, opportunity_id, first_name, last_name, business_name,
                                purpose, outcome, consent_version, consent_sha256, submit_ip)
  values (v_agent.client_id, v_agent.partner_id, v_agent.user_id, 'form', v_contact, v_deal, v_first, v_last, v_business, v_purpose, 'created',
          p_consent ->> 'version', p_consent ->> 'sha256', left(nullif(btrim(p_ip), ''), 100))
  returning id into v_referral;
  v_link := private.funding_link_make(v_agent.client_id, v_contact, v_deal, 'partner');
  -- the application link is a requested transactional email; the gate still refuses it on a counsel hold, a bounced address or Do not disturb
  if private.send_gate(v_agent.client_id, v_contact, 'email', 'transactional', null, 'application_from_partner', null, true, now()) ->> 'decision' = 'send' then
    v_mailed := private.link_system_email(v_link, 'application_from_partner');
  end if;
  perform private.engine_emit(v_agent.client_id, 'referral.received', 'opportunity', v_deal, v_contact,
                              jsonb_build_object('match', jsonb_build_object('source', 'form'), 'vars', jsonb_build_object('partner', v_agent.partner_name)));
  perform private.referral_alert(v_agent.client_id, v_referral, v_agent.partner_name || ' sent a file for ' || v_business || '.',
                                 '/clients/' || v_agent.client_id || '/opportunities/' || v_deal);
  return jsonb_build_object('result', 'ok', 'referral_id', v_referral, 'client_id', v_agent.client_id, 'deal_id', v_deal, 'partner', v_agent.partner_name,
                            'program', v_agent.program_name, 'owner_emailed', v_mailed);
end;
$$;

-- An agent's upload, begun: into an open document or stip request on the file's newest live link, or (p_request_id null) as a new
-- "From the agent" request. The link's 50-upload cap applies. Returns the vault row as link_document_begin does.
create function public.partner_upload_begin(p_code text, p_session_hash bytea, p_referral_id bigint, p_request_id bigint, p_mime text, p_size integer,
  p_wrapped_key bytea, p_kek_version text) returns table (id bigint, storage_path text, class text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ext text := case p_mime when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/heic' then 'heic' end;
  v_agent record;
  v_ref public.referrals;
  v_link public.document_links;
  v_request bigint := p_request_id;
  v_class text;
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
  if v_request is null then
    insert into public.document_requests (client_id, link_id, kind, position, title, class)
    select v_link.client_id, v_link.id, 'document', coalesce(max(r.position), 0) + 1, 'From the agent', 'broker_file'
    from public.document_requests r where r.client_id = v_link.client_id and r.link_id = v_link.id
    returning document_requests.id into v_request;
  end if;
  select r.class into v_class from public.document_requests r
  where r.client_id = v_link.client_id and r.link_id = v_link.id and r.id = v_request and r.kind in ('document', 'stip') and r.status in ('needed', 'replace')
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  update public.document_links l set uploads = l.uploads + 1 where l.id = v_link.id;
  select count(*) + 1 into v_n from public.vault_documents d
  where d.client_id = v_link.client_id and d.class = v_class and d.opportunity_id = v_link.opportunity_id;
  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  values (v_link.client_id, v_link.contact_id, v_link.opportunity_id, v_class, replace(v_class, '_', '-') || '-' || v_n || '.' || v_ext, p_mime, p_size,
          'pending', 'link', null, v_link.client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (v_link.client_id, v_doc.id, p_wrapped_key, p_kek_version);
  update public.document_requests r set vault_document_id = v_doc.id where r.id = v_request;
  insert into public.partner_uploads (client_id, referral_id, partner_user_id, vault_document_id) values (v_link.client_id, v_ref.id, v_agent.user_id, v_doc.id);
  return query select v_doc.id, v_doc.storage_path, v_doc.class;
end;
$$;

-- The upload's end: the agent's own pending upload is stored and its request received (as link_document_complete).
create function public.partner_upload_complete(p_code text, p_session_hash bytea, p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agent record;
  v_request bigint;
begin
  v_agent := private.agent_take(p_code, p_session_hash, true);
  select r.id into v_request
  from public.partner_uploads p
  join public.referrals f on f.client_id = p.client_id and f.id = p.referral_id and f.partner_id = v_agent.partner_id
  join public.document_requests r on r.client_id = p.client_id and r.vault_document_id = p.vault_document_id and r.status in ('needed', 'replace')
  where p.client_id = v_agent.client_id and p.vault_document_id = p_document_id
  for update of r;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where v_request is not null and d.client_id = v_agent.client_id and d.id = p_document_id and d.status = 'pending';
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  update public.document_requests r set status = 'received', received_at = now() where r.id = v_request;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (v_agent.client_id, null, 'document', p_document_id, 'upload');
end;
$$;

revoke execute on function public.partner_file_submit(text, bytea, jsonb, jsonb, text) from public, anon, authenticated;
revoke execute on function public.partner_upload_begin(text, bytea, bigint, bigint, text, integer, bytea, text) from public, anon, authenticated;
revoke execute on function public.partner_upload_complete(text, bytea, bigint) from public, anon, authenticated;
grant execute on function public.partner_file_submit(text, bytea, jsonb, jsonb, text) to service_role;
grant execute on function public.partner_upload_begin(text, bytea, bigint, bigint, text, integer, bytea, text) to service_role;
grant execute on function public.partner_upload_complete(text, bytea, bigint) to service_role;
