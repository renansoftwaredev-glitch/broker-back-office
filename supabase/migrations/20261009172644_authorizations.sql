-- Funding & Credit pack Task 10 (spec §7 "Records", rule 5; CD §7, §11.1 G7, §11.3): authorization texts, authorization records and
-- the attestation lock.
--  * authorization_texts: the exact text a client agrees to, per client and kind, in numbered versions. Only owners publish (after MFA,
--    in their own name, with the text's SHA-256); a published version is never changed or deleted: the next one is a new row.
--  * authorizations: append-only for every API role, the service role included. A grant is written by the document link (Task 11,
--    link_authorize); a revocation is a new row pointing at its grant (authorization_revoke). No row is ever changed.
--  * private.authorization_in_force: the grant in force for a contact, kind and scope, for the definer functions of later tasks.
--  * lock_attested_figures: the client-stated revenue, income and debt a client attested on a deal change only to the newest
--    attestation's figures (CR021).
--  * Every publish, grant and revocation is audited (ruling FR4): authorization_text.published, authorization.granted|revoked.

-- ---------------------------------------------------------------- tables

-- AUTH_KINDS (src/lib/funding/authorizations.ts), in the order the link shows them.
create table public.authorization_texts (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts', 'privacy_notice',
                                     'report_import', 'share_summary')),
  version int not null default 1, -- always set by authorization_texts_version: the next number for the client and kind
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null check (char_length(body) between 1 and 20000),
  -- the policy checks it for members; the constraint holds it for the service role too
  body_sha256 bytea not null constraint authorization_texts_hash_check check (body_sha256 = sha256(convert_to(body, 'UTF8'))),
  counsel_reviewed_on date, -- null: not reviewed
  published_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint authorization_texts_client_kind_version_key unique (client_id, kind, version),
  constraint authorization_texts_client_id_id_key unique (client_id, id)
);

-- A grant (status granted: the text version and its hash, the scope, where and when) or a revocation (status revoked: revokes_id is the
-- grant, note is what staff recorded). contact_id and opportunity_id go null with their contact or deal, so the record outlives them
-- (spec §6: authorizations are kept 5 years); a client delete takes them. recorded_by null: the document link.
-- scope keys: lender_ids, lender_classes, data_classes, pull_type, product, issuer, attested, target_client_id, reports.
create table public.authorizations (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint,
  opportunity_id bigint,
  kind text not null check (kind in ('e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts', 'privacy_notice',
                                     'report_import', 'share_summary')),
  text_id bigint,
  text_sha256 bytea check (octet_length(text_sha256) = 32),
  status text not null check (status in ('granted', 'revoked')),
  revokes_id bigint,
  scope jsonb not null default '{}' check (jsonb_typeof(scope) = 'object' and octet_length(scope::text) <= 10000),
  ip text check (char_length(ip) <= 100),
  user_agent text check (char_length(user_agent) <= 400),
  note text check (char_length(note) <= 300),
  captured_at timestamptz not null default now(),
  recorded_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint authorizations_client_id_id_key unique (client_id, id),
  -- one revocation per grant (also the index of its foreign key)
  constraint authorizations_client_revokes_key unique (client_id, revokes_id),
  constraint authorizations_shape_check check (
    (status = 'granted' and revokes_id is null and text_id is not null and text_sha256 is not null)
    or (status = 'revoked' and revokes_id is not null)),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id),
  foreign key (client_id, text_id) references public.authorization_texts (client_id, id),
  foreign key (client_id, revokes_id) references public.authorizations (client_id, id)
);
create index authorizations_contact_kind_idx on public.authorizations (client_id, contact_id, kind); -- authorization_in_force
create index authorizations_opportunity_idx on public.authorizations (client_id, opportunity_id); -- lock_attested_figures
create index authorizations_text_idx on public.authorizations (client_id, text_id);

create trigger set_updated_at before update on public.authorization_texts for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.authorizations for each row execute function private.set_updated_at();

alter table public.authorization_texts enable row level security;
alter table public.authorizations enable row level security;

revoke all on public.authorization_texts, public.authorizations from anon, authenticated, service_role;
-- insert-only: a published version never changes
grant select, insert on public.authorization_texts to authenticated, service_role;
-- append-only for every API role: definer functions write it (the service role may insert, no role may change or delete a row)
grant select on public.authorizations to authenticated;
grant select, insert on public.authorizations to service_role;

create policy authorization_texts_select on public.authorization_texts for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
-- Owners of the client's agency, after MFA (agency_ids_with_role checks aal2), in their own name, with the text's own hash. The version
-- is set by the trigger below before this check runs.
create policy authorization_texts_insert on public.authorization_texts for insert to authenticated
  with check (
    client_id = any (array(select c.id from public.clients c where c.agency_id = any (array(select private.agency_ids_with_role(array['owner'])))))
    and published_by = (select auth.uid())
    and body_sha256 = sha256(convert_to(body, 'UTF8')));
