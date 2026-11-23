-- Carries sweep 1 (Ruling EN1023), the database half.
--  * C594: public.invoice_issue_token and public.estimate_issue_token (3 arguments, 20261122053729_sec_1_fix_1.sql) are dropped. They were
--    kept for the old code between the SEC-1 db push and its deploy (Release 10.14, live since 2026-11-22); nothing in the app, the scripts
--    or any SQL body calls them (only pgTAP did, now on the 4-argument invoice_issue_link and estimate_issue_link).
--  * C598: public.booking_pay_legacy (newest: 20261122053729_sec_1_fix_1.sql) also opens a paid booking made between the SEC-1 push and its
--    deploy that has no change link: 10.13's public booking page gave it a pay link before any change link. Bounded by the new code's first
--    appointment key: an appointment made after that came from the new code, which keys every link it makes.
--  * C597: public.anet_pay_rekey gives an Authorize.net invoice's reference a new /pay/ key and its Pay button (hosted_url) the new link
--    made with it, in one write, so "Make a new link" turns off the /pay/ link too (SEC-2 review m2). A reference with no key (a link made
--    before SEC-2) gets one, so its old link, the secret's HMAC alone, stops as well.
--  * C607: public.link_identity_state (newest: 20261122240000_es_2a_fix_3.sql) adds "passed_demo": true once this browser passed with a
--    demo code shown on the page (a demo client), so the portal no longer says "the code we emailed" (the key is left out otherwise).
--  * C611: owners are alerted (and get a task) when a member without the money grant changes the email or phone of a contact on our own
--    funding client (private.own_funding_client): workflow sends and retries read the address at send time. The alert names who changed
--    what, never an address or a number.
--  * C603: a stored account number on a contact changes only after a person recorded a call-back to the contact's number on file within
--    the last 24 hours (public.vault_callback_record: who called, when, the number on file; one call-back, one change). The only path
--    that changes a stored account number is public.vault_value_set (newest: 20261009151253_vault_hardening.sql; the portal, the reviews
--    and the partner portal take an SSN, an ITIN, an EIN or a date of birth only), re-created here with the check.

-- ---------------------------------------------------------------- C594

drop function public.invoice_issue_token(bigint, bigint, bytea);
drop function public.estimate_issue_token(bigint, bigint, bytea);

-- ---------------------------------------------------------------- C598

-- As 20261122053729_sec_1_fix_1.sql, with the third case.
create or replace function public.booking_pay_legacy(p_client_id bigint, p_appointment_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.appointments a
                 where a.client_id = p_client_id and a.id = p_appointment_id
                   and (a.created_at < (select s.since from private.link_keys_since s)
                        or (not exists (select 1 from private.appointment_link_keys k where k.appointment_id = a.id)
                            and (exists (select 1 from private.booking_changes b where b.appointment_id = a.id)
                                 -- C598: made before the new code's first key (none made yet: the window has no end, so none)
                                 or a.created_at < (select min(k.created_at) from private.appointment_link_keys k)))));
