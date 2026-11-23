-- Task AIO-1 Part B fix 2b (controller's narrowing of ruling EN1016), on 20261123151011_aio_1b_fix_2.sql: the drain's claim fails a Send later
-- row with RECIPIENT_CHANGED only when its amounts_kept flag is set (our own funding client's words with a figure, the rows the money mask
-- protects) and the contact's address changed since it was scheduled. An hvac or any other client's row with "$89" goes to the contact's
-- current address, as before Part B.
-- Re-created from its newest body (grants restated as they were): public.scheduled_messages_claim (20261123151011_aio_1b_fix_2.sql).

-- public.scheduled_messages_claim: as in 20261123151011 (its newest body), with RECIPIENT_CHANGED for amounts_kept rows only.
create or replace function public.scheduled_messages_claim(p_limit int) returns setof public.scheduled_messages
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages;
  v_phone text;
  v_email text;
  v_dnd text;
  v_until timestamptz;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  for r in
    select s.* from public.scheduled_messages s
    -- N1: both branches are past due (a sending row's send_at has passed), so the partial index on send_at reads only due rows
    where s.send_at <= now()
      and (s.status = 'scheduled' or (s.status = 'sending' and s.locked_until < now()))
      and not exists (select 1 from public.clients c where c.id = s.client_id and c.deleted_at is not null)
      and not exists (select 1 from public.messaging_settings m where m.client_id = s.client_id and m.paused_reason is not null)
    order by s.send_at, s.id
    limit p_limit
    for update of s skip locked
  loop
    if r.status = 'sending' and r.attempts >= 5 then
      update public.scheduled_messages s set status = 'failed', error_code = 'SEND_UNKNOWN', locked_until = null where s.id = r.id;
      continue;
    end if;
    if r.status = 'scheduled' then
      -- EN280: a row this late (a paused or trashed client, a long outage) is never sent: "On our way" a day later helps no one
      if r.send_at < now() - interval '24 hours' then
        update public.scheduled_messages s set status = 'cancelled', error_code = 'TOO_LATE' where s.id = r.id;
        continue;
      end if;
      select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = r.contact_id and k.client_id = r.client_id;
      -- AIO-1 fix round 2 (security F2), narrowed in 2b: a row the money mask protects (amounts_kept: our own funding client's words with a
      -- figure) goes only to the address it was scheduled for (a member may change the contact's email or phone); any other row goes to
      -- the contact's address now, as before Part B. The same address in another case or with spaces is the same.
      if r.amounts_kept
         and lower(btrim(coalesce(r.recipient, ''))) is distinct from lower(btrim(coalesce(case when r.channel = 'email' then v_email else v_phone end, ''))) then
        update public.scheduled_messages s set status = 'failed', error_code = 'RECIPIENT_CHANGED' where s.id = r.id;
        continue;
      end if;
      v_dnd := (select d.source from public.contact_dnd d where d.client_id = r.client_id and d.contact_id = r.contact_id and d.channel = r.channel);
      -- a STOP (the number's suppression, or the switch it turned on) says the contact opted out; any other switch is Do not disturb
      if v_dnd in ('sms_stop', 'carrier_opt_out')
         or (r.channel = 'sms' and v_phone is not null
             and exists (select 1 from private.sms_suppressions x
                         where x.client_id = r.client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null)) then
        update public.scheduled_messages s set status = 'cancelled', error_code = 'OPTED_OUT' where s.id = r.id;
        continue;
      end if;
      if v_dnd is not null then
        update public.scheduled_messages s set status = 'cancelled', error_code = 'DND' where s.id = r.id;
        continue;
      end if;
      if r.channel = 'sms' then
        v_until := private.scheduled_quiet_until(r.client_id, r.contact_id, now());
        if v_until is not null then
          update public.scheduled_messages s set send_at = v_until, error_code = 'QUIET_HOURS' where s.id = r.id;
          continue;
        end if;
      end if;
    end if;
    update public.scheduled_messages s
    set status = 'sending', locked_until = now() + interval '120 seconds', attempts = s.attempts + 1
    where s.id = r.id
    returning s.* into r;
    return next r;
  end loop;
end;
$$;
revoke execute on function public.scheduled_messages_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.scheduled_messages_claim(int) to service_role;
