-- Automation engine Task 58, fix round 1 (task-58-review.md C1, M3).
--  * public.engine_hold gains p_key_first_at (default null): the time a step's idempotency key first reached the provider on a try whose
--    outcome is not known. The run keeps the earliest in wait.key_first_at across later holds and releases (a send window, a closed day, a
--    reconnect, a quota), so the engine checks the key's age at send time and never sends past the provider's key life (Resend: 24 hours).
--    Dropped and created again (a new argument), grants restated.
--  * public.resend_event: an email.complained event whose email matches no message revokes the email marketing of the client's contacts
--    with the recipient address, once per event id; any other unmatched event still writes nothing. Grants restated.

-- ---------------------------------------------------------------- the key's first time (review C1)

-- As in 20261011050743_engine_steps_lease.sql (the newest body), with p_key_first_at kept in wait.key_first_at; engine_advance replaces
-- wait when the run leaves the step, so it lasts exactly as long as the step's key.
drop function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean, boolean);
create function public.engine_hold(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_until timestamptz, p_reason text,
                                   p_detail jsonb, p_attempt int, p_quiet boolean default false, p_release boolean default false,
                                   p_key_first_at timestamptz default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
begin
  if p_until is null or p_reason is null or p_reason !~ '^[A-Z0-9_]{1,64}$' or p_attempt is null or p_attempt < 0
     or p_reason = 'CONNECTION_INVALID' and coalesce(p_detail ->> 'provider', '') = '' then
    raise exception 'a hold needs a time, a reason, an attempt (and a connection hold its provider)' using errcode = '22023';
  end if;
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  if r.id is null then
    return false;
  end if;
  -- the provider refused the call, so nothing was sent: the step key is freed (its message failed, which the caps do not count), and the
  -- next engine_begin runs the gate again and makes a new message. Only a step this lease began (EN38): one begun under an earlier lease
  -- whose outcome was lost is never freed, so it is never sent again.
  if coalesce(p_release, false) or p_reason in ('RATE_LIMIT', 'CONNECTION_INVALID') then
    with freed as (
      delete from public.step_runs x
      where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no and x.status = 'started' and x.lease_until = p_lock
      returning x.message_id)
    update public.messages m set status = 'failed', error_code = p_reason
    where m.client_id = r.client_id and m.id in (select f.message_id from freed f);
  end if;
  update public.enrollments e
  set next_run_at = case when e.wait -> 'late' = 'true'::jsonb then now() else p_until end,
      attempt = p_attempt,
      first_failed_at = case when p_reason in ('TRANSIENT', 'CONNECTION_INVALID', 'GATE_ERROR') then coalesce(e.first_failed_at, now())
                             else e.first_failed_at end,
      locked_until = null,
      error_code = p_reason,
      -- the next claim reads wait as it is, a late reply or goal included, so it is no longer late
      wait = (e.wait - 'late') || case when p_reason = 'CONNECTION_INVALID' then jsonb_build_object('provider', p_detail ->> 'provider')
                                       else '{}'::jsonb end
                               -- Task 58 (review C1): the first time the step's idempotency key reached the provider; the earliest is kept
                               || case when p_key_first_at is not null and not (e.wait ? 'key_first_at')
                                       then jsonb_build_object('key_first_at', p_key_first_at) else '{}'::jsonb end
  where e.id = r.id;
  if not coalesce(p_quiet, false) then
    perform private.engine_history(r.id, 'held', p_reason, null, private.engine_detail(p_detail));
  end if;
  return true;
end;
$$;
revoke execute on function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean, boolean, timestamptz) to service_role;

-- ---------------------------------------------------------------- a complaint with no message (review M3)