$$;
revoke execute on function public.booking_pay_legacy(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_legacy(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- C597

-- The invoice's reference gets p_key (64 hex characters, made by the server) as its /pay/ key, and the invoice the link made with it, under
-- the invoice row's lock. A sent Authorize.net invoice of the client only (not a draft, not void): 22023.
create function public.anet_pay_rekey(p_client_id bigint, p_invoice_id bigint, p_key text, p_url text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ref text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then
    raise exception 'not a pay key' using errcode = '22023';
  end if;
  select i.provider_invoice_id into v_ref from public.invoices i
  where i.client_id = p_client_id and i.id = p_invoice_id and i.provider = 'authorize_net' and i.provider_invoice_id ~ '^T[0-9A-F]{19}$'
    and i.status not in ('draft', 'void')
  for no key update;
  if not found then
    raise exception 'not a sent Authorize.net invoice of this client' using errcode = '22023';
  end if;
  insert into private.anet_pay_keys (client_id, ref, pay_key) values (p_client_id, v_ref, decode(p_key, 'hex'))
  on conflict (client_id, ref) do update set pay_key = excluded.pay_key, created_at = now();
  update public.invoices i set hosted_url = p_url where i.id = p_invoice_id;
end;
$$;
revoke execute on function public.anet_pay_rekey(bigint, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.anet_pay_rekey(bigint, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- C607

-- As 20261122240000_es_2a_fix_3.sql, plus passed_demo once passed with a demo code.
CREATE OR REPLACE FUNCTION public.link_identity_state(p_client_id bigint, p_token_hash bytea, p_session_hash bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_link public.document_links := private.document_link_by_token(p_client_id, p_token_hash);
  i private.link_identities;
  v_locked boolean;
  v_mine boolean;
  v_live boolean;
  v_passed boolean;
begin
  if v_link.id is null then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select x.* into i from private.link_identities x where x.link_id = v_link.id;
  -- G1: locked when this token was issued at or before the link's floor (the latest lock); the live code and the pass are the token's (N1)
  v_locked := i.locked_at is not null and private.link_token_issued(v_link, p_token_hash) <= i.locked_at;
  v_mine := i.link_id is not null and i.link_hash = p_token_hash and not v_locked;
  v_live := v_mine and i.code_hash is not null and i.code_expires_at > now();
  v_passed := v_mine and p_session_hash is not null and i.session_hash is not distinct from p_session_hash and i.session_expires_at > now();
  return jsonb_build_object(
    'passed', v_passed,
    'locked', v_locked,
    'code_live', v_live,
    'demo', v_live and i.code_demo, -- I1: the live code is shown on screen (a typed demo client)
    'salt', encode(case when v_live then i.code_salt end, 'hex'),
    'tries_left', case when v_locked then 0 when i.link_id is null then 5 else greatest(0, 5 - i.tries) end,
    'email', (select nullif(btrim(k.email), '') from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id))
    || case when v_passed and i.passed_demo then '{"passed_demo": true}'::jsonb else '{}'::jsonb end; -- C607
end;
$function$;

-- ---------------------------------------------------------------- C611

-- After a contact's email or phone changes: when a signed-in member without the money grant changed it on our own funding client, each
-- owner of the agency gets an alert (one per change) and a task on the contact (one per owner and contact, naming the newest change,
-- opened again if done). The server's own writes (no signed-in user: sync, the service role's imports) and other clients are left alone.
create function private.contact_address_alert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_who text;
  v_what text;
  v_whom text;
begin
  if v_user is null or not private.own_funding_client(new.client_id) or private.money_reader(new.client_id) then
    return null;
  end if;
  v_who := coalesce((select left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 100) from auth.users u where u.id = v_user), 'A team member');
  v_what := case when new.email is distinct from old.email and new.phone is distinct from old.phone then 'email and phone'
                 when new.email is distinct from old.email then 'email' else 'phone' end;
  v_whom := coalesce(nullif(btrim(concat_ws(' ', btrim(new.first_name), btrim(new.last_name))), ''), 'a contact');
  perform public.notification_add(new.client_id, m.user_id, format('%s changed the %s of %s', v_who, v_what, v_whom),
                                  '/clients/' || new.client_id || '/contacts/' || new.id,
                                  'contact_address:' || new.id || ':' || m.user_id || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint)
  from public.agency_members m join public.clients c on c.agency_id = m.agency_id
  where c.id = new.client_id and m.role = 'owner';
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, engine_key)
  select new.client_id, new.id, left(format('Check the %s change on %s (by %s)', v_what, v_whom, v_who), 200), now(), m.user_id,
         'contact_address:' || new.id || ':' || m.user_id
  from public.agency_members m join public.clients c on c.agency_id = m.agency_id
  where c.id = new.client_id and m.role = 'owner'
  on conflict (client_id, engine_key) do update set title = excluded.title, due_at = excluded.due_at, done_at = null;
  return null;
end;
$$;
revoke execute on function private.contact_address_alert() from public, anon, authenticated, service_role;
create trigger contacts_address_alert after update of email, phone on public.contacts
  for each row when (old.email is distinct from new.email or old.phone is distinct from new.phone)
  execute function private.contact_address_alert();

-- ---------------------------------------------------------------- C603

-- One row per call-back a person recorded: who called, when, and the contact's number on file then. Used by the one change it allows.
create table private.vault_callbacks (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  contact_id bigint not null,
  phone text not null,
  called_by uuid not null, -- no foreign key: the record outlives the account
  called_at timestamptz not null default now(),
  used_at timestamptz,
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);
create index vault_callbacks_contact_idx on private.vault_callbacks (client_id, contact_id, called_at desc);
revoke all on private.vault_callbacks from public, anon, authenticated, service_role;

-- A call-back to the contact's number on file, recorded by the signed-in person: those who may replace a stored number (the vault power,
-- CR007). No number on file: VT002. Returns the number's last four and when.
create function public.vault_callback_record(p_client_id bigint, p_contact_id bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text;
  v_at timestamptz := now();
begin
  perform private.require_client_access(p_client_id);
  if p_client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can replace a stored value.' using errcode = 'CR007';
  end if;
  select nullif(btrim(k.phone), '') into v_phone from public.contacts k where k.client_id = p_client_id and k.id = p_contact_id;
  if v_phone is null then
    raise exception 'no phone number on file for this contact' using errcode = 'VT002';
  end if;
  insert into private.vault_callbacks (client_id, contact_id, phone, called_by, called_at) values (p_client_id, p_contact_id, v_phone, (select auth.uid()), v_at);
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'vault.callback', 'contact', p_contact_id::text, null,
                        jsonb_build_object('phone_last4', right(v_phone, 4)), (select auth.uid()));
  return jsonb_build_object('phone_last4', right(v_phone, 4), 'called_at', v_at);
end;
$$;
revoke execute on function public.vault_callback_record(bigint, bigint) from public, anon, service_role;
grant execute on function public.vault_callback_record(bigint, bigint) to authenticated;

-- As 20261009151253_vault_hardening.sql, plus C603: a stored account number of a contact is replaced only with an unused call-back of the
-- last 24 hours, which it uses (VT001 otherwise).
create or replace function public.vault_value_set(p_client_id bigint, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea,
  p_wrapped_key bytea, p_kek_version text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_held boolean;
  v_action text := 'replace';
  v_callback bigint;
begin
  perform private.require_client_access(p_client_id);

  select v.id, v.legal_hold into v_id, v_held
  from public.vault_values v
  where v.client_id = p_client_id and v.contact_id is not distinct from p_contact_id and v.kind = p_kind
  for update;
  if v_id is not null
     and exists (select 1 from private.vault_secrets s where s.value_id = v_id)
     and p_client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can replace a stored value.' using errcode = 'CR007';
  end if;
  if v_held then
    raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
  end if;
  -- C603: a stored account number changes only after a recorded call-back to the contact's number on file
  if p_kind = 'account_number' and p_contact_id is not null and v_id is not null and exists (select 1 from private.vault_secrets s where s.value_id = v_id) then
    select b.id into v_callback from private.vault_callbacks b
    where b.client_id = p_client_id and b.contact_id = p_contact_id and b.used_at is null and b.called_at > now() - interval '24 hours'
    order by b.called_at desc limit 1
    for update;
    if v_callback is null then
      raise exception 'a stored account number changes only after a recorded call-back' using errcode = 'VT001';
    end if;
    update private.vault_callbacks b set used_at = now() where b.id = v_callback;
  end if;

  if v_id is null then
    v_action := 'upload';
    insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
    values (p_client_id, p_contact_id, p_kind, p_last4, current_date, (select auth.uid()))
    returning id into v_id;
  else
    update public.vault_values v
    set last4 = p_last4, received_on = current_date, updated_by = (select auth.uid()), disposed_at = null
    where v.id = v_id;
  end if;

  -- a disposed value has no secret row any more, so this is an insert or an update
  insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  values (p_client_id, v_id, p_wrapped_key, p_ciphertext, p_kek_version)
  on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, (select auth.uid()), 'value', v_id, v_action);
  return v_id;
end;
$$;
revoke execute on function public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text) from public, anon;
grant execute on function public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text) to authenticated;
