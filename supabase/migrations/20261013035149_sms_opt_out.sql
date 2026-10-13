-- Automation engine Task 28: inbound opt-outs and opt-ins. EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * public.sms_opt_out: an opt-out from a number (STOP and Twilio's other keywords, a plain-language phrase, Twilio's 21610 on a send, GHL's
--    DND): the client's suppression of that number (by its hash, so it outlives every contact, Task 5) and a revoked SMS consent for both
--    purposes on every contact of the client with that number whose latest one is not already revoked (EN121: strict, both purposes). No
--    message text is kept. True when this call made the suppression active (the inbound route sends its one confirmation only then).
--  * public.sms_opt_in: START, YES or UNSTOP. Acts only on an active suppression (EN120: "yes" is a common reply): sets lifted_at (the gate
--    skips lifted rows, EF36) and records a new grant for each kind of text each such contact had agreed to before, never a new kind
--    (START restores what the person had; it is not marketing consent from nothing). True when it lifted one. Only this lifts a
--    suppression: a later grant from a form or webhook does not, until counsel answers question 12 (GHL row A29).
--  * messaging_settings.stop_confirmation defaults to false (EN119): Twilio already answers its own eight keywords for free; a phrase
--    opt-out always gets Trifecta's one confirmation. No person could set it yet (no control reads it), so existing rows follow.
--  send_gate is not re-created: it already skips lifted suppressions (Task 5).

alter table public.messaging_settings alter column stop_confirmation set default false;
update public.messaging_settings set stop_confirmation = false where stop_confirmation;

create function public.sms_opt_out(p_client_id bigint, p_phone text, p_source text) returns boolean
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
  return coalesce(v_active, false);
end;
$$;

create function public.sms_opt_in(p_client_id bigint, p_phone text) returns boolean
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
    and exists (select 1 from public.consents c
                where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'sms' and c.purpose = p.purpose and c.status = 'granted');
  return true;
end;
$$;

revoke execute on function public.sms_opt_out(bigint, text, text), public.sms_opt_in(bigint, text) from public, anon, authenticated;
grant execute on function public.sms_opt_out(bigint, text, text), public.sms_opt_in(bigint, text) to service_role;
