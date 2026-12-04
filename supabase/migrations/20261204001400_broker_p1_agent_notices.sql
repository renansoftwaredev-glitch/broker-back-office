-- Broker P1 Task 8 (spec 6.3): the agent's emails, through an outbox the engine tick drains, so an email survives a failed send and never
-- goes twice. One notice per event on a file the agent sent (a referral with the agent's person on it; a public-link referral gets none):
--   received        the file came in (either way: a new deal, or a known business waiting as a claim)
--   waiting_on      a stip was asked of the owner on the file's link: {title}
--   offer           an offer was published: {amount_cents, term_months, payment_cents, payment_frequency}, never the lender
--   funded          the file funded: {amount_cents}
--   commission_paid one of the agent's commission lines on the file was paid: {amount_cents}
-- Each notice's key is unique, so a repeat (an offer published again, say) makes none. The tick claims up to N unsent notices with a
-- two-minute lease (partner_notices_claim) and marks each sent, or counts the try and keeps the error code (partner_notice_done); after 5
-- tries a notice is left.

create table public.partner_notices (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  referral_id bigint not null,
  kind text not null check (kind in ('received', 'waiting_on', 'offer', 'funded', 'commission_paid')),
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 2000),
  key text not null unique check (char_length(key) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  locked_until timestamptz,
  sent_at timestamptz,
  tries integer not null default 0 check (tries >= 0),
  last_error text check (char_length(last_error) <= 64),
  unique (client_id, id),
  foreign key (client_id, referral_id) references public.referrals (client_id, id) on delete cascade
);
create index partner_notices_referral_idx on public.partner_notices (client_id, referral_id);
create index partner_notices_unsent_idx on public.partner_notices (created_at) where sent_at is null;
create trigger set_updated_at before update on public.partner_notices for each row execute function private.set_updated_at();
alter table public.partner_notices enable row level security;
revoke all on public.partner_notices from anon, authenticated, service_role;
grant select, insert, update, delete on public.partner_notices to service_role;
-- no policy and no privilege for anon or authenticated: the outbox is the service role's only

-- One notice for a file the agent sent, if it is one.
create function private.partner_notice(p_client_id bigint, p_referral_id bigint, p_kind text, p_detail jsonb, p_key text) returns void
language sql set search_path = ''
as $$
  insert into public.partner_notices (client_id, referral_id, kind, detail, key)
  select r.client_id, r.id, p_kind, p_detail, p_key from public.referrals r
  where r.client_id = p_client_id and r.id = p_referral_id and r.partner_user_id is not null
  on conflict (key) do nothing;
$$;
revoke execute on function private.partner_notice(bigint, bigint, text, jsonb, text) from public, anon, authenticated, service_role;

create function private.partner_notice_referral() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.partner_notice(new.client_id, new.id, 'received', '{}', 'received:' || new.id);
  elsif new.funded_at is not null and old.funded_at is null and new.opportunity_id is not null then
    perform private.partner_notice(new.client_id, new.id, 'funded',
      jsonb_build_object('amount_cents', (select (o.custom ->> 'funded_amount')::bigint from public.opportunities o where o.client_id = new.client_id and o.id = new.opportunity_id)),
      'funded:' || new.id);
  end if;
  return null;
end;
$$;
create trigger partner_notice_referral after insert or update of funded_at on public.referrals
  for each row execute function private.partner_notice_referral();

create function private.partner_notice_stip() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind = 'stip' then
    perform private.partner_notice(r.client_id, r.id, 'waiting_on', jsonb_build_object('title', new.title), 'waiting_on:' || new.id)
    from public.document_links l join public.referrals r on r.client_id = l.client_id and r.opportunity_id = l.opportunity_id
    where l.client_id = new.client_id and l.id = new.link_id;
  end if;
  return null;
end;
$$;
create trigger partner_notice_stip after insert on public.document_requests
  for each row execute function private.partner_notice_stip();

create function private.partner_notice_offer() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.published_at is not null and (tg_op = 'INSERT' or old.published_at is null) then
    perform private.partner_notice(r.client_id, r.id, 'offer',
      jsonb_build_object('amount_cents', new.amount_cents, 'term_months', new.term_months, 'payment_cents', new.payment_cents, 'payment_frequency', new.payment_frequency),
      'offer:' || new.id)
    from public.referrals r where r.client_id = new.client_id and r.opportunity_id = new.opportunity_id;
  end if;
  return null;
end;
$$;
create trigger partner_notice_offer after insert or update of published_at on public.offers
  for each row execute function private.partner_notice_offer();

create function private.partner_notice_commission() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') and new.referral_id is not null then
    perform private.partner_notice(new.client_id, new.referral_id, 'commission_paid', jsonb_build_object('amount_cents', new.amount_cents), 'commission_paid:' || new.id);
  end if;
  return null;
end;
$$;
create trigger partner_notice_commission after insert or update of status on public.commission_lines
  for each row execute function private.partner_notice_commission();

revoke execute on function private.partner_notice_referral(), private.partner_notice_stip(), private.partner_notice_offer(), private.partner_notice_commission()
  from public, anon, authenticated, service_role;

-- The tick's claim: unsent notices with fewer than 5 tries and no live lease, oldest first, each leased for two minutes, with the agent's
-- address and name, the business, the program and its code (the file page's address).
create function public.partner_notices_claim(p_limit integer)
returns table (id bigint, client_id bigint, referral_id bigint, kind text, detail jsonb, to_email text, person text, business text, program text, code text)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  with due as (
    select n.id from public.partner_notices n
    where n.sent_at is null and n.tries < 5 and (n.locked_until is null or n.locked_until < now())
    order by n.created_at, n.id
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
    for update skip locked
  ), leased as (
    update public.partner_notices n set locked_until = now() + interval '2 minutes' from due where n.id = due.id returning n.*
  )
  select l.id, l.client_id, l.referral_id, l.kind, l.detail, u.email, u.name, r.business_name, p.name, p.code
  from leased l
  join public.referrals r on r.client_id = l.client_id and r.id = l.referral_id
  join public.partner_users u on u.client_id = r.client_id and u.id = r.partner_user_id
  join public.partner_programs p on p.client_id = l.client_id;
end;
$$;

create function public.partner_notice_done(p_id bigint, p_sent boolean, p_error text) returns void
language sql security definer set search_path = ''
as $$
  update public.partner_notices n
  set sent_at = case when p_sent then now() end, tries = n.tries + case when p_sent then 0 else 1 end,
      last_error = case when p_sent then null else left(coalesce(p_error, 'SEND_FAILED'), 64) end, locked_until = null
  where n.id = p_id and n.sent_at is null;
$$;

revoke execute on function public.partner_notices_claim(integer), public.partner_notice_done(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.partner_notices_claim(integer), public.partner_notice_done(bigint, boolean, text) to service_role;
