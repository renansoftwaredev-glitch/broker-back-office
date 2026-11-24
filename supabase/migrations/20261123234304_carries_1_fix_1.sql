-- Carries sweep 1, fix round 1 (Ruling EN1024), the database half.
--  * C603, a known number (security M1, correctness I1): contacts.phone_changed_at, stamped by a trigger on every write of phone (members,
--    owners, the portal, the service role, sync; a value written to it is ignored; null for a phone last written before this migration).
--    public.vault_callback_record now takes the confirmed new account's last four (p_last4) and refuses VT003 when the number on file
--    changed in the last 30 days or after the stored account number was saved (the vault access log's last upload or replace). The 2-argument
--    one (20261123220921_carries_1.sql, never released) is dropped. public.vault_value_set (newest: 20261123220921_carries_1.sql) takes a
--    call-back only while its phone is still the number on file, and refuses VT004 a number not ending in its four digits; the call-back row
--    keeps who used it and the value it allowed (security nit).
--  * C611, evidence (security L1, correctness M2, M3): private.contact_address_alert (newest: 20261123220921_carries_1.sql) writes an audit
--    row (contact.address_changed: the actor, the contact, which field, never an address), names the actor by their login email (the display
--    name is theirs to set), and past 3 an hour per owner and client folds the alerts into one line to the contacts list and the tasks into
--    one task counting the rest.
--  * C598, a fixed end (security L2): private.link_keys_since.until, the earliest invoice or appointment link key when this migration runs
--    (the ledger's Release 10.14 line gives no deploy time); public.booking_pay_legacy (newest: 20261123220921_carries_1.sql) reads it, so
--    deleting a key never moves the end later. Null where no key exists yet: then nothing in the window opens.

-- ---------------------------------------------------------------- C603: when the number on file last changed

alter table public.contacts add column phone_changed_at timestamptz;
comment on column public.contacts.phone_changed_at is
  'When phone was last written (set by trigger only, C603); null: a phone last written before 20261123234304, or none.';

create function private.contacts_phone_changed_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.phone_changed_at := case when new.phone is not null then now() end;
  elsif new.phone is distinct from old.phone then
    new.phone_changed_at := now();
  else
    new.phone_changed_at := old.phone_changed_at;
  end if;
  return new;
end;
$$;
revoke execute on function private.contacts_phone_changed_at() from public, anon, authenticated, service_role;
create trigger contacts_phone_changed_at before insert or update on public.contacts
  for each row execute function private.contacts_phone_changed_at();

-- ---------------------------------------------------------------- C603: the call-back's four digits and its use

alter table private.vault_callbacks
  add column account_last4 text check (account_last4 ~ '^[0-9]{4}$'), -- the confirmed new account's last four, typed by the caller
  add column used_by uuid,      -- who saved the number it allowed (no foreign key: the record outlives the account)
  add column value_id bigint;   -- the vault value it allowed

drop function public.vault_callback_record(bigint, bigint);

-- A call-back to the contact's number on file, recorded by the signed-in person: those who may replace a stored number (the vault power,
-- CR007), with the confirmed new account's last four (22023 otherwise). No number on file: VT002. A number that changed in the last 30 days
-- or after the stored account number was saved is not a known one: VT003. Returns the number's last four, when it last changed, and when.
create function public.vault_callback_record(p_client_id bigint, p_contact_id bigint, p_last4 text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text;
  v_changed timestamptz;
  v_saved timestamptz;
  v_at timestamptz := now();
begin
  perform private.require_client_access(p_client_id);
  if p_client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can replace a stored value.' using errcode = 'CR007';
  end if;
  if p_last4 is null or p_last4 !~ '^[0-9]{4}$' then
    raise exception 'the confirmed account''s last four digits' using errcode = '22023';
  end if;
  select nullif(btrim(k.phone), ''), k.phone_changed_at into v_phone, v_changed
  from public.contacts k where k.client_id = p_client_id and k.id = p_contact_id;
  if v_phone is null then
    raise exception 'no phone number on file for this contact' using errcode = 'VT002';
  end if;
  select max(l.created_at) into v_saved
  from public.vault_access_log l join public.vault_values v on v.id = l.item_id
  where l.client_id = p_client_id and l.item_kind = 'value' and l.action in ('upload', 'replace')
    and v.client_id = p_client_id and v.contact_id = p_contact_id and v.kind = 'account_number';
  if v_changed > now() - interval '30 days' or v_changed > v_saved then
    raise exception 'the number on file changed recently' using errcode = 'VT003';
  end if;
  insert into private.vault_callbacks (client_id, contact_id, phone, called_by, called_at, account_last4)
  values (p_client_id, p_contact_id, v_phone, (select auth.uid()), v_at, p_last4);
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'vault.callback', 'contact', p_contact_id::text, null,
                        jsonb_build_object('phone_last4', right(v_phone, 4)), (select auth.uid()));
  return jsonb_build_object('phone_last4', right(v_phone, 4), 'phone_changed_at', v_changed, 'called_at', v_at);
end;
$$;
revoke execute on function public.vault_callback_record(bigint, bigint, text) from public, anon, service_role;
grant execute on function public.vault_callback_record(bigint, bigint, text) to authenticated;

-- As 20261123220921_carries_1.sql, with the call-back's phone still the number on file and the new number ending in its four digits (VT004),
-- and who used it and the value it allowed kept.
create or replace function public.vault_value_set(p_client_id bigint, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea,
  p_wrapped_key bytea, p_kek_version text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_held boolean;
  v_action text := 'replace';
  v_callback bigint;
  v_confirmed text;
begin
  perform private.require_client_access(p_client_id);

  select v.id, v.legal_hold into v_id, v_held
  from public.vault_values v
  where v.client_id = p_client_id and v.contact_id is not distinct from p_contact_id and v.kind = p_kind
  for update;
  if v_id is not null
     and exists (select 1 from private.vault_secrets s where s.value_id = v_id)
     and p_client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can replace a stored value.' using errcode = 'CR007';
  end if;
  if v_held then
    raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
  end if;
  -- C603: a stored account number changes only after a recorded call-back to the contact's number on file
  if p_kind = 'account_number' and p_contact_id is not null and v_id is not null and exists (select 1 from private.vault_secrets s where s.value_id = v_id) then
    select b.id, b.account_last4 into v_callback, v_confirmed from private.vault_callbacks b
    where b.client_id = p_client_id and b.contact_id = p_contact_id and b.used_at is null and b.called_at > now() - interval '24 hours'
      and b.phone = (select nullif(btrim(k.phone), '') from public.contacts k where k.client_id = p_client_id and k.id = p_contact_id)
    order by b.called_at desc limit 1
    for update;
    if v_callback is null then
      raise exception 'a stored account number changes only after a recorded call-back' using errcode = 'VT001';
    end if;
    -- a number under 8 digits has no last four here ('', Task 6: four of its digits would show most of it), so only its call-back counts
    if p_last4 <> '' and v_confirmed is distinct from p_last4 then
      raise exception 'the new account number does not end in the digits the call-back confirmed' using errcode = 'VT004';
    end if;
    update private.vault_callbacks b set used_at = now(), used_by = (select auth.uid()), value_id = v_id where b.id = v_callback;
  end if;

  if v_id is null then
    v_action := 'upload';
    insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
    values (p_client_id, p_contact_id, p_kind, p_last4, current_date, (select auth.uid()))
    returning id into v_id;
  else
    update public.vault_values v
    set last4 = p_last4, received_on = current_date, updated_by = (select auth.uid()), disposed_at = null
    where v.id = v_id;
  end if;

  -- a disposed value has no secret row any more, so this is an insert or an update
  insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  values (p_client_id, v_id, p_wrapped_key, p_ciphertext, p_kek_version)
  on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, (select auth.uid()), 'value', v_id, v_action);
  return v_id;
end;
$$;
revoke execute on function public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text) from public, anon;
grant execute on function public.vault_value_set(bigint, bigint, text, text, bytea, bytea, text) to authenticated;

