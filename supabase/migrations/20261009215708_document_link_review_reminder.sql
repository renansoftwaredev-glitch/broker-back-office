-- Funding & Credit pack Task 13, fix round 1 (review of 9423f83). Earlier migrations stay as committed; every changed function is a
-- create or replace that keeps its security mode, search_path and grants (restated).
--  * FR29: an application's product is one of the funding pack's product options (funding_product_options, the "product" field of
--    packs/overlays/funding.json; FUNDING_PRODUCTS in src/lib/funding/authorizations.ts), and no issuer names a merchant cash advance or
--    revenue-based financing (rule 8). authorization_scope_valid refuses both (22023).
--  * FR30: a link's reminder task ("Documents still missing: N of M") stays true. The link keeps its task (reminder_task_id); a trigger on
--    every status change of a document or stip request, by any writer, retitles it and closes it at 0, or reopens it when a file is sent
--    back. Members can change a status directly, so the functions alone could not keep it true.
--  * FR32: only someone who can open the file reviews it (owners, admins, staff with the vault grant: vault_client_ids): CR007, in
--    document_request_review and, for a member's direct change, in document_requests_guard.
--  * M2: a file is accepted only once it is stored (a replacement still uploading is not).

-- ---------------------------------------------------------------- FR29: the funding pack's products

-- The product options of the funding pack's opportunity field "product" (packs/overlays/funding.json), in order. None is a merchant cash
-- advance or revenue-based financing (rule 8). tests/integration/document-link.test.ts ties it to FUNDING_PRODUCTS.
create function public.funding_product_options() returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select array['Line of credit', 'Term loan', 'Business credit card', 'SBA', 'Equipment', 'Personal loan', '0% card', 'Consolidation loan'];
$$;

revoke execute on function public.funding_product_options() from public, anon;
grant execute on function public.funding_product_options() to authenticated, service_role;

