-- Funding & Credit pack Task 11, fix round 1 (security review of 6b41841): consent integrity. 20261009182838_document_links.sql and
-- 20261009175413_authorizations_hardening.sql stay as committed; changed functions keep their security mode, search_path and grants.
--  * I1, ruling FR27: what a client is asked is frozen. No role changes a request's client, link, kind, position, authorization kind,
--    text version or scope (nor an authorization's class and title). Members insert requests only as needed, and change only a received
--    file's review (status and reason). The scope keys a grant may record are an allow-list per kind (authorization_scope_keys), so the
--    page can say every one of them in words before the client ticks; signer and opportunity_id are on no list (link_authorize sets them).
--  * I2: the attestation lock is per figure: each attested figure is locked to the newest in-force attestation of that figure on the
--    deal, so an attestation of one figure (or of none) no longer frees the others. An empty attestation is refused.
--  * I3: link_authorize checks the deal when the client ticks: an application's deal must still be the link contact's, and attested
--    figures need a deal; the reserved keys are stripped from the request's scope before the signer and the deal are added.
--  * Minor 1: revoking a texts authorization also writes a revoked sms consent, so the send gate stops.
--  * Minor 2: the signer's name and email or phone are cut to 200 and 320 characters, so an oversized contact never blocks a tick.
--  * Minor 3: a link lives at most a year.
--  * Minor 4: the link functions take the token's hash (p_token_hash) instead of the link's id, and find the link in the same locked
--    select; every dead case still gets 22023 "link not found". The argument lists change, so they are dropped and created again.

-- ---------------------------------------------------------------- the scope allow-list (I1)

-- The scope keys a request (and so the grant it becomes) may hold, per authorization kind; none for documents, stips and offers.
-- The /d/ page (Task 12) says each in words: lender_ids (the lenders, by name), lender_classes (kinds of lender), data_classes (the
-- documents and data shared), pull_type (soft or hard), product and issuer (what is applied for, and with whom), attested (the figures),
-- target_client_id (the business that receives the summary) and reports (whether credit reports go with it).
-- Members and the service role execute it: the check below runs it for their writes.
create function public.authorization_scope_keys(p_kind text) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case p_kind
    when 'data_sharing' then array['data_classes', 'lender_classes', 'lender_ids']
    when 'credit_pull' then array['pull_type']
    when 'application' then array['attested', 'issuer', 'lender_ids', 'product']
    when 'share_summary' then array['reports', 'target_client_id']
    else array[]::text[]
  end;
$$;

revoke execute on function public.authorization_scope_keys(text) from public, anon;
grant execute on function public.authorization_scope_keys(text) to authenticated, service_role;

alter table public.document_requests
  add constraint document_requests_scope_keys_check check (scope - public.authorization_scope_keys(authorization_kind) = '{}'::jsonb),
  -- I2: an attestation names at least one figure
  add constraint document_requests_attested_nonempty_check check (scope -> 'attested' is distinct from '{}'::jsonb);

-- Minor 3: at most a year (LINK_EXPIRY_DAYS is 14; staff may extend a link, not without end)
alter table public.document_links add constraint document_links_expiry_ceiling_check check (expires_at <= created_at + interval '1 year');

-- ---------------------------------------------------------------- the request guard (I1, FR27)

-- Any role: a request keeps its client, link, kind, position, authorization kind, text version and scope; an authorization keeps its
-- class and title. Members (role authenticated; a definer keeps the request's role setting): an insert is needed, with no upload, grant,
-- reason or receipt; an update changes only status and reason, on a document or stip going from received, accepted or replace to
-- accepted or replace (document_request_review). 42501 otherwise. A delete of the client cascades through here (set null on
-- vault_document_id): once the client row is gone, its rows go too. Security definer, owned by postgres, called only as a trigger (FC1).
create function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
begin
  if tg_op = 'INSERT' then
    if v_member and (new.status <> 'needed' or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason) > 0) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    return new;
  end if;
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    return new;
  end if;
  if (new.client_id, new.link_id, new.kind, new.position, new.authorization_kind, new.text_id, new.scope)
       is distinct from (old.client_id, old.link_id, old.kind, old.position, old.authorization_kind, old.text_id, old.scope)
     or (old.kind = 'authorization' and (new.class, new.title) is distinct from (old.class, old.title))
     or (v_member
         and (to_jsonb(new) - array['status', 'reason', 'updated_at'] is distinct from to_jsonb(old) - array['status', 'reason', 'updated_at']
              or ((new.status, new.reason) is distinct from (old.status, old.reason)
                  and not (old.kind in ('document', 'stip') and old.status in ('received', 'accepted', 'replace')
                           and new.status in ('accepted', 'replace'))))) then
    raise exception 'What a client is asked does not change; staff review a received file only.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;

create trigger document_requests_guard before insert or update on public.document_requests
  for each row execute function private.document_requests_guard();

-- ---------------------------------------------------------------- document_link_create: the allow-list (I1)

-- As 20261009182838_document_links.sql, plus: an authorization item's scope keys must be on its kind's allow-list
-- (authorization_scope_keys), else 22023; signer and opportunity_id are on none.
create or replace function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_token_hash bytea,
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
    if v_item ->> 'kind' = 'authorization' and jsonb_typeof(v_item -> 'scope') = 'object'
       and (v_item -> 'scope') - public.authorization_scope_keys(v_item ->> 'authorization_kind') <> '{}'::jsonb then
      raise exception 'a scope key that is not on the list for this authorization' using errcode = '22023';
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

revoke execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the link functions, bound to the token (minor 4, I3, minor 2)

drop function public.link_document_begin(bigint, bigint, bigint, text, int, bytea, text);
drop function public.link_document_complete(bigint, bigint, bigint);
drop function public.link_authorize(bigint, bigint, bigint, text, text);

-- As 20261009182838_document_links.sql, but the link is the client's live link whose token has this SHA-256.
create function public.link_document_begin(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_mime text, p_size int,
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
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now()
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select r.class into v_class from public.document_requests r
  where r.client_id = p_client_id and r.link_id = v_link.id and r.id = p_request_id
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
  update public.document_links l set uploads = l.uploads + 1 where l.id = v_link.id;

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

-- As 20261009182838_document_links.sql, but the link is found by its token's SHA-256.
create function public.link_document_complete(p_client_id bigint, p_token_hash bytea, p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link_id bigint;
  v_request_id bigint;
begin
  select l.id into v_link_id from public.document_links l
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now()
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select r.id into v_request_id from public.document_requests r
  where r.client_id = p_client_id and r.link_id = v_link_id and r.vault_document_id = p_document_id and r.status in ('needed', 'replace')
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

-- As 20261009182838_document_links.sql, but the link is found by its token's SHA-256, and when the client ticks:
--  * an application on a deal needs the deal to still be the link contact's, and attested figures need a deal (I3);
--  * the request's scope loses any signer or opportunity_id before the signer and the deal are added (I3);
--  * the signer's name is cut to 200 characters, the email and phone to 320 (minor 2).
-- 22023 "request not found" for each refusal after the link's, as before.
create function public.link_authorize(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_ip text, p_user_agent text)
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
  where l.client_id = p_client_id and l.token_hash = p_token_hash and l.revoked_at is null and l.expires_at > now()
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select * into v_request from public.document_requests r
  where r.client_id = p_client_id and r.link_id = v_link.id and r.id = p_request_id and r.kind = 'authorization' and r.status = 'needed'
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if v_request.authorization_kind = 'application'
     and ((v_link.opportunity_id is not null
           and not exists (select 1 from public.opportunities o
                           where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id))
          or (v_link.opportunity_id is null and v_request.scope ? 'attested')) then
    raise exception 'request not found' using errcode = '22023';
  end if;
  select * into v_contact from public.contacts c where c.client_id = p_client_id and c.id = v_link.contact_id;

  v_scope := (v_request.scope - 'signer' - 'opportunity_id') || jsonb_build_object('signer', jsonb_strip_nulls(jsonb_build_object(
    'name', left(nullif(btrim(concat_ws(' ', v_contact.first_name, v_contact.last_name)), ''), 200),
    'email', left(v_contact.email, 320), 'phone', left(v_contact.phone, 320))));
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

revoke execute on function public.link_document_begin(bigint, bytea, bigint, text, int, bytea, text),
  public.link_document_complete(bigint, bytea, bigint), public.link_authorize(bigint, bytea, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.link_document_begin(bigint, bytea, bigint, text, int, bytea, text),
  public.link_document_complete(bigint, bytea, bigint), public.link_authorize(bigint, bytea, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- the attestation lock, per figure (I2)

-- As 20261009175413_authorizations_hardening.sql, except per figure: each attested figure that changes must change to its value in the
-- newest in-force application grant of the deal that attests that figure; a figure no in-force grant attests changes freely. In force:
-- granted, and no revocation of the deal's application grants points at it or was captured after it (FR25), so revoking the newest grant
-- falls back to nothing older for that deal.
create or replace function private.lock_attested_figures() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
  v_value jsonb;
begin
  foreach v_key in array array['monthly_revenue_stated', 'annual_income_stated', 'monthly_debt_stated'] loop
    if new.custom -> v_key is distinct from old.custom -> v_key then
      select a.scope -> 'attested' -> v_key into v_value
      from public.authorizations a
      where a.client_id = new.client_id and a.opportunity_id = new.id and a.kind = 'application' and a.status = 'granted'
        and jsonb_typeof(a.scope -> 'attested') = 'object' and ((a.scope -> 'attested') ? v_key)
        and not exists (select 1 from public.authorizations r
                        where r.client_id = a.client_id and r.status = 'revoked'
                          and (r.revokes_id = a.id or (r.opportunity_id = a.opportunity_id and r.kind = 'application' and r.captured_at > a.captured_at)))
      order by a.captured_at desc, a.id desc
      limit 1;
      if found and new.custom -> v_key is distinct from v_value then
        raise exception 'These figures were attested by the client. Ask the client to attest the new figures.' using errcode = 'CR021';
      end if;
    end if;
  end loop;
  return new;
end;
$$;

revoke execute on function private.lock_attested_figures() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a texts revocation stops the send gate (minor 1)

-- As 20261009172644_authorizations.sql, plus: revoking a texts grant also writes a revoked sms consent (transactional, as the link
-- granted it) for the grant's contact, with the revocation as evidence, so the newest consent row the send gate reads is revoked.
create or replace function public.authorization_revoke(p_authorization_id bigint, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_grant public.authorizations;
  v_id bigint;
begin
  select * into v_grant from public.authorizations a where a.id = p_authorization_id for update;
  if not found or not private.has_client_access(v_grant.client_id) then
    raise exception 'authorization not found' using errcode = '42501';
  end if;
  if v_grant.status <> 'granted'
     or exists (select 1 from public.authorizations r where r.client_id = v_grant.client_id and r.revokes_id = v_grant.id) then
    raise exception 'only a grant not yet revoked can be revoked' using errcode = '22023';
  end if;

  insert into public.authorizations (client_id, contact_id, opportunity_id, kind, status, revokes_id, scope, note, recorded_by)
  values (v_grant.client_id, v_grant.contact_id, v_grant.opportunity_id, v_grant.kind, 'revoked', v_grant.id, v_grant.scope,
          nullif(btrim(p_note), ''), (select auth.uid()))
  returning id into v_id;

  if v_grant.kind = 'texts' and v_grant.contact_id is not null then
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    values (v_grant.client_id, v_grant.contact_id, 'sms', 'transactional', 'revoked', 'authorization revoked', 'authorization #' || v_id);
  end if;
  return v_id;
end;
$$;

revoke execute on function public.authorization_revoke(bigint, text) from public, anon;
grant execute on function public.authorization_revoke(bigint, text) to authenticated;
