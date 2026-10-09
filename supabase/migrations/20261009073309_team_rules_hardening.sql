-- Team rules hardening (GHL parity Task 20, review fix round 1). 20261009070917_audit_log.sql stays as committed; these replace parts of it.
-- 1. private.lock_team_member locks the agency row `for no key update` instead of `for update`. Every insert that references the agency
--    (an audit_log row, a client, a member) takes a key-share lock on that row through its foreign key; `for update` conflicts with it,
--    so a team change made those inserts wait and could deadlock (40P01) against ghl_connection_save or a client delete. `for no key
--    update` does not conflict with key share, and still conflicts with itself, so team changes in one agency still run one at a time.
-- 2. set_member_role refuses an unchanged role (22023 "The role is already <role>.", ruling TR7). Before, a same-role call replaced the
--    member's assignments with p_client_ids (default none), which wiped them; assignment edits belong to set_client_assignments.
-- 3. The comment on private.audit in 20261009070917 said an invoker trigger may call it. It may not: it has no grant, and the private
--    schema is closed to API roles. Only definer functions and triggers owned by postgres can call it (recorded on the function below).
-- Signatures, security settings and grants are unchanged; create or replace keeps the grants, and they are restated.

create or replace function private.lock_team_member(p_member_id bigint) returns public.agency_members
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.agency_members;
begin
  select * into v_member from public.agency_members m where m.id = p_member_id;
  if not found or not private.is_agency_admin(v_member.agency_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;

  -- One team change per agency at a time (PF27); no key update, so inserts referencing the agency do not wait (see the header).
  perform 1 from public.agencies a where a.id = v_member.agency_id for no key update;

  select * into v_member from public.agency_members m where m.id = p_member_id;
  if not found or not private.is_agency_admin(v_member.agency_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  return v_member;
end;
$$;

revoke execute on function private.lock_team_member(bigint) from public, anon, authenticated, service_role;

-- As in 20261009070917, plus the unchanged-role refusal (after the owner rule, so an admin touching an owner still gets CR012).
create or replace function public.set_member_role(p_member_id bigint, p_role text, p_client_ids bigint[] default '{}') returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.agency_members;
  v_before jsonb;
begin
  v_member := private.lock_team_member(p_member_id);

  if p_role is null or p_role not in ('owner', 'admin', 'staff') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if 'owner' in (v_member.role, p_role) and v_member.agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an owner can give, change or remove the owner role.' using errcode = 'CR012';
  end if;
  if p_role = v_member.role then
    raise exception 'The role is already %.', p_role using errcode = '22023';
  end if;
  if v_member.role = 'owner'
     and (select count(*) from public.agency_members m where m.agency_id = v_member.agency_id and m.role = 'owner') = 1 then
    raise exception 'The agency needs at least one owner.' using errcode = 'CR011';
  end if;
  if p_role <> 'staff' and cardinality(coalesce(p_client_ids, '{}')) > 0 then
    raise exception 'owners and admins reach every client; they are not assigned' using errcode = '22023';
  end if;

  v_before := jsonb_build_object('user_id', v_member.user_id, 'role', v_member.role,
                                 'client_ids', private.member_client_ids(v_member.agency_id, v_member.user_id));

  update public.agency_members m set role = p_role where m.id = p_member_id;
  perform private.replace_assignments(v_member.agency_id, v_member.user_id, case when p_role = 'staff' then p_client_ids else '{}' end);

  perform private.audit(v_member.agency_id, null, 'member.role_changed', 'agency_members', p_member_id::text, v_before,
    jsonb_build_object('user_id', v_member.user_id, 'role', p_role,
                       'client_ids', private.member_client_ids(v_member.agency_id, v_member.user_id)),
    (select auth.uid()));
end;
$$;

revoke execute on function public.set_member_role(bigint, text, bigint[]) from public, anon;
grant execute on function public.set_member_role(bigint, text, bigint[]) to authenticated;

comment on function private.audit(bigint, bigint, text, text, text, jsonb, jsonb, uuid) is
  'Writes one audit_log row. No grant: only definer functions and triggers owned by postgres can call it.';
