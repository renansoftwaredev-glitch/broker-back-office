-- Task FX-0 fix round 1 (ruling EN644; the review's I1, M1, M5, M7). 20261107020142_funding_fx0_fixes.sql stays as committed. Each changed
-- function is a create or replace from its newest body, keeping its signature, security mode and search_path, with its revokes and grants
-- restated.
--  * I1: the hourly late-fee pass makes no late fee on a fee invoice (deal_fee_id) nor on a part of a split one (installment_of a fee
--    invoice): the fee consent names the fee and nothing more (bar b). Every other invoice is as before.
--  * M1: fee_invoice refuses a fee line that rests on no fee consent (authorization_id null, such as a line made at the old automatic
--    10%), with CR039.
--  * M7: a fee's invoice may bill less than the agreed fee (a discount), never more (CR039).
--  * M5: a client upload closes a checklist task only while the link's contact is still the deal's contact, and a file staff send back
--    ("replace") opens again the task its upload closed.

-- ---------------------------------------------------------------- I1: no late fee on a fee

-- As 20261015112611_invoice_money_fixes.sql, plus the skip of a fee invoice and of a part of one.
create or replace function private.invoice_late_fees(p_limit int default 200) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_fee bigint;
  v_id bigint;
  v_number text;
  v_user uuid;
  v_n int := 0;
  v_what text;
  v_link text;
begin
  for r in
    select i.id, i.client_id, i.contact_id, i.opportunity_id, i.number, i.total_cents - i.amount_paid_cents as due, i.due_on,
           s.late_fee as policy, s.default_provider, (now() at time zone c.timezone)::date as today,
           (select count(*) from public.invoices f where f.client_id = i.client_id and f.parent_invoice_id = i.id) as charged_count,
           (select coalesce(sum(f.total_cents), 0) from public.invoices f where f.client_id = i.client_id and f.parent_invoice_id = i.id
            and f.status <> 'void')::bigint as charged_cents
    from public.invoices i
    join public.clients c on c.id = i.client_id
    join public.payment_settings s on s.client_id = i.client_id
    where c.deleted_at is null and s.late_fee is not null and i.kind = 'invoice' and i.status in ('open', 'partially_paid')
      and i.parent_invoice_id is null and i.due_on is not null and i.due_on < (now() at time zone c.timezone)::date
      and i.sent_at is not null and i.sent_at >= (s.late_fee ->> 'since')::timestamptz
      -- FX-0 fix round 1 (I1): not a fee invoice, nor a part of one
      and i.deal_fee_id is null
      and not exists (select 1 from public.invoices p where p.client_id = i.client_id and p.id = i.installment_of and p.deal_fee_id is not null)
    order by i.id
  loop
    exit when v_n >= greatest(coalesce(p_limit, 0), 0);
    begin
      v_fee := private.late_fee_due(r.due, r.due_on, r.today, r.policy, r.charged_count, r.charged_cents);
      continue when v_fee <= 0;
      v_what := left('Late fee on ' || coalesce(r.number, 'an invoice'), 200);
      v_id := null;
      insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, subtotal_cents, lines, description,
                                   title, due_on, parent_invoice_id, late_fee_seq)
      values (r.client_id, r.contact_id, r.opportunity_id, r.default_provider, 'draft', 'invoice', v_fee, v_fee,
              jsonb_build_array(jsonb_build_object('description', v_what, 'quantity', 1, 'unit_cents', v_fee, 'taxable', false)), v_what,
              'Late fee', r.today, r.id, r.charged_count + 1)
      on conflict (client_id, parent_invoice_id, late_fee_seq) where parent_invoice_id is not null do nothing
      returning id, number into v_id, v_number;
      continue when v_id is null;
      v_n := v_n + 1;
      v_link := format('/clients/%s/invoices', r.client_id);
      if r.contact_id is not null then
        v_link := format('/clients/%s/contacts/%s', r.client_id, r.contact_id);
      end if;
      for v_user in select u from public.engine_owners_and_admins(r.client_id) u loop
        perform public.notification_add(r.client_id, v_user, format('Late fee %s on %s is ready to send', v_number, coalesce(r.number, 'an invoice')),
                                         v_link, 'late-fee:' || v_id || ':' || v_user);
      end loop;
    exception when others then
      raise warning 'invoice_late_fees: invoice % was skipped (%)', r.id, sqlstate;
    end;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.invoice_late_fees(int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M1: a fee is invoiced only on its consent

-- As 20261015112610_invoice_money.sql, plus the CR039 refusal of a line with no fee consent behind it, after the refusals that came before.
create or replace function public.fee_invoice(p_fee_id bigint, p_due_on date) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  f public.deal_fees;
  v_contact bigint;
  s public.payment_settings;
  v_tz text;
  v_id bigint;
  v_number text;
begin
  select x.* into f from public.deal_fees x where x.id = p_fee_id;
  perform private.require_money(f.client_id);
  select x.* into f from public.deal_fees x where x.id = p_fee_id for update;
  if f.status = 'void' then
    raise exception 'This fee is void.' using errcode = '22023';
  end if;
  -- EN191 (review I1): billed elsewhere (a reference typed from another tool, no invoice here) is never billed again here
  if f.invoice_id is null and f.invoice_ref is not null then
    if f.status = 'invoiced' then
      raise exception 'This fee was invoiced in another tool.' using errcode = '22023';
    end if;
    raise exception 'This fee has an invoice reference from another tool. Clear it under Change the fee line first.' using errcode = '22023';
  end if;
  -- invoiced again only when its own invoice is void
  if f.status = 'paid'
     or (f.status = 'invoiced'
         and not exists (select 1 from public.invoices i where i.client_id = f.client_id and i.id = f.invoice_id and i.status = 'void')) then
    raise exception 'This fee is already invoiced.' using errcode = '22023';
  end if;
  if coalesce(f.amount_cents, 0) <= 0 then
    raise exception 'The fee is $0, so there is nothing to invoice.' using errcode = '22023';
  end if;
  -- FX-0 fix round 1 (M1): only a fee the client agreed to in a fee consent
  if f.authorization_id is null then
    raise exception 'This fee rests on no fee consent from the client, so it is not invoiced.' using errcode = 'CR039';
  end if;
  select o.contact_id into v_contact from public.opportunities o where o.client_id = f.client_id and o.id = f.opportunity_id;
  if v_contact is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  select x.* into s from public.payment_settings x where x.client_id = f.client_id;
  select c.timezone into v_tz from public.clients c where c.id = f.client_id;
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, description, due_on, title, terms, created_by, deal_fee_id)
  values (f.client_id, v_contact, f.opportunity_id, coalesce(s.default_provider, 'manual'), 'draft', 'invoice', f.amount_cents, 'Client fee',
          coalesce(p_due_on, (now() at time zone v_tz)::date + coalesce(s.invoice_due_days, 30)), s.invoice_title, s.invoice_terms, (select auth.uid()), f.id)
  returning id, number into v_id, v_number;
  update public.deal_fees x
  set status = 'invoiced', invoice_id = v_id, invoice_ref = v_number, invoiced_on = (now() at time zone v_tz)::date
  where x.id = f.id;
  return v_id;
