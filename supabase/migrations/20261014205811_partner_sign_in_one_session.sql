-- Task 94b, first commit (Task 94a review M4): signing in again revokes the person's older sessions, so a person has one live session at a
-- time and a lost device is signed out by the next sign-in. Body from 20261014173820_partner_portal.sql (its only one) with one line changed:
-- the delete drops every session of the person, not only the expired ones. Grants restated.

create or replace function public.partner_sign_in_confirm(p_code text, p_token_hash bytea, p_session_hash bytea) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_link record;
begin
  select l.id, l.client_id, l.partner_user_id into v_link
  from public.partner_login_links l
  join public.partner_programs p on p.client_id = l.client_id
  join public.clients c on c.id = l.client_id
  join public.partner_users u on u.client_id = l.client_id and u.id = l.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where l.token_hash = p_token_hash and p.code = p_code and l.used_at is null and l.expires_at > now() and x.status = 'active'
    and c.deleted_at is null
  for update of l;
  if not found then
    return false;
  end if;
  update public.partner_login_links l set used_at = now() where l.id = v_link.id;
  delete from public.partner_sessions s where s.client_id = v_link.client_id and s.partner_user_id = v_link.partner_user_id;
  insert into public.partner_sessions (id_hash, client_id, partner_user_id, expires_at)
  values (p_session_hash, v_link.client_id, v_link.partner_user_id, now() + interval '7 days');
  update public.partner_users u set last_sign_in_at = now() where u.client_id = v_link.client_id and u.id = v_link.partner_user_id;
  return true;
end;
$$;

revoke execute on function public.partner_sign_in_confirm(text, bytea, bytea) from public, anon, authenticated;
grant execute on function public.partner_sign_in_confirm(text, bytea, bytea) to service_role;
