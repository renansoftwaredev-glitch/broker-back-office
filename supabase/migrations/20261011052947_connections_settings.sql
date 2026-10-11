-- Automation engine Task 15: the Connections and Closed days settings pages. EN13: re-stamped before the engine merges; nothing depends on
-- the stamp.
--  * clients.booking_url / review_url are copied verbatim into customer texts: an https link with no spaces, at most 2,048 characters
--    (carry 2; the action checks the same first).
--  * webhook_endpoints, the editor's path (carry 3): owners and admins also set lead_source and auth_mode (column grants, like the other
--    editable columns); a header-key endpoint names its header; webhook_endpoint_create takes the "These are leads" flag and an outbound
--    endpoint's values to send (two more arguments with defaults, so earlier calls keep working; the old signature is dropped first),
--    so the secret it returns is never lost to a second write that fails. Body from
--    20261011005114_webhook_endpoints.sql (its only one), the insert alone changed.
--  * updated_at on an endpoint moves for an edit only (carry 6): the route's status line (last_delivery_at, last_status, written on every
--    delivery, 401s included) leaves it alone, like Task 13's workflows trigger. Nothing uses an endpoint's updated_at for optimistic
--    concurrency either: its editor saves last-write-wins.
--  * Every edit of an endpoint is audited (carry 7): webhook.updated with the endpoint id and the names of the columns that changed,
--    never a value (an outbound URL can carry a secret path; spec §11).
--  * webhook_delivery (EN52, EN52b; carry 5): a marketing consent is recorded only with proof, a positive answer at the mapping's
--    evidence path (true, yes, on, 1, checked, agree, agreed, any case); the TypeScript mapping already sends only those, and this is
--    the database's own check. Body from 20261011011955_webhook_delivery.sql (its only one), one block added.

-- ---------------------------------------------------------------- booking and review links (carry 2)

alter table public.clients
  drop constraint clients_booking_url_check,
  add constraint clients_booking_url_check check (booking_url is null or (booking_url ~ '^https://\S+$' and char_length(booking_url) <= 2048)),
  drop constraint clients_review_url_check,
  add constraint clients_review_url_check check (review_url is null or (review_url ~ '^https://\S+$' and char_length(review_url) <= 2048));

-- ---------------------------------------------------------------- webhook endpoints: the editor's columns (carry 3)

grant update (lead_source, auth_mode) on public.webhook_endpoints to authenticated;
alter table public.webhook_endpoints
  add constraint webhook_endpoints_header_key_check check (auth_mode <> 'header_key' or header_name is not null);

drop function public.webhook_endpoint_create(bigint, text, text, text, text);
-- As in 20261011005114_webhook_endpoints.sql, with p_lead_source (default true: "These are leads" is ticked by default) and p_field_list.
create function public.webhook_endpoint_create(p_client_id bigint, p_direction text, p_name text, p_url text default null, p_preset text default null,
                                               p_lead_source boolean default true, p_field_list text[] default null)
returns table (id bigint, public_id text, secret text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_public_id text;
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'base64');
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_direction = 'in' then
    v_public_id := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
  end if;
  insert into public.webhook_endpoints as e (client_id, direction, name, public_id, url, preset, lead_source, field_list)
  values (p_client_id, p_direction, p_name, v_public_id, p_url, p_preset, coalesce(p_lead_source, true), coalesce(p_field_list, '{}'))
  returning e.id into v_id;
  update public.webhook_endpoints e set vault_secret_name = 'conn_hook_' || v_id where e.id = v_id;
  perform public.connection_secret_store(p_client_id, 'conn_hook_' || v_id, v_secret);
  perform private.audit(c.agency_id, c.id, 'webhook.created', 'webhook_endpoint', v_id::text, null, jsonb_build_object('direction', p_direction),
                        (select auth.uid()))
  from public.clients c
  where c.id = p_client_id;
  return query select v_id, v_public_id, v_secret;
end;
$$;

revoke execute on function public.webhook_endpoint_create(bigint, text, text, text, text, boolean, text[]) from public, anon;
grant execute on function public.webhook_endpoint_create(bigint, text, text, text, text, boolean, text[]) to authenticated, service_role;

-- ---------------------------------------------------------------- updated_at for edits only (carry 6)

drop trigger set_updated_at on public.webhook_endpoints;
create trigger set_updated_at before update on public.webhook_endpoints for each row
  when ((to_jsonb(old) - array['last_delivery_at', 'last_status', 'updated_at']) is distinct from (to_jsonb(new) - array['last_delivery_at', 'last_status', 'updated_at']))
  execute function private.set_updated_at();

-- ---------------------------------------------------------------- every edit audited, by column name only (carry 7)

-- Security definer, owned by postgres: audit_log is closed to the roles that edit endpoints. vault_secret_name is left out: it is set once,
-- by webhook_endpoint_create, in the statement after the insert, and the table's check ties it to the id.
create function private.webhook_endpoint_updated() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_changed jsonb;
begin
  select jsonb_agg(n.key order by n.key) into v_changed
  from jsonb_each(to_jsonb(new)) n
  where n.key not in ('updated_at', 'last_delivery_at', 'last_status', 'vault_secret_name') and n.value is distinct from to_jsonb(old) -> n.key;
  if v_changed is null then
    return null;
  end if;
  perform private.audit(c.agency_id, c.id, 'webhook.updated', 'webhook_endpoint', new.id::text, null, jsonb_build_object('changed', v_changed),
                        (select auth.uid()))
  from public.clients c
  where c.id = new.client_id;
  return null;
