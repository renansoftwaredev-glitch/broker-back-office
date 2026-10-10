-- Funding & Credit pack Task 21: a lender's status changes only through lender_set_status, which audits it (FC41, FC11). Earlier
-- migrations stay as committed.
--  * Staff pause or offboard a lender instead of deleting it (FR39): a paused lender leaves matching while its open files continue, an
--    offboarded one keeps every record (spec §5.3; DL §9.1). Prospect, applying and active are the other relationship statuses (FR37(b)).
--  * The function sets the transaction-local switch trifecta.lender_status before its update and turns it off after it; the trigger
--    refuses a changed status without the switch (42501), whoever writes (the switch pattern of document_link_reminder_guard). The switch
--    is set with set_config(..., true), so it ends with the transaction; set_config is not callable through the API, whose schemas are
--    public and graphql_public.

-- ---------------------------------------------------------------- the guard

-- Before an update of lenders.status: a changed status needs the switch, which only lender_set_status sets. Security definer, owned by
-- postgres, closed to every API role (FC1).
create function private.lenders_status_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status is distinct from old.status and coalesce(current_setting('trifecta.lender_status', true), '') <> 'on' then
    raise exception 'A lender''s status changes through lender_set_status.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.lenders_status_guard() from public, anon, authenticated, service_role;

create trigger lenders_status_guard before update of status on public.lenders
  for each row execute function private.lenders_status_guard();

-- ---------------------------------------------------------------- the function

-- Sets a lender's status, for any member who reaches its client (MFA through accessible_client_ids). A lender of a client the caller
-- cannot reach and a lender that does not exist get the same answer (42501 "client not found"), so the call tells nothing about another
-- agency's ids. A status outside the list is 22023. An unchanged status writes nothing; a change writes lender.status_changed with the
-- status alone before and after.
create function public.lender_set_status(p_lender_id bigint, p_status text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_old text;
begin
  select l.client_id into v_client_id from public.lenders l where l.id = p_lender_id;
  perform private.require_client_access(v_client_id); -- null (no such lender) is refused like a client out of reach
  if p_status is null or p_status not in ('prospect', 'applying', 'active', 'paused', 'offboarded') then
    raise exception 'not a lender status' using errcode = '22023';
  end if;
  select l.status into v_old from public.lenders l where l.id = p_lender_id for update;
  if v_old = p_status then
    return;
  end if;

  perform set_config('trifecta.lender_status', 'on', true);
  update public.lenders l set status = p_status where l.id = p_lender_id;
  perform set_config('trifecta.lender_status', 'off', true);

  perform private.audit((select c.agency_id from public.clients c where c.id = v_client_id), v_client_id, 'lender.status_changed', 'lender',
    p_lender_id::text, jsonb_build_object('status', v_old), jsonb_build_object('status', p_status), (select auth.uid()));
end;
$$;

revoke execute on function public.lender_set_status(bigint, text) from public, anon;
grant execute on function public.lender_set_status(bigint, text) to authenticated;
