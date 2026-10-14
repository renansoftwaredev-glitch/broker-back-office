-- Task 96 review M6: the find-anything palette lists the best match first. palette_search is re-created from its newest body
-- (20261014135500_palette_search.sql) with the same signature and return type (create or replace, no overload), grants restated. What
-- changes is the order only: a name (or an email) equal to the text first, then one that starts with it, then one that only holds it; then
-- by name; then newest. The 6 contacts and 5 deals kept are the best ones, and the answer comes back in that order, contacts then deals.
create or replace function public.palette_search(p_q text, p_client_id bigint default null)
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
           lower(t.q) as lq,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.lq, q.e, q.digits,
           split_part(q.e, ' ', 1) as first_term,
           nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term
    from q
  ), found_contacts as (
    select c.id, c.client_id, c.first_name, c.last_name, c.email, c.phone,
           case
             when lower(c.first_name) = t.lq or lower(c.last_name) = t.lq or lower(concat_ws(' ', c.first_name, c.last_name)) = t.lq
               or lower(c.email) = t.lq then 0
             when c.first_name ilike t.e || '%' or c.last_name ilike t.e || '%' or concat_ws(' ', c.first_name, c.last_name) ilike t.e || '%'
               or c.email ilike t.e || '%' then 1
             else 2
           end as fit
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
    order by fit, lower(coalesce(c.first_name, '')), lower(coalesce(c.last_name, '')), c.id desc
    limit 6
  ), found_deals as (
    select o.id, o.client_id, o.name, o.pipeline_id, o.stage_id, o.value_cents,
           case when lower(o.name) = t.lq then 0 when o.name ilike t.e || '%' then 1 else 2 end as fit
    from public.opportunities o
    cross join terms t
    where t.q <> ''
      and (p_client_id is null or o.client_id = p_client_id)
      and o.name ilike '%' || t.e || '%'
    order by fit, lower(o.name), o.id desc
    limit 5
  ), ranked as (
    select 0 as part, row_number() over (order by c.fit, lower(coalesce(c.first_name, '')), lower(coalesce(c.last_name, '')), c.id desc) as place,
           'contact' as kind, c.id, c.client_id, cl.name as client_name, c.first_name, c.last_name, c.email, c.phone,
           null::text as deal_name, null::text as pipeline_name, null::text as stage_name, null::bigint as value_cents
    from found_contacts c
    join public.clients cl on cl.id = c.client_id
    union all
    select 1, row_number() over (order by d.fit, lower(d.name), d.id desc),
           'deal', d.id, d.client_id, cl.name, null, null, null, null, d.name, p.name, s.name, d.value_cents
    from found_deals d
    join public.clients cl on cl.id = d.client_id
    left join public.pipelines p on p.id = d.pipeline_id
    left join public.pipeline_stages s on s.id = d.stage_id
  )
  select r.kind, r.id, r.client_id, r.client_name, r.first_name, r.last_name, r.email, r.phone, r.deal_name, r.pipeline_name, r.stage_name, r.value_cents
  from ranked r
  order by r.part, r.place;
$$;
revoke execute on function public.palette_search(text, bigint) from public, anon;
grant execute on function public.palette_search(text, bigint) to authenticated;
