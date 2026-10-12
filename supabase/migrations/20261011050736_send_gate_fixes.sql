-- Automation engine Task 5, fix round 1 (review of 094d285; rulings EN30, EN31). 20261010182040_send_gate.sql stays as committed; the
-- functions below are re-created from their bodies there.
--  * I1 caps: the engine passes p_at = now(), its transaction's start, so a message another run committed after that start (under the
--    send: lock) has a later created_at. The caps now count every counted message newer than p_at - 24 h, with no upper bound.
--  * I2 (EN31) consents are append-only for members: no update or delete (a contact's delete still takes its consents: the foreign
--    key's cascade does not need the member's grant), and no row dated more than 5 minutes ahead (it would outrank a later revoke).
--  * I3 (EN30), m1, m5 the quiet window with no known zone: only a continental US number gets the New York / Los Angeles overlap.
--    Alaska, Hawaii, Guam, the Northern Mariana Islands, American Samoa, the US Virgin Islands, Puerto Rico and every other country
--    hold for a zone (ZONE_NEEDED), as does an owner's window too narrow to overlap. A zone is known only by a name in
--    pg_timezone_names ('PST', '+10' or 'UTC+5' are fixed offsets with no daylight saving); contacts.timezone refuses anything else.
--  * m2 a text to a contact with no phone number blocks with NO_PHONE (fallback email).
--  * m3 link tokens are also taken out when the link has no scheme or its slashes are %2F-encoded.
--  * m4 a connection's Vault secret goes when its name is cleared or changed, and when the row goes (even with no name on it).

-- ---------------------------------------------------------------- I2: consents are append-only for members (EN31)

-- A wrong consent is corrected by a new row; the gate trusts the latest one (newest captured_at, then highest id).
drop policy consents_update on public.consents;
drop policy consents_delete on public.consents;
revoke update, delete on public.consents from authenticated;

create function private.consents_captured_at_check() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.captured_at > now() + interval '5 minutes' then
    raise exception 'A consent cannot be dated in the future' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.consents_captured_at_check() from public, anon, authenticated, service_role;

create trigger captured_at_check before insert on public.consents
  for each row execute function private.consents_captured_at_check();

-- ---------------------------------------------------------------- m1: a contact's time zone is a zone name

-- As private.check_client_timezone (20261009070917_audit_log.sql): a name in pg_timezone_names other than 'Factory'. 23514, like the
-- column's own check (which a blank value meets).
create function private.check_contact_timezone() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.timezone is not null
     and (new.timezone = 'Factory' or new.timezone not in (select name from pg_catalog.pg_timezone_names)) then
    raise exception 'unknown time zone' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.check_contact_timezone() from public, anon, authenticated, service_role;

create trigger contacts_timezone_check before insert or update of timezone on public.contacts
  for each row execute function private.check_contact_timezone();

-- ---------------------------------------------------------------- I3, m1, m5: the quiet window with no known zone (EN30)

-- Null when a text may go now. A known zone (a name in pg_timezone_names): its window. Otherwise a continental US number (+1, not
-- Alaska 907, Hawaii 808, Guam 671, the Northern Mariana Islands 670, American Samoa 684, the US Virgin Islands 340, Puerto Rico 787
-- or 939) is open only when open in both New York and Los Angeles (spec §5 gate 6), found by moving to the later of the two openings
-- until both agree; every other number, and a window too narrow to overlap, raises ZN001 (the gate holds ZONE_NEEDED).
create or replace function private.quiet_until(p_zone text, p_phone text, p_at timestamptz, s public.messaging_settings) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_at timestamptz := p_at;
  v_ny timestamptz;
  v_la timestamptz;
begin
  if p_zone is not null and p_zone <> 'Factory' and p_zone in (select name from pg_catalog.pg_timezone_names) then
    return private.sms_open_at(p_zone, p_at, s.quiet_start, s.quiet_end, s.sunday_start);
  end if;
  if p_phone is null or p_phone !~ '^\+1' or p_phone ~ '^\+1(907|808|671|670|684|340|787|939)' then
    raise exception 'Set this contact''s time zone' using errcode = 'ZN001';
  end if;
  for i in 1 .. 10 loop
    v_ny := private.sms_open_at('America/New_York', v_at, s.quiet_start, s.quiet_end, s.sunday_start);
    v_la := private.sms_open_at('America/Los_Angeles', v_at, s.quiet_start, s.quiet_end, s.sunday_start);
    if v_ny is null and v_la is null then
      return nullif(v_at, p_at);
    end if;
    v_at := greatest(v_ny, v_la);
  end loop;
  raise exception 'Set this contact''s time zone' using errcode = 'ZN001';
end;
$$;

-- ---------------------------------------------------------------- I1, m2: the gate

-- As in 20261010182040_send_gate.sql with two changes: NO_PHONE before the suppression check (m2), and caps with no upper bound on
-- created_at (I1). The order of the gates and every other line are unchanged.
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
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
  select k.phone, k.timezone into strict v_phone, v_zone from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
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

-- ---------------------------------------------------------------- m3: links with no scheme, or with %2F for a slash

-- As before, then any run of non-space, non-slash characters ending in /d/<token> or /p/<token>, the slashes written / or %2F: a link
-- with no scheme ("x.test/d/..."), or one inside another link's query ("?next=https%3A%2F%2Fx.test%2Fd%2F..."). The run stops at a
-- slash, so such a link keeps its host; the token goes either way.
create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S*/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S*/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)d(?:/|%2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]*(?:/|%2f)p(?:/|%2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'));
$$;

-- ---------------------------------------------------------------- m4: a connection's secret goes with its name

-- After delete: the row's secret, by its name or, with none on the row, by the name it would have (conn_<provider>_<client id>), so a
-- secret stored before the row was written never stays behind. After an update that clears or changes the name: the old secret.
create or replace function private.delete_connection_secret() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from vault.secrets where name = coalesce(old.vault_secret_name, 'conn_' || old.provider || '_' || old.client_id);
  elsif old.vault_secret_name is distinct from new.vault_secret_name then
    delete from vault.secrets where name = old.vault_secret_name;
  end if;
  return null;
end;
$$;

drop trigger delete_connection_secret on public.connections;
create trigger delete_connection_secret after delete or update of vault_secret_name on public.connections
  for each row execute function private.delete_connection_secret();
