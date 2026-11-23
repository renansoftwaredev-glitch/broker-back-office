-- Task AIO-1 Part B fix round 2 (ruling EN1016; task-aio-1b-fix-2-brief.md), on 20261123140327_aio_1b_fix_1.sql:
--  4. Send later goes only where it was scheduled (security F2): scheduled_messages.recipient keeps the contact's email (or phone, for a
--     text) as it was when the row was made (a trigger; a value handed in is never kept); the drain's claim fails a row whose words hold a
--     figure with RECIPIENT_CHANGED when the contact's address is now another, so a member who changes it never receives the real words.
--     Rows stored before keep the address they have now. Members neither read nor change the column (no column grant).
--  5. Rules (security F3): the variation selectors (U+FE00-U+FE0F, U+E0100-U+E01EF), U+034F, U+3164 and U+2800 are refused too (the
--     table's check and private.ai_rule_body), as code's ruleProblem now does from the one list in src/lib/ai/amounts.ts.
-- Re-created from their newest bodies (grants restated as they were): private.ai_rule_body (20261123140327_aio_1b_fix_1.sql),
-- public.scheduled_messages_claim (20261017085503_composer_fixes.sql).

-- ---------------------------------------------------------------- 5. more invisible characters refused in a rule

alter table public.ai_rules drop constraint ai_rules_body_check,
  add constraint ai_rules_body_check check (char_length(body) between 1 and 200 and body = btrim(body)
                                            and body !~ '[\x01-\x1f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\U000e0000-\U000e007f\U000e0100-\U000e01ef]');

-- private.ai_rule_body: as in 20261123140327 (its newest body), refusing the new characters too (fix round 2, security F3).
create or replace function private.ai_rule_body(p_body text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := btrim(coalesce(p_body, ''));
begin
  if char_length(v) not between 1 and 200 or v ~ '[\x01-\x1f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\U000e0000-\U000e007f\U000e0100-\U000e01ef]' then
    raise exception 'A rule is one line of 1 to 200 characters.' using errcode = 'AI005';
  end if;
  return v;
end;
$$;
revoke execute on function private.ai_rule_body(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 4. Send later goes only where it was scheduled

alter table public.scheduled_messages add column recipient text;
comment on column public.scheduled_messages.recipient is
  'AIO-1 fix round 2: the contact''s email (or phone for a text) when the row was made; words with a figure never go to another (RECIPIENT_CHANGED).';

-- the contact's own address when the row is made, whatever the insert handed in
create function private.scheduled_message_recipient() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.recipient := (select case when new.channel = 'email' then k.email else k.phone end from public.contacts k where k.id = new.contact_id);
  return new;
end;
$$;
revoke execute on function private.scheduled_message_recipient() from public, anon, authenticated, service_role;
create trigger scheduled_recipient before insert on public.scheduled_messages
  for each row execute function private.scheduled_message_recipient();
-- the rows stored before this: the address they have now
update public.scheduled_messages s set recipient = case when s.channel = 'email' then k.email else k.phone end
from public.contacts k where k.id = s.contact_id and s.recipient is null;

-- public.scheduled_messages_claim: as in 20261017085503_composer_fixes.sql (its newest body), with RECIPIENT_CHANGED (fix round 2, security F2)
-- before the STOP and Do not disturb checks.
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
      -- AIO-1 fix round 2 (security F2): words with a figure go only to the address they were scheduled for (a member may change the
      -- contact's email or phone); the same address in another case or with spaces is the same
      if lower(btrim(coalesce(r.recipient, ''))) is distinct from lower(btrim(coalesce(case when r.channel = 'email' then v_email else v_phone end, '')))
         and (private.mask_amounts(r.body) is distinct from r.body or private.mask_amounts(r.subject) is distinct from r.subject) then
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
