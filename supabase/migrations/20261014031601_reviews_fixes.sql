-- Automation engine Task 31, fix round 1 (review I2, M7; ruling EN183). reviews_record re-created from its only body
-- (20261014020005_reviews.sql) with two changes:
--  * I2 (EN172): the "Who left this review?" task and alerts no longer carry the reviewer's name, which is Google's content and would outlive
--    the 30-day purge in tasks and notifications; the alert links to the Reviews page, where the name shows while the review is kept.
--  * M7: the count it returns is of the events actually added (row_count), not of the inserts tried.
-- Same signature; revoke and grant restated.

create or replace function public.reviews_record(p_client_id bigint, p_location_ref text, p_reviews jsonb, p_after timestamptz) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  x jsonb;
  v_id bigint;
  v_new boolean;
  v_at timestamptz;
  v_name text;
  v_anonymous boolean;
  v_contacts bigint[];
  v_owner uuid;
  v_title text;
  v_user uuid;
  v_emitted integer := 0;
  v_added integer;
begin
  if jsonb_typeof(p_reviews) is distinct from 'array' or jsonb_array_length(p_reviews) > 50 then
    raise exception 'a page of at most 50 reviews' using errcode = '22023';
  end if;
  if not exists (select 1 from public.review_locations l where l.client_id = p_client_id and l.location_ref = p_location_ref) then
    raise exception 'location not found' using errcode = 'P0002';
  end if;
  for x in select value from jsonb_array_elements(p_reviews) loop
    v_name := nullif(btrim(x ->> 'reviewer_name'), '');
    v_anonymous := coalesce((x ->> 'anonymous')::boolean, false);
    v_at := (x ->> 'reviewed_at')::timestamptz;
    insert into public.reviews as r (client_id, location_ref, review_ref, rating, reviewer_name, anonymous, comment, reviewed_at, review_updated_at,
                                     reply_text, replied_at, reply_state, fetched_at)
    values (p_client_id, p_location_ref, x ->> 'ref', (x ->> 'rating')::int, v_name, v_anonymous, x ->> 'comment', v_at,
            (x ->> 'updated_at')::timestamptz, x ->> 'reply_text', (x ->> 'replied_at')::timestamptz, x ->> 'reply_state', now())
    on conflict (client_id, review_ref) do update set
      rating = excluded.rating, reviewer_name = excluded.reviewer_name, anonymous = excluded.anonymous, comment = excluded.comment,
      reviewed_at = excluded.reviewed_at, review_updated_at = excluded.review_updated_at, reply_text = excluded.reply_text,
      replied_at = excluded.replied_at, reply_state = excluded.reply_state, fetched_at = now()
    returning r.id, (r.xmax = 0) into v_id, v_new;
    continue when not v_new or p_after is null or v_at is null or v_at <= p_after;

    -- the contacts of the live runs waiting for a review whose full name is the reviewer's (never an anonymous one)
    v_contacts := '{}';
    if v_name is not null and not v_anonymous then
      select coalesce(array_agg(distinct k.id), '{}') into v_contacts
      from public.enrollments e
      join public.workflow_versions w on w.id = e.version_id
      join public.contacts k on k.client_id = e.client_id and k.id = e.contact_id
      where e.client_id = p_client_id and e.status = 'active' and not e.test
        and (jsonb_path_exists(w.definition, '$.goals[*] ? (@.on == "review.received")') or e.wait ->> 'event' = 'review.received')
        and lower(regexp_replace(btrim(concat_ws(' ', btrim(k.first_name), btrim(k.last_name))), '\s+', ' ', 'g'))
            = lower(regexp_replace(v_name, '\s+', ' ', 'g'));
    end if;

    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
    values (p_client_id, 'review.received', 'google', 'review:' || (x ->> 'ref'), 'client', p_client_id,
            case when cardinality(v_contacts) = 1 then v_contacts[1] end,
            jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('review_id', v_id)))
    on conflict (client_id, source, external_id) do nothing;
    get diagnostics v_added = row_count;
    v_emitted := v_emitted + v_added;

    -- two or more fit: no run ends; the owner gets one task and each owner and admin an alert
    if cardinality(v_contacts) > 1 then
      v_title := 'Who left this review? The reviewer''s name matches ' || cardinality(v_contacts) || ' customers';
      select m.user_id into v_owner
      from public.agency_members m join public.clients c on c.agency_id = m.agency_id
      where c.id = p_client_id and m.role = 'owner'
      order by m.user_id limit 1;
      insert into public.tasks (client_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_title, now(), v_owner, 'review_match:' || v_id)
      on conflict (client_id, engine_key) do nothing;
      for v_user in select u from public.engine_owners_and_admins(p_client_id) u loop
        perform public.notification_add(p_client_id, v_user, v_title, '/clients/' || p_client_id || '/reviews', 'review_match:' || v_id || ':' || v_user);
      end loop;
    end if;
  end loop;
  return v_emitted;
end;
$$;
revoke execute on function public.reviews_record(bigint, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.reviews_record(bigint, text, jsonb, timestamptz) to service_role;
