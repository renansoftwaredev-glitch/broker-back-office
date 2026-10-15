-- Engine Task 35 re-review N-1. Voiding an invoice paid in parts voids its payments first (voidInvoice); the last one voids the invoice
-- itself (private.installments_sync, 20261015103454), so the member's own invoice_void of it found nothing to change and its "invoice.void"
-- audit line, the one with the member's name, was never written.
--  * public.invoice_void re-created from its newest body (20261014070602_invoices_run.sql): an invoice already void because every one of
--    its payments is void answers true and is audited in the actor's name, once (a second call writes nothing more). Grants restated; same
--    signature, so no overload.

-- As in 20261014070602_invoices_run.sql, except: an invoice its payments voided is audited once in the actor's name and answers true.
create or replace function public.invoice_void(p_client_id bigint, p_invoice_id bigint, p_actor uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invoices;
begin
  update public.invoices i set status = 'void'
  where i.client_id = p_client_id and i.id = p_invoice_id and i.status in ('draft', 'open') and i.amount_paid_cents = 0
  returning * into v_inv;
  if not found then
    -- re-review N-1: voided by its payments a moment before; the member's void is still recorded, once
    select * into v_inv from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id and i.status = 'void';
    if found and exists (select 1 from public.invoices x where x.client_id = p_client_id and x.installment_of = p_invoice_id)
       and not exists (select 1 from public.invoices x where x.client_id = p_client_id and x.installment_of = p_invoice_id and x.status <> 'void') then
      if not exists (select 1 from public.audit_log a where a.client_id = p_client_id and a.action = 'invoice.void' and a.object_type = 'invoice'
                     and a.object_id = p_invoice_id::text) then
        perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'invoice.void', 'invoice',
                              p_invoice_id::text, null, null, p_actor);
      end if;
      return true;
    end if;
    return false;
  end if;
  perform private.engine_emit(v_inv.client_id, 'invoice.voided', 'invoice', v_inv.id, v_inv.contact_id,
                              jsonb_build_object('match', jsonb_build_object('provider', v_inv.provider, 'kind', v_inv.kind)));
  perform private.audit((select c.agency_id from public.clients c where c.id = v_inv.client_id), v_inv.client_id, 'invoice.void', 'invoice',
                        v_inv.id::text, null, null, p_actor);
  return true;
end;
$$;
revoke execute on function public.invoice_void(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.invoice_void(bigint, bigint, uuid) to service_role;
