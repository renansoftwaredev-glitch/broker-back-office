-- QF-3 SA1 (High; QA-2 findings-access.md): any agency owner or admin could add another agency's existing user to their own agency,
-- with no consent and no email; the victim then could not create clients in their own agency and lost their Team and Audit pages. While
-- an account belongs to one agency (the app's rule), add_agency_member refuses anyone who already belongs to another agency (CR041).
-- add_agency_member is the only path that adds a member: the Team page's invite and scripts/add-member.ts both go through
-- inviteToAgency (src/lib/team/users.ts), and no API role may insert into agency_members. The Team page answers the inviter with the
-- same words whether or not the address has an account (src/lib/actions/team.ts). An accept step for people in several agencies is
-- out of scope.

-- As in 20261009070917_audit_log.sql; new: the one-agency check, after the inviter's checks and before the insert.
create or replace function public.add_agency_member(p_agency_id bigint, p_user_id uuid, p_role text, p_client_ids bigint[], p_actor uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor_role text;
  v_member_id bigint;
begin
  if p_actor is not null then
    select m.role into v_actor_role from public.agency_members m where m.agency_id = p_agency_id and m.user_id = p_actor;
    if v_actor_role is null or v_actor_role not in ('owner', 'admin') then
      raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
    end if;
    if p_role = 'owner' and v_actor_role <> 'owner' then
      raise exception 'Only an owner can give, change or remove the owner role.' using errcode = 'CR012';
    end if;
  end if;
  if p_role is null or p_role not in ('owner', 'admin', 'staff') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if p_role <> 'staff' and cardinality(coalesce(p_client_ids, '{}')) > 0 then
    raise exception 'owners and admins reach every client; they are not assigned' using errcode = '22023';
  end if;
  -- one agency per account (SA1); the caller's words never say so, so an invite tells nobody whether an account exists
  if exists (select 1 from public.agency_members m where m.user_id = p_user_id and m.agency_id <> p_agency_id) then
    raise exception 'This person belongs to another agency.' using errcode = 'CR041';
  end if;

  insert into public.agency_members (agency_id, user_id, role) values (p_agency_id, p_user_id, p_role)
  returning id into v_member_id;
  perform private.replace_assignments(p_agency_id, p_user_id, p_client_ids);

  perform private.audit(p_agency_id, null, 'member.invited', 'agency_members', v_member_id::text, null,
    jsonb_build_object('user_id', p_user_id, 'role', p_role, 'client_ids', private.member_client_ids(p_agency_id, p_user_id)),
    p_actor);
  return v_member_id;
end;
$$;
revoke execute on function public.add_agency_member(bigint, uuid, text, bigint[], uuid) from public, anon, authenticated;
grant execute on function public.add_agency_member(bigint, uuid, text, bigint[], uuid) to service_role;
