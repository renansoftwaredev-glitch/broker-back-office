-- Broker P1 Task 3 (spec 6.1): the "Let agents sign up" switch on Partners. Owners and admins only; audited. Members read
-- partner_programs.self_signup through the table's existing select policy.
create function public.partner_signup_set(p_client_id bigint, p_on boolean) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_before boolean;
begin
  perform private.require_client_admin(p_client_id);
  select p.self_signup into v_before from public.partner_programs p where p.client_id = p_client_id for update;
  if not found then
    raise exception 'Start the partner program first.' using errcode = 'PD001';
  end if;
  if v_before is distinct from p_on then
    update public.partner_programs p set self_signup = p_on where p.client_id = p_client_id;
    perform private.audit(c.agency_id, c.id, 'partner.signup_set', 'partner_program', p_client_id::text,
                          jsonb_build_object('self_signup', v_before), jsonb_build_object('self_signup', p_on), (select auth.uid()))
    from public.clients c where c.id = p_client_id;
  end if;
  return p_on;
end;
$$;
revoke execute on function public.partner_signup_set(bigint, boolean) from public, anon, service_role;
grant execute on function public.partner_signup_set(bigint, boolean) to authenticated;
