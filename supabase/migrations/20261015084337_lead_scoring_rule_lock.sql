-- Lead scoring, Task 71 fix round 1 (review M2): private.apply_scoring locks the rule it applies (`for key share`), so an admin deleting
-- that rule at the same moment waits for the event to finish instead of failing score_events' foreign key (23503), which would set the
-- whole event aside and drop the workflow starts it made. A rule deleted before the lookup is simply not found. Re-created from its newest
-- body (20261015075808_lead_scoring.sql); the lock is the only change. The trigger apply_scoring is unchanged and keeps calling it.

create or replace function private.apply_scoring() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_rule_id bigint;
  v_points int;
  v_old int;
  v_new int;
begin
  select r.id, r.points into v_rule_id, v_points
  from public.scoring_rules r
  where r.client_id = new.client_id and r.event_kind = new.kind and r.enabled
  for key share;
  if not found then
    return null;
  end if;
  -- a contact deleted since scores nothing (the matcher holds the contact it found for this event)
  if not exists (select 1 from public.contacts k where k.client_id = new.client_id and k.id = new.contact_id) then
    return null;
  end if;
  -- once per event: a re-processed event finds its row and adds nothing
  insert into public.score_events (client_id, contact_id, rule_id, event_kind, points, automation_event_id)
  values (new.client_id, new.contact_id, v_rule_id, new.kind, v_points, new.id)
  on conflict (client_id, automation_event_id, event_kind) do nothing;
  if not found then
    return null;
  end if;
  -- the contact's score, made and locked first so two events never lose each other's points
  insert into public.contact_scores (client_id, contact_id) values (new.client_id, new.contact_id)
  on conflict (client_id, contact_id) do nothing;
  select s.score into v_old from public.contact_scores s where s.client_id = new.client_id and s.contact_id = new.contact_id for update;
  v_new := greatest(v_old + v_points, 0); -- never below 0 [A]
  if v_new = v_old then
    return null;
  end if;
  update public.contact_scores s set score = v_new where s.client_id = new.client_id and s.contact_id = new.contact_id;
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (new.client_id, 'contact.score_changed', 'scoring', 'score:' || new.id, 'contact', new.contact_id, new.contact_id, '{"match": {}}')
  on conflict (client_id, source, external_id) do nothing;
  return null;
end;
$$;
revoke execute on function private.apply_scoring() from public, anon, authenticated, service_role;
