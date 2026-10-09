-- Funding & Credit pack Task 11 (spec §7): the client document link's database side.
--  * document_links: a private link /d/<token> per contact (and deal). As with proposal links (src/lib/proposals/token.ts), only the
--    SHA-256 of the 32-byte token is stored; the token is shown once at creation and never stored, logged or returned again. Members
--    who reach the client make, read, extend and turn off links; nothing else about a link changes, and a turned-off link stays off.
--  * document_requests: what a link asks for, in order: documents (and stips, Task 23) to upload, and authorizations, each pinned to
--    the text version it shows. Offers come with Task 25.
--  * document_link_create and document_request_review: members' functions, security invoker (row-level security decides).
--  * link_document_begin, link_document_complete and link_authorize: the service role's functions for the /d/ page (Task 12), which
--    calls them with the link's id once its token's hash matched. No anon function is added (spec §7). Security definer (FC1): they
--    write vault_documents, private.vault_secrets, the access log, authorizations and consents. Each first re-checks that the link is
--    the client's, not turned off and not expired; a dead link (unknown, another client's, turned off or expired) always gets the same
--    answer, 22023 "link not found", so the cases cannot be told apart.
-- Limits per link [A]: 50 requests (LINK_MAX_ITEMS, document_requests.position) and 50 uploads begun (LINK_MAX_FILES,
-- document_links.uploads). Each request takes one authorization or one stored file at a time, so every write a link can make is bounded.
-- Error messages hold no token, value or document content: callers map the code (and Task 12 the message "upload limit").

-- ---------------------------------------------------------------- tables

