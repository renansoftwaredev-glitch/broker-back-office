-- Task SEC-2 (C595 m1, m2; C592). Earlier migrations stay as committed (G9): each changed function is re-created from its newest body with
-- only the change named, keeping its signature, security mode and search_path, its revokes and grants restated.
--  * m1, a fixed closing time: a void or uncollectible invoice and an expired estimate closed at their last change (updated_at), which a
--    recorded view, a Copy link or a reminder moves, so such a link could stay open for good. New invoices.status_changed_at is set only
--    when status changes (private.invoices_status_changed_at, before insert or update; any other value given is ignored), backfilled from
--    updated_at for rows already closed. private.invoice_link_gone (newest: 20261122053729_sec_1_fix_1.sql) counts from it for void,
--    uncollectible and expired, and for a paid or answered record with no paid_at or decided_at, in place of updated_at.
--  * m2, a rare deadlock (40P01) between link_key's first insert of a key (its foreign-key check locks the invoice FOR KEY SHARE) and
--    invoice_link_renew (FOR UPDATE, then the key upsert): public.invoice_link_renew (newest: 20261122041637_sec_1_links.sql),
--    public.invoice_issue_link and public.estimate_issue_link (20261122053729_sec_1_fix_1.sql) lock the row FOR NO KEY UPDATE instead,
--    which a foreign-key check does not wait on, and which still conflicts with itself, so issue and renew still wait for each other.
--  * C592, the Authorize.net pay link: /pay/<token> was the HMAC of the client and our reference alone, and the reference is guessable
--    (the idempotency key `invoice:<client>:<id>`, a booking's round), so a leaked LINK_TOKEN_SECRET opened any hosted pay page. Now each
--    reference has its own random key (32 bytes), held here only (private.anet_pay_keys, made by public.anet_pay_key when the link is
--    first made, so a retry of the same key gives the same link), and the link is the HMAC of the ids and that key. A reference an
--    Authorize.net invoice already carried with no key (made before SEC-2, or by the old code between a db push and its deploy) keeps its
--    old link. public.anet_pay_open: whether a /pay/ link may open (its invoice is there and its link has not closed, by the invoice
--    link's rule) and with which key. The key is kept by reference, not by invoice: a payment link's invoice row is written after its
--    link is made.

-- ---------------------------------------------------------------- m1: when the status last changed

alter table public.invoices add column status_changed_at timestamptz not null default now();
comment on column public.invoices.status_changed_at is 'When status last changed (set by trigger only): when a void, uncollectible or expired record closed.';

-- Rows already closed: their last change is the best record of it. set_updated_at is off for this one write so updated_at stays.
alter table public.invoices disable trigger set_updated_at;
update public.invoices set status_changed_at = updated_at where status in ('void', 'uncollectible', 'paid', 'accepted', 'declined', 'expired');
alter table public.invoices enable trigger set_updated_at;

create function private.invoices_status_changed_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_changed_at := now();
  else
    new.status_changed_at := old.status_changed_at;
  end if;
  return new;
end;
$$;
revoke execute on function private.invoices_status_changed_at() from public, anon, authenticated, service_role;
create trigger invoices_status_changed_at before insert or update on public.invoices
  for each row execute function private.invoices_status_changed_at();

-- As 20261122053729_sec_1_fix_1.sql, with status_changed_at in place of updated_at.
create or replace function private.invoice_link_gone(i public.invoices) returns boolean
language sql stable set search_path = ''
as $$
  select x.closed is not null
     and greatest(x.closed, (select k.created_at from private.invoice_link_keys k where k.invoice_id = i.id)) < now() - interval '30 days'
  from (select case
                 when i.status = 'paid' then coalesce(i.paid_at, i.status_changed_at)
                 when i.status in ('void', 'uncollectible') then i.status_changed_at
                 when i.status in ('accepted', 'declined') then coalesce(i.decided_at, i.status_changed_at)
                 when i.kind = 'estimate' and i.status in ('open', 'expired') and i.expires_on is not null
                   then (i.expires_on + 1)::timestamp at time zone (select c.timezone from public.clients c where c.id = i.client_id)
                 when i.status = 'expired' then i.status_changed_at
               end) x (closed);
$$;
revoke execute on function private.invoice_link_gone(public.invoices) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- m2: the row lock issue and renew share

-- As 20261122041637_sec_1_links.sql, with for no key update.
create or replace function public.invoice_link_renew(p_client_id bigint, p_invoice_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.invoices i
  where i.client_id = p_client_id and i.id = p_invoice_id and i.kind in ('invoice', 'estimate') and i.status not in ('draft', 'void')
  for no key update;
  if not found then
    raise exception 'not a sent invoice or estimate of this client' using errcode = '22023';
  end if;
  insert into private.invoice_link_keys (invoice_id, link_key) values (p_invoice_id, extensions.gen_random_bytes(32))
  on conflict (invoice_id) do update set link_key = excluded.link_key, created_at = now();
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true); -- invoices_guard_token's marker
  update public.invoices i set link_token_hash = null, link_issued_at = null where i.id = p_invoice_id;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.invoice_link_renew(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.invoice_link_renew(bigint, bigint) to service_role;

-- As 20261122053729_sec_1_fix_1.sql, with for no key update.
create or replace function public.invoice_issue_link(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  select * into i from public.invoices x
  where x.client_id = p_client_id and x.id = p_invoice_id and x.kind = 'invoice' and x.status <> 'void'
  for no key update;
  if not found then
    raise exception 'not an invoice of this client' using errcode = '22023';
  end if;
  perform private.link_issue_check(i, p_key);
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true);
  update public.invoices x set link_token_hash = p_token_hash, link_issued_at = now() where x.id = p_invoice_id;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.invoice_issue_link(bigint, bigint, bytea, text) from public, anon, authenticated;
grant execute on function public.invoice_issue_link(bigint, bigint, bytea, text) to service_role;

-- As 20261122053729_sec_1_fix_1.sql, with for no key update.
create or replace function public.estimate_issue_link(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  select * into i from public.invoices x
  where x.client_id = p_client_id and x.id = p_invoice_id and x.kind = 'estimate' and x.status <> 'void'
  for no key update;
  if not found then
    raise exception 'not an estimate of this client' using errcode = '22023';
  end if;
  perform private.link_issue_check(i, p_key);
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true);
  update public.invoices x set link_token_hash = p_token_hash, link_issued_at = now() where x.id = p_invoice_id;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.estimate_issue_link(bigint, bigint, bytea, text) from public, anon, authenticated;
grant execute on function public.estimate_issue_link(bigint, bigint, bytea, text) to service_role;

-- ---------------------------------------------------------------- C592: the Authorize.net pay link's key

create table private.anet_pay_keys (
  client_id bigint not null references public.clients (id) on delete cascade,
  ref text not null check (ref ~ '^T[0-9A-F]{19}$'),
  pay_key bytea not null check (octet_length(pay_key) = 32),
  created_at timestamptz not null default now(),
  primary key (client_id, ref)
);
revoke all on private.anet_pay_keys from public, anon, authenticated, service_role;

-- Our reference's key as 64 hex characters, made with its first link; null for a reference an Authorize.net invoice of the client already
-- carries with no key (its link, made before SEC-2, stays the HMAC of the ids alone). Not our reference: 22023.
create function public.anet_pay_key(p_client_id bigint, p_ref text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_key bytea;
begin
  if p_ref is null or p_ref !~ '^T[0-9A-F]{19}$' then
    raise exception 'not our reference' using errcode = '22023';
  end if;
  select k.pay_key into v_key from private.anet_pay_keys k where k.client_id = p_client_id and k.ref = p_ref;
  if v_key is null and not exists (select 1 from public.invoices i
                                   where i.client_id = p_client_id and i.provider = 'authorize_net' and i.provider_invoice_id = p_ref) then
    insert into private.anet_pay_keys (client_id, ref, pay_key) values (p_client_id, p_ref, extensions.gen_random_bytes(32))
    on conflict (client_id, ref) do nothing;
    select k.pay_key into v_key from private.anet_pay_keys k where k.client_id = p_client_id and k.ref = p_ref;
  end if;
  return encode(v_key, 'hex');
end;
$$;
revoke execute on function public.anet_pay_key(bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.anet_pay_key(bigint, text) to service_role;

-- Whether a /pay/ link for our reference may open: {key} (null: a link made before SEC-2), or null when no invoice of the client carries the
-- reference or its link closed (30 days after it was paid or closed, as its /i/ link: private.invoice_link_gone).
create function public.anet_pay_open(p_client_id bigint, p_ref text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('key', encode(k.pay_key, 'hex'))
  from public.invoices i
  left join private.anet_pay_keys k on k.client_id = i.client_id and k.ref = i.provider_invoice_id
  where i.client_id = p_client_id and i.provider = 'authorize_net' and i.provider_invoice_id = p_ref and not private.invoice_link_gone(i);
$$;
revoke execute on function public.anet_pay_open(bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.anet_pay_open(bigint, text) to service_role;
