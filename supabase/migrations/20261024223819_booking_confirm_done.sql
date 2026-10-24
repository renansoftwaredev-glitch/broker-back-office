-- Task R5b-2 (found in self-review): a confirmation link whose booking the team confirmed first (the Calendar's Status) read "This link has
-- expired"; it reads "Your booking is confirmed" now. Re-created from its only body (20261024223817_booking_page.sql), same signature,
-- grants restated.
create or replace function public.booking_confirm_view(p_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'state', case when a.status = 'confirmed' then 'done'
                  when b.used_at is null and b.expires_at > now() and a.status = 'booked' then 'open'
                  else 'expired' end,
    'business', c.name, 'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'title', a.title, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'timezone', coalesce(a.timezone, c.timezone))
  from private.booking_confirms b
  join public.appointments a on a.id = b.appointment_id
  join public.clients c on c.id = a.client_id
  where b.token_hash = p_hash and c.deleted_at is null;
$$;
revoke execute on function public.booking_confirm_view(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_confirm_view(bytea) to service_role;
