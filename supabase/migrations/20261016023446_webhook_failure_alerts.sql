-- Task 92-1 fix round 2 (Ruling EN240; review m3): a webhook delivery that fails the same way on every retry (SQLSTATE class 22 or 23) is
-- answered 200 (C81), so the provider never sends it again. It now leaves a lasting trace on Agency HQ's System health, the path Health
-- already reads (public.health_problems for what to do, public.app_errors for how often):
--  * public.webhook_failure_record (service role: the webhook routes, src/lib/monitoring/webhooks.ts) counts every such failure in
--    app_errors (one row per provider, code and hour [A]). For money (Stripe, Authorize.net) it also opens one Health problem per
--    notification at once, in plain words with what to do, and alerts the owners as the health check does. For any other provider a
--    Health problem opens only when the same code repeats more than 3 times within the hour [A]. No payload, card or bank data is kept:
--    the provider, the client's name, the provider's event id and the code.
--  * These problems stay open until an owner or admin marks them done (public.health_problem_done, audited). The health check closes
--    every open problem it did not find in its run; a trigger keeps these two kinds open against any update but Mark done, so
--    private.health_check is not re-created.
-- New functions and one trigger only; nothing existing is re-created.

-- ---------------------------------------------------------------- problems only a person closes

create function private.health_problems_keep_manual() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.resolved_at is null and new.resolved_at is not null and split_part(old.key, ':', 1) in ('payment_unrecorded', 'webhook_repeat')
     and coalesce(current_setting('app.health_problem_done', true), '') <> 'on' then
    return null; -- the row is left as it was (the health check's sweep, or any other write)
  end if;
  return new;
end;
$$;
revoke execute on function private.health_problems_keep_manual() from public, anon, authenticated, service_role;
create trigger health_problems_keep_manual before update on public.health_problems
  for each row execute function private.health_problems_keep_manual();

-- ---------------------------------------------------------------- record one failure

create function public.webhook_failure_record(p_provider text, p_client_id bigint, p_event text, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_client text;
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
     or coalesce(p_code, '') !~ '^[A-Za-z0-9_.-]{1,64}$' or (p_event is not null and p_event !~ '^[A-Za-z0-9_.:-]{1,255}$') then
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
    -- money: one problem per notification, at once
    v_client := (select left(c.name, 80) from public.clients c where c.id = p_client_id);
    v_key := 'payment_unrecorded:' || p_provider || '.' || md5(concat_ws('|', coalesce(p_event, p_code), p_client_id));
    v_words := format('A payment notification from %s for %s could not be recorded (code %s).', v_name,
                      coalesce(v_client, case when p_client_id is null then 'Trifecta''s own account' else 'a client' end), v_code);
    v_todo := case
      when p_client_id is null then
        format('In Stripe (Trifecta''s own account), Developers, Events, open %s and check the subscription or payment it names against the ' ||
               'app by hand; fix what is missing. Then press Mark done here.', coalesce(left(p_event, 100), 'the event'))
      else
        format('Open %s, Payments, and check the payment by hand against %s (notification %s): record it if it is missing. ' ||
               'Then press Mark done here.', coalesce(v_client, 'the client'), v_name, coalesce(left(p_event, 100), 'unknown'))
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
revoke execute on function public.webhook_failure_record(text, bigint, text, text) from public, anon, authenticated;
grant execute on function public.webhook_failure_record(text, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- Mark done

-- An owner or admin (with MFA) closes one of the problems above; the health check's own problems clear by themselves (false).
create function public.health_problem_done(p_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := (select min(x) from private.agency_ids_with_role(array['owner', 'admin']) x);
  v_key text;
begin
  if v_agency is null then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  perform set_config('app.health_problem_done', 'on', true);
  update public.health_problems h set resolved_at = now()
  where h.id = p_id and h.resolved_at is null and split_part(h.key, ':', 1) in ('payment_unrecorded', 'webhook_repeat')
  returning h.key into v_key;
  perform set_config('app.health_problem_done', '', true);
  if v_key is null then
    return false;
  end if;
  perform private.audit(v_agency, null, 'health.problem_done', 'health_problem', p_id::text, null, jsonb_build_object('key', v_key),
                        (select auth.uid()));
  return true;
end;
$$;
revoke execute on function public.health_problem_done(bigint) from public, anon, service_role;
grant execute on function public.health_problem_done(bigint) to authenticated;
