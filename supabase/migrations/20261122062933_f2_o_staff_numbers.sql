-- Task F2-O (Rulings EN963, EN964): staff numbers, and a registered Messaging Service shared with GoHighLevel.
--  * phone_numbers.member_user_id: the team member a number is given to, or null (shared). Set only through phone_number_member_set (owners
--    and admins after MFA, as a number's name and default; PN001 for a number that is missing, another client's or unreachable; PN005 for
--    someone who does not reach the client), audited with the ids. Cleared when that person no longer reaches the client (they leave the
--    agency, their role changes, or their assignment goes): deferred triggers on agency_members and client_assignments, so a role change
--    that deletes assignments before it sets the new role is judged once, at the end of the transaction.
--  * public.call_number_member (service role): who a call to a member's number rings first, and how (browser or cell, as their My calls
--    settings say; a cell only when the client's call rule allows it, as forward numbers are checked by ring_to).
--  * messaging_settings.twilio_service_shared: the client texts through an existing registered Messaging Service of its account (EN964),
--    which the CRM only reads (its inbound settings are another app's, GoHighLevel's); false for the CRM's own "Trifecta <client id>".
--  * private.twilio_number_moves: a number moved from that shared service's other app to the CRM, with what its own SMS and voice settings
--    were before (URLs, methods and app SIDs) and whether the CRM added it to the service. Kept until the number is moved back (or put back
--    at Disconnect), so a number is always restored exactly as it was. Not tied to phone_numbers: a Disconnect deletes those rows, and the
--    stored settings must outlive it. Three definer functions for the service role, after the owner's or admin's check in TypeScript:
--    save (the first stored settings are kept; a second press never stores what the CRM already set), list, and drop; save and drop audit.

-- ---------------------------------------------------------------- staff numbers

alter table public.phone_numbers add column member_user_id uuid references auth.users (id) on delete set null;
create index phone_numbers_member_user_id_idx on public.phone_numbers (member_user_id) where member_user_id is not null;
comment on column public.phone_numbers.member_user_id is
  'The team member this number is given to (F2-O, EN963): their calls and typed texts go out from it first, calls to it ring them first, '
  'texts to it reach them. Null: shared. Written only by phone_number_member_set; cleared when they no longer reach the client.';

