-- Automation engine Task 29, fix round 1 (review I1, M2, M3, M4, M7).
--  * a2p_registrations.fees_brand_type: the registration type the owner accepted the fees for, with the tick (I1): a later form of another
--    type is a new registration that needs a new tick. status_set_by / status_set_at: the member who said by hand what Twilio shows (M3;
--    EN123's fallback can open gate 5, so it is traceable). brand_resubmissions: how many times the brand was resubmitted (M7: Twilio says
--    the fourth may cost a fee, error 21724). The service role writes them all; members have no column grant.
--  * a2p_status_set re-created from its newest body (20261013060609_a2p.sql) (M2): for a client whose sending settings text through another
--    provider (GoHighLevel), it never takes gate 5's provider: it changes the status only when that status is already Twilio's, and else does
--    nothing. Grants restated.
--  * private.twilio_disconnected re-created from its newest body (20261013022932_twilio_own_account.sql) (M4): a Disconnect resets a Twilio
--    A2P status through a2p_status_set, so the client and the agency's onboarding deal are told "Not started". When the client itself is going
--    (a cascade from its own or its agency's delete) or is in Deleted, the status is reset directly, as before, and nothing is emitted.
--    Grants restated.

alter table public.a2p_registrations
  add column fees_brand_type text check (fees_brand_type in ('sole_proprietor', 'low_volume_standard', 'standard')),
  add column status_set_by uuid references auth.users (id) on delete set null,
  add column status_set_at timestamptz,
  add column brand_resubmissions int not null default 0 check (brand_resubmissions >= 0);
create index a2p_registrations_status_set_by_idx on public.a2p_registrations (status_set_by);

create or replace function public.a2p_status_set(p_client_id bigint, p_status text, p_label text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_changed boolean;
  v_deleted boolean;
  v_alert bigint;
  v_deal bigint;
  v_contact bigint;
  v_payload jsonb;
begin
  if p_status is null or p_status not in ('not_started', 'submitted', 'approved', 'rejected', 'suspended')
     or p_label is null or char_length(p_label) not between 1 and 40 then
    raise exception 'a known A2P status and its label' using errcode = '22023';
  end if;
  if exists (select 1 from public.messaging_settings s where s.client_id = p_client_id and s.sms_provider is distinct from 'twilio') then
    -- another provider texts for this client: only a status that is already Twilio's changes, and its provider stays
    update public.messaging_settings s set a2p_status = p_status
    where s.client_id = p_client_id and s.a2p_provider = 'twilio' and s.a2p_status is distinct from p_status
    returning true into v_changed;
  else
    insert into public.messaging_settings as s (client_id, a2p_status, a2p_provider)
    values (p_client_id, p_status, 'twilio')
    on conflict (client_id) do update set a2p_status = excluded.a2p_status, a2p_provider = excluded.a2p_provider
      where s.a2p_status is distinct from excluded.a2p_status or s.a2p_provider is distinct from excluded.a2p_provider
    returning true into v_changed;
  end if;
  if v_changed is null then
    return false;
  end if;

  select c.deleted_at is not null, a.alert_client_id into v_deleted, v_alert
  from public.clients c join public.agencies a on a.id = c.agency_id
  where c.id = p_client_id;
  if v_deleted then
    return true;
  end if;
  v_payload := jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('status_label', p_label));
  perform private.engine_emit(p_client_id, 'a2p.status_changed', 'client', p_client_id, null, v_payload);
  -- the onboarding deal, only when it is the alert client's own and that client is not in Deleted
  select o.id, o.contact_id into v_deal, v_contact
  from public.client_billing b
  join public.opportunities o on o.id = b.onboarding_opportunity_id and o.client_id = v_alert
  join public.clients ac on ac.id = o.client_id and ac.deleted_at is null
  where b.client_id = p_client_id;
  if v_deal is not null then
    perform private.engine_emit(v_alert, 'a2p.status_changed', 'opportunity', v_deal, v_contact, v_payload);
  end if;
  return true;
end;
$$;
revoke execute on function public.a2p_status_set(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.a2p_status_set(bigint, text, text) to service_role;

create or replace function private.twilio_disconnected() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.provider = 'twilio' then
    delete from public.phone_numbers n where n.client_id = old.client_id and n.provider = 'twilio';
    update public.messaging_settings s
    set twilio_account_sid = null,
        messaging_service_sid = null
    where s.client_id = old.client_id;
    -- a live client is told through a2p_status_set (it emits to the client and its onboarding deal); a client being deleted, or in
    -- Deleted, is reset directly (nothing may be emitted for a client on its way out)
    if exists (select 1 from public.clients c where c.id = old.client_id and c.deleted_at is null) then
      if exists (select 1 from public.messaging_settings s where s.client_id = old.client_id and s.a2p_provider = 'twilio') then
        perform public.a2p_status_set(old.client_id, 'not_started', 'Not started');
      end if;
    else
      update public.messaging_settings s set a2p_status = 'not_started' where s.client_id = old.client_id and s.a2p_provider = 'twilio';
    end if;
  end if;
  return old;
end;
$$;
revoke execute on function private.twilio_disconnected() from public, anon, authenticated, service_role;
