-- Task R4a-2 fix round 1 (review task-r4a-2-review.md; Rulings EN279, EN280). A new migration on top of 20261017065032_conversation_composer.sql.
--  * I2: the sensitive-number guard (CR020, private.reject_sensitive, its only body 20261009102656_sensitive_guard.sql) on what members type
--    into Send later (scheduled_messages.subject, body) and saved replies (snippets.name, folder, body), as on the workflow drafts.
--  * M2: messages.cc and bcc (text[], null when none): who an email was copied to, kept on the sent message and shown in the thread.
--  * M8: an opt-out cancels that contact's scheduled messages at once, in the same transaction: a revoked consent (texts: the transactional
--    one, which a STOP revokes; email: any, an unsubscribe included) with OPTED_OUT, and Do not disturb on a channel with DND (OPTED_OUT
--    when a STOP, the carrier or an unsubscribe turned it on). Only rows still scheduled; one already going is the gate's.
--  * EN279: public.message_copies_check: a CC or BCC address that is the email of a contact of this client follows that contact's Do not
--    disturb on email (COPY_DND) and email opt-out (COPY_OPTED_OUT, the newest email consent of a purpose revoked); any other address is
--    allowed.
--  * EN280 and N1: scheduled_messages_claim re-created from its newest body (20261017065032) with two changes: the scan is bounded by
--    send_at <= now() for both branches (a sending row is always past due; the partial index on send_at serves the range), and a scheduled
--    row more than 24 hours [A] past its send_at is cancelled TOO_LATE, never sent. Grants restated.
--  * N3: messages_client_number_check validated (every row is null or written by checked code; VALIDATE takes a SHARE UPDATE EXCLUSIVE lock,
--    so reads and writes go on while it scans).

-- ---------------------------------------------------------------- I2: CR020 on what members type

create trigger reject_sensitive_subject before insert or update of subject on public.scheduled_messages
  for each row execute function private.reject_sensitive('subject');
create trigger reject_sensitive_body before insert or update of body on public.scheduled_messages
  for each row execute function private.reject_sensitive('body');
create trigger reject_sensitive_name before insert or update of name on public.snippets
  for each row execute function private.reject_sensitive('name');
create trigger reject_sensitive_folder before insert or update of folder on public.snippets
  for each row execute function private.reject_sensitive('folder');
create trigger reject_sensitive_body before insert or update of body on public.snippets
  for each row execute function private.reject_sensitive('body');

-- ---------------------------------------------------------------- M2: copies on the sent message

alter table public.messages add column cc text[], add column bcc text[];

-- ---------------------------------------------------------------- M8: an opt-out cancels scheduled messages at once

create function private.scheduled_cancel(p_client_id bigint, p_contact_id bigint, p_channel text, p_code text) returns void
language sql security definer set search_path = ''
as $$
  update public.scheduled_messages s set status = 'cancelled', error_code = p_code, locked_until = null
  where s.client_id = p_client_id and s.contact_id = p_contact_id and s.channel = p_channel and s.status = 'scheduled';
$$;

-- a consent revoked as the newest of its purpose: a text's transactional one (a STOP revokes both), any of an email's (an unsubscribe)
create function private.scheduled_on_consent() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.contact_id is not null and (new.channel = 'email' or new.purpose = 'transactional')
     and not exists (select 1 from public.consents c
                     where c.client_id = new.client_id and c.contact_id = new.contact_id and c.channel = new.channel and c.purpose = new.purpose
                       and (c.captured_at, c.id) > (new.captured_at, new.id)) then
    perform private.scheduled_cancel(new.client_id, new.contact_id, new.channel, 'OPTED_OUT');
  end if;
  return null;
end;
$$;
create trigger scheduled_on_consent after insert on public.consents
  for each row when (new.status = 'revoked' and new.channel in ('sms', 'email')) execute function private.scheduled_on_consent();

create function private.scheduled_on_dnd() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.scheduled_cancel(new.client_id, new.contact_id, new.channel,
    case when new.source in ('sms_stop', 'carrier_opt_out', 'unsubscribe_link') then 'OPTED_OUT' else 'DND' end);
  return null;
end;
$$;
create trigger scheduled_on_dnd after insert or update of source on public.contact_dnd
  for each row when (new.channel in ('sms', 'email')) execute function private.scheduled_on_dnd();

revoke execute on function private.scheduled_cancel(bigint, bigint, text, text), private.scheduled_on_consent(), private.scheduled_on_dnd()
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- EN279: copies follow a contact's email opt-out and Do not disturb

-- The first CC or BCC address that is the email of a contact of the client who has Do not disturb on email ({"code": "COPY_DND"}) or whose
-- newest email consent of a purpose is revoked ({"code": "COPY_OPTED_OUT"}), with the address; null when every address may get it. An
-- address that is no contact's is allowed (EN279). Called by the send path through scopedDb (p_client_id), before message_begin.
create function public.message_copies_check(p_client_id bigint, p_addresses text[]) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('code', case when x.dnd then 'COPY_DND' else 'COPY_OPTED_OUT' end, 'address', x.address)
  from (
    select a.address, a.n,
           exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = k.id and d.channel = 'email') as dnd,
           exists (select 1 from (select distinct on (c.purpose) c.status from public.consents c
                                  where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'email'
                                  order by c.purpose, c.captured_at desc, c.id desc) l
                   where l.status = 'revoked') as revoked
    from unnest(coalesce(p_addresses, '{}')) with ordinality a (address, n)
    join public.contacts k on k.client_id = p_client_id and lower(k.email) = lower(a.address)
  ) x
  where x.dnd or x.revoked
  order by x.n
  limit 1;
$$;
revoke execute on function public.message_copies_check(bigint, text[]) from public, anon, authenticated, service_role;
grant execute on function public.message_copies_check(bigint, text[]) to service_role;

-- ---------------------------------------------------------------- EN280 and N1: the claim

create or replace function public.scheduled_messages_claim(p_limit int) returns setof public.scheduled_messages
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages;
  v_phone text;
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
      select k.phone into v_phone from public.contacts k where k.id = r.contact_id and k.client_id = r.client_id;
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

-- ---------------------------------------------------------------- N3

alter table public.messages validate constraint messages_client_number_check;
