-- find_shared_contact: the lowest id of another contact of a client that has the same email (ignoring case) or the same phone.
-- The GHL export (ruling 38) asks it before it sends a contact that is not in GHL yet: two contacts with one email or phone
-- are one contact to GHL's upsert, so they wait until they are merged here.
--
-- Two plain equality lookups, one on lower(email) and one on phone, so each one uses its own index
-- (contacts_email_idx on (client_id, lower(email)), contacts_phone_idx on (client_id, phone)); a pattern match would scan.
-- The caller's email and phone are trimmed, and a blank one is not looked up. Stored emails are compared as they are stored
-- (every writer trims them, and the index is on lower(email) alone).
--
-- Security invoker: it reads contacts with the caller's rights, and only the service role (the sync worker) may call it
-- (controller ruling 12: closed to public, anon and authenticated). The client id is a parameter, not a permission.

create function public.find_shared_contact(
  p_client_id bigint,
  p_exclude bigint,
  p_email text default null,
  p_phone text default null
) returns bigint
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_email text := lower(nullif(btrim(p_email), ''));
  v_phone text := nullif(btrim(p_phone), '');
  v_by_email bigint;
  v_by_phone bigint;
begin
  if v_email is not null then
    select min(c.id) into v_by_email
    from public.contacts c
    where c.client_id = p_client_id and c.id <> p_exclude and lower(c.email) = v_email;
  end if;
  if v_phone is not null then
    select min(c.id) into v_by_phone
    from public.contacts c
    where c.client_id = p_client_id and c.id <> p_exclude and c.phone = v_phone;
  end if;
  return least(v_by_email, v_by_phone); -- least() ignores a null: null only when both are null
end;
$$;

revoke execute on function public.find_shared_contact(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.find_shared_contact(bigint, bigint, text, text) to service_role;