end;
$$;
revoke execute on function private.webhook_endpoint_updated() from public, anon, authenticated, service_role;

create trigger webhook_endpoint_updated after update on public.webhook_endpoints for each row
  when ((to_jsonb(old) - array['last_delivery_at', 'last_status', 'updated_at', 'vault_secret_name'])
        is distinct from (to_jsonb(new) - array['last_delivery_at', 'last_status', 'updated_at', 'vault_secret_name']))
  execute function private.webhook_endpoint_updated();

-- ---------------------------------------------------------------- marketing consent needs proof (EN52, EN52b; carry 5)

-- As in 20261011011955_webhook_delivery.sql, with the marketing check just before a consent row is written.
create or replace function public.webhook_delivery(p_client_id bigint, p_endpoint_id bigint, p_external_id text, p_row jsonb, p_consents jsonb)
returns table (contact_id bigint, event_id bigint, duplicate boolean, warnings text[])
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_lead boolean;
  v_source text := 'hook:' || p_endpoint_id;
  v_contact bigint;
  v_created boolean;
  v_phone text;
  v_email text;
  v_consent jsonb;
  v_channel text;
  v_warnings text[] := '{}';
  v_event bigint;
begin
  select e.name, e.lead_source into v_name, v_lead
  from public.webhook_endpoints e
  where e.id = p_endpoint_id and e.client_id = p_client_id and e.direction = 'in' and e.enabled;
  if not found or p_external_id is null or char_length(p_external_id) not between 1 and 200 then
    raise exception 'not a delivery to an inbound endpoint of this client' using errcode = '22023';
  end if;

  -- one delivery of an id at a time: a redelivery waits for the first, then finds its event and writes nothing (EN47)
  perform pg_advisory_xact_lock(hashtextextended('webhook_delivery:' || p_client_id || ':' || v_source || ':' || p_external_id, 0));
  if exists (select 1 from private.automation_events a where a.client_id = p_client_id and a.source = v_source and a.external_id = p_external_id) then
    return query select null::bigint, null::bigint, true, v_warnings;
    return;
  end if;

  select r.contact_id, r.created into v_contact, v_created
  from public.import_contacts(p_client_id, jsonb_build_array(p_row), true) r;
  if v_contact is null then
    raise exception 'the lead was not saved' using errcode = '22023';
  end if;
  -- a contact the delivery made is a new lead on the dashboard and HQ; an update, so it emits no contact.created (EN35)
  if v_created and v_lead then
    update public.contacts c set imported_at = null where c.client_id = p_client_id and c.id = v_contact;
  end if;

  -- EN48: consent for the address the lead gave, never for one the contact already had (fill-only keeps a stored phone or email)
  select c.phone, c.email into v_phone, v_email from public.contacts c where c.client_id = p_client_id and c.id = v_contact;
  for v_consent in select x.value from jsonb_array_elements(coalesce(p_consents, '[]'::jsonb)) x loop
    v_channel := v_consent ->> 'channel';
    if v_channel = 'sms' then
      if nullif(btrim(p_row ->> 'phone'), '') is null or v_phone is distinct from btrim(p_row ->> 'phone') then
        v_warnings := array_append(v_warnings, 'SMS consent not recorded: the contact''s number is not the one sent');
        continue;
      end if;
    elsif v_channel = 'email' then
      if nullif(btrim(p_row ->> 'email'), '') is null or lower(v_email) is distinct from lower(btrim(p_row ->> 'email')) then
        v_warnings := array_append(v_warnings, 'Email consent not recorded: the contact''s email is not the one sent');
        continue;
      end if;
    else
      raise exception 'consent is for sms or email' using errcode = '22023';
    end if;
    -- EN52, EN52b: marketing consent needs proof, a positive answer at the mapping's evidence path; anything else is no consent
    if v_consent ->> 'purpose' = 'marketing'
       and lower(btrim(coalesce(v_consent ->> 'evidence', ''))) not in ('true', 'yes', 'on', '1', 'checked', 'agree', 'agreed') then
      v_warnings := array_append(v_warnings, 'Marketing consent not recorded: the payload did not show it was given');
      continue;
    end if;
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    values (p_client_id, v_contact, v_channel, v_consent ->> 'purpose', 'granted', 'webhook:' || v_name, nullif(v_consent ->> 'evidence', ''));
  end loop;

  v_event := public.engine_event_add(
    p_client_id, case when v_lead then 'lead.received' else 'webhook.received' end, v_source, p_external_id, 'contact', v_contact, v_contact,
    jsonb_build_object('match', jsonb_build_object('source', 'webhook', 'endpoint_id', p_endpoint_id)
                                || case when v_created then '{"created": true}'::jsonb else '{}'::jsonb end));
  if v_event is null then
    -- only a writer outside this lock could have added it; roll the delivery back, and the sender's retry is answered as a duplicate
    raise exception 'delivery already recorded' using errcode = '40001';
  end if;
  return query select v_contact, v_event, false, v_warnings;
end;
$$;
