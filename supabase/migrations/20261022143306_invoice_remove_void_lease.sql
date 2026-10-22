-- Task C174 (C170, the C166 re-review's m-1): Remove and Void take the draft's lease themselves. Until now they checked the lease and then
-- asked the provider, so a Send could claim the draft in between and email a link to a page the Void had just voided (nothing charged).
-- Now removeDraftInvoice and voidInvoice claim the draft through public.invoice_claim (the claim the five send paths use: a live lease of
-- a send is "being sent") before the provider is asked, and end the lease after; a Send that comes while they hold it is "being sent".
--  * public.invoice_remove_draft, re-created from its newest body (20261019221924_invoice_claim_lease.sql) with its grants restated, takes
--    p_lease: the lease end of the caller's own claim. A live lease is refused unless it is that one (left out: any live lease is refused,
--    as before). The three-argument function is dropped, so no overload is left.
--  * public.invoice_void is unchanged: Void holds the lease when it voids a draft, and an open invoice has none.

drop function public.invoice_remove_draft(bigint, bigint, uuid);

-- As in 20261019221924_invoice_claim_lease.sql, except: the caller's own live lease (p_lease) is not refused.
create function public.invoice_remove_draft(p_client_id bigint, p_invoice_id bigint, p_actor uuid, p_lease timestamptz default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_until timestamptz;
begin
  select i.status, i.claim_until into v_status, v_until from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id for update;
  if not found then
    return false;
  end if;
  if v_status <> 'draft' or exists (select 1 from public.payments p where p.client_id = p_client_id and p.invoice_id = p_invoice_id) then
    raise exception 'Only a draft with no payment can be removed.' using errcode = '22023';
  end if;
  -- Task C166 review m4: a send holds it (it may be at the provider right now); Task C174 (C170): the Remove's own lease is not a send's
  if v_until >= now() and v_until is distinct from p_lease then
    raise exception 'This is being sent right now. Try again in a minute.' using errcode = '22023';
  end if;
  -- EN191 (review I1): a fee's draft is voided instead, so the fee line keeps a true record and can be invoiced again
  if exists (select 1 from public.deal_fees f where f.client_id = p_client_id and f.invoice_id = p_invoice_id)
     or exists (select 1 from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id and i.deal_fee_id is not null) then
    raise exception 'This draft bills a fee. Void it instead; the fee can then be invoiced again.' using errcode = '22023';
  end if;
  -- Task 34b review I-2: removed, a late fee would be made again at the next run; voided, it is never charged again
  if exists (select 1 from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id and i.parent_invoice_id is not null) then
    raise exception 'This draft is a late fee. Void it instead; it is not charged again.' using errcode = '22023';
  end if;
  delete from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'invoice.remove', 'invoice',
                        p_invoice_id::text, null, null, p_actor);
  return true;
end;
$$;
revoke execute on function public.invoice_remove_draft(bigint, bigint, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.invoice_remove_draft(bigint, bigint, uuid, timestamptz) to service_role;
