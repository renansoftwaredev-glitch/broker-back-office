-- Funding & Credit pack Task 36, fix round 1 (review of c830784..bf10288). 20261010171544_funding_polish.sql stays as committed.
--  * I1: a fee line is audited when it is made, not only when it changes. The rate a money holder chooses at Mark funded (p_fee_bp) is
--    written by deal_mark_funded's insert, which the deal_fees trigger did not see (after update only). The trigger now covers insert too,
--    with the column list of 20261010103427_funding_money_fixes.sql (the invoice reference as "changed"): money.deal_fees.insert, every
--    listed column after, the caller as the actor. A client or agency delete still writes nothing (no delete on the list).
--  * M1: vault_access_page also names where the item is: the deal's name for a document on a deal, else the contact's name for a document
--    or a value of a contact; null for the business's own items and for an item no longer on file. A new column is a new return type, so the
--    function is dropped and made again, as before but for the two columns (and the joins that read them).

-- ---------------------------------------------------------------- I1: fee lines audited at creation

drop trigger audit_money on public.deal_fees;
create trigger audit_money after insert or update on public.deal_fees
  for each row execute function private.audit_money('rate_bp', 'base_cents', 'status', 'paid_cents', '~invoice_ref');

-- ---------------------------------------------------------------- M1: the vault log names the deal or contact

drop function public.vault_access_page(bigint, int, int);

-- As 20261010171544_funding_polish.sql, plus deal_name (the document's deal) and contact_name (the item's contact: first and last name,
-- or null when both are blank), read as the caller like the rest.
create function public.vault_access_page(p_client_id bigint, p_offset int, p_limit int)
returns table (id bigint, created_at timestamptz, user_id uuid, action text, reason text, reason_text text, refusal text, item_kind text,
               item_class text, item_number bigint, deal_name text, contact_name text)
language sql stable security invoker set search_path = ''
as $$
  with page as (
    select g.id, g.created_at, g.user_id, g.action, g.reason, g.reason_text, g.refusal, g.item_kind, g.item_id
    from public.vault_access_log g
    where g.client_id = p_client_id
    order by g.created_at desc, g.id desc
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 0), 0), 101)
  )
  select p.id, p.created_at, p.user_id, p.action, p.reason, p.reason_text, p.refusal, p.item_kind,
         coalesce(d.class, v.kind),
         case when d.id is not null then substring(d.file_name from '-([1-9][0-9]*)\.[a-z]+$')::bigint
              when v.id is not null
                then (select count(*) from public.vault_values x where x.client_id = v.client_id and x.kind = v.kind and x.id <= v.id) end,
         o.name,
         nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), '')
  from page p
  left join public.vault_documents d on p.item_kind = 'document' and d.client_id = p_client_id and d.id = p.item_id
  left join public.vault_values v on p.item_kind = 'value' and v.client_id = p_client_id and v.id = p.item_id
  left join public.opportunities o on o.client_id = p_client_id and o.id = d.opportunity_id
  left join public.contacts k on k.client_id = p_client_id and k.id = coalesce(d.contact_id, v.contact_id)
  order by p.created_at desc, p.id desc
$$;

revoke execute on function public.vault_access_page(bigint, int, int) from public, anon;
grant execute on function public.vault_access_page(bigint, int, int) to authenticated;
