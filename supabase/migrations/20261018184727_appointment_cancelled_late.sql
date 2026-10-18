-- Task 101 item 4: appointment.cancelled becomes a trigger ("Appointment cancelled"), with an option for late cancellations only.
--  * private.engine_appointment_events (re-created from its newest body, 20261012224119_appointments.sql): a cancellation's event says
--    whether it was late (match.late: the visit was still ahead and started within 48 hours [A: the late-cancel window most booking
--    policies use]); every other event is unchanged. The trigger's "Only late cancellations" is late = true, which only such an event
--    matches (params <@ match); without it, every cancellation starts it, as the event did for goals before.

create or replace function private.engine_appointment_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text;
begin
  if tg_op = 'INSERT' then
    perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {}}');
    return null;
  end if;
  if new.starts_at is distinct from old.starts_at then
    perform private.engine_emit(new.client_id, 'appointment.changed', 'appointment', new.id, new.contact_id, '{"match": {}}');
  end if;
  if new.status is distinct from old.status and new.status <> 'booked' then
    perform private.engine_emit(new.client_id, 'appointment.' || new.status, 'appointment', new.id, new.contact_id,
                                case when new.status = 'cancelled'
                                     then jsonb_build_object('match', jsonb_build_object('late', new.starts_at > now() and new.starts_at <= now() + interval '48 hours'))
                                     else '{"match": {}}'::jsonb end);
    v_words := case new.status when 'no_show' then 'no-show' else new.status end;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (new.client_id, new.contact_id, new.opportunity_id, 'system',
            jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_words)), (select auth.uid()));
  end if;
  return null;
end;
$$;
revoke execute on function private.engine_appointment_events() from public, anon, authenticated, service_role;