create table public.document_links (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  opportunity_id bigint,
  token_hash bytea not null unique check (octet_length(token_hash) = 32), -- sha256 of the token's UTF-8 bytes
  expires_at timestamptz not null check (isfinite(expires_at)),
  revoked_at timestamptz,
  uploads int not null default 0 check (uploads between 0 and 50), -- uploads begun; LINK_MAX_FILES = 50 [A]
  created_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_links_client_id_id_key unique (client_id, id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
create index document_links_contact_idx on public.document_links (client_id, contact_id);
create index document_links_opportunity_idx on public.document_links (client_id, opportunity_id);

-- One row per item a link asks for. The client reads title and reason, so neither may hold an SSN or card number (CR020 below).
--  * document, stip: a file of a vault class (VAULT_CLASSES), needed, received, accepted or replace (with the reason).
--  * authorization: the text version shown (text_id), the scope, done once given (authorization_id).
-- stip_id and offer_id get their foreign keys with Tasks 23 and 25.
create table public.document_requests (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  link_id bigint not null,
  kind text not null check (kind in ('document', 'authorization', 'stip', 'offer')),
  position int not null check (position between 1 and 50), -- unique per link: LINK_MAX_ITEMS = 50 [A]
  title text check (char_length(btrim(title)) between 1 and 200),
  class text check (class in ('identity', 'bank_statement', 'tax_return', 'credit_report', 'business_document', 'funding_confirmation',
                              'lender_disclosure', 'broker_file', 'croa_document', 'dispute_letter', 'consent_record', 'lender_agreement',
                              'broker_kit')),
  authorization_kind text check (authorization_kind in ('e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts',
                                                        'privacy_notice', 'report_import', 'share_summary')),
  text_id bigint,
  -- 8000 bytes, so a grant's scope (this plus the signer, link_authorize) stays under authorizations' 10000
  scope jsonb not null default '{}' check (jsonb_typeof(scope) = 'object' and octet_length(scope::text) <= 8000),
  status text not null default 'needed' check (status in ('needed', 'received', 'accepted', 'replace', 'done')),
  reason text check (char_length(btrim(reason)) between 1 and 300),
  received_at timestamptz,
  vault_document_id bigint, -- the upload begun last; received once it completes
  authorization_id bigint,
  stip_id bigint,
  offer_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_requests_client_id_id_key unique (client_id, id),
  constraint document_requests_position_key unique (client_id, link_id, position),
  constraint document_requests_shape_check check (case kind
    when 'authorization' then authorization_kind is not null and text_id is not null and class is null
    when 'offer' then class is null and authorization_kind is null and text_id is null
    else title is not null and class is not null and authorization_kind is null and text_id is null end),
  constraint document_requests_replace_reason_check check (status <> 'replace' or reason is not null),
  -- attested figures (application only): revenue, income and debt as integer cents, as the deal stores them and the lock compares them
  constraint document_requests_attested_check check (
    scope -> 'attested' is null
    or (authorization_kind = 'application' and jsonb_typeof(scope -> 'attested') = 'object'
        and not jsonb_path_exists(scope -> 'attested',
          '$.keyvalue() ? (!(@.key == "monthly_revenue_stated" || @.key == "annual_income_stated" || @.key == "monthly_debt_stated")
                           || @.value.type() != "number" || @.value < 0 || @.value > 100000000000 || @.value.floor() != @.value)'))),
  foreign key (client_id, link_id) references public.document_links (client_id, id) on delete cascade,
  foreign key (client_id, text_id) references public.authorization_texts (client_id, id),
  -- a begun upload whose file never arrived is deleted by the disposal job (Task 9)
  foreign key (client_id, vault_document_id) references public.vault_documents (client_id, id) on delete set null (vault_document_id),
  foreign key (client_id, authorization_id) references public.authorizations (client_id, id)
);
create index document_requests_text_idx on public.document_requests (client_id, text_id);
create index document_requests_vault_document_idx on public.document_requests (client_id, vault_document_id);
create index document_requests_authorization_idx on public.document_requests (client_id, authorization_id);

create trigger set_updated_at before update on public.document_links for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.document_requests for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of title on public.document_requests
  for each row execute function private.reject_sensitive('title');
create trigger reject_sensitive_reason before insert or update of reason on public.document_requests
  for each row execute function private.reject_sensitive('reason');

alter table public.document_links enable row level security;
alter table public.document_requests enable row level security;

revoke all on public.document_links, public.document_requests from anon, authenticated, service_role;
grant select, insert, update on public.document_links, public.document_requests to authenticated;
grant select, insert, update, delete on public.document_links, public.document_requests to service_role;

create policy document_links_select on public.document_links for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy document_links_insert on public.document_links for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())) and created_by = (select auth.uid()));
-- only revoked_at and expires_at change (document_links_guard_update)
create policy document_links_update on public.document_links for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy document_requests_select on public.document_requests for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy document_requests_insert on public.document_requests for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy document_requests_update on public.document_requests for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
-- No delete policy and no delete grant for authenticated: a link is turned off; it goes with its contact or client.

-- ---------------------------------------------------------------- the link's columns

-- A link keeps its client, contact, token, author and creation time; its deal only goes (set null when the deal is deleted); once
-- turned off it stays off. Members (role authenticated) change only expires_at and revoked_at: the upload count is the link functions'
-- (service role). 42501 otherwise. Security definer, owned by postgres, called only as a trigger (FC1); the role setting is the
-- request's (a definer does not change it).
create function private.document_links_guard_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.client_id, new.contact_id, new.token_hash, new.created_by, new.created_at)
       is distinct from (old.client_id, old.contact_id, old.token_hash, old.created_by, old.created_at)
     or (new.opportunity_id is distinct from old.opportunity_id and new.opportunity_id is not null)
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or (new.uploads <> old.uploads and current_setting('role') = 'authenticated') then
    raise exception 'Only a link''s expiry changes, and a turned-off link stays off.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_links_guard_update() from public, anon, authenticated, service_role;

create trigger document_links_guard_update before update on public.document_links
  for each row execute function private.document_links_guard_update();

-- ---------------------------------------------------------------- members: make a link, review an upload

-- Makes a link and its requests and returns its id. p_token_hash is the token's SHA-256 (the caller shows the token once). p_items is a
-- JSON array of 1 to 50 objects: {"kind": "document" | "stip", "title", "class"} or {"kind": "authorization", "authorization_kind",
-- "scope"}. Documents keep their order; authorizations follow in the AUTH_KINDS order (src/lib/funding/authorizations.ts), each pinned to
-- the newest published version of its kind and titled by it. When documents are asked for, one task "Documents still missing: N of N" is due p_due_at for
-- the caller (the reminder before the engine, spec §7; FC34). 42501 for a client the caller cannot reach; 22023 for a bad item list, an
-- authorization with no published text, attested figures without a deal, a deal of another contact or an expiry not in the future;
-- 23514 for a bad title, class or figure; 23505 for a token already used.
create function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_token_hash bytea,
  p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_link_id bigint;
  v_documents bigint;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
  values (p_client_id, p_contact_id, p_opportunity_id, p_token_hash, p_expires_at, (select auth.uid()))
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
    if v_item -> 'scope' -> 'attested' is not null and p_opportunity_id is null then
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
            (select auth.uid()));
  end if;
  return v_link_id;
