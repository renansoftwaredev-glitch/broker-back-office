-- Task F1-2h, C466 (ruling EN746; funding spec §14.1; task-f1-2g-review.md choice 3): "A photo ID for each owner" is held only with one
-- photo ID per owner the application names, so a two-owner deal with one ID still asks for the second. The owners are counted as
-- applicationAnswers counts them (src/lib/funding/application-pdf.ts): the applicant (the deal's contact; one owner when there is none) and
-- the other contacts of the applicant's company whose custom ownership_percent is a whole number (Number.isSafeInteger: a JSON number with
-- no fraction, at most 2^53 - 1 either way). tests/unit/funding/owner-twin.test.ts holds the two rules to one fixture. The committed
-- migrations stay as they are.
--  * private.funding_items_held: re-created from its newest body (20261110062941_funding_f1_statements_latest.sql), every other rule kept,
--    search_path '', no API role's.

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
  ),
  -- C466: the owners the application names, the applicant and the company's contacts with a whole-number share
  owners as (
    select 1 + count(k.id) as n
    from public.opportunities o
    join public.contacts a on a.client_id = o.client_id and a.id = o.contact_id
    join public.contacts k on k.client_id = a.client_id and k.company_id = a.company_id and k.id <> a.id
    -- the share as a number only when it is a JSON number (a string is never cast)
    cross join lateral (select case when jsonb_typeof(k.custom -> 'ownership_percent') = 'number' then (k.custom ->> 'ownership_percent')::numeric end as share) s
    where o.client_id = p_client_id and o.id = p_opportunity_id
      and s.share = trunc(s.share) and abs(s.share) <= 9007199254740991
  )
  select array_remove(array[
    case when (select n from months) = 3 then 'bank_statements' end,
    case when (select count(*) from files f where f.class = 'identity') >= (select n from owners) then 'owner_id' end,
    case when (select count(distinct case when v.kind in ('ssn', 'itin') then 'id' else v.kind end)
               from public.vault_values v
               join public.opportunities o on o.client_id = v.client_id and o.contact_id = v.contact_id
               where o.client_id = p_client_id and o.id = p_opportunity_id and v.disposed_at is null and v.kind in ('ssn', 'itin', 'dob', 'ein')) = 3
         then 'details' end,
    case when exists (select 1 from files f where f.class = 'tax_return') then 'tax_return' end], null);
$$;
revoke execute on function private.funding_items_held(bigint, bigint) from public, anon, authenticated, service_role;
