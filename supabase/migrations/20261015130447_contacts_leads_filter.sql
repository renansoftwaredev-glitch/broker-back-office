-- Engine Task 91: the Results page's lead counts open the contacts behind them. search_contacts (newest body
-- 20261014001528_owners_and_task_edit.sql) gains the leads filter: the contacts that came in as leads between p_leads_from and p_leads_to
-- (results_month's rule: made in the period, not by import, not a lead tool's test lead), optionally of one source. The source never goes
-- into an address: the link carries the first 16 hex characters of the SHA-256 of the trimmed source (p_source_key), or "no source"
-- (p_no_source). Same body otherwise. The old signature is dropped (no overload); grants restated.

drop function public.search_contacts(bigint, text, text, int, uuid, boolean);
create function public.search_contacts(p_client_id bigint, p_q text, p_tag text, p_page int, p_owner uuid default null, p_no_owner boolean default false,
                                       p_leads_from timestamptz default null, p_leads_to timestamptz default null, p_source_key text default null,
                                       p_no_source boolean default false)
returns table (id bigint, first_name text, last_name text, email text, phone text, source text, tags text[], owner_user_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select t.q,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.e, q.digits,
           split_part(q.e, ' ', 1) as first_term,
           nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term
    from q
  )
  select c.id, c.first_name, c.last_name, c.email, c.phone, c.source, c.tags, c.owner_user_id
  from public.contacts c
  cross join terms t
  where c.client_id = p_client_id
    and (coalesce(p_tag, '') = '' or c.tags @> array[p_tag])
    and (p_owner is null or c.owner_user_id = p_owner)
    and (not coalesce(p_no_owner, false) or c.owner_user_id is null)
    and (p_leads_from is null and p_leads_to is null
         or c.imported_at is null and not ('test_lead' = any (c.tags))
            and (p_leads_from is null or c.created_at >= p_leads_from) and (p_leads_to is null or c.created_at < p_leads_to))
    and (p_source_key is null or left(encode(sha256(convert_to(nullif(btrim(c.source), ''), 'UTF8')), 'hex'), 16) = p_source_key)
    and (not coalesce(p_no_source, false) or nullif(btrim(c.source), '') is null)
    and (
      t.q = ''
      or c.first_name ilike '%' || t.e || '%'
      or c.last_name ilike '%' || t.e || '%'
      or c.email ilike '%' || t.e || '%'
      or c.phone ilike '%' || t.e || '%'
      or (length(t.digits) >= 3 and t.digits <> t.q and c.phone like '%' || t.digits || '%')
      or (t.rest_term is not null and c.first_name ilike '%' || t.first_term || '%' and c.last_name ilike '%' || t.rest_term || '%')
    )
  order by c.id
  offset p_page * 50
  limit 51;
$$;

revoke execute on function public.search_contacts(bigint, text, text, int, uuid, boolean, timestamptz, timestamptz, text, boolean) from public, anon;
grant execute on function public.search_contacts(bigint, text, text, int, uuid, boolean, timestamptz, timestamptz, text, boolean) to authenticated;
