-- Team & roles final review fixes. 20261009070917_audit_log.sql and 20261009073309_team_rules_hardening.sql stay as committed; these
-- replace parts of them.
-- 1. Action names: two or more lower-case parts joined by dots, each a letter followed by letters, digits or underscores, at most 100
--    characters (^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$). Digits are now allowed (messaging.ghl_a2p_confirmed); a part may no longer
--    start with an underscore.
-- 2. private.audit_settings drops contact columns (address, phone, email) from the rows it writes, after the no-op check, so a change
--    to them is still recorded, without the values. Same function as 20261009070917 otherwise.
-- 3. Billing is audited: client_billing attaches private.audit_settings (settings.client_billing.<insert|update|delete>).
-- 4. Plans and prices are audited: an agency-level settings.agency_offer.<insert|update> row with the actor and only the offer fields
--    (plans, guarantee, terms, annual_discount_bp, faq). A save that changes none of them (updated_by alone, say) writes nothing.
-- 5. set_client_assignments writes no member.assignments_changed row when the set is unchanged.

-- ---------------------------------------------------------------- 1. action names

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check
  check (char_length(action) <= 100 and action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$');

-- ---------------------------------------------------------------- 2. settings trigger without contact values

create or replace function private.audit_settings() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_client_id bigint;
  v_agency_id bigint;
  v_action text;
begin
  if tg_op = 'UPDATE' and v_old - 'updated_at' = v_new - 'updated_at' then
    return null;
  end if;

  if tg_table_name = 'clients' then
    if tg_op = 'UPDATE' then
      if old.created_at = now() then
        return null;
      end if;
    end if;
    v_client_id := (v_row ->> 'id')::bigint;
    v_agency_id := (v_row ->> 'agency_id')::bigint;
    v_action := 'client.' || case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  else
    v_client_id := (v_row ->> 'client_id')::bigint;
    select c.agency_id into v_agency_id from public.clients c where c.id = v_client_id and c.created_at <> now();
    if not found then
      return null;
    end if;
    v_action := 'settings.' || tg_table_name || '.' || lower(tg_op);
  end if;

  if not exists (select 1 from public.agencies a where a.id = v_agency_id) then
    return null;
  end if;

  -- Never contact values (a location's address and phone).
  perform private.audit(v_agency_id, v_client_id, v_action, tg_table_name, v_row ->> 'id',
    v_old - array['address', 'phone', 'email'], v_new - array['address', 'phone', 'email'], (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_settings() from public, anon, authenticated, service_role;

comment on function private.audit_settings() is
  'Audits a row of clients or of a client settings table. Attach it only to clients and to tables with client_id whose columns hold no '
  'secrets or contact values (address, phone and email are dropped, nothing else is). On an agency-level table (no client_id) it '
  'silently writes nothing.';

-- ---------------------------------------------------------------- 3. billing

create trigger audit_settings after insert or update or delete on public.client_billing
  for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- 4. plans and prices

-- Security definer (it writes audit_log through private.audit, which no API role may call), owned by postgres, called only as a trigger.
create function private.audit_agency_offer() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb := jsonb_build_object('plans', new.plans, 'guarantee', new.guarantee, 'terms', new.terms,
                                      'annual_discount_bp', new.annual_discount_bp, 'faq', new.faq);
begin
  if tg_op = 'UPDATE' then
    v_before := jsonb_build_object('plans', old.plans, 'guarantee', old.guarantee, 'terms', old.terms,
                                   'annual_discount_bp', old.annual_discount_bp, 'faq', old.faq);
    if v_before = v_after then
      return null;
    end if;
  end if;

  perform private.audit(new.agency_id, null, 'settings.agency_offer.' || lower(tg_op), 'agency_offer', new.agency_id::text,
    v_before, v_after, (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_agency_offer() from public, anon, authenticated, service_role;

create trigger audit_agency_offer after insert or update on public.agency_offer
  for each row execute function private.audit_agency_offer();

-- ---------------------------------------------------------------- 5. set_client_assignments

-- As in 20261009070917, plus: no audit row when the set is unchanged. Signature, security settings and grants are unchanged (restated).
create or replace function public.set_client_assignments(p_member_id bigint, p_client_ids bigint[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.agency_members;
  v_before jsonb;
  v_after jsonb;
begin
  v_member := private.lock_team_member(p_member_id);

  if v_member.role <> 'staff' then
    raise exception 'owners and admins reach every client; they are not assigned' using errcode = '22023';
  end if;

  v_before := private.member_client_ids(v_member.agency_id, v_member.user_id);
  perform private.replace_assignments(v_member.agency_id, v_member.user_id, p_client_ids);
  v_after := private.member_client_ids(v_member.agency_id, v_member.user_id);

  if v_after <> v_before then
    perform private.audit(v_member.agency_id, null, 'member.assignments_changed', 'agency_members', p_member_id::text,
      jsonb_build_object('user_id', v_member.user_id, 'client_ids', v_before),
      jsonb_build_object('user_id', v_member.user_id, 'client_ids', v_after),
      (select auth.uid()));
  end if;
end;
$$;

revoke execute on function public.set_client_assignments(bigint, bigint[]) from public, anon;
grant execute on function public.set_client_assignments(bigint, bigint[]) to authenticated;
