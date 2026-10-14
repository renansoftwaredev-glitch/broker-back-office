-- Task 96c: the find-anything palette's search over contacts and deals (direction §3.4). Called with rpc, a POST, so the search text
-- travels in the request body and never in an address or a log (ruling 48). One call answers both kinds, at most 6 contacts and 5 deals,
-- for one client (p_client_id) or, with null, every client the member reaches. SECURITY INVOKER: row-level security decides what is found,
-- exactly as for the contacts list and the deal board, and only columns those pages already read come back. The contact match is
-- search_contacts' (name, "first last", email, phone, or the phone's digits); a deal matches on its name. A new function: no overload, and
-- search_contacts is unchanged.
create function public.palette_search(p_q text, p_client_id bigint default null)
returns table (
  kind text, id bigint, client_id bigint, client_name text,
  first_name text, last_name text, email text, phone text,
  deal_name text, pipeline_name text, stage_name text, value_cents bigint
)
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
  ), found_contacts as (
    select c.id, c.client_id, c.first_name, c.last_name, c.email, c.phone
    from public.contacts c
    cross join terms t
    where t.q <> ''
      and (p_client_id is null or c.client_id = p_client_id)
      and (
        c.first_name ilike '%' || t.e || '%'
        or c.last_name ilike '%' || t.e || '%'
        or c.email ilike '%' || t.e || '%'
        or c.phone ilike '%' || t.e || '%'
        or (length(t.digits) >= 3 and t.digits <> t.q and c.phone like '%' || t.digits || '%')
        or (t.rest_term is not null and c.first_name ilike '%' || t.first_term || '%' and c.last_name ilike '%' || t.rest_term || '%')
      )
    order by c.id desc
    limit 6
  ), found_deals as (
    select o.id, o.client_id, o.name, o.pipeline_id, o.stage_id, o.value_cents
    from public.opportunities o
    cross join terms t
    where t.q <> ''
      and (p_client_id is null or o.client_id = p_client_id)
      and o.name ilike '%' || t.e || '%'
    order by o.id desc
    limit 5
  )
  select 'contact', c.id, c.client_id, cl.name, c.first_name, c.last_name, c.email, c.phone, null, null, null, null::bigint
  from found_contacts c
  join public.clients cl on cl.id = c.client_id
  union all
  select 'deal', d.id, d.client_id, cl.name, null, null, null, null, d.name, p.name, s.name, d.value_cents
  from found_deals d
  join public.clients cl on cl.id = d.client_id
  left join public.pipelines p on p.id = d.pipeline_id
  left join public.pipeline_stages s on s.id = d.stage_id;
$$;
revoke execute on function public.palette_search(text, bigint) from public, anon;
grant execute on function public.palette_search(text, bigint) to authenticated;
