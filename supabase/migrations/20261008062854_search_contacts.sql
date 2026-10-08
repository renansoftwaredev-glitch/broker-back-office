-- search_contacts (final review I2, ruling 48): the contacts search box runs in the database, called with rpc (a POST), so the
-- search text travels in a request body and never in a URL. A PostgREST read is a GET whose filter sits in the query string,
-- and hosted API gateway logs keep query strings: names, emails and phone digits would land in the logs (spec section 9).
--
-- One page (50 contacts, p_page counts from 0) of one client's contacts in id order, plus one more row when another page
-- follows (the caller shows 50 and uses the 51st only to know there is a next page). The same match as the search box had:
--   * p_q (spaces squeezed, trimmed, cut to 100 characters) anywhere in first name, last name, email or phone, ignoring case;
--   * its digits alone against the phone, when it has 3 or more and is not digits only ("(212) 456" finds +1212456...);
--   * "first rest" as first name contains first and last name contains rest ("pat riv" finds Pat Rivera);
--   * blank p_q matches every contact.
-- % _ and \ in p_q are matched as themselves (escaped), not as LIKE wildcards. p_tag, when not blank, must be one of the tags.
--
-- Security invoker: row-level security on contacts applies as the caller, so another agency's client, or a session without
-- MFA, finds nothing. Executable by authenticated only (ruling 12: revoked from public and anon).

create function public.search_contacts(p_client_id bigint, p_q text, p_tag text, p_page int)
returns table (id bigint, first_name text, last_name text, email text, phone text, source text, tags text[])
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
  select c.id, c.first_name, c.last_name, c.email, c.phone, c.source, c.tags
  from public.contacts c
  cross join terms t
  where c.client_id = p_client_id
    and (coalesce(p_tag, '') = '' or c.tags @> array[p_tag])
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

revoke execute on function public.search_contacts(bigint, text, text, int) from public, anon;
grant execute on function public.search_contacts(bigint, text, text, int) to authenticated;