-- As in 20261013100629_resend.sql (the newest body), with the unmatched complaint applied by the recipient address.
create or replace function public.resend_event(p_client_id bigint, p_event_id text, p_type text, p_email_id text, p_to text, p_bounce_type text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  c_rank constant jsonb := '{"sending": 0, "sent": 1, "delivered": 2, "undelivered": 2, "failed": 3}';
  m public.messages;
  v_status text;
  v_code text;
begin
  if p_client_id is null or p_event_id is null or p_event_id !~ '^[A-Za-z0-9_-]{1,200}$' or p_type is null or p_email_id is null
     or char_length(p_email_id) not between 1 and 200 then
    raise exception 'not a Resend event' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    return 'deleted'; -- EN100: nothing is written for a client in Deleted
  end if;
  if p_type not in ('email.delivered', 'email.delivery_delayed', 'email.bounced', 'email.complained', 'email.failed', 'email.suppressed') then
    return 'ignored';
  end if;
  select * into m from public.messages x
  where x.client_id = p_client_id and x.provider = 'resend' and x.provider_id = p_email_id and x.channel = 'email' and x.direction = 'out'
  for update;
  if m.id is null then
    -- review M3: a complaint about an email no message matches (an unknown outcome, a message removed by retention) still ends the
    -- marketing email of the client's contacts with that address; any other unmatched event writes nothing
    if p_type <> 'email.complained' or p_to is null
       or not exists (select 1 from public.contacts k where k.client_id = p_client_id and lower(btrim(k.email)) = lower(btrim(p_to))) then
      return 'unknown';
    end if;
    if public.engine_event_add(p_client_id, p_type, 'resend', p_event_id, null, null, null, '{}'::jsonb) is null then
      return 'duplicate';
    end if;
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    select p_client_id, k.id, 'email', 'marketing', 'revoked', 'complaint', 'Marked the email as spam (reported by Resend)'
    from public.contacts k
    where k.client_id = p_client_id and lower(btrim(k.email)) = lower(btrim(p_to));
    return 'applied';
  end if;
  -- Resend retries a delivery (verify row 31): the same event id is recorded once
  if public.engine_event_add(p_client_id, p_type, 'resend', p_event_id, case when m.contact_id is null then null else 'contact' end,
                             m.contact_id, m.contact_id, jsonb_build_object('match', jsonb_build_object('channel', 'email'))) is null then
    return 'duplicate';
  end if;

  if p_type = 'email.delivered' then
    v_status := 'delivered';
  elsif p_type = 'email.bounced' and p_bounce_type = 'Permanent' then
    v_status := 'failed';
    v_code := 'RESEND_BOUNCED';
    -- a contact's address only (a staff notice has no contact): it is not emailed again until it changes
    if m.contact_id is not null and p_to is not null and btrim(p_to) <> '' then
      insert into private.email_suppressions (client_id, email_sha256, source)
      values (p_client_id, private.email_hash(p_to), 'bounce')
      on conflict do nothing;
    end if;
  elsif p_type = 'email.bounced' then
    v_status := 'undelivered'; -- Transient or Undetermined: not arrived, nothing blocked (EN139)
    v_code := 'RESEND_BOUNCED_SOFT';
  elsif p_type = 'email.failed' then
    v_status := 'failed';
    v_code := 'RESEND_FAILED';
  elsif p_type = 'email.suppressed' then
    v_status := 'failed';
    v_code := 'RESEND_SUPPRESSED';
  elsif p_type = 'email.complained' then
    -- marked as spam: the contact's marketing email ends (the gate's consent check), and the message says so
    if m.contact_id is not null then
      insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
      values (p_client_id, m.contact_id, 'email', 'marketing', 'revoked', 'complaint', 'Marked the email as spam (reported by Resend)');
    end if;
    if m.status <> 'failed' then
      update public.messages x set error_code = 'RESEND_COMPLAINED' where x.id = m.id;
    end if;
    return 'applied';
  end if;
  -- forward only; email.delivery_delayed changes nothing
  if v_status is not null and (c_rank ->> v_status)::int > coalesce((c_rank ->> m.status)::int, 99) then
    update public.messages x set status = v_status, error_code = v_code where x.id = m.id;
  end if;
  return 'applied';
end;
$$;
revoke execute on function public.resend_event(bigint, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.resend_event(bigint, text, text, text, text, text) to service_role;
