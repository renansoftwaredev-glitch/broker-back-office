-- Webhooks in, fix round 1 (engine Task 11). EN13: this migration is re-stamped before the engine merges.
--  * EN47: public.webhook_delivery does a whole delivery in one transaction, under an advisory lock on (client, source, external id),
--    and looks for the delivery's event FIRST. A redelivery writes nothing: no contact (not even one with no email or phone), no
--    refilled field, no re-created contact, no consent granted again after an opt-out. Otherwise: import_contacts (fill-only, the same
--    rules), the lead mark, the consent rows and engine_event_add, all or nothing.
--  * EN48: a consent row goes only to the address the lead gave: SMS only when the contact's stored phone is the row's phone, email
--    only when the stored email is the row's email (case-insensitive); otherwise it is skipped with a warning that holds no value.
--  * EN51: when the delivery created the contact, the event's match also says "created": true (the matcher is unchanged; Task 17).

-- Service role only (the webhook route, after webhook_endpoint_resolve). p_row is one row as import_contacts takes it; p_consents is a
-- JSON array of {channel: sms|email, purpose, evidence}. Returns the contact and the event, or duplicate = true and nothing written.
-- ponytail: dedupe lasts as long as the event row (maintenance deletes processed events after 7 days); senders retry for hours, not weeks.
create function public.webhook_delivery(p_client_id bigint, p_endpoint_id bigint, p_external_id text, p_row jsonb, p_consents jsonb)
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
