-- Automation engine Task 29: A2P 10DLC help for the client's own Twilio account (FR66, EN28; Rulings EN123-EN126).
--  * a2p_registrations: one per client. `form` holds the brand and campaign answers (an EIN, a representative's contact): owners and
--    admins only (staff never read it), who write `form` and `brand_type`; everything else (the fee tick, the SIDs Twilio showed, the
--    statuses read from Twilio or entered by the owner, the rejection codes) is written by the service role after the owner's or admin's
--    check in TypeScript. `steps` records each guided step: {"<step>": {"at": <time>, "read": <true when Twilio's API read it back>}}.
--    `mode` is 'guided' for every client today (EN123: no step of a separately owned account can be filed by API).
--  * client_billing.onboarding_opportunity_id: the client's onboarding deal in the agency's alert client (Task 21's agencies.alert_client_id).
--  * a2p_status_set (service role): sets gate 5's status (messaging_settings.a2p_status, a2p_provider 'twilio'); on a change it emits
--    a2p.status_changed in the client (subject client) and, when the agency's alert client holds the client's onboarding deal, in the alert
--    client (subject that deal), each with payload.vars.status_label ({{event.status_label}}). A Deleted client emits nothing, and a Deleted
--    alert client hears nothing (EN100-EN102). send_gate is not re-created: gate 5 already reads a2p_status and a2p_provider.

-- ---------------------------------------------------------------- the registration

create table public.a2p_registrations (
  client_id bigint primary key references public.clients (id) on delete cascade,
  form jsonb not null default '{}' check (jsonb_typeof(form) = 'object' and octet_length(form::text) <= 65536),
  brand_type text not null check (brand_type in ('sole_proprietor', 'low_volume_standard', 'standard')),
  mode text check (mode in ('api', 'guided')),
  steps jsonb not null default '{}' check (jsonb_typeof(steps) = 'object'),
  profile_sid text check (profile_sid ~ '^BU[0-9a-f]{32}$'),
  brand_sid text check (brand_sid ~ '^BN[0-9a-f]{32}$'),
  campaign_sid text check (campaign_sid ~ '^QE[0-9a-f]{32}$'),
  -- Twilio's own values (brand: PENDING, IN_REVIEW, APPROVED, FAILED, SUSPENDED, DELETION_*; campaign: PENDING, IN_PROGRESS, VERIFIED,
  -- FAILED, SUSPENDED), unchecked so a new value from Twilio never stops the daily read
  brand_status text check (char_length(brand_status) <= 40),
  brand_identity_status text check (char_length(brand_identity_status) <= 40),
  campaign_status text check (char_length(campaign_status) <= 40),
  rejection_codes text[] not null default '{}' check (cardinality(rejection_codes) <= 50),
  last_error_code text check (char_length(last_error_code) <= 64),
  fees_accepted_at timestamptz,
  fees_accepted_by uuid references auth.users (id) on delete set null,
  submitted_at timestamptz,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index a2p_registrations_fees_accepted_by_idx on public.a2p_registrations (fees_accepted_by);
create trigger set_updated_at before update on public.a2p_registrations for each row execute function private.set_updated_at();
comment on table public.a2p_registrations is
  'A client''s A2P 10DLC registration in its own Twilio account (engine Task 29). Owners and admins only; the form holds an EIN and a representative''s contact.';

alter table public.a2p_registrations enable row level security;
revoke all on public.a2p_registrations from anon, authenticated, service_role;
grant select on public.a2p_registrations to authenticated;
grant insert (client_id, form, brand_type) on public.a2p_registrations to authenticated;
grant update (form, brand_type) on public.a2p_registrations to authenticated;
grant select, insert, update, delete on public.a2p_registrations to service_role;
create policy a2p_registrations_select on public.a2p_registrations for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
create policy a2p_registrations_insert on public.a2p_registrations for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy a2p_registrations_update on public.a2p_registrations for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- the onboarding deal

alter table public.client_billing add column onboarding_opportunity_id bigint references public.opportunities (id) on delete set null;
create index client_billing_onboarding_opportunity_id_idx on public.client_billing (onboarding_opportunity_id);
comment on column public.client_billing.onboarding_opportunity_id is
  'The client''s onboarding deal in the agency''s alert client (engine Task 29): a2p_status_set tells it when the A2P status changes.';

-- ---------------------------------------------------------------- the status (service role)

create function public.a2p_status_set(p_client_id bigint, p_status text, p_label text) returns boolean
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
  insert into public.messaging_settings as s (client_id, a2p_status, a2p_provider)
  values (p_client_id, p_status, 'twilio')
  on conflict (client_id) do update set a2p_status = excluded.a2p_status, a2p_provider = excluded.a2p_provider
    where s.a2p_status is distinct from excluded.a2p_status or s.a2p_provider is distinct from excluded.a2p_provider
  returning true into v_changed;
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
