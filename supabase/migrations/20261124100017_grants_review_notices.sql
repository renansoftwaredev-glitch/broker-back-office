-- Grant intelligence Task 22 (spec §4.4, §8, §9.7, §9.8, §10; R2; rulings T13-i, T13-l, T13-p, T22-a): who is told about the review
-- queue, the rejection note a rule's author reads, and the Review menu's count.
--  * grant_requirements.review_note (T22-a): the owner's or admin's note on a staff rule, saved by grant_requirement_decide (re-created with
--    its full body and grants) as well as in its audit row, so the rule's author sees why it was rejected.
--  * Notices (spec §9.7, §9.8), through private.grant_notify, each person's under their first funding client (lowest id, not deleted) of
--    the agency they reach, as Task 18's public notices are filed: a staff record or a review belongs to an agency, not to a client.
--    - a staff-entered grant added: its agency's owners and admins, "A grant is waiting for review";
--    - a staff-entered grant rejected: its author;
--    - a staff rule rejected: its author, pointed to the requirement review that shows the note;
--    - a requirement review saved and waiting for approval: the agency's owners and admins (saving it again marks the one notice unread);
--    - a staff-entered grant past its 30-day re-check (recheck_due): its author, once per due date, from the daily cron
--      grants-staff-recheck-due (the review task of spec §9.7; the Review page lists it too).
--    On approval, the staff of each workspace with an application on the grant are told by the re-check itself (grant_check_save, once per
--    changed decision: spec §9.6). A notice never stops the write it reports: a failure is a warning only.
--  * public.grant_review_counts(p_client_id): owners and admins only (GR004): what waits on the Review page, counted in the database: pending
--    staff-entered grants, staff rules waiting for a decision (pending, or approved for an older version: T13-l), requirement reviews of the
--    current version waiting for approval, staff-entered grants past their re-check, and the client's documents due for disposal
--    (grant_retention_documents' own `due`, as loadDueForDisposal reads it: ruling T12-d).

-- ---------------------------------------------------------------- the rejection note a rule's author reads (T22-a)

alter table public.grant_requirements add column review_note text check (char_length(review_note) <= 2000);

-- As 20261124100015_grants_applications.sql; new: the decision's note is saved on the rule (review_note) as well as in the audit row (T22-a).
-- 42501 for another agency's rule (or none); 22023 for a source-field rule, one decided for this version, no decision or a rejection without
-- a note; GR004 for staff. Audited with the rule, the decision and the note.
create or replace function public.grant_requirement_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_before text;
  v_state text;
  v_me uuid := (select auth.uid());
begin
  select q.owner_agency_id into v_agency from public.grant_requirements q where q.id = p_id;
  if not found or (v_agency is not null and not private.is_agency_member(v_agency)) then
    raise exception 'rule not found' using errcode = '42501';
  end if;
  if v_agency is null then
    raise exception 'A rule from an official field is not approved or rejected.' using errcode = '22023';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_approve is null or (not p_approve and nullif(btrim(p_note), '') is null) then
    raise exception 'A rule is approved or rejected, and a rejection needs its note.' using errcode = '22023';
  end if;

  select q.review_state into v_before from public.grant_requirements q where q.id = p_id for update;
  v_state := case when p_approve then 'approved' else 'rejected' end;
  update public.grant_requirements q
  set review_state = v_state, reviewed_by = v_me, reviewed_at = now(), approved_hash = case when p_approve then o.content_hash end,
      review_note = nullif(btrim(p_note), '')
  from public.grant_opportunities o
  where q.id = p_id and o.id = q.opportunity_id and q.origin = 'staff'
    and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash));
  if not found then
    raise exception 'Only a pending staff rule is approved or rejected.' using errcode = '22023';
  end if;
  perform private.audit(v_agency, null, 'grant_requirement.decide', 'grant_requirement', p_id::text, jsonb_build_object('review_state', v_before),
    jsonb_build_object('review_state', v_state, 'note', nullif(btrim(p_note), '')), v_me);
end;
$$;

revoke execute on function public.grant_requirement_decide(bigint, boolean, text) from public, anon;
grant execute on function public.grant_requirement_decide(bigint, boolean, text) to authenticated;

-- ---------------------------------------------------------------- who is told (spec §9.7, §9.8)

-- The client a person's grant notice of p_agency_id is filed under: their first funding client of the agency (lowest id, not deleted) that
-- they reach. Null when they reach none (then they are not told). No API role calls it.
create function private.grant_agency_client(p_agency_id bigint, p_user uuid) returns bigint
language sql stable security definer set search_path = ''
as $$
  select min(c.id) from public.clients c
  where c.agency_id = p_agency_id and c.deleted_at is null and c.pack_key = 'funding' and c.id in (select private.client_ids_of(p_user));
$$;

-- The agency's owners and admins, oldest first. No API role calls it.
create function private.grant_agency_admins(p_agency_id bigint) returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(m.user_id order by m.created_at, m.id), '{}')
  from public.agency_members m
  where m.agency_id = p_agency_id and m.role in ('owner', 'admin');
$$;