create policy authorizations_select on public.authorizations for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
-- No write policy and no write grant for authenticated on authorizations: link_authorize (Task 11) and authorization_revoke write it.

-- ---------------------------------------------------------------- triggers (security definer, owned by postgres, FC1)

-- The version: the next number for the client and kind, whatever the caller sent.
-- ponytail: two publishes of one kind at the same moment get the same number; the unique key refuses the second (23505), which is then
-- published again. A per-kind lock if owners ever publish concurrently.
create function private.authorization_texts_version() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  select coalesce(max(t.version), 0) + 1 into new.version
  from public.authorization_texts t
  where t.client_id = new.client_id and t.kind = new.kind;
  return new;
end;
$$;

-- authorization_text.published (after: kind, version), authorization.granted|revoked (after: kind, and the grant a revocation revokes);
-- object the row's id, actor auth.uid() (null: the link or a script). Ids and codes only: never the text, the scope, the IP or a note.
create function private.audit_authorizations() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_text boolean := tg_table_name = 'authorization_texts';
begin
  perform private.audit(c.agency_id, new.client_id,
    case when v_text then 'authorization_text.published' else 'authorization.' || (v_row ->> 'status') end,
    case when v_text then 'authorization_text' else 'authorization' end,
    new.id::text, null,
    jsonb_strip_nulls(jsonb_build_object('kind', new.kind, 'version', v_row -> 'version', 'revokes_id', v_row -> 'revokes_id')),
    (select auth.uid()))
  from public.clients c
  where c.id = new.client_id;
  return null;
end;
$$;

revoke execute on function private.authorization_texts_version(), private.audit_authorizations() from public, anon, authenticated, service_role;

create trigger authorization_texts_version before insert on public.authorization_texts
  for each row execute function private.authorization_texts_version();
create trigger audit_authorizations after insert on public.authorization_texts
  for each row execute function private.audit_authorizations();
create trigger audit_authorizations after insert on public.authorizations
  for each row execute function private.audit_authorizations();
-- a revocation note is typed by staff: no SSN or card number (CR020, Task 2)
create trigger reject_sensitive before insert on public.authorizations
  for each row execute function private.reject_sensitive('note');

-- ---------------------------------------------------------------- authorization_in_force

-- The id of the newest grant of p_kind for the contact whose scope contains p_match and that no revocation points at; else null. A
-- credit pull must name its pull type, and only that type counts: a hard-pull grant does not stand in for a soft pull, nor the reverse.
-- Called only by definer functions (package_check, imports and hand-offs, later tasks), so it runs as their owner; no API role may call it.
create function private.authorization_in_force(p_client_id bigint, p_contact_id bigint, p_kind text, p_match jsonb) returns bigint
language sql stable set search_path = ''
as $$
  select a.id
  from public.authorizations a
  where a.client_id = p_client_id and a.contact_id = p_contact_id and a.kind = p_kind and a.status = 'granted'
    and a.scope @> p_match
    and (p_kind <> 'credit_pull' or a.scope -> 'pull_type' = p_match -> 'pull_type')
    and not exists (select 1 from public.authorizations r where r.client_id = a.client_id and r.revokes_id = a.id)
  order by a.captured_at desc, a.id desc
  limit 1;
$$;

revoke execute on function private.authorization_in_force(bigint, bigint, text, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- attestation lock (CR021)

-- Before an update of a deal's custom values: when the deal has an application grant in force with attested figures, each attested
-- figure (monthly_revenue_stated, annual_income_stated, monthly_debt_stated) that changes must change to the newest attestation's value,
-- else CR021. A figure the client did not attest, and every other field, changes freely. The lock reads the deal's own grants (the
-- same in-force rule as authorization_in_force, which is per contact): a contact's other deal has its own attestation. The link writes a
-- new attestation and then its figures to the deal, in one transaction (Task 11).
create function private.lock_attested_figures() returns trigger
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
    and not exists (select 1 from public.authorizations r where r.client_id = a.client_id and r.revokes_id = a.id)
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

create trigger lock_attested_figures before update of custom on public.opportunities
  for each row execute function private.lock_attested_figures();

-- ---------------------------------------------------------------- authorization_revoke (any member who reaches the client, after MFA)

-- Records the client's revocation of a grant: a new revoked row pointing at it, with the member as recorded_by and an optional note
-- (at most 300 characters, no sensitive number). Returns the new row's id. 42501 for a grant the caller cannot reach (or none); 22023
-- for a revocation, or a grant already revoked. The grant is locked first, so two revocations at once cannot both pass the check.
create function public.authorization_revoke(p_authorization_id bigint, p_note text) returns bigint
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
  return v_id;
end;
$$;

revoke execute on function public.authorization_revoke(bigint, text) from public, anon;
grant execute on function public.authorization_revoke(bigint, text) to authenticated;
