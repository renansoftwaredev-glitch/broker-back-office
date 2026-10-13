-- Automation engine Task 27: the client's own Twilio account (FR66, EN28), its numbers, and the generic disconnect (Task 26's interface,
-- built here first, EN99).
--  * Each client connects its own upgraded Twilio account and pays Twilio directly: no parent account, no subaccounts. The subaccount
--    column becomes the client's own Account SID. Two clients may share one Twilio account (EN28 6), each with its own Messaging Service.
--  * phone_numbers: the client's Twilio numbers that text through Trifecta. Members read them; the engine writes them (service role)
--    after the owner's or admin's check in TypeScript.
--  * Deleting a twilio connection (Disconnect) deletes the Auth Token (Task 5's trigger), the client's numbers here, its account and
--    service ids, and a Twilio A2P state (the registration belongs to the account). The service and the numbers stay in the client's own
--    Twilio account, which owns them.
--  * connection_disconnect: owners and admins, after MFA; one audit row with the provider only.
--  * twilio_number_bought: a number bought in the app, recorded with its audit row (ids only); service role only.

-- ---------------------------------------------------------------- the account columns

alter table public.messaging_settings rename column twilio_subaccount_sid to twilio_account_sid;
alter table public.messaging_settings
  add constraint messaging_settings_twilio_account_sid_check check (twilio_account_sid is null or twilio_account_sid ~ '^AC[0-9a-f]{32}$');
create index messaging_settings_twilio_account_sid_idx on public.messaging_settings (twilio_account_sid);
-- one Messaging Service per Trifecta client (two clients may share a Twilio account, never a service)
create unique index messaging_settings_messaging_service_sid_key on public.messaging_settings (messaging_service_sid);

-- ---------------------------------------------------------------- phone_numbers

create table public.phone_numbers (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  provider text not null check (provider = 'twilio'),
  e164 text not null check (e164 ~ '^\+[1-9][0-9]{1,14}$'),
  -- the provider's own id of the number (Twilio's PN… SID)
  provider_ref text not null,
  bought_in_app boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  -- a number belongs to one client
  unique (provider, provider_ref)
);
create index phone_numbers_client_id_idx on public.phone_numbers (client_id);
create trigger set_updated_at before update on public.phone_numbers for each row execute function private.set_updated_at();

alter table public.phone_numbers enable row level security;
revoke all on public.phone_numbers from anon, authenticated, service_role;
grant select on public.phone_numbers to authenticated;
grant select, insert, update, delete on public.phone_numbers to service_role;
create policy phone_numbers_select on public.phone_numbers for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- a twilio connection deleted

create function private.twilio_disconnected() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.provider = 'twilio' then
    delete from public.phone_numbers n where n.client_id = old.client_id and n.provider = 'twilio';
    update public.messaging_settings s
    set twilio_account_sid = null,
        messaging_service_sid = null,
        a2p_status = case when s.a2p_provider = 'twilio' then 'not_started' else s.a2p_status end
    where s.client_id = old.client_id;
  end if;
  return old;
end;
$$;
revoke execute on function private.twilio_disconnected() from public, anon, authenticated, service_role;

create trigger twilio_disconnected after delete on public.connections
  for each row when (old.provider = 'twilio') execute function private.twilio_disconnected();

-- ---------------------------------------------------------------- connection_disconnect (Task 26's interface)

create function public.connection_disconnect(p_client_id bigint, p_provider text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- the delete triggers remove the Vault secret (and, for Twilio, the numbers and the account ids) in this transaction
  delete from public.connections c where c.client_id = p_client_id and c.provider = p_provider returning c.id into v_id;
  if v_id is null then
    return false;
  end if;
  perform private.audit(c.agency_id, c.id, 'connection.disconnected', 'connection', v_id::text, null,
                        jsonb_build_object('provider', p_provider), (select auth.uid()))
  from public.clients c
  where c.id = p_client_id;
  return true;
end;
$$;
revoke execute on function public.connection_disconnect(bigint, text) from public, anon, service_role;
grant execute on function public.connection_disconnect(bigint, text) to authenticated;

-- ---------------------------------------------------------------- a number bought in the app (service role)

create function public.twilio_number_bought(p_client_id bigint, p_e164 text, p_provider_ref text, p_actor uuid) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.phone_numbers (client_id, provider, e164, provider_ref, bought_in_app)
  values (p_client_id, 'twilio', p_e164, p_provider_ref, true)
  returning id into v_id;
  perform private.audit(c.agency_id, c.id, 'messaging.number_bought', 'phone_number', v_id::text, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
  return v_id;
end;
$$;
revoke execute on function public.twilio_number_bought(bigint, text, text, uuid) from public, anon, authenticated;
grant execute on function public.twilio_number_bought(bigint, text, text, uuid) to service_role;
