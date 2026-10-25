-- Task C200 (EN408): the packs' appointment emails carry the reschedule and cancel links only while that change is open for the appointment,
-- so a message about a Calendly, Google or staff-made booking, a calendar with both switches off, or a visit past the calendar's window
-- leaves the link's sentence out. The engine asks here before it makes the links (one rule with the change pages: booking_change_state).

-- {cancel, reschedule}, each 'open', 'closed' or 'expired' as the change pages read them now; null for an appointment that is not this
-- client's, or a client in Deleted. Reads only.
create function public.booking_change_states(p_client_id bigint, p_appointment_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('cancel', private.booking_change_state(a, k, 'cancel'), 'reschedule', private.booking_change_state(a, k, 'reschedule'))
  from public.appointments a
  join public.clients c on c.id = a.client_id and c.deleted_at is null
  left join public.calendars k on k.client_id = a.client_id and k.id = a.calendar_id
  where a.client_id = p_client_id and a.id = p_appointment_id;
$$;
revoke execute on function public.booking_change_states(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_states(bigint, bigint) to service_role;
