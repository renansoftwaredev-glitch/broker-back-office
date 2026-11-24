-- Carries sweep 1, fix round 1b (the security check of fix round 1), the database half.
--  * F1: private.contact_address_alert (newest: 20261123234304_carries_1_fix_1.sql) counts the fold task's changes from the hour's
--    contact.address_changed audit rows, never from the task's title, which a member may edit (a title of "Check 3000000000 ..." made every
--    later change fail with 22003).
--  * VT003: public.vault_callback_record (newest: 20261123234304_carries_1_fix_1.sql) drops "or after the stored account number was saved":
--    a number on file 30 days old is known, whenever the account number was saved, so a contact's account number can always be replaced
--    after a valid call-back.

-- ---------------------------------------------------------------- F1

-- As 20261123234304_carries_1_fix_1.sql, with the fold task's count from the audit log.
create or replace function private.contact_address_alert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_who text;
  v_what text;
  v_whom text;
  v_owner uuid;
  v_changes bigint;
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
  -- F1 (fix 1b): the hour's changes on this client, this one included, from the audit log alone
  v_changes := (select count(*) from public.audit_log l
                where l.client_id = new.client_id and l.action = 'contact.address_changed' and l.created_at >= date_trunc('hour', now()));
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
      insert into public.tasks (client_id, title, due_at, assignee_user_id, engine_key)
      values (new.client_id, left(format('Check %s address %s by %s', v_changes, case when v_changes = 1 then 'change' else 'changes' end, v_who), 200), now(), v_owner,
              'contact_address_fold:' || v_owner || ':' || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'))
      on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.contact_address_alert() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- VT003

-- As 20261123234304_carries_1_fix_1.sql, VT003 for a number changed in the last 30 days only.
create or replace function public.vault_callback_record(p_client_id bigint, p_contact_id bigint, p_last4 text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text;
  v_changed timestamptz;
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
  if v_changed > now() - interval '30 days' then
    raise exception 'the number on file changed in the last 30 days' using errcode = 'VT003';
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