-- Gives the number to someone who reaches the client, or to no one (null).
create function public.phone_number_member_set(p_phone_number_id bigint, p_user_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint := private.phone_number_reached(p_phone_number_id);
begin
  if p_user_id is not null and v_client not in (select private.client_ids_of(p_user_id)) then
    raise exception 'not on this client''s team' using errcode = 'PN005';
  end if;
  update public.phone_numbers n set member_user_id = p_user_id where n.id = p_phone_number_id and n.member_user_id is distinct from p_user_id;
  if found then
    perform private.audit(c.agency_id, c.id, 'messaging.number_member_set', 'phone_number', p_phone_number_id::text, null,
                          jsonb_build_object('member_user_id', p_user_id), (select auth.uid()))
    from public.clients c
    where c.id = v_client;
  end if;
end;
$$;
revoke execute on function public.phone_number_member_set(bigint, uuid) from public, anon, service_role;
grant execute on function public.phone_number_member_set(bigint, uuid) to authenticated;

-- A member left (agency_members deleted or its role changed) or an assignment went: their numbers on clients they no longer reach are shared.
create function private.phone_numbers_member_left() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.phone_numbers n set member_user_id = null
  where n.member_user_id = old.user_id
    and n.client_id in (select c.id from public.clients c where c.agency_id = old.agency_id)
    and n.client_id not in (select private.client_ids_of(old.user_id));
  return null;
end;
$$;
revoke execute on function private.phone_numbers_member_left() from public, anon, authenticated, service_role;

create constraint trigger phone_numbers_member_left after delete on public.client_assignments
  deferrable initially deferred for each row execute function private.phone_numbers_member_left();
create constraint trigger phone_numbers_member_left after delete or update of role on public.agency_members
  deferrable initially deferred for each row execute function private.phone_numbers_member_left();

-- Who a call to this number rings first: {user_id, browser, cell} while it is given to someone who reaches the client and has My calls
-- settings; null otherwise.
create function public.call_number_member(p_client_id bigint, p_phone_number_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', s.user_id,
    'browser', s.mode in ('browser', 'both'),
    'cell', case when s.mode in ('phone', 'both') and s.cell_e164 is not null
                  and not private.call_refused(s.cell_e164, coalesce((select m.calls_abroad from public.messaging_settings m where m.client_id = p_client_id), false))
                 then s.cell_e164 end)
  from public.phone_numbers n
  join public.user_call_settings s on s.user_id = n.member_user_id
  where n.id = p_phone_number_id and n.client_id = p_client_id
    and p_client_id in (select private.client_ids_of(n.member_user_id));
$$;
revoke execute on function public.call_number_member(bigint, bigint) from public, anon, authenticated;
grant execute on function public.call_number_member(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- a registered Messaging Service shared with GoHighLevel

alter table public.messaging_settings add column twilio_service_shared boolean not null default false;
comment on column public.messaging_settings.twilio_service_shared is
  'F2-O (EN964): messaging_service_sid is an existing registered service of the account, shared with another app. The CRM never changes '
  'its inbound settings; its A2P status is read from its campaign; only numbers moved to the CRM text from here.';

create table private.twilio_number_moves (
  client_id bigint not null references public.clients (id) on delete cascade,
  provider_ref text not null check (provider_ref ~ '^PN[0-9a-f]{32}$'),
  e164 text not null check (e164 ~ '^\+[1-9][0-9]{1,14}$'),
  -- the number's own settings before the move, as Twilio gave them (sms_url ... voice_application_sid, status_callback_method)
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  added_to_service boolean not null,
  created_at timestamptz not null default now(),
  primary key (client_id, provider_ref)
);
alter table private.twilio_number_moves enable row level security;
revoke all on private.twilio_number_moves from public, anon, authenticated, service_role;

-- True when stored now; false when this number's move is already stored (its first settings stay).
create function public.twilio_number_move_save(p_client_id bigint, p_provider_ref text, p_e164 text, p_before jsonb, p_added boolean, p_actor uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.twilio_number_moves (client_id, provider_ref, e164, before, added_to_service)
  values (p_client_id, p_provider_ref, p_e164, p_before, p_added)
  on conflict (client_id, provider_ref) do nothing;
  if not found then
    return false;
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.number_moved', 'phone_number', p_provider_ref, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
  return true;
end;
$$;
revoke execute on function public.twilio_number_move_save(bigint, text, text, jsonb, boolean, uuid) from public, anon, authenticated;
grant execute on function public.twilio_number_move_save(bigint, text, text, jsonb, boolean, uuid) to service_role;

create function public.twilio_number_moves_of(p_client_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('provider_ref', m.provider_ref, 'e164', m.e164, 'before', m.before, 'added', m.added_to_service)
                            order by m.created_at, m.provider_ref), '[]'::jsonb)
  from private.twilio_number_moves m
  where m.client_id = p_client_id;
$$;
revoke execute on function public.twilio_number_moves_of(bigint) from public, anon, authenticated;
grant execute on function public.twilio_number_moves_of(bigint) to service_role;

-- True when a stored move was dropped (the number was put back).
create function public.twilio_number_move_drop(p_client_id bigint, p_provider_ref text, p_actor uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.twilio_number_moves m where m.client_id = p_client_id and m.provider_ref = p_provider_ref;
  if not found then
    return false;
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.number_moved_back', 'phone_number', p_provider_ref, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
  return true;
end;
$$;
revoke execute on function public.twilio_number_move_drop(bigint, text, uuid) from public, anon, authenticated;
grant execute on function public.twilio_number_move_drop(bigint, text, uuid) to service_role;
