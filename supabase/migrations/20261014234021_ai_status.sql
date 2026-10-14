-- Task 33: what the builder ("Needs the AI add-on") and the sending rules ("$3.40 of $20.00 used this month") show. Members cannot read
-- client_billing (owners and admins only), so this definer answers whether the client has the AI add-on (or is the agency's own client),
-- this month's use and the cap to any member who reaches the client after MFA, and the add-on's tier to owners and admins only.
-- No function is re-created here.
create function public.ai_status(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_client_access(p_client_id);
  select jsonb_build_object(
      'addon', b.ai_addon is not null or a.alert_client_id is not distinct from c.id,
      'tier', case when private.is_client_admin(c.id) then b.ai_addon end,
      'used_microcents', coalesce(u.cost_microcents, 0),
      'cap_cents', coalesce(m.ai_monthly_cap_cents, 2000))
    into v
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  left join public.client_billing b on b.client_id = c.id
  left join public.messaging_settings m on m.client_id = c.id
  left join public.ai_usage u on u.client_id = c.id and u.month = date_trunc('month', now() at time zone 'utc')::date
  where c.id = p_client_id;
  return v;
end;
$$;
revoke execute on function public.ai_status(bigint) from public, anon, authenticated, service_role;
grant execute on function public.ai_status(bigint) to authenticated;
