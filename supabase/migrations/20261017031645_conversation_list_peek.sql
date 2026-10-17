-- Task R4a-1 pre-review: Load more shows only when another conversation follows. The list asks for one row more than a page (51 for 50) and
-- shows 50; the extra row only says that more follow. public.conversation_list re-created from its body in 20261016222251_conversations.sql
-- with the cap at 51 (the default stays 50); grants restated.
-- ponytail: one generic plan for every filter (a SQL function with search_path is not inlined), so each page reads all of the client's
-- conversations with their contacts and sorts them: 41 ms for the first page at 10k conversations, linear (about 0.4 s at 100k). Upgrade
-- when a client nears that: plpgsql `return query execute` with only the active filters (values through `using`), so the
-- (client_id, last_at desc, id desc) index serves the order, plus an index on unread and the owner join for the chips (review L4).

create or replace function public.conversation_list(p_client bigint, p_tab text default 'all', p_unread boolean default false, p_starred boolean default false,
                                         p_awaiting boolean default false, p_channel text default null, p_tag text default null, p_q text default null,
                                         p_before timestamptz default null, p_before_id bigint default null, p_limit int default 50)
returns table (id bigint, contact_id bigint, last_at timestamptz, last_direction text, last_channel text, preview text, unread int,
               last_inbound_at timestamptz, archived_at timestamptz, first_name text, last_name text, phone text, email text,
               owner_user_id uuid, tags text[], starred boolean)
language sql stable security invoker set search_path = ''
as $$
  with q as (
    select t.q,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.e, q.digits, split_part(q.e, ' ', 1) as first_term, nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term
    from q
  )
  select c.id, c.contact_id, c.last_at, c.last_direction, c.last_channel, c.preview, c.unread, c.last_inbound_at, c.archived_at,
         k.first_name, k.last_name, k.phone, k.email, k.owner_user_id, k.tags,
         exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid()))
  from public.conversations c
  join public.contacts k on k.client_id = c.client_id and k.id = c.contact_id
  cross join terms t
  where c.client_id = p_client
    and p_tab in ('mine', 'unassigned', 'all', 'archived')
    and (case when p_tab = 'archived' then c.archived_at is not null else c.archived_at is null end)
    and (p_tab <> 'mine' or k.owner_user_id = (select auth.uid()))
    and (p_tab <> 'unassigned' or k.owner_user_id is null)
    and (not coalesce(p_unread, false) or c.unread > 0)
    and (not coalesce(p_starred, false)
         or exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid())))
    and (not coalesce(p_awaiting, false) or c.last_direction = 'in')
    and (p_channel is null or c.last_channel = p_channel)
    and (p_tag is null or k.tags @> array[p_tag])
    and (
      t.q = ''
      or k.first_name ilike '%' || t.e || '%'
      or k.last_name ilike '%' || t.e || '%'
      or k.email ilike '%' || t.e || '%'
      or k.phone ilike '%' || t.e || '%'
      or (length(t.digits) >= 3 and t.digits <> t.q and k.phone like '%' || t.digits || '%')
      or (t.rest_term is not null and k.first_name ilike '%' || t.first_term || '%' and k.last_name ilike '%' || t.rest_term || '%')
    )
    and (p_before is null or (c.last_at, c.id) < (p_before, coalesce(p_before_id, 9223372036854775807)))
  order by c.last_at desc, c.id desc
  limit greatest(1, least(coalesce(p_limit, 50), 51));
$$;

revoke execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) from public, anon;
grant execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) to authenticated;