end;
$$;

-- Staff review a received upload: accepted, or replace with a reason (trimmed, at most 300 characters, no sensitive number) that the
-- client reads. A request already accepted or asked to be replaced can be reviewed again. 42501 for a request the caller cannot reach;
-- 22023 for another status, a replace without a reason, or a request that is not a received document or stip.
create function public.document_request_review(p_request_id bigint, p_status text, p_reason text) returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_request public.document_requests;
begin
  select * into v_request from public.document_requests r where r.id = p_request_id for update;
  if not found then
    raise exception 'request not found' using errcode = '42501';
  end if;
  if coalesce(p_status, '') not in ('accepted', 'replace') or (p_status = 'replace' and v_reason is null)
     or v_request.kind not in ('document', 'stip') or v_request.status not in ('received', 'accepted', 'replace') then
    raise exception 'accept a received file, or ask to replace it with a reason' using errcode = '22023';
  end if;
  update public.document_requests r
  set status = p_status, reason = case when p_status = 'replace' then v_reason end
  where r.id = p_request_id;
end;
$$;

revoke execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz),
  public.document_request_review(bigint, text, text) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz),
  public.document_request_review(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- service role: the /d/ page's writes

-- Starts an upload for a document or stip request of the link that is needed or asked to be replaced: counts it on the link (the 51st
-- is refused, "upload limit"), and makes a pending vault document from the link (source link, no user) of the request's class, on the
-- link's contact and deal, with its wrapped data key. Returns the document's id, its storage path and its class: the browser seals the
-- file under documentContext(id, class) (ruling FR19). The type and file name rules are vault_document_begin's (Task 7): the extension
-- comes from the type; plain text only for dispute letters (23514); 25 MB at most (23514). 22023: a dead link ("link not found"), a
-- request that is not one of these ("request not found"), a type not on the list or the upload limit.
create function public.link_document_begin(p_client_id bigint, p_link_id bigint, p_request_id bigint, p_mime text, p_size int,
  p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text, class text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ext text := case p_mime when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
                            when 'image/heic' then 'heic' when 'text/plain' then 'txt' end;
  v_link public.document_links;
  v_class text;
  v_n bigint;
  v_doc public.vault_documents;
begin
  select * into v_link from public.document_links l
  where l.client_id = p_client_id and l.id = p_link_id and l.revoked_at is null and l.expires_at > now()
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select r.class into v_class from public.document_requests r
  where r.client_id = p_client_id and r.link_id = p_link_id and r.id = p_request_id
    and r.kind in ('document', 'stip') and r.status in ('needed', 'replace')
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
  update public.document_links l set uploads = l.uploads + 1 where l.id = p_link_id;

  -- ponytail: two uploads begun at the same moment can get the same number; a name labels a file, it is not a key (as Task 7).
  select count(*) + 1 into v_n
  from public.vault_documents d
  where d.client_id = p_client_id and d.class = v_class
    and case when v_link.opportunity_id is not null then d.opportunity_id = v_link.opportunity_id
             else d.contact_id = v_link.contact_id end;

  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source,
                                           uploaded_by, storage_path)
  values (p_client_id, v_link.contact_id, v_link.opportunity_id, v_class, replace(v_class, '_', '-') || '-' || v_n || '.' || v_ext, p_mime,
          p_size, 'pending', 'link', null, p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  update public.document_requests r set vault_document_id = v_doc.id where r.id = p_request_id;

  return query select v_doc.id, v_doc.storage_path, v_doc.class;
end;
$$;

-- Completes the upload last begun for one of the link's requests, once its file is in Storage (Task 12 checks that first): the
-- document is stored, received today; the request is received; the upload is logged with no user. 22023: a dead link ("link not
-- found"), or a document that is not the pending upload of a request still waiting for it ("request not found").
create function public.link_document_complete(p_client_id bigint, p_link_id bigint, p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_request_id bigint;
begin
  perform 1 from public.document_links l
  where l.client_id = p_client_id and l.id = p_link_id and l.revoked_at is null and l.expires_at > now()
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select r.id into v_request_id from public.document_requests r
  where r.client_id = p_client_id and r.link_id = p_link_id and r.vault_document_id = p_document_id and r.status in ('needed', 'replace')
  for update;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where v_request_id is not null and d.client_id = p_client_id and d.id = p_document_id and d.status = 'pending';
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;

  update public.document_requests r set status = 'received', received_at = now() where r.id = v_request_id;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'document', p_document_id, 'upload');
end;
$$;

-- The client ticks an authorization box: a granted authorization with the request's text version and its hash, the link's contact and
-- deal, the request's scope plus the signer (the contact's name, email and phone, as on file), the IP and user agent (cut to the
-- column sizes, never refused), recorded by no user. Then, in the same transaction:
--  * application: the grant's scope also names the deal (Task 23 matches on it), and its attested figures are written to the deal,
--    which the lock (Task 10) accepts because they equal the newest attestation, the one just written;
--  * texts: a consents row (sms, transactional, granted, source "document link", evidence "authorization #<id>") for the send gate;
--  * the request is done and points at the grant.
-- Returns the grant's id. 22023: a dead link ("link not found"), or a request that is not one of its authorizations still to give
-- ("request not found"; a second tick of the same box gets this).
create function public.link_authorize(p_client_id bigint, p_link_id bigint, p_request_id bigint, p_ip text, p_user_agent text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links;
  v_request public.document_requests;
  v_contact public.contacts;
  v_scope jsonb;
  v_id bigint;
begin
  select * into v_link from public.document_links l
  where l.client_id = p_client_id and l.id = p_link_id and l.revoked_at is null and l.expires_at > now()
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select * into v_request from public.document_requests r
  where r.client_id = p_client_id and r.link_id = p_link_id and r.id = p_request_id and r.kind = 'authorization' and r.status = 'needed'
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  select * into v_contact from public.contacts c where c.client_id = p_client_id and c.id = v_link.contact_id;

  v_scope := v_request.scope || jsonb_build_object('signer', jsonb_strip_nulls(jsonb_build_object(
    'name', nullif(btrim(concat_ws(' ', v_contact.first_name, v_contact.last_name)), ''), 'email', v_contact.email, 'phone', v_contact.phone)));
  if v_request.authorization_kind = 'application' and v_link.opportunity_id is not null then
    v_scope := v_scope || jsonb_build_object('opportunity_id', v_link.opportunity_id);
  end if;

  insert into public.authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, ip, user_agent)
  select p_client_id, v_link.contact_id, v_link.opportunity_id, t.kind, t.id, t.body_sha256, 'granted', v_scope, left(p_ip, 100),
         left(p_user_agent, 400)
  from public.authorization_texts t
  where t.client_id = p_client_id and t.id = v_request.text_id and t.kind = v_request.authorization_kind
  returning id into v_id;
  if v_id is null then
    raise exception 'request not found' using errcode = '22023';
  end if;

  if v_request.authorization_kind = 'application' and v_link.opportunity_id is not null
     and jsonb_typeof(v_request.scope -> 'attested') = 'object' then
    update public.opportunities o set custom = o.custom || (v_request.scope -> 'attested')
    where o.client_id = p_client_id and o.id = v_link.opportunity_id;
  end if;
  if v_request.authorization_kind = 'texts' then
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    values (p_client_id, v_link.contact_id, 'sms', 'transactional', 'granted', 'document link', 'authorization #' || v_id);
  end if;
  update public.document_requests r set status = 'done', authorization_id = v_id where r.id = p_request_id;
  return v_id;
end;
$$;

revoke execute on function public.link_document_begin(bigint, bigint, bigint, text, int, bytea, text),
  public.link_document_complete(bigint, bigint, bigint), public.link_authorize(bigint, bigint, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.link_document_begin(bigint, bigint, bigint, text, int, bytea, text),
  public.link_document_complete(bigint, bigint, bigint), public.link_authorize(bigint, bigint, bigint, text, text) to service_role;