-- One notice to each of p_users, under their own client (grant_agency_client), linking to p_path under that client's grants
-- (/clients/<id>/grants<p_path>), keyed p_key:<user> by grant_notify. No API role calls it.
create function private.grant_review_notify(p_agency_id bigint, p_users uuid[], p_text text, p_path text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_notify(x.c, array[x.u], p_text, '/clients/' || x.c || '/grants' || p_path, p_key)
  from (select y.u, private.grant_agency_client(p_agency_id, y.u) as c from (select distinct unnest(p_users) as u) y where y.u is not null) x
  where x.c is not null;
end;
$$;

-- The trigger behind the notices above (one function for the three tables). A failure is a warning: the write it reports stands.
create function private.grant_review_notices() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_title text;
begin
  if tg_table_name = 'grant_opportunities' then
    v_title := left(btrim(new.title), 150);
    if tg_op = 'INSERT' then
      perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
        'A grant is waiting for review: ' || v_title || '.', '/review', 'grant_review:grant:' || new.id);
    else
      perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
        v_title || ' was rejected in review. Open it to read the reviewer''s note.', '/' || new.id, 'grant_review:grant_rejected:' || new.id);
    end if;
  elsif tg_table_name = 'grant_requirements' then
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, array[new.created_by],
      'A rule you wrote for ' || v_title || ' was rejected. Its requirement review shows why.', '/' || new.opportunity_id || '/requirements',
      'grant_review:rule_rejected:' || new.id);
  else
    v_title := (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = new.opportunity_id);
    perform private.grant_review_notify(new.owner_agency_id, private.grant_agency_admins(new.owner_agency_id),
      'A requirement review is waiting for approval: ' || v_title || '.', '/review', 'grant_review:review:' || new.id);
  end if;
  return null;
exception when others then
  raise warning 'grant_review_notices: % % not reported: %', tg_table_name, new.id, sqlstate;
  return null;
end;
$$;

create trigger grant_opportunities_review_added after insert on public.grant_opportunities
  for each row when (new.source_key = 'staff') execute function private.grant_review_notices();
create trigger grant_opportunities_review_rejected after update of review_state on public.grant_opportunities
  for each row when (new.source_key = 'staff' and new.review_state = 'rejected' and old.review_state is distinct from new.review_state)
  execute function private.grant_review_notices();
create trigger grant_requirements_review_rejected after update of review_state on public.grant_requirements
  for each row when (new.origin = 'staff' and new.review_state = 'rejected' and old.review_state is distinct from new.review_state)
  execute function private.grant_review_notices();
create trigger grant_requirement_reviews_waiting after insert or update of reviewed_at on public.grant_requirement_reviews
  for each row when (new.approved_at is null) execute function private.grant_review_notices();

-- The daily review task of spec §9.7: the author of each approved staff-entered grant past its re-check is told, once per due date (one
-- already told for that date is left out). At most 500 a day; returns how many were told.
create function private.grant_staff_recheck_notices() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_key text;
  v_n int := 0;
begin
  for v in
    select o.id, o.owner_agency_id, o.created_by, o.title, o.recheck_due
    from public.grant_opportunities o
    where o.source_key = 'staff' and o.review_state = 'approved' and o.recheck_due <= now() and o.created_by is not null
    order by o.recheck_due, o.id
    limit 500
  loop
    v_key := 'grant_review:recheck:' || v.id || ':' || (v.recheck_due at time zone 'UTC')::date;
    continue when exists (select 1 from public.notifications n where n.user_id = v.created_by and n.engine_key = v_key || ':' || v.created_by);
    perform private.grant_review_notify(v.owner_agency_id, array[v.created_by],
      left(btrim(v.title), 150) || ' is due for its 30-day re-check. Check its official page; an owner or admin approves it again on Review.',
      '/' || v.id, v_key);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function private.grant_agency_client(bigint, uuid), private.grant_agency_admins(bigint),
  private.grant_review_notify(bigint, uuid[], text, text, text), private.grant_review_notices(), private.grant_staff_recheck_notices()
  from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely. 13:00 UTC: the morning in the US.
select cron.schedule('grants-staff-recheck-due', '0 13 * * *', 'select private.grant_staff_recheck_notices()');

-- ---------------------------------------------------------------- the Review menu's count

-- What waits on the client's Review page (see the top of this file), as { grants, rules, reviews, rechecks, disposals }. 42501 for a client
-- the caller does not reach; GR004 for staff.
create function public.grant_review_counts(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids());
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return jsonb_build_object(
    'grants', (select count(*) from public.grant_opportunities o where o.owner_agency_id = v_agency and o.review_state = 'pending'),
    'rules', (select count(*) from public.grant_requirements q join public.grant_opportunities o on o.id = q.opportunity_id
              where q.owner_agency_id = v_agency and q.origin = 'staff'
                and (q.review_state = 'pending' or (q.review_state = 'approved' and q.approved_hash is distinct from o.content_hash))),
    'reviews', (select count(*) from public.grant_requirement_reviews r
                join public.grant_opportunities o on o.id = r.opportunity_id and o.content_hash = r.content_hash
                where r.owner_agency_id = v_agency and r.approved_at is null),
    'rechecks', (select count(*) from public.grant_opportunities o
                 where o.owner_agency_id = v_agency and o.review_state = 'approved' and o.recheck_due <= now()),
    'disposals', (select count(*) from public.grant_retention_documents(p_client_id) d where d.due));
end;
$$;

revoke execute on function public.grant_review_counts(bigint) from public, anon, service_role;
grant execute on function public.grant_review_counts(bigint) to authenticated;
