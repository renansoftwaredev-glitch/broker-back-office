-- Task ES-2a (rulings EN989-EN991): the signed copy's seal key, the public Verify lookup, and a hash chain over the signing events.
--  * private.signing_seal_keys: the install's own seal key (src/lib/signing/seal.ts), made on first use when no SEAL_P12_BASE64 is set. The
--    private key is stored sealed (AES-256-GCM) with a data key that the vault's KEK wraps, exactly as a vault file's key is kept: the KEK
--    lives only in the server's environment, so no database role can read the key in clear. The table is in the private schema with no
--    grant; two service-role functions read the current key and store a new one (the first one stored wins, under a lock, so two servers
--    making a key at once both use the same one).
--  * signing_verify: the Verify page's lookup by a file's SHA-256 (the browser hashes the file; only the hash is sent). It answers the
--    title, the status and how many signed, nothing else (no names, emails or business), and only for a client not deleted.
--  * signing_events gain request_id, chain_seq, prev_sha256 and sha256, filled by a trigger: each event's SHA-256 covers the one before it
--    in its request (an advisory lock per request orders them), so the certificate prints the chain head as the audit trail's fingerprint.
--    sha256 = SHA-256(prev_sha256 || UTF-8 of jsonb_build_array(client_id, request_id, signer_id, chain_seq, kind, at in UTC to the
--    microsecond, ip, user_agent, email, detail)::text). The events already recorded are chained in id order per request here.

create table private.signing_seal_keys (
  id bigint generated always as identity primary key,
  certificate_pem text not null check (char_length(certificate_pem) between 100 and 20000),
  sealed_key bytea not null check (octet_length(sealed_key) between 100 and 10000),
  wrapped_key bytea not null check (octet_length(wrapped_key) between 40 and 200),
  kek_version text not null check (kek_version ~ '^v[0-9]{1,3}$'),
  created_at timestamptz not null default now()
);
revoke all on private.signing_seal_keys from public, anon, authenticated, service_role;

create function public.signing_seal_key()
returns table (id bigint, certificate_pem text, sealed_key bytea, wrapped_key bytea, kek_version text)
language sql
stable
security definer
set search_path = ''
as $$
  select k.id, k.certificate_pem, k.sealed_key, k.wrapped_key, k.kek_version from private.signing_seal_keys k order by k.id desc limit 1;
$$;

create function public.signing_seal_key_put(p_certificate_pem text, p_sealed_key bytea, p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, certificate_pem text, sealed_key bytea, wrapped_key bytea, kek_version text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('signing_seal_key', 0));
  if not exists (select 1 from private.signing_seal_keys) then
    insert into private.signing_seal_keys (certificate_pem, sealed_key, wrapped_key, kek_version)
    values (p_certificate_pem, p_sealed_key, p_wrapped_key, p_kek_version);
  end if;
  return query select k.id, k.certificate_pem, k.sealed_key, k.wrapped_key, k.kek_version from private.signing_seal_keys k order by k.id desc limit 1;
end;
$$;

revoke execute on function public.signing_seal_key() from public, anon, authenticated;
revoke execute on function public.signing_seal_key_put(text, bytea, bytea, text) from public, anon, authenticated;
grant execute on function public.signing_seal_key() to service_role;
grant execute on function public.signing_seal_key_put(text, bytea, bytea, text) to service_role;

-- ---------------------------------------------------------------- the Verify page

create index signing_requests_signed_sha256_idx on public.signing_requests (signed_sha256) where signed_sha256 is not null;

create function public.signing_verify(p_sha256 bytea)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('title', r.title, 'status', r.status,
                            'signers', (select count(*) from public.signing_signers s where s.request_id = r.id and s.status = 'signed'))
  from public.signing_requests r
  join public.clients c on c.id = r.client_id and c.deleted_at is null
  where octet_length(p_sha256) = 32 and r.signed_sha256 = p_sha256
  order by r.id
  limit 1;
$$;

revoke execute on function public.signing_verify(bytea) from public, anon, authenticated;
grant execute on function public.signing_verify(bytea) to service_role;

-- ---------------------------------------------------------------- the events' hash chain

alter table public.signing_events
  add column request_id bigint,
  add column chain_seq integer,
  add column prev_sha256 bytea,
  add column sha256 bytea;

create function private.signing_event_hash(p_prev bytea, e public.signing_events)
returns bytea
language sql
stable
set search_path = ''
as $$
  select sha256(coalesce(p_prev, ''::bytea) || convert_to(jsonb_build_array(e.client_id, e.request_id, e.signer_id, e.chain_seq, e.kind,
                to_char(e.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), e.ip, e.user_agent, e.email, e.detail)::text, 'UTF8'));
$$;

-- every event the request records continues its chain, whoever inserts it
create function private.signing_events_chain()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev public.signing_events;
begin
  select s.request_id into new.request_id from public.signing_signers s where s.client_id = new.client_id and s.id = new.signer_id;
  perform pg_advisory_xact_lock(hashtextextended('signing_events_chain:' || new.request_id, 0));
  select e.* into v_prev from public.signing_events e where e.request_id = new.request_id order by e.chain_seq desc limit 1;
  new.chain_seq := coalesce(v_prev.chain_seq, 0) + 1;
  new.prev_sha256 := v_prev.sha256;
  new.sha256 := private.signing_event_hash(new.prev_sha256, new);
  return new;
end;
$$;

do $$
declare
  e record;
  v_request bigint;
  v_seq integer;
  v_prev bytea;
begin
  for e in select x.id, s.request_id from public.signing_events x join public.signing_signers s on s.client_id = x.client_id and s.id = x.signer_id
           order by s.request_id, x.id loop
    if v_request is distinct from e.request_id then
      v_request := e.request_id;
      v_seq := 0;
      v_prev := null;
    end if;
    v_seq := v_seq + 1;
    update public.signing_events x set request_id = e.request_id, chain_seq = v_seq, prev_sha256 = v_prev where x.id = e.id;
    update public.signing_events x set sha256 = private.signing_event_hash(v_prev, x) where x.id = e.id returning x.sha256 into v_prev;
  end loop;
end;
$$;

alter table public.signing_events
  alter column request_id set not null,
  alter column chain_seq set not null,
  alter column sha256 set not null,
  add constraint signing_events_sha256_check check (octet_length(sha256) = 32 and (prev_sha256 is null) = (chain_seq = 1));
create unique index signing_events_chain_idx on public.signing_events (request_id, chain_seq);
create trigger signing_events_chain before insert on public.signing_events for each row execute function private.signing_events_chain();
