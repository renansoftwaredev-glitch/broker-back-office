-- Task C166 (Ruling EN343, option A; the C164 review's three design points): a lease on a send's claim of a draft invoice or estimate.
--
-- A draft about to be sent is claimed (provider_tried_at, Ruling EN250) by one send. Until now a second send could not tell "another send
-- is in the middle of it" from "a send was cut off", so it sent its own message: two emails to the customer (never a second charge: one
-- Stripe invoice under one set of keys). Now the claim carries a lease:
--  * invoices.claim_until: the claim's lease end. It is set in the same guarded update as the claim, on the database's clock, and every
--    send checks it on that clock (claim_until is null or claim_until < now()). The send ends its own lease when it returns; a send whose
--    process stopped leaves it to run out.
--  * 15 minutes: longer than any send can still be running. A send runs inside one server request, which the host stops at its function
--    time limit; the highest that limit can be set on Vercel is 800 s (Pro and Enterprise, fluid compute), and the default is 300 s. The
--    engine's own route stops at 60 s. 900 s outlasts the 800 s ceiling by 100 s whatever the project's setting, so a lease never runs
--    out under a send still at Stripe or still emailing. Cost: a send cut off by a stopped process is finished by the next Send only
--    after up to 15 minutes.
--  * invoices.claim_request_id: the request id of the message the claim sends (a member's form, the engine's own id for the invoice; none
--    for Mark as sent and the engine's Send an estimate step). A send that takes a lapsed claim again sends under it, so a message that
--    went is answered again (message_begin) and never sent twice.
--  * public.invoice_claim: the claim. A live lease answers {taken: false, until, request_id} (the holder's request id: the engine tells its
--    own lease from a member's, review m3); changed meanwhile answers {taken: false}. A lapsed claim
--    is taken again under the same tried time (the provider's idempotency keys), except a Manual invoice or an estimate (nothing reaches
--    a provider) with no message that may have gone for its request id (none, or only a failed one; review m2) and no payments made
--    from it: nothing went, so it is let go to the new send as its own fresh claim (design point 3), which a refusal can let go so the
--    draft can be changed again.
--  * Review m4: public.invoice_remove_draft, re-created from its newest body (20261015112611_invoice_money_fixes.sql) with its grants
--    restated, refuses a draft under a live lease with the same words, so an owner's Remove never deletes a draft a send is at Stripe
--    with (the void action checks the lease too).
--  * Review m5: a lease only ever sits on a claim (invoices_claim_lease_check), so a writer that clears the tried time must clear the
--    lease too, or the draft would read "being sent" for 15 minutes.

alter table public.invoices
  add column claim_until timestamptz,
  add column claim_request_id uuid,
  add constraint invoices_claim_lease_check check (claim_until is null or provider_tried_at is not null);
comment on column public.invoices.claim_until is
  'Task C166: the lease end of the send that claimed this draft (provider_tried_at). While it lives no other send takes the draft.';
comment on column public.invoices.claim_request_id is
  'Task C166: the request id of the message the claim sends; a send that takes a lapsed claim again sends under it (never twice).';

create function public.invoice_claim(p_client_id bigint, p_invoice_id bigint, p_provider text, p_tried_at timestamptz, p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.invoices;
  v_fresh boolean := true;
  v_until timestamptz;
  v_request uuid;
  v_lease constant interval := interval '15 minutes';
begin
  if p_tried_at is null then
    -- a draft not yet tried: the claim and its lease in one guarded update
    update public.invoices i
       set provider = p_provider, provider_tried_at = now(), claim_until = now() + v_lease, claim_request_id = p_request_id
     where i.client_id = p_client_id and i.id = p_invoice_id and i.status = 'draft' and i.provider_tried_at is null
       and (i.claim_until is null or i.claim_until < now())
    returning * into v;
  else
    -- a tried draft, under the same claim: locked, so the checks below and the take see one state
    select * into v from public.invoices i
     where i.client_id = p_client_id and i.id = p_invoice_id and i.status = 'draft' and i.provider_tried_at = p_tried_at
       and (i.claim_until is null or i.claim_until < now())
    for update;
    if found then
      v_fresh := (v.provider = 'manual' or v.kind = 'estimate') and v.provider_invoice_id is null
        and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.request_id = v.claim_request_id
                        and m.status <> 'failed')
        and not exists (select 1 from public.invoices x where x.client_id = p_client_id and x.installment_of = v.id);
      update public.invoices i
         set provider = case when v_fresh then p_provider else i.provider end,
             provider_tried_at = case when v_fresh then now() else i.provider_tried_at end,
             claim_until = now() + v_lease,
             -- a message that failed sent nothing: the new send's own request id goes instead (the failed one would never send)
             claim_request_id = case when v_fresh or i.claim_request_id is null
                                       or exists (select 1 from public.messages m where m.client_id = p_client_id
                                                  and m.request_id = i.claim_request_id and m.status = 'failed')
                                     then p_request_id else i.claim_request_id end
       where i.client_id = p_client_id and i.id = v.id and (i.claim_until is null or i.claim_until < now())
      returning * into v;
    end if;
  end if;
  if v.id is not null then
    return jsonb_build_object('taken', true, 'fresh', v_fresh, 'tried_at', v.provider_tried_at, 'until', v.claim_until,
                              'request_id', v.claim_request_id);
  end if;
  -- not taken: another send's lease lives (being sent), else the draft changed meanwhile
  select i.claim_until, i.claim_request_id into v_until, v_request from public.invoices i
   where i.client_id = p_client_id and i.id = p_invoice_id and i.status = 'draft' and i.claim_until >= now();
  if found then
    return jsonb_build_object('taken', false, 'until', v_until, 'request_id', v_request);
  end if;
  return jsonb_build_object('taken', false);
end;
$$;
revoke execute on function public.invoice_claim(bigint, bigint, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.invoice_claim(bigint, bigint, text, timestamptz, uuid) to service_role;

-- As in 20261015112611_invoice_money_fixes.sql, except: a draft under another send's live lease is refused (review m4).
create or replace function public.invoice_remove_draft(p_client_id bigint, p_invoice_id bigint, p_actor uuid) returns boolean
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
  -- Task C166 review m4: a send holds it (it may be at the provider right now)
  if v_until >= now() then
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
revoke execute on function public.invoice_remove_draft(bigint, bigint, uuid) from public, anon, authenticated;
grant execute on function public.invoice_remove_draft(bigint, bigint, uuid) to service_role;
