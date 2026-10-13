-- Automation engine Task 58: the client's own Resend account as its email sender, and what Resend reports back (EN137-EN140).
--  * messages.status gains 'undelivered': a temporary bounce (Resend's Transient or Undetermined) did not arrive, and nothing is blocked
--    (EN139). Forward only: sending < sent < delivered = undelivered < failed.
--  * private.email_suppressions: the addresses that bounced for good, per client, by the SHA-256 of the lower-cased address (as
--    sms_suppressions keeps numbers), so a new address on the contact is not blocked. Written and read by definers only.
--  * private.send_gate (newest body: 20261013045153_contact_dnd.sql) gains one check (4b) beside the texts' suppression: an email to a
--    suppressed address is blocked EMAIL_BOUNCED, fallback none. Nothing else changes; the revoke is restated.
--  * public.resend_event (service role): one Resend webhook event of one client, all or nothing: deduped on Resend's event id (svix-id)
--    through engine_event_add, then the email's message moved forward, a permanent bounce suppressed, a complaint recorded as a revoked
--    email marketing consent (source 'complaint'). A Deleted client, an email of another client or an unknown event type writes nothing.

-- ---------------------------------------------------------------- messages: a temporary bounce

alter table public.messages drop constraint messages_status_check;
alter table public.messages add constraint messages_status_check
  check (status in ('sending', 'sent', 'delivered', 'undelivered', 'failed', 'unknown', 'blocked', 'demo', 'received'));

-- ---------------------------------------------------------------- suppressed email addresses (private)

create table private.email_suppressions (
  client_id bigint not null references public.clients (id) on delete cascade,
  email_sha256 bytea not null check (octet_length(email_sha256) = 32),
  source text not null check (source in ('bounce')),
  created_at timestamptz not null default now(),
  primary key (client_id, email_sha256)
);
revoke all on private.email_suppressions from public, anon, authenticated, service_role;

create function private.email_hash(p_email text) returns bytea
language sql immutable strict parallel safe set search_path = ''
as $$
  select sha256(convert_to(lower(btrim(p_email)), 'UTF8'));
$$;
revoke execute on function private.email_hash(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the gate

-- As in 20261013045153_contact_dnd.sql, with the contact's email read and one check (4b) before A2P.
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_email text;
  v_zone text;
  v_first boolean;
  v_consent text;
  v_until timestamptz;
  v_marketing int;
  v_marketing_oldest timestamptz;
  v_texts int;
  v_texts_oldest timestamptz;
  v_chase_oldest timestamptz;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  select k.phone, k.timezone, k.email into strict v_phone, v_zone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status = any (c_counted));

  -- 1
  if v_sms and exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                       where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%') then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2b Do not disturb (Task 28b): the contact's switch for this channel blocks every customer message on it; consents stay as they are
  if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = p_channel) then
    return private.gate_result('block', 'DND', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- 2a
  if v_sms and private.status_only_sms(p_client_id) then
    if v_s.sms_provider is distinct from 'ghl' then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    if not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
  end if;
  -- 3
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
  order by c.captured_at desc, c.id desc
  limit 1;
  if v_consent = 'revoked' then
    return private.gate_result('block', 'OPTED_OUT', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  if v_consent is null and (v_sms or p_purpose = 'marketing') then
    return private.gate_result('block', 'NO_CONSENT', null, case when v_sms then 'email' else 'task' end, v_first);
  end if;
  -- 4 (a text needs a number to check)
  if v_sms and v_phone is null then
    return private.gate_result('block', 'NO_PHONE', null, 'email', v_first);
  end if;
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 4b (Task 58, EN139) an address that bounced for good: no email to it from this client until the contact's address changes
  if not v_sms and v_email is not null and exists (select 1 from private.email_suppressions x
                                                   where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
    return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', v_first);
  end if;
  -- 5
  if v_sms and not coalesce(v_s.a2p_status = 'approved' and v_s.a2p_provider = v_s.sms_provider, false) then
    return private.gate_result('block', 'A2P_NOT_APPROVED', null, 'email', v_first);
  end if;
  -- 6
  if not coalesce(p_send_anyway, false) then
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, v_first);
    end if;
  end if;
  if v_sms then
    v_until := private.quiet_until(v_zone, v_phone, p_at, v_s);
    if v_until is not null then
      return private.gate_result('hold', 'QUIET_HOURS', v_until, null, v_first);
    end if;
  end if;
  -- 7
  if v_sms or p_kind = 'chase' then
    select count(*) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           min(m.created_at) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           count(*) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.kind = 'chase')
    into v_marketing, v_marketing_oldest, v_texts, v_texts_oldest, v_chase_oldest
    from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.status = any (c_counted)
      and m.created_at > p_at - interval '24 hours';
    -- a cap of 0 with nothing counted holds a day at a time
    if v_sms and p_purpose = 'marketing' and v_marketing >= v_s.marketing_sms_per_day then
      return private.gate_result('hold', 'CAP_MARKETING', coalesce(v_marketing_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if v_sms and v_texts >= v_s.sms_per_day then
      return private.gate_result('hold', 'CAP_SMS', coalesce(v_texts_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if p_kind = 'chase' and v_chase_oldest is not null then
      return private.gate_result('hold', 'CAP_CHASE', v_chase_oldest + interval '24 hours', null, v_first);
    end if;
  end if;
  return private.gate_result('send', null, null, null, v_first);
exception
  when sqlstate 'ZN001' then
    return private.gate_result('hold', 'ZONE_NEEDED', p_at + interval '24 hours', 'task', v_first);
  when others then
    return private.gate_result('hold', 'GATE_ERROR', coalesce(p_at, now()) + interval '15 minutes', null, v_first);
end;
$$;


revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- Resend's events

-- p_type is Resend's event type; p_to the address it names (data.to[0]); p_bounce_type data.bounce.type. Answers what it did: 'deleted',
-- 'unknown' (no email of this client has that id), 'ignored' (a type we do not act on), 'duplicate' or 'applied'.
create function public.resend_event(p_client_id bigint, p_event_id text, p_type text, p_email_id text, p_to text, p_bounce_type text)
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
    return 'unknown';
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