end;
$$;
revoke execute on function public.fee_invoice(bigint, date) from public, anon, service_role;
grant execute on function public.fee_invoice(bigint, date) to authenticated;

-- ---------------------------------------------------------------- M7: less than the agreed fee, never more

-- As 20261107020142_funding_fx0_fixes.sql, except that a total below the fee line's amount (a discount) is taken.
create or replace function private.fee_invoice_matches_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.total_cents > (select f.amount_cents from public.deal_fees f where f.client_id = new.client_id and f.id = new.deal_fee_id) then
    raise exception 'A fee''s invoice bills at most the fee the client agreed to.' using errcode = 'CR039';
  end if;
  return new;
end;
$$;
revoke execute on function private.fee_invoice_matches_fee() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M5: the deal's own contact; replace opens the task again

-- As 20261107020142_funding_fx0_fixes.sql, except: the link's contact must still be the deal's, and a request sent back ("replace") opens
-- the done checklist task of the same title again (the client's next upload closes it again).
create or replace function private.checklist_task_received() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.tasks t
  set done_at = case when new.status = 'received' then now() end
  from public.document_links l
  join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id
  where l.client_id = new.client_id and l.id = new.link_id
    and t.client_id = l.client_id and t.opportunity_id = l.opportunity_id and t.checklist_stage_id is not null
    and (t.done_at is null) = (new.status = 'received')
    and lower(t.title) in (lower('Collect ' || new.title),
                           case when position(': ' in new.title) > 0 then lower(regexp_replace(new.title, '^(.+?): ', '\1: collect ')) end);
  return null;
end;
$$;
revoke execute on function private.checklist_task_received() from public, anon, authenticated, service_role;

drop trigger checklist_task_received on public.document_requests;
create trigger checklist_task_received after update of status on public.document_requests
  for each row when (new.kind = 'document' and new.status in ('received', 'replace') and old.status is distinct from new.status)
  execute function private.checklist_task_received();
