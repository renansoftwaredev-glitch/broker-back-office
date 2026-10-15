-- Lead sources from other tools (engine Tasks 45 and 47): Zapier, Make, n8n and Google Ads lead forms post to an inbound endpoint made
-- with their preset.
--  * webhook_endpoint_create takes the preset's sender check at creation (progress.md carry → Tasks 45/47): Zapier, Make and n8n send the
--    key in the x-trifecta-key header, Google Ads in the payload's google_key. The table's own checks hold the values (auth_mode in the
--    list; a header-key endpoint names its header).
--  * webhook_delivery's lead.received carries the preset as its source (zapier, make, n8n, google_ads; any other endpoint stays "webhook"),
--    so "Only leads from" can pick one tool; and a test lead (Google's "Send test data", p_test) is saved but starts nothing: no event, and
--    it is not counted as a new lead.
-- Not re-created here: send_gate, call_record, health_check.

-- ---------------------------------------------------------------- webhook_endpoint_create

-- As in 20261011052947_connections_settings.sql, with p_auth_mode, p_header_name and p_payload_key_path.
drop function public.webhook_endpoint_create(bigint, text, text, text, text, boolean, text[]);
create function public.webhook_endpoint_create(p_client_id bigint, p_direction text, p_name text, p_url text default null, p_preset text default null,
                                               p_lead_source boolean default true, p_field_list text[] default null,
                                               p_auth_mode text default 'standard', p_header_name text default null,
                                               p_payload_key_path text default null)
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
  insert into public.webhook_endpoints as e (client_id, direction, name, public_id, url, preset, lead_source, field_list, auth_mode, header_name,
                                             payload_key_path)
  values (p_client_id, p_direction, p_name, v_public_id, p_url, p_preset, coalesce(p_lead_source, true), coalesce(p_field_list, '{}'),
          coalesce(p_auth_mode, 'standard'), p_header_name, p_payload_key_path)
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
revoke execute on function public.webhook_endpoint_create(bigint, text, text, text, text, boolean, text[], text, text, text) from public, anon;
grant execute on function public.webhook_endpoint_create(bigint, text, text, text, text, boolean, text[], text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- webhook_delivery

-- As in 20261011122555_engine_tags_on_create.sql, with the preset as the lead's source and p_test.
drop function public.webhook_delivery(bigint, bigint, text, jsonb, jsonb);
create function public.webhook_delivery(p_client_id bigint, p_endpoint_id bigint, p_external_id text, p_row jsonb, p_consents jsonb,
                                        p_test boolean default false)
returns table (contact_id bigint, event_id bigint, duplicate boolean, warnings text[])
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_lead boolean;
  v_kind text;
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
  select e.name, e.lead_source, coalesce(nullif(e.preset, 'generic'), 'webhook') into v_name, v_lead, v_kind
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
  -- a contact the delivery made is a new lead on the dashboard and HQ; an update, so it emits no contact.created (EN35). A test lead is not.
  if v_created and v_lead and not coalesce(p_test, false) then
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

  -- a test lead (Google's "Send test data") is saved and starts nothing: no workflow sends to a sample address
  if coalesce(p_test, false) then
    return query select v_contact, null::bigint, false, v_warnings;
    return;
  end if;

  v_event := public.engine_event_add(
    p_client_id, case when v_lead then 'lead.received' else 'webhook.received' end, v_source, p_external_id, 'contact', v_contact, v_contact,
    jsonb_build_object('match', jsonb_build_object('source', v_kind, 'endpoint_id', p_endpoint_id)
                                || case when v_created then '{"created": true}'::jsonb else '{}'::jsonb end));
  if v_event is null then
    -- only a writer outside this lock could have added it; roll the delivery back, and the sender's retry is answered as a duplicate
    raise exception 'delivery already recorded' using errcode = '40001';
  end if;
  -- EN69: a contact the delivery made with tags has each tag added, once, after the lead (the import inside emits nothing, EN35)
  if v_created then
    perform public.engine_event_add(p_client_id, 'contact.tag_added', 'db', gen_random_uuid()::text, 'contact', v_contact, v_contact,
                                    jsonb_build_object('match', jsonb_build_object('tag', t.tag)))
    from (select u.tag, min(u.n) as n from public.contacts c cross join unnest(c.tags) with ordinality as u (tag, n)
          where c.client_id = p_client_id and c.id = v_contact and u.tag is not null group by u.tag order by min(u.n)) as t;
  end if;
  return query select v_contact, v_event, false, v_warnings;
end;
$$;
revoke execute on function public.webhook_delivery(bigint, bigint, text, jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.webhook_delivery(bigint, bigint, text, jsonb, jsonb, boolean) to service_role;
