-- Funding & Credit pack Task 11, fix round 2 (re-review of 498acd9). Earlier migrations stay as committed; changed functions keep their
-- security mode, search_path and grants.
--  * Important: the values of the scope keys are checked in the database, not only the keys. private.authorization_scope_valid runs in
--    the member insert branch of document_requests_guard, so it also runs for every request document_link_create inserts (a member's
--    call; the function is security invoker, so its inserts are the member's); a bad value is 22023. target_client_id must be a client
--    the member reaches. Whether a lender id is one of the client's lenders waits for the lenders table (Task 18).
--  * The service role deletes no link and no request (cascades from the contact or client need no grant).
--  * A member's request insert has no stip_id or offer_id either; a document or stip item with a scope gets 22023 from
--    document_link_create.
--  * The request scope is at most 6000 bytes, so with the largest signer (200 characters of name and 320 of email, up to 4 bytes each)
--    and the deal id, a grant's scope stays under authorizations' 10000.
--  * A member's link insert takes created_at = now(), so the one-year expiry ceiling cannot be dodged with a later creation time.

-- ---------------------------------------------------------------- the scope values

-- True when each key present has a value of its type: target_client_id a number that is a client the caller reaches; reports a
-- boolean; pull_type "soft" or "hard"; lender_ids an array of positive whole numbers; lender_classes and data_classes arrays of at most
-- 20 strings of 1 to 60 characters; product and issuer strings of 1 to 120 characters; attested an object of whole cents from 0 to
-- 100,000,000,000 (its keys are document_requests_attested_check's). The keys themselves are authorization_scope_keys'.
-- Security definer (it reads private.accessible_client_ids for the caller's JWT); called only by document_requests_guard.
create function private.authorization_scope_valid(p_scope jsonb) returns boolean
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
      if jsonb_array_length(p_scope -> v_key) > 20
         or exists (select 1 from jsonb_array_elements(p_scope -> v_key) e
                    where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 60) then
        return false;
      end if;
    end if;
  end loop;
  foreach v_key in array array['product', 'issuer'] loop
    if p_scope ? v_key and (jsonb_typeof(p_scope -> v_key) <> 'string' or char_length(p_scope ->> v_key) not between 1 and 120) then
      return false;
    end if;
  end loop;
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

-- ---------------------------------------------------------------- the request guard

-- As 20261009185247_document_links_consent_integrity.sql, plus, for a member's insert: no stip_id or offer_id either (42501), and every
-- scope value of its type (authorization_scope_valid, else 22023).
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
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the link guard, now on insert too

-- As 20261009182838_document_links.sql on update. On insert, a member's link is created now, whatever created_at was sent, so the
-- one-year ceiling (document_links_expiry_ceiling_check) counts from the real creation time.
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
     or (new.uploads <> old.uploads and current_setting('role') = 'authenticated') then
    raise exception 'Only a link''s expiry changes, and a turned-off link stays off.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_links_guard_update() from public, anon, authenticated, service_role;

drop trigger document_links_guard_update on public.document_links;
create trigger document_links_guard_update before insert or update on public.document_links
  for each row execute function private.document_links_guard_update();

-- ---------------------------------------------------------------- grants and the scope cap

revoke delete on public.document_links, public.document_requests from service_role;

alter table public.document_requests drop constraint document_requests_scope_check;
alter table public.document_requests
  add constraint document_requests_scope_check check (jsonb_typeof(scope) = 'object' and octet_length(scope::text) <= 6000);

-- ---------------------------------------------------------------- document_link_create: a document's scope

-- As 20261009185247_document_links_consent_integrity.sql, except that every item's scope is checked against its allow-list (none for
-- documents and stips), so a document or stip with a scope also gets 22023; a scope that is not an object too. The values are
-- checked by document_requests_guard as the requests are inserted (22023).
create or replace function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_token_hash bytea,
  p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_scope jsonb;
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
            (select auth.uid()));
  end if;
  return v_link_id;
end;
$$;

revoke execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) to authenticated;