-- As 20261009211538_document_link_recipients.sql, plus: product one of funding_product_options(); an issuer naming a merchant cash advance
-- or revenue-based financing refused (RULE_8 in src/lib/funding/authorizations.ts).
create or replace function private.authorization_scope_valid(p_scope jsonb) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_key text;
begin
  if p_scope ? 'target_client_id' then
    if jsonb_typeof(p_scope -> 'target_client_id') <> 'number' then
      return false;
    end if;
    if not (p_scope ->> 'target_client_id')::numeric in (select private.accessible_client_ids()) then
      return false;
    end if;
  end if;
  if p_scope ? 'target_name' then
    if jsonb_typeof(p_scope -> 'target_name') <> 'string' or char_length(btrim(p_scope ->> 'target_name')) not between 1 and 200 then
      return false;
    end if;
    -- FR28: the name the client is shown is the receiving client's own (snapshotted now; a later rename does not change the consent)
    if p_scope ? 'target_client_id'
       and not exists (select 1 from public.clients c
                       where c.id = (p_scope ->> 'target_client_id')::bigint and c.name = p_scope ->> 'target_name') then
      return false;
    end if;
  end if;
  if p_scope ? 'reports' and jsonb_typeof(p_scope -> 'reports') <> 'boolean' then
    return false;
  end if;
  if p_scope ? 'pull_type' and (p_scope -> 'pull_type') not in ('"soft"'::jsonb, '"hard"'::jsonb) then
    return false;
  end if;
  if p_scope ? 'lender_ids' then
    if jsonb_typeof(p_scope -> 'lender_ids') <> 'array' then
      return false;
    end if;
    if jsonb_path_exists(p_scope -> 'lender_ids', 'strict $[*] ? (@.type() != "number" || @ < 1 || @.floor() != @)') then
      return false;
    end if;
  end if;
  foreach v_key in array array['lender_classes', 'data_classes'] loop
    if p_scope ? v_key then
      if jsonb_typeof(p_scope -> v_key) <> 'array' then
        return false;
      end if;
      if jsonb_array_length(p_scope -> v_key) not between 1 and 20
         or exists (select 1 from jsonb_array_elements(p_scope -> v_key) e
                    where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 60 or btrim(e #>> '{}') = '') then
        return false;
      end if;
    end if;
  end loop;
  foreach v_key in array array['product', 'issuer'] loop
    if p_scope ? v_key and (jsonb_typeof(p_scope -> v_key) <> 'string' or char_length(p_scope ->> v_key) not between 1 and 120
                            or btrim(p_scope ->> v_key) = '') then
      return false;
    end if;
  end loop;
  -- FR29 and rule 8
  if p_scope ? 'product' and not ((p_scope ->> 'product') = any (public.funding_product_options())) then
    return false;
  end if;
  if p_scope ? 'issuer' and (p_scope ->> 'issuer') ~* '\mMCA\M|merchant cash|revenue[- ]based' then
    return false;
  end if;
  if p_scope ? 'attested' then
    if jsonb_typeof(p_scope -> 'attested') <> 'object' then
      return false;
    end if;
    if jsonb_path_exists(p_scope -> 'attested', 'strict $.* ? (@.type() != "number" || @ < 0 || @ > 100000000000 || @.floor() != @)') then
      return false;
    end if;
  end if;
  return true;
end;
$$;

revoke execute on function private.authorization_scope_valid(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- FR30: the link keeps its reminder task

alter table public.tasks add constraint tasks_client_id_id_key unique (client_id, id);
alter table public.document_links
  add column reminder_task_id bigint,
  add constraint document_links_reminder_task_fkey foreign key (client_id, reminder_task_id)
    references public.tasks (client_id, id) on delete set null (reminder_task_id);
create index document_links_reminder_task_idx on public.document_links (client_id, reminder_task_id);

-- As 20261009191321_document_links_scope_values.sql, plus: once a link has a reminder, it is not pointed at another task (a deleted task
-- sets it null).
create or replace function private.document_links_guard_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if current_setting('role') = 'authenticated' then
      new.created_at := now();
    end if;
    return new;
  end if;
  if (new.client_id, new.contact_id, new.token_hash, new.created_by, new.created_at)
       is distinct from (old.client_id, old.contact_id, old.token_hash, old.created_by, old.created_at)
     or (new.opportunity_id is distinct from old.opportunity_id and new.opportunity_id is not null)
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or (new.uploads <> old.uploads and current_setting('role') = 'authenticated')
     or (old.reminder_task_id is not null and new.reminder_task_id is distinct from old.reminder_task_id and new.reminder_task_id is not null) then
    raise exception 'Only a link''s expiry changes, and a turned-off link stays off.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_links_guard_update() from public, anon, authenticated, service_role;

-- As 20261009191321_document_links_scope_values.sql, plus: the reminder task's id is kept on the link.
create or replace function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_token_hash bytea,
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
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
  end if;
  return v_link_id;
end;
$$;

revoke execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) to authenticated;

-- After any status change of a document or stip request: its link's reminder reads "Documents still missing: <needed or sent back> of
-- <all>", is done once nothing is missing, and opens again when a file is sent back. A link with no reminder (none asked for, or the task
-- deleted) is left alone. Definer: it writes the task whoever changed the status (the /d/ page's service role, a member's review).
create function private.document_link_reminder_sync() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_task_id bigint;
  v_missing bigint;
  v_total bigint;
begin
  select l.reminder_task_id into v_task_id from public.document_links l where l.client_id = new.client_id and l.id = new.link_id;
  if v_task_id is null then
    return null;
  end if;
  perform 1 from public.tasks t where t.client_id = new.client_id and t.id = v_task_id for update;
  select count(*) filter (where r.status in ('needed', 'replace')), count(*) into v_missing, v_total
  from public.document_requests r
  where r.client_id = new.client_id and r.link_id = new.link_id and r.kind in ('document', 'stip');
  update public.tasks t
  set title = format('Documents still missing: %s of %s', v_missing, v_total),
      done_at = case when v_missing = 0 then coalesce(t.done_at, now()) when new.status = 'replace' then null else t.done_at end
  where t.client_id = new.client_id and t.id = v_task_id;
  return null;
end;
$$;

revoke execute on function private.document_link_reminder_sync() from public, anon, authenticated, service_role;

create trigger document_link_reminder_sync after update of status on public.document_requests
  for each row when (old.status is distinct from new.status and new.kind in ('document', 'stip'))
  execute function private.document_link_reminder_sync();

-- ---------------------------------------------------------------- FR32: only someone who can open the file reviews it

-- As 20261009191321_document_links_scope_values.sql, plus: a member who changes a review (status, reason) needs the vault power on the
-- client (CR007), as document_request_review does.
create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
begin
  if tg_op = 'INSERT' then
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason, new.stip_id, new.offer_id) > 0) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and not private.authorization_scope_valid(new.scope) then
      raise exception 'a scope value is not valid' using errcode = '22023';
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
  if v_member and (new.status, new.reason) is distinct from (old.status, old.reason)
     and not (old.client_id in (select private.vault_client_ids())) then
    raise exception 'Only someone who can open the file reviews it.' using errcode = 'CR007';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;

-- As 20261009182838_document_links.sql, plus: CR007 unless the caller can open the client's files (FR32; client_powers, because this
-- invoker function cannot reach the private schema), and accepting needs the request's file stored (M2).
create or replace function public.document_request_review(p_request_id bigint, p_status text, p_reason text) returns void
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
  if not coalesce((select p.vault from public.client_powers(v_request.client_id) p), false) then
    raise exception 'only someone who can open the file reviews it' using errcode = 'CR007';
  end if;
  if coalesce(p_status, '') not in ('accepted', 'replace') or (p_status = 'replace' and v_reason is null)
     or v_request.kind not in ('document', 'stip') or v_request.status not in ('received', 'accepted', 'replace')
     or (p_status = 'accepted'
         and not exists (select 1 from public.vault_documents d
                         where d.client_id = v_request.client_id and d.id = v_request.vault_document_id and d.status = 'stored')) then
    raise exception 'accept a stored file, or ask to replace it with a reason' using errcode = '22023';
  end if;
  update public.document_requests r
  set status = p_status, reason = case when p_status = 'replace' then v_reason end
  where r.id = p_request_id;
end;
$$;

revoke execute on function public.document_request_review(bigint, text, text) from public, anon;
grant execute on function public.document_request_review(bigint, text, text) to authenticated;
