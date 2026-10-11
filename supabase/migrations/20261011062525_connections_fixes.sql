-- Automation engine Task 15, fix round 1. EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * EN59: an outbound endpoint's URL is a credential (a Zapier catch hook takes anything posted to it). Members lose column select on
--    webhook_endpoints.url; they read url_host, a stored generated column with the host alone. Owners and admins read the URLs through
--    webhook_endpoint_urls (require_client_admin, then aal2). Table-level select becomes column-level select on every other column.
--  * The edit audit (private.webhook_endpoint_updated, from 20261011052947_connections_settings.sql) leaves url_host out: it follows url.
--  * EN58 and the review's M5: webhook_delivery (from 20261011052947_connections_settings.sql) checks any consent that carries evidence,
--    transactional too, and trims every kind of whitespace (a form's "yes\t" is a yes); marketing consent still needs evidence. The
--    evidence kept is the value the form sent, redacted by the route.

-- ---------------------------------------------------------------- EN59: the outbound URL for owners and admins only

alter table public.webhook_endpoints
  add column url_host text generated always as (substring(url from '^https://(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]+)')) stored;

revoke select on public.webhook_endpoints from authenticated;
grant select (id, client_id, direction, name, public_id, url_host, preset, auth_mode, header_name, payload_key_path, id_path, mapping, field_list,
              enabled, lead_source, vault_secret_name, last_delivery_at, last_status, created_at, updated_at)
  on public.webhook_endpoints to authenticated;

-- Owners and admins, after MFA: the full address of each outbound endpoint of the client, to show and edit.
create function public.webhook_endpoint_urls(p_client_id bigint) returns table (id bigint, url text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  return query select e.id, e.url from public.webhook_endpoints e where e.client_id = p_client_id and e.direction = 'out' order by e.id;
end;
$$;
revoke execute on function public.webhook_endpoint_urls(bigint) from public, anon;
grant execute on function public.webhook_endpoint_urls(bigint) to authenticated;

-- ---------------------------------------------------------------- the edit audit leaves url_host out

-- As in 20261011052947_connections_settings.sql, with url_host among the columns left out.
create or replace function private.webhook_endpoint_updated() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_changed jsonb;
begin
  select jsonb_agg(n.key order by n.key) into v_changed
  from jsonb_each(to_jsonb(new)) n
  where n.key not in ('updated_at', 'last_delivery_at', 'last_status', 'vault_secret_name', 'url_host') and n.value is distinct from to_jsonb(old) -> n.key;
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

-- ---------------------------------------------------------------- EN58, M5: evidence checked whenever there is any

-- As in 20261011052947_connections_settings.sql, with the consent check widened.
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
    -- EN52, EN52b, EN58: evidence, when there is any, must be a yes (every kind of whitespace around it trimmed); marketing consent needs
    -- it. The evidence kept is what the form sent (redacted by the route), not the yes word alone.
    if (v_consent ->> 'purpose' = 'marketing' or coalesce(v_consent ->> 'evidence', '') <> '')
       and lower(btrim(coalesce(v_consent ->> 'evidence', ''), E' \t\r\n\f\v')) not in ('true', 'yes', 'on', '1', 'checked', 'agree', 'agreed') then
      v_warnings := array_append(v_warnings, 'Consent not recorded: the payload did not show it was given');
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

revoke execute on function public.webhook_delivery(bigint, bigint, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.webhook_delivery(bigint, bigint, text, jsonb, jsonb) to service_role;
