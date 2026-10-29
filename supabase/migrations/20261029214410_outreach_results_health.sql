-- Task R6f-2 (lead engine spec rev 8 R6d "The yes flow", R6e "Results and costs", "HQ tile and Health"; carries C246, C251, C260, C262, C263):
-- the lead engine's results, audit and health carries before go-live. Lane 1; no new OB code (next OB063).
--  * C246: the full audit a positive reply starts is on the reply's deal (business_audit_reply_start takes the deal; one of the company's own),
--    so "Use audit findings" finds it from the deal and its person tasks and "Audit started" are on the deal.

-- ---------------------------------------------------------------- C246: the reply-started audit on its deal (newest body: 20261026035730)

-- As in 20261026035730_business_audit_light.sql, with the deal the reply made (outreach_yes_start's): it must be the company's own deal in
-- this client (23503 otherwise, as business_audit_start_impl's own check), so one prospect's audit never lands on another prospect's deal.
-- The audit is started on the deal, so its person tasks and the deal's "Audit started" line are on it too. A null deal starts it as before.
drop function public.business_audit_reply_start(bigint, bigint, uuid);
create function public.business_audit_reply_start(p_client_id bigint, p_company_id bigint, p_owner_user_id uuid, p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_pack text;
  v_city text;
begin
  if p_owner_user_id is null or p_client_id not in (select private.client_ids_of(p_owner_user_id)) then
    raise exception 'You do not have access to this client.' using errcode = '42501';
  end if;
  if p_opportunity_id is not null and not exists (select 1 from public.opportunities o
                                                  where o.client_id = p_client_id and o.id = p_opportunity_id and o.company_id = p_company_id) then
    raise exception 'Deal not found.' using errcode = '23503';
  end if;
  select a.url, a.pack_key, a.city into v_url, v_pack, v_city from public.business_audits a
  where a.client_id = p_client_id and a.company_id = p_company_id order by a.started_at desc, a.id desc limit 1;
  if v_url is null then
    select 'https://' || c.domain into v_url from public.companies c where c.id = p_company_id and c.client_id = p_client_id;
  end if;
  return private.business_audit_start_impl(p_client_id, v_url, p_company_id, null, p_opportunity_id, v_pack, null, v_city, false, 'full', p_owner_user_id, true);
end;
$$;
revoke execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) from public, anon, authenticated;
grant execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) to service_role;
