-- Automation engine Task 23: "Mark replied" and the daily summary's numbers.
--  * contact_mark_replied: email replies land in the owner's inbox (Gmail is send-only, spec §14.9), so a person presses "Mark replied" on
--    the contact. Each press queues one message.replied event (source user) for the contact, which resumes a run waiting for a reply and
--    stops one whose workflow stops on a reply, exactly as a reply the app read would. Any member who reaches the client
--    (private.client_ids_of: a client in Deleted and an unassigned staff member's clients are out of reach), after MFA. Audited, ids only.
--  * client_daily_digest: the numbers of the "Send the daily summary" step, for the service role only. p_day is the client's local date
--    the summary is sent on ("Today"); the day before it is "Yesterday". new_leads: contacts a person made (not imported) yesterday;
--    deals_won / won_cents: deals won yesterday; tasks_due: open tasks due today; tasks_overdue: open tasks due before today;
--    collected_cents: 0 until Task 24. Days are the client's own midnights (clients.timezone). A client in Deleted gets no row (EN100).
--    Security invoker: it reads public tables only, and only the service role may call it.

-- ---------------------------------------------------------------- Mark replied

create function public.contact_mark_replied(p_contact_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
begin
  select k.client_id into v_client from public.contacts k where k.id = p_contact_id;
  perform private.require_client_access(v_client); -- a contact that does not exist has no client: 42501 as for one out of reach
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (v_client, 'message.replied', 'user', gen_random_uuid()::text, 'contact', p_contact_id, p_contact_id,
          jsonb_build_object('match', '{}'::jsonb, 'actor', (select auth.uid())));
  perform private.audit(c.agency_id, c.id, 'contact.marked_replied', 'contacts', p_contact_id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = v_client;
end;
$$;
revoke execute on function public.contact_mark_replied(bigint) from public, anon, authenticated, service_role;
grant execute on function public.contact_mark_replied(bigint) to authenticated;

-- ---------------------------------------------------------------- the daily summary's numbers

create function public.client_daily_digest(p_client_id bigint, p_day date)
returns table (new_leads int, deals_won int, won_cents bigint, tasks_due int, tasks_overdue int, collected_cents bigint)
language sql stable set search_path = ''
as $$
  with c as (
    select cl.id,
           (p_day - 1)::timestamp at time zone cl.timezone as y_start,
           p_day::timestamp at time zone cl.timezone as d_start,
           (p_day + 1)::timestamp at time zone cl.timezone as d_end
    from public.clients cl
    where cl.id = p_client_id and cl.deleted_at is null
  )
  select
    (select count(*)::int from public.contacts k
     where k.client_id = c.id and k.imported_at is null and k.created_at >= c.y_start and k.created_at < c.d_start),
    (select count(*)::int from public.opportunities o
     where o.client_id = c.id and o.status = 'won' and o.closed_at >= c.y_start and o.closed_at < c.d_start),
    (select coalesce(sum(o.value_cents), 0)::bigint from public.opportunities o
     where o.client_id = c.id and o.status = 'won' and o.closed_at >= c.y_start and o.closed_at < c.d_start),
    (select count(*)::int from public.tasks t
     where t.client_id = c.id and t.done_at is null and t.due_at >= c.d_start and t.due_at < c.d_end),
    (select count(*)::int from public.tasks t
     where t.client_id = c.id and t.done_at is null and t.due_at < c.d_start),
    0::bigint -- payments are Task 24's
  from c;
$$;
revoke execute on function public.client_daily_digest(bigint, date) from public, anon, authenticated, service_role;
grant execute on function public.client_daily_digest(bigint, date) to service_role;
