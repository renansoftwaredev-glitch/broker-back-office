-- Task 101 item 3: estimate.viewed, the first time the customer opens an estimate's page (/e/), once per estimate.
--  * public.estimate_viewed(p_token): the page's script calls it after the page has loaded in a browser (a server action, a POST), so a
--    link scanner or a preview that only GETs the page records nothing (the signing link's "opened" care). Service role only. The estimate
--    is found by its link's hash (as estimate_view): not a draft, not withdrawn, of a client not in Deleted. The first call sets viewed_at
--    (never again) and, while the estimate is still open and not past its last valid day, adds estimate.viewed (subject the estimate,
--    with its contact; match provider and kind, as estimate.sent) and "Estimate EST-0001 opened" on the timeline. Returns nothing.

create function public.estimate_viewed(p_token text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
  v_zone text;
  v_first bigint;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  select * into i from public.invoices x
  where x.link_token_hash = sha256(convert_to(p_token, 'UTF8')) and x.kind = 'estimate' and x.status not in ('draft', 'void');
  if not found then
    return;
  end if;
  select c.timezone into v_zone from public.clients c where c.id = i.client_id and c.deleted_at is null; -- EN100
  if v_zone is null then
    return;
  end if;
  update public.invoices x set viewed_at = now(), last_viewed_at = now()
  where x.id = i.id and x.viewed_at is null
  returning x.id into v_first;
  if v_first is null then
    return;
  end if;
  if i.status = 'open' and (i.expires_on is null or i.expires_on >= (now() at time zone v_zone)::date) then
    perform private.engine_emit(i.client_id, 'estimate.viewed', 'invoice', i.id, i.contact_id,
                                jsonb_build_object('match', jsonb_build_object('provider', i.provider, 'kind', i.kind)));
  end if;
  if i.contact_id is not null or i.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (i.client_id, i.contact_id, i.opportunity_id, 'system', jsonb_build_object('text', format('Estimate %s opened', i.number)));
  end if;
end;
$$;
revoke execute on function public.estimate_viewed(text) from public, anon, authenticated;
grant execute on function public.estimate_viewed(text) to service_role;
