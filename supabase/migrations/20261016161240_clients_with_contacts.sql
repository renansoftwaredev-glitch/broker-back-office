-- Task 99 (speed): Agency HQ's "has a contact" fact for every client in one call, where it was one existence probe per client (an HQ with
-- 50 clients made 50 reads). The same probe, any contact of the client: security invoker, so only the contacts the caller's row-level
-- security shows count, exactly as the separate reads did. It combines reads only.
create function public.clients_with_contacts(p_client_ids bigint[]) returns setof bigint
language sql stable security invoker set search_path = ''
as $$
  select c.id from unnest(p_client_ids) as c (id) where exists (select 1 from public.contacts k where k.client_id = c.id);
$$;

revoke execute on function public.clients_with_contacts(bigint[]) from public, anon;
grant execute on function public.clients_with_contacts(bigint[]) to authenticated;
