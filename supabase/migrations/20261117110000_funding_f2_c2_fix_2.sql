-- Task F2-C2 fix round 2 (ruling EN912; the re-review's three small changes). The committed migrations stay as they are; each function
-- below is re-created from its newest body, every guard, search_path, revoke and grant restated.
--  * private.deal_owner (newest: 20261117060000_funding_f2_c2_owners.sql): the deal's company is coalesce(deal.company_id, the deal
--    contact's company_id), as composeApplication and the deal page's owners read it, so a deal whose company is not set yet (the New deal
--    form has no company field) still has its contact's owners.
--  * public.link_token_add (newest: 20261107135809_funding_f1_intake.sql): a staff token (Copy link, on a demo client or one without the
--    lender hub) issues a link never issued before, as the server's own send does: the token is in someone's hands, so the link is open
--    and its owner counts as asked (band.ts reads issued_at).

-- As 20261117060000_funding_f2_c2_owners.sql, with the deal's company falling back to its contact's.
create or replace function private.deal_owner(p_client_id bigint, p_deal public.opportunities, p_contact_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.contacts k
                 where k.client_id = p_client_id and k.id = p_contact_id and k.id is distinct from p_deal.contact_id
                   and k.company_id = coalesce(p_deal.company_id, (select a.company_id from public.contacts a
                                                                   where a.client_id = p_client_id and a.id = p_deal.contact_id))
                   and private.owner_signs(k.custom));
$$;
revoke execute on function private.deal_owner(bigint, public.opportunities, bigint) from public, anon, authenticated, service_role;

-- As 20261107135809_funding_f1_intake.sql, plus (EN912) a staff token issues a link never issued before (the marker
-- document_link_issue_token sets, which the link guard reads).
create or replace function public.link_token_add(p_client_id bigint, p_link_id bigint, p_token_hash bytea, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_reason is null or p_reason not in ('staff', 'email', 'continue', 'new_link') then
    raise exception 'not a reason a token is added for' using errcode = '22023';
  end if;
  perform 1 from public.document_links l where l.client_id = p_client_id and l.id = p_link_id and l.revoked_at is null for update;
  if not found then
    raise exception 'not an open link of this client' using errcode = '22023';
  end if;
  perform private.link_token_insert(p_client_id, p_link_id, p_token_hash, p_reason);
  if p_reason = 'staff' then
    perform set_config('trifecta.link_token', p_link_id::text, true);
    update public.document_links l set issued_at = now() where l.client_id = p_client_id and l.id = p_link_id and l.issued_at is null;
    perform set_config('trifecta.link_token', '', true);
  end if;
end;
$$;
revoke execute on function public.link_token_add(bigint, bigint, bytea, text) from public, anon, authenticated;
grant execute on function public.link_token_add(bigint, bigint, bytea, text) to service_role;
