-- Funding & Credit pack Task 13: the staff side of the document link. Earlier migrations stay as committed; changed functions keep their
-- security mode, search_path and grants (restated).
--  * Ruling FR28: a scope carries the names the client is shown, snapshotted when the link is made. share_summary gets target_name, the
--    receiving business's name, which must equal that client's name (authorization_scope_valid, run by document_requests_guard for every
--    request a member inserts, document_link_create's included: 22023). Lender names (lender_names) come with the lenders table
--    (Tasks 18 and 23); until then a box naming lender ids cannot be ticked (Task 12, describeScope).
--  * No box without its recipient: the scope keys each kind of authorization must hold (authorization_scope_required), a table check
--    for every writer (23514):
--      e_records, fee_terms, texts, privacy_notice, report_import: none (the business named on the page receives it)
--      data_sharing: lender_classes (Tasks 18/23 may add lender_names)
--      credit_pull: none (the business pulls; the kind of pull is required by the staff action, not here)
--      application: issuer (Tasks 18/23 may accept lender_names instead)
--      share_summary: target_client_id and target_name
--    A list of names (lender_classes, data_classes) is never empty, and a name is never blank (22023), so a required key always names
--    someone.
--  * Ruling FR25 at the revoke: a grant that a later revocation of its contact and kind already withdrew cannot be revoked again (22023),
--    because the new revocation would also withdraw any grant given since.

-- ---------------------------------------------------------------- the allow-list gains target_name (FR28)

-- As 20261009185247_document_links_consent_integrity.sql, plus target_name for share_summary. src/lib/funding/authorizations.ts keeps a
-- copy (AUTH_SCOPE_KEYS), tied to this function by tests/integration/document-link.test.ts.
create or replace function public.authorization_scope_keys(p_kind text) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case p_kind
    when 'data_sharing' then array['data_classes', 'lender_classes', 'lender_ids']
    when 'credit_pull' then array['pull_type']
    when 'application' then array['attested', 'issuer', 'lender_ids', 'product']
    when 'share_summary' then array['reports', 'target_client_id', 'target_name']
    else array[]::text[]
  end;
$$;

revoke execute on function public.authorization_scope_keys(text) from public, anon;
grant execute on function public.authorization_scope_keys(text) to authenticated, service_role;

-- the check reads the function: dropped and added again, so every stored row is checked against the new list
alter table public.document_requests drop constraint document_requests_scope_keys_check;
alter table public.document_requests
  add constraint document_requests_scope_keys_check check (scope - public.authorization_scope_keys(authorization_kind) = '{}'::jsonb);

-- ---------------------------------------------------------------- the recipient each kind must name

-- The scope keys an authorization request of this kind must hold (see the header). AUTH_SCOPE_REQUIRED in
-- src/lib/funding/authorizations.ts is its copy, tied by the same test. Members and the service role execute it: the check runs it.
create function public.authorization_scope_required(p_kind text) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case p_kind
    when 'data_sharing' then array['lender_classes']
    when 'application' then array['issuer']
    when 'share_summary' then array['target_client_id', 'target_name']
    else array[]::text[]
  end;
$$;

revoke execute on function public.authorization_scope_required(text) from public, anon;
grant execute on function public.authorization_scope_required(text) to authenticated, service_role;

alter table public.document_requests
  add constraint document_requests_scope_required_check
  check (authorization_kind is null or scope ?& public.authorization_scope_required(authorization_kind));

-- ---------------------------------------------------------------- the scope values: target_name, no empty list, no blank name

-- As 20261009191321_document_links_scope_values.sql, plus: target_name a string of 1 to 200 characters (not blank) that, with
-- target_client_id, is that client's name; lender_classes and data_classes never empty, and none of their entries, product or issuer
-- blank. Security definer (it reads private.accessible_client_ids and public.clients for the caller); called only by
-- document_requests_guard.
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

-- ---------------------------------------------------------------- FR25 at the revoke

-- As 20261009185247_document_links_consent_integrity.sql, plus: a grant already withdrawn by a later revocation of the same contact and
-- kind (ruling FR25, as private.authorization_in_force reads it) is refused like one revoked directly (22023).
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
     or exists (select 1 from public.authorizations r
                where r.client_id = v_grant.client_id and r.status = 'revoked'
                  and (r.revokes_id = v_grant.id
                       or (r.contact_id = v_grant.contact_id and r.kind = v_grant.kind and r.captured_at > v_grant.captured_at))) then
    raise exception 'only a grant still in force can be revoked' using errcode = '22023';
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
