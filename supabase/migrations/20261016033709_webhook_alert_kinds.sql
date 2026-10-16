-- Task 92-1 fix round 3 (re-review 1):
--  * R1-m4: a money webhook's Health problem says what kind of notice could not be recorded and what to check: a payment notification,
--    a subscription update, a dispute notice, a Stripe disconnect notice, or (anything else) a notification. public.webhook_failure_record
--    takes the kind (p_kind; null for providers that are not money). It is re-created from its newest body
--    (20261016023446_webhook_failure_alerts.sql); only the money words and the new argument change. The old four-argument function is
--    dropped first, so there is no overload; grants restated.
--  * R1-m2: public.connection_secret_drop (service role) deletes a connection secret that no connection names: what a Calendly connect
--    stored when the row was disconnected while Calendly answered. Checked as connection_secret_store checks its names.
-- No other existing function is re-created.

drop function public.webhook_failure_record(text, bigint, text, text);

create function public.webhook_failure_record(p_provider text, p_client_id bigint, p_event text, p_code text, p_kind text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_client text;
  v_for text;
  v_event text;
  v_code text;
  v_count integer;
  v_key text;
  v_words text;
  v_todo text;
  v_id bigint;
  v_alerted timestamptz;
  v_to record;
begin
  if p_provider is null or p_provider not in ('stripe', 'authorize_net', 'twilio', 'resend', 'calendly', 'hooks_in')
     or coalesce(p_code, '') !~ '^[A-Za-z0-9_.-]{1,64}$' or (p_event is not null and p_event !~ '^[A-Za-z0-9_.:-]{1,255}$')
     or (p_kind is not null and p_kind not in ('payment', 'subscription', 'dispute', 'deauthorize', 'other')) then
    raise exception 'not a webhook failure this app records' using errcode = '22023';
  end if;
  v_name := case p_provider when 'stripe' then 'Stripe' when 'authorize_net' then 'Authorize.net' when 'twilio' then 'Twilio'
                            when 'resend' then 'Resend' when 'calendly' then 'Calendly' else 'Incoming' end;
  v_code := regexp_replace(p_code, '^DB_', '');
  -- every one is counted in Errors: one row per provider, code and clock hour [A]
  insert into public.app_errors as e (fingerprint, source, kind, route, name, code)
  values (md5(concat_ws('|', 'webhook', p_provider, p_code, extract(epoch from date_trunc('hour', now()))::bigint)),
          'server', 'webhook',
          '/api/hooks/' || case p_provider when 'authorize_net' then 'authorizenet' when 'hooks_in' then 'in' else p_provider end,
          'WebhookNotRecorded', p_code)
  on conflict (fingerprint) do update set count = e.count + 1, last_at = now()
  returning e.count into v_count;

  if p_provider in ('stripe', 'authorize_net') then
    -- money: one problem per notification, at once, in the words of its kind (R1-m4)
    v_client := (select left(c.name, 80) from public.clients c where c.id = p_client_id);
    v_for := coalesce(v_client, case when p_client_id is null then 'Trifecta''s own account' else 'a client' end);
    v_event := coalesce(left(p_event, 100), 'unknown');
    v_key := 'payment_unrecorded:' || p_provider || '.' || md5(concat_ws('|', coalesce(p_event, p_code), p_client_id));
    v_words := case coalesce(p_kind, 'other')
      when 'payment' then format('A payment notification from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
      when 'subscription' then format('A subscription update from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
      when 'dispute' then format('A dispute notice from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
      when 'deauthorize' then format('A %s disconnect notice for %s could not be recorded (code %s).', v_name, v_for, v_code)
      else format('A notification from %s for %s could not be recorded (code %s).', v_name, v_for, v_code)
    end;
    v_todo := case
      when p_client_id is null then
        format('In Stripe (Trifecta''s own account), Developers, Events, open %s and check the subscription or payment it names against the ' ||
               'app by hand; fix what is missing. Then press Mark done here.', v_event)
      when p_kind = 'payment' then
        format('Open %s, Payments, and check the payment by hand against %s (notification %s): record it if it is missing. ' ||
               'Then press Mark done here.', v_for, v_name, v_event)
      when p_kind = 'subscription' then
        format('Open %s, Payments, and check the subscription by hand against %s (notification %s): change it in the app if it differs. ' ||
               'Then press Mark done here.', v_for, v_name, v_event)
      when p_kind = 'dispute' then
        format('Open the dispute in %s''s own %s account (notification %s) and answer it there before its deadline; the app did not ' ||
               'record it on the payment. Then press Mark done here.', v_for, v_name, v_event)
      when p_kind = 'deauthorize' then
        format('Open %s, Settings, Connections: if the %s card still says Connected, the client disconnected Trifecta in %s (notification %s). ' ||
               'Press Disconnect, then Connect again if the client wants %s. Then press Mark done here.', v_for, v_name, v_name, v_event, v_name)
      else
        format('Open %s, Payments, and check what %s''s notification %s names, by hand. Then press Mark done here.', v_for, v_name, v_event)
    end;
  else
    -- any other provider: a problem only when the same code repeats more than 3 times within the hour [A]
    if v_count <= 3 then
      return;
    end if;
    v_key := 'webhook_repeat:' || p_provider || '.' || p_code;
    v_words := format('%s webhooks could not be saved %s times within an hour, the same way each time (code %s).', v_name, v_count, v_code);
    v_todo := 'The sender was told each one arrived, so it will not send them again, and what they carried was not saved. Send the code ' ||
              'to whoever maintains the app (Errors below lists it as WebhookNotRecorded). Once it is fixed, press Mark done here.';
  end if;

  insert into public.health_problems as h (key, words, todo) values (v_key, left(v_words, 220), left(v_todo, 600))
  on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words
  returning h.id, h.alerted_at into v_id, v_alerted;
  if v_alerted is not null then
    return; -- open already, and alerted
  end if;
  update public.health_problems h set alerted_at = now() where h.id = v_id;
  -- one alert for each owner of every agency that chose its alert client, as the health check sends (Task 82's channel)
  for v_to in
    select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
    where a.alert_client_id is not null
  loop
    perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_words, 220) || ' Open Agency HQ for what to do.',
                                    null, 'health:' || v_id || ':' || v_to.user_id);
  end loop;
end;
$$;
revoke execute on function public.webhook_failure_record(text, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.webhook_failure_record(text, bigint, text, text, text) to service_role;

-- ---------------------------------------------------------------- R1-m2: a stored secret with no connection behind it

create function public.connection_secret_drop(p_client_id bigint, p_name text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.connection_secret_name_check(p_client_id, p_name);
  perform pg_advisory_xact_lock(hashtextextended('connection_secret_store:' || p_name, 0)); -- one writer per name, as the store
  delete from vault.secrets s where s.name = p_name and not exists (select 1 from public.connections c where c.vault_secret_name = p_name);
  return found;
end;
$$;
revoke execute on function public.connection_secret_drop(bigint, text) from public, anon, authenticated;
grant execute on function public.connection_secret_drop(bigint, text) to service_role;