-- ---------------------------------------------------------------- C611: the audit row, the login email, the folds

-- As 20261123220921_carries_1.sql, with the audit row, the actor's login email, and past 3 an hour per owner and client one alert line to the
-- contacts list (notification_add folds the same line within 10 minutes) and one task counting the rest.
create or replace function private.contact_address_alert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_who text;
  v_what text;
  v_whom text;
  v_owner uuid;
begin
  if v_user is null or not private.own_funding_client(new.client_id) or private.money_reader(new.client_id) then
    return null;
  end if;
  -- the login email, which the member cannot set alone (the display name is theirs to change)
  v_who := coalesce((select left(nullif(btrim(u.email), ''), 200) from auth.users u where u.id = v_user), 'A team member');
  v_what := case when new.email is distinct from old.email and new.phone is distinct from old.phone then 'email and phone'
                 when new.email is distinct from old.email then 'email' else 'phone' end;
  v_whom := coalesce(nullif(btrim(concat_ws(' ', btrim(new.first_name), btrim(new.last_name))), ''), 'a contact');
  -- the lasting record, which members cannot change or remove (audit_log: SELECT only): who, which contact, which field, never an address
  perform private.audit(c.agency_id, new.client_id, 'contact.address_changed', 'contact', new.id::text, null, jsonb_build_object('field', v_what), v_user)
  from public.clients c where c.id = new.client_id;
  for v_owner in
    select m.user_id from public.agency_members m join public.clients c on c.agency_id = m.agency_id where c.id = new.client_id and m.role = 'owner'
  loop
    if (select count(*) from public.notifications n
        where n.client_id = new.client_id and n.user_id = v_owner and left(n.engine_key, 16) = 'contact_address:' and n.created_at > now() - interval '1 hour') < 3 then
      perform public.notification_add(new.client_id, v_owner, format('%s changed the %s of %s', v_who, v_what, v_whom),
                                      '/clients/' || new.client_id || '/contacts/' || new.id,
                                      'contact_address:' || new.id || ':' || v_owner || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
    else
      perform public.notification_add(new.client_id, v_owner, 'More contacts'' email or phone changed this hour. Check the contacts and their tasks.',
                                      '/clients/' || new.client_id || '/contacts',
                                      'contact_address_more:' || new.id || ':' || v_owner || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
    end if;
    -- the contact's own task (one per owner and contact), while fewer than 3 were made or changed this hour or it is one of them
    if exists (select 1 from public.tasks t where t.client_id = new.client_id and t.engine_key = 'contact_address:' || new.id || ':' || v_owner and t.due_at > now() - interval '1 hour')
       or (select count(*) from public.tasks t
           where t.client_id = new.client_id and t.assignee_user_id = v_owner and left(t.engine_key, 16) = 'contact_address:' and t.due_at > now() - interval '1 hour') < 3 then
      insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, engine_key)
      values (new.client_id, new.id, left(format('Check the %s change on %s (by %s)', v_what, v_whom, v_who), 200), now(), v_owner,
              'contact_address:' || new.id || ':' || v_owner)
      on conflict (client_id, engine_key) do update set title = excluded.title, due_at = excluded.due_at, done_at = null;
    else
      insert into public.tasks as t (client_id, title, due_at, assignee_user_id, engine_key)
      values (new.client_id, left(format('Check 1 address change by %s', v_who), 200), now(), v_owner,
              'contact_address_fold:' || v_owner || ':' || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'))
      on conflict (client_id, engine_key) do update
        set title = left(format('Check %s address changes by %s', coalesce(substring(t.title from '^Check ([0-9]+) address'), '0')::int + 1, v_who), 200),
            done_at = null;
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.contact_address_alert() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- C598: the window's fixed end

alter table private.link_keys_since add column until timestamptz;
-- least() skips a null: the earlier of the two, or null when neither table holds a key yet
update private.link_keys_since s
set until = least((select min(k.created_at) from private.invoice_link_keys k), (select min(k.created_at) from private.appointment_link_keys k));

-- As 20261123220921_carries_1.sql, the third case ending at the fixed time.
create or replace function public.booking_pay_legacy(p_client_id bigint, p_appointment_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.appointments a
                 where a.client_id = p_client_id and a.id = p_appointment_id
                   and (a.created_at < (select s.since from private.link_keys_since s)
                        or (not exists (select 1 from private.appointment_link_keys k where k.appointment_id = a.id)
                            and (exists (select 1 from private.booking_changes b where b.appointment_id = a.id)
                                 -- C598: made before the window's fixed end (fix round 1: link_keys_since.until; null, none)
                                 or a.created_at < (select s.until from private.link_keys_since s)))));
$$;
revoke execute on function public.booking_pay_legacy(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_legacy(bigint, bigint) to service_role;
