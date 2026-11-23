-- ES-2a fix round 1 (ruling EN995), items 4 and 12.
--
--  * Item 4 (security review M4): signing_requests.sealed says whether the stored signed copy carries the PAdES seal. Every copy stored from
--    now on is sealed (src/lib/signing/steps.ts seals before signing_complete stores signed_sha256, and a failed seal stores nothing), so
--    the flag is set when signed_sha256 is first stored; a copy signed before this migration keeps false. signing_verify answers it, so the
--    Verify page says "exactly as it was sealed" only for a sealed copy. The server never sees the file, so this is never read from it.
--  * Item 12 (review m6): signing_audit_head gives the certificate the request's chain head and the count of all its events, computed here
--    (the app read at most 2000 events).

alter table public.signing_requests add column sealed boolean not null default false;
comment on column public.signing_requests.sealed is
  'ES-2a fix round 1: the stored signed copy carries the PAdES seal (set when signed_sha256 is stored; false for copies signed before the seal shipped)';

create function private.signing_requests_sealed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.signed_sha256 is not null and new.signed_sha256 is distinct from old.signed_sha256 then
    new.sealed := true;
  end if;
  return new;
end;
$$;
revoke execute on function private.signing_requests_sealed() from public, anon, authenticated;

create trigger signing_requests_sealed before update of signed_sha256 on public.signing_requests
  for each row execute function private.signing_requests_sealed();

-- signing_verify (20261122140000_es_2a_seal.sql), with 'sealed' added to its answer
create or replace function public.signing_verify(p_sha256 bytea)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object('title', r.title, 'status', r.status,
                            'signers', (select count(*) from public.signing_signers s where s.request_id = r.id and s.status = 'signed'),
                            'sealed', r.sealed)
  from public.signing_requests r
  join public.clients c on c.id = r.client_id and c.deleted_at is null
  where octet_length(p_sha256) = 32 and r.signed_sha256 = p_sha256
  order by r.id
  limit 1;
$$;

-- The certificate's audit trail fingerprint (item 12): the newest event's SHA-256 (the chain head the last signature's event continues)
-- and how many events the request has, or null when it has none. Service role only (the last signer's sign step).
create function public.signing_audit_head(p_client_id bigint, p_request_id bigint)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object('sha256', encode(h.sha256, 'hex'),
                            'events', (select count(*) from public.signing_events e where e.request_id = p_request_id and e.client_id = p_client_id))
  from (select e.sha256 from public.signing_events e
        where e.request_id = p_request_id and e.client_id = p_client_id
        order by e.chain_seq desc
        limit 1) h;
$$;
revoke execute on function public.signing_audit_head(bigint, bigint) from public, anon, authenticated;
grant execute on function public.signing_audit_head(bigint, bigint) to service_role;
