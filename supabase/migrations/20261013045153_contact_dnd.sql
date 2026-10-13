-- Automation engine Task 28b: Do not disturb, per contact and channel (rulings EN127, EN128). EN13: re-stamped before the engine merges;
-- nothing depends on the stamp.
--  * public.contact_dnd: one row per contact and channel (sms, email, voice) that is switched on; "All channels" is the three rows. Its
--    source says who set it: a member (manual), the contact's own opt-out (sms_stop, carrier_opt_out, unsubscribe_link), the GoHighLevel
--    import (ghl) or a workflow. Members read it; it is written only through the definers below.
--  * DND is only a switch, an extra block in the gate (reason DND), never a grant. Turning it off never deletes or rewrites consents or
--    private.sms_suppressions (the legal record): after a STOP, texts stay blocked by the gate and by Twilio until START (EN128).
--  * An opt-out's row keeps its source when a member or the import turns the channel on again; an opt-out replaces any other source, so
--    the page can say "They texted STOP" and START can take back the row the STOP set.
--  * public.contact_dnd_set: any member with access, after MFA; off removes any row, whatever set it (EN128: the page asks to confirm
--    first for an opt-out's row). Audited contact.dnd_on / contact.dnd_off with the channel and the source only.
--  * public.contact_dnd_auto: the service role's path for the unsubscribe link, the GoHighLevel import and the workflow step. A workflow's
--    changes are audited with no actor; the link's and the import's are not (their consents record them).
--  * public.sms_opt_out (newest body: 20261013035149_sms_opt_out.sql) also turns texts on; public.sms_opt_in (newest body:
--    20261013042540_sms_opt_in_fix.sql) also removes the texts rows a STOP or a carrier opt-out set. Grants restated.
--  * private.send_gate (newest body: 20261011050736_send_gate_fixes.sql) gains one check after the counsel hold: a DND row for the
--    message's channel blocks it (texts fall back to email, email goes on with nothing). Every other line is unchanged; grants restated.

-- ---------------------------------------------------------------- the table

create table public.contact_dnd (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  channel text not null check (channel in ('sms', 'email', 'voice')),
  source text not null check (source in ('manual', 'sms_stop', 'carrier_opt_out', 'unsubscribe_link', 'ghl', 'workflow')),
  set_by uuid references auth.users (id) on delete set null,
  set_at timestamptz not null default now(), -- when it was turned on, or when an opt-out took it over
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- client_id first: it covers the client and contact keys, and a scoped upsert names it
  unique (client_id, contact_id, channel),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);
create index contact_dnd_set_by_idx on public.contact_dnd (set_by);
create trigger set_updated_at before update on public.contact_dnd for each row execute function private.set_updated_at();
comment on table public.contact_dnd is
  'Do not disturb per contact and channel (engine Task 28b). Written only by contact_dnd_set, contact_dnd_auto, sms_opt_out and sms_opt_in.';

alter table public.contact_dnd enable row level security;
revoke all on public.contact_dnd from anon, authenticated, service_role;
grant select on public.contact_dnd to authenticated;
grant select, insert, update, delete on public.contact_dnd to service_role;
create policy contact_dnd_select on public.contact_dnd for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the switch, for every writer

create function private.dnd_channels_ok(p_channels text[]) returns boolean
language sql immutable set search_path = ''
as $$
  select p_channels is not null and cardinality(p_channels) between 1 and 3 and p_channels <@ array['sms', 'email', 'voice'];
$$;

-- On, for each contact and channel: a new row, or an opt-out taking over a row anyone else set. The rows inserted or changed, by contact
-- and channel.
create function private.dnd_on(p_client_id bigint, p_contact_ids bigint[], p_channels text[], p_source text, p_by uuid)
returns table (contact_id bigint, channel text)
language sql set search_path = ''
as $$
  insert into public.contact_dnd as d (client_id, contact_id, channel, source, set_by)
  select p_client_id, k, c, p_source, p_by
  from (select distinct unnest(p_contact_ids) as k) ks, (select distinct unnest(p_channels) as c) cs
  order by k, c
  on conflict (client_id, contact_id, channel) do update set source = excluded.source, set_by = excluded.set_by, set_at = now()
    where excluded.source in ('sms_stop', 'carrier_opt_out', 'unsubscribe_link') and d.source not in ('sms_stop', 'carrier_opt_out', 'unsubscribe_link')
  returning d.contact_id, d.channel;
$$;

-- Off, for one contact: every row of those channels, whatever set it. The rows removed, with their source.
create function private.dnd_off(p_client_id bigint, p_contact_id bigint, p_channels text[]) returns table (channel text, source text)
language sql set search_path = ''
as $$
  with gone as (
    delete from public.contact_dnd d
    where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = any (p_channels)
    returning d.channel, d.source
  )
  select g.channel, g.source from gone g order by g.channel;
$$;

-- A member with access to the contact's client, after MFA: on as their own (manual), or off whatever set it (EN128). Each row changed is
-- audited with the channel and the source only.
create function public.contact_dnd_set(p_contact_id bigint, p_channels text[], p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_agency bigint;
  v_user uuid := (select auth.uid());
  r record;
begin
  if p_on is null or not private.dnd_channels_ok(p_channels) then
    raise exception 'choose texts, email or calls' using errcode = '22023';
  end if;
  select k.client_id into v_client from public.contacts k where k.id = p_contact_id;
  if v_client is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select c.agency_id into strict v_agency from public.clients c where c.id = v_client;
  if p_on then
    for r in select * from private.dnd_on(v_client, array[p_contact_id], p_channels, 'manual', v_user) loop
      perform private.audit(v_agency, v_client, 'contact.dnd_on', 'contact', p_contact_id::text, null,
        jsonb_build_object('channel', r.channel, 'source', 'manual'), v_user);
    end loop;
  else
    for r in select * from private.dnd_off(v_client, p_contact_id, p_channels) loop
      perform private.audit(v_agency, v_client, 'contact.dnd_off', 'contact', p_contact_id::text,
        jsonb_build_object('channel', r.channel, 'source', r.source), null, v_user);
    end loop;
  end if;
end;
$$;
revoke execute on function public.contact_dnd_set(bigint, text[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.contact_dnd_set(bigint, text[], boolean) to authenticated;

-- The service role's switch: the unsubscribe link and the GoHighLevel import turn a channel on; a workflow step turns channels on or off
-- (off removes any row, EN128; the run log names the source removed). Returns what changed as [{channel, source}]: the rows turned on, or
-- the rows removed with the source they had. A workflow's changes are audited with no actor.
create function public.contact_dnd_auto(p_client_id bigint, p_contact_id bigint, p_channels text[], p_on boolean, p_source text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_changed jsonb := '[]';
  r record;
begin
  if p_on is null or not private.dnd_channels_ok(p_channels)
     or (p_on and p_source is distinct from 'unsubscribe_link' and p_source is distinct from 'ghl' and p_source is distinct from 'workflow')
     or (not p_on and p_source is distinct from 'workflow') then
    raise exception 'not a known do not disturb change' using errcode = '22023';
  end if;
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  if p_on then
    for r in select * from private.dnd_on(p_client_id, array[p_contact_id], p_channels, p_source, null) loop
      v_changed := v_changed || jsonb_build_array(jsonb_build_object('channel', r.channel, 'source', p_source));
      if p_source = 'workflow' then
        perform private.audit(v_agency, p_client_id, 'contact.dnd_on', 'contact', p_contact_id::text, null,
          jsonb_build_object('channel', r.channel, 'source', p_source), null);
      end if;
    end loop;
  else
    for r in select * from private.dnd_off(p_client_id, p_contact_id, p_channels) loop
      v_changed := v_changed || jsonb_build_array(jsonb_build_object('channel', r.channel, 'source', r.source));
      perform private.audit(v_agency, p_client_id, 'contact.dnd_off', 'contact', p_contact_id::text,
        jsonb_build_object('channel', r.channel, 'source', r.source), null, null);
    end loop;
  end if;
  return v_changed;
end;
$$;
revoke execute on function public.contact_dnd_auto(bigint, bigint, text[], boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.contact_dnd_auto(bigint, bigint, text[], boolean, text) to service_role;

revoke execute on function private.dnd_channels_ok(text[]), private.dnd_on(bigint, bigint[], text[], text, uuid), private.dnd_off(bigint, bigint, text[])
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- STOP and START

-- As in 20261013035149_sms_opt_out.sql, then texts on for every contact of the client with that number, as the opt-out's (sms_stop,
-- carrier_opt_out; GHL's DND as ghl).
create or replace function public.sms_opt_out(p_client_id bigint, p_phone text, p_source text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_active boolean;
begin
  if p_source is null or p_source not in ('stop', 'opt_out_phrase', '21610', 'ghl_dnd') or p_phone is null or p_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'an opt-out needs an E.164 number and a known source' using errcode = '22023';
  end if;
  insert into private.sms_suppressions as s (client_id, phone_sha256, source)
  values (p_client_id, private.phone_hash(p_phone), p_source)
  on conflict (client_id, phone_sha256) do update set source = excluded.source, lifted_at = null
    where s.lifted_at is not null
  returning true into v_active;

  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select p_client_id, k.id, 'sms', p.purpose, 'revoked',
         case p_source when '21610' then 'carrier_opt_out' when 'ghl_dnd' then 'ghl_dnd' else 'sms_stop' end,
         case p_source when '21610' then 'Twilio error 21610' when 'ghl_dnd' then 'GoHighLevel do not disturb' else 'Inbound opt-out' end
  from public.contacts k
  cross join (values ('marketing'), ('transactional')) as p (purpose)
  where k.client_id = p_client_id and k.phone = p_phone
    and (select c.status from public.consents c
         where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'sms' and c.purpose = p.purpose
         order by c.captured_at desc, c.id desc limit 1) is distinct from 'revoked';

  perform private.dnd_on(p_client_id, array(select k.id from public.contacts k where k.client_id = p_client_id and k.phone = p_phone),
    array['sms'], case p_source when '21610' then 'carrier_opt_out' when 'ghl_dnd' then 'ghl' else 'sms_stop' end, null);
  return coalesce(v_active, false);
end;
$$;

-- As in 20261013042540_sms_opt_in_fix.sql, then the texts rows the STOP or a carrier opt-out set on those contacts are removed (they
-- turned texts back on); a row a person or the import set stays.
create or replace function public.sms_opt_in(p_client_id bigint, p_phone text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update private.sms_suppressions s set lifted_at = now()
  where s.client_id = p_client_id and s.phone_sha256 = private.phone_hash(p_phone) and s.lifted_at is null;
  if not found then
    return false;
  end if;
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select p_client_id, k.id, 'sms', p.purpose, 'granted', 'sms_start', 'Inbound opt-in'
  from public.contacts k
  cross join (values ('marketing'), ('transactional')) as p (purpose)
  where k.client_id = p_client_id and k.phone = p_phone
    and (select c.status from public.consents c
         where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'sms' and c.purpose = p.purpose
           and c.source is distinct from 'sms_stop' and c.source is distinct from 'carrier_opt_out' and c.source is distinct from 'ghl_dnd'
         order by c.captured_at desc, c.id desc limit 1) = 'granted';
  delete from public.contact_dnd d
  where d.client_id = p_client_id and d.channel = 'sms' and d.source in ('sms_stop', 'carrier_opt_out')
    and d.contact_id in (select k.id from public.contacts k where k.client_id = p_client_id and k.phone = p_phone);
  return true;
end;
$$;

revoke execute on function public.sms_opt_out(bigint, text, text), public.sms_opt_in(bigint, text) from public, anon, authenticated;
grant execute on function public.sms_opt_out(bigint, text, text), public.sms_opt_in(bigint, text) to service_role;

-- ---------------------------------------------------------------- the gate

-- As in 20261011050736_send_gate_fixes.sql, with one check (2b) after the counsel hold.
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
