-- Funding & Credit pack Task 10, fix round 1 (review of b34f530). Adds to 20261009172644_authorizations.sql, which stays as committed.
--  * I1, ruling FR7 in the database: an owner publishes a text only for a client on the funding or credit-repair pack.
--  * I2, ruling FR25: a revocation withdraws every earlier grant of its kind, per contact (authorization_in_force) and per deal (the
--    attestation lock), not only the grant it points at. A grant given after the revocation counts again.
--  * Two publishes of one kind at the same moment wait for each other, so both get a number (no 23505).
--  * A grant names a text of its own kind and carries that text's hash (foreign key).
--  * Ruling FR26: authorizations are kept 5 years (spec §6: TSR 310.5, CR §2.2): a client, or an agency, with one captured in the last
--    5 years cannot be deleted (55000). A demo workspace can (npm run demo:reset): its records are not real consents.

-- ---------------------------------------------------------------- I1: funding and credit-repair clients only

alter policy authorization_texts_insert on public.authorization_texts
  with check (
    client_id = any (array(select c.id from public.clients c
                           where c.pack_key in ('funding', 'credit-repair')
                             and c.agency_id = any (array(select private.agency_ids_with_role(array['owner'])))))
    and published_by = (select auth.uid())
    and body_sha256 = sha256(convert_to(body, 'UTF8')));

-- ---------------------------------------------------------------- I2: a revocation withdraws every earlier grant (FR25)

-- As 20261009172644, except the revocation check: a grant is withdrawn by a revocation pointing at it, or by any revocation of the same
-- contact and kind captured after it.
create or replace function private.authorization_in_force(p_client_id bigint, p_contact_id bigint, p_kind text, p_match jsonb) returns bigint
language sql stable set search_path = ''
as $$
  select a.id
  from public.authorizations a
  where a.client_id = p_client_id and a.contact_id = p_contact_id and a.kind = p_kind and a.status = 'granted'
    and a.scope @> p_match
    and (p_kind <> 'credit_pull' or a.scope -> 'pull_type' = p_match -> 'pull_type')
    and not exists (select 1 from public.authorizations r
                    where r.client_id = a.client_id and r.status = 'revoked'
                      and (r.revokes_id = a.id or (r.contact_id = a.contact_id and r.kind = a.kind and r.captured_at > a.captured_at)))
  order by a.captured_at desc, a.id desc
  limit 1;
$$;

revoke execute on function private.authorization_in_force(bigint, bigint, text, jsonb) from public, anon, authenticated, service_role;

-- As 20261009172644, except the revocation check, per deal: a revoked application grant of the deal withdraws every earlier one of it.
create or replace function private.lock_attested_figures() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_attested jsonb;
  v_key text;
begin
  select a.scope -> 'attested' into v_attested
  from public.authorizations a
  where a.client_id = new.client_id and a.opportunity_id = new.id and a.kind = 'application' and a.status = 'granted'
    and jsonb_typeof(a.scope -> 'attested') = 'object'
    and not exists (select 1 from public.authorizations r
                    where r.client_id = a.client_id and r.status = 'revoked'
                      and (r.revokes_id = a.id or (r.opportunity_id = a.opportunity_id and r.kind = 'application' and r.captured_at > a.captured_at)))
  order by a.captured_at desc, a.id desc
  limit 1;

  foreach v_key in array array['monthly_revenue_stated', 'annual_income_stated', 'monthly_debt_stated'] loop
    if v_attested ? v_key
       and new.custom -> v_key is distinct from old.custom -> v_key
       and new.custom -> v_key is distinct from v_attested -> v_key then
      raise exception 'These figures were attested by the client. Ask the client to attest the new figures.' using errcode = 'CR021';
    end if;
  end loop;
  return new;
end;
$$;

revoke execute on function private.lock_attested_figures() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- concurrent publishes

-- As 20261009172644, after a per-client-and-kind lock held to the end of the transaction: a second publish of the same kind waits, then
-- reads the first one's version (each statement of this function takes a new snapshot) and takes the next number.
create or replace function private.authorization_texts_version() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.client_id || ':' || new.kind, 0));
  select coalesce(max(t.version), 0) + 1 into new.version
  from public.authorization_texts t
  where t.client_id = new.client_id and t.kind = new.kind;
  return new;
end;
$$;

revoke execute on function private.authorization_texts_version() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a grant's text is of its kind, with its hash

-- Revocations have no text (null text_id and text_sha256), so the key is not checked for them.
alter table public.authorization_texts
  add constraint authorization_texts_client_id_id_kind_hash_key unique (client_id, id, kind, body_sha256);
alter table public.authorizations drop constraint authorizations_client_id_text_id_fkey;
alter table public.authorizations
  add constraint authorizations_text_fkey foreign key (client_id, text_id, kind, text_sha256)
    references public.authorization_texts (client_id, id, kind, body_sha256);
drop index public.authorizations_text_idx;
create index authorizations_text_idx on public.authorizations (client_id, text_id, kind, text_sha256);

-- ---------------------------------------------------------------- FR26: kept 5 years

-- A client with an authorization captured in the last 5 years cannot be deleted. One deleted with its agency passes here: the agency's
-- own guard (below) has decided, and the agency's row is gone by the time its clients are.
create function private.authorizations_guard_client_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.agencies g where g.id = old.agency_id)
     and exists (select 1 from public.authorizations a where a.client_id = old.id and a.captured_at > now() - interval '5 years') then
    raise exception 'This client has authorizations that must be kept for 5 years.' using errcode = '55000';
  end if;
  return old;
end;
$$;

-- An agency with such a client cannot be deleted either, unless it is a demo workspace.
create function private.authorizations_guard_agency_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not old.is_demo
     and exists (select 1 from public.authorizations a join public.clients c on c.id = a.client_id
                 where c.agency_id = old.id and a.captured_at > now() - interval '5 years') then
    raise exception 'This agency has authorizations that must be kept for 5 years.' using errcode = '55000';
  end if;
  return old;
end;
$$;

revoke execute on function private.authorizations_guard_client_delete(), private.authorizations_guard_agency_delete()
  from public, anon, authenticated, service_role;

create trigger authorizations_guard_delete before delete on public.clients
  for each row execute function private.authorizations_guard_client_delete();
create trigger authorizations_guard_delete before delete on public.agencies
  for each row execute function private.authorizations_guard_agency_delete();
