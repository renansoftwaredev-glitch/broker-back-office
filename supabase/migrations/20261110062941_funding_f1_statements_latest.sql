-- Task F1-2h, C465 (ruling EN746; funding spec §14.1; task-f1-2g-review.md choice 2): the bank statements item asks for the last 3 months,
-- so the deal's vault holds it only when its read statements cover the latest 3: the 3 calendar months before the current one on the
-- client's calendar (private.client_today), each statement period counting the month it ends in. Older months hold nothing, and a file not
-- read yet counts no month (it counts once read, or not at all). The committed migrations stay as they are.
--  * private.funding_items_held: re-created from its newest body (20261109165647_funding_f1_vault_held.sql), every other rule kept (stored
--    on the deal, staff's or accepted on a request; owner_id, details, tax_return as they were), search_path '', no API role's.
--    Its readers (deal_items_held, link_items_held, link_portal_view, client_message_link_items, document_link_reminder_recount) read it as
--    before. A held item can drop when the client's month turns (the latest 3 move); the link task recounts at its next file or read.

create or replace function private.funding_items_held(p_client_id bigint, p_opportunity_id bigint) returns text[]
language sql stable set search_path = ''
as $$
  with files as (
    select d.id, d.class
    from public.vault_documents d
    where d.client_id = p_client_id and d.opportunity_id = p_opportunity_id and d.status = 'stored'
      and d.class in ('bank_statement', 'identity', 'tax_return')
      and (d.source <> 'link'
           or exists (select 1 from public.document_requests r
                      where r.client_id = d.client_id and r.vault_document_id = d.id and r.status = 'accepted'))
  ),
  -- C465: the latest 3 months, those before the client's own month
  latest as (
    select (date_trunc('month', private.client_today(p_client_id)) - n * interval '1 month')::date as month from generate_series(1, 3) n
  ),
  months as (
    select count(distinct date_trunc('month', p.period_end)::date) as n
    from public.statement_periods p
    join public.statement_reads r on r.client_id = p.client_id and r.id = p.read_id
    where p.client_id = p_client_id and r.status = 'read'
      and r.vault_document_id in (select f.id from files f where f.class = 'bank_statement')
      and date_trunc('month', p.period_end)::date in (select l.month from latest l)
  )
  select array_remove(array[
    case when (select n from months) = 3 then 'bank_statements' end,
    -- shortcut: one photo ID holds "a photo ID for each owner"; upgrade when the file knows how many owners it has
    case when exists (select 1 from files f where f.class = 'identity') then 'owner_id' end,
    case when (select count(distinct case when v.kind in ('ssn', 'itin') then 'id' else v.kind end)
               from public.vault_values v
               join public.opportunities o on o.client_id = v.client_id and o.contact_id = v.contact_id
               where o.client_id = p_client_id and o.id = p_opportunity_id and v.disposed_at is null and v.kind in ('ssn', 'itin', 'dob', 'ein')) = 3
         then 'details' end,
    case when exists (select 1 from files f where f.class = 'tax_return') then 'tax_return' end], null);
$$;
revoke execute on function private.funding_items_held(bigint, bigint) from public, anon, authenticated, service_role;
