-- Automation engine Task 31: Google Business Profile reviews (task-31-verify.md; rulings EN171-EN173).
--  * review_locations: the client's Business Profile locations an owner or admin chose (location_ref = Google's v4 parent
--    accounts/{a}/locations/{l}, row 28), each with its own poll cursor (the newest updateTime seen), its next poll time (every 30
--    minutes), Google's own averageRating and totalReviewCount from the latest list call (EN172: no average of our own) and a note
--    (GBP_WAITING_APPROVAL while Google has not approved the app's access; any other code is a real problem in words).
--  * reviews: what Google returned, kept at most 30 days after Google last returned it (EN172; fetched_at, the daily reviews-purge).
--    Members read both tables; the poll and the app's server code write them with the service role (EF13).
--  * review_settings: the per-client switch "Let workflows post review replies" (EN171), off by default; only the client's owner
--    changes it (review_auto_reply_set), audited with who and when.
--  * reviews_record (service role, the poll): stores a page of Google's reviews; a review stored for the first time that Google says
--    was written after the location's cursor emits review.received (subject the client, vars {review_id}). Its contact is the one
--    contact whose full name equals the reviewer's (case-insensitive, anonymous reviewers never) among the live runs that wait for a
--    review (a goal or an event wait on review.received), so the matcher ends those runs on their goal; a name that fits two or more
--    such contacts ends no run and gives the owner one task "Who left this review? <name> matches N customers" and each owner and
--    admin an alert.
--  * review_locations_set and review_replied (service role, after the owner's or admin's check in TypeScript), audited with the member.

-- ---------------------------------------------------------------- review_locations

create table public.review_locations (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  location_ref text not null check (location_ref ~ '^accounts/[0-9]{1,30}/locations/[0-9]{1,30}$'),
  title text not null check (char_length(btrim(title)) between 1 and 200 and title !~ '[[:cntrl:]]'),
  -- Google's link where a customer leaves a review (metadata.newReviewUri, row 29), kept for the review request (Task 23)
  new_review_uri text check (new_review_uri is null or (new_review_uri ~ '^https://' and char_length(new_review_uri) <= 2048)),
  poll_cursor text check (poll_cursor is null or char_length(poll_cursor) <= 64),
  next_poll_at timestamptz not null default now(),
  full_read_at timestamptz,
  polled_at timestamptz,
  note_code text check (note_code is null or note_code ~ '^[A-Z0-9_]{1,64}$'),
  average_rating numeric check (average_rating is null or (average_rating >= 0 and average_rating <= 5)),
  total_reviews integer check (total_reviews is null or total_reviews >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, location_ref)
);
create trigger set_updated_at before update on public.review_locations for each row execute function private.set_updated_at();

alter table public.review_locations enable row level security;
revoke all on public.review_locations from anon, authenticated, service_role;
grant select on public.review_locations to authenticated;
grant select, insert, update, delete on public.review_locations to service_role;
create policy review_locations_select on public.review_locations for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- reviews

create table public.reviews (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  location_ref text not null,
  -- Google's resource name accounts/{a}/locations/{l}/reviews/{id} (row 15): the reply goes to it
  review_ref text not null check (char_length(review_ref) <= 600 and review_ref ~ '^accounts/[0-9]{1,30}/locations/[0-9]{1,30}/reviews/[A-Za-z0-9_.~-]+$'),
  rating integer check (rating between 1 and 5),
  reviewer_name text check (reviewer_name is null or char_length(reviewer_name) <= 200),
  anonymous boolean not null default false,
  comment text check (comment is null or char_length(comment) <= 10000),
  reviewed_at timestamptz,
  review_updated_at timestamptz,
  reply_text text check (reply_text is null or octet_length(reply_text) between 1 and 4096),
  replied_at timestamptz,
  reply_state text check (reply_state in ('PENDING', 'REJECTED', 'APPROVED')),
  -- the last time Google returned it (EN172: kept 30 days after)
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, review_ref),
  foreign key (client_id, location_ref) references public.review_locations (client_id, location_ref) on delete cascade
);
create index reviews_location_idx on public.reviews (client_id, location_ref);
create index reviews_reviewed_at_idx on public.reviews (client_id, reviewed_at desc);
create index reviews_fetched_at_idx on public.reviews (fetched_at);
create trigger set_updated_at before update on public.reviews for each row execute function private.set_updated_at();

alter table public.reviews enable row level security;
revoke all on public.reviews from anon, authenticated, service_role;
grant select on public.reviews to authenticated;
grant select, insert, update, delete on public.reviews to service_role;
create policy reviews_select on public.reviews for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- review_settings (EN171)

create table public.review_settings (
  client_id bigint primary key references public.clients (id) on delete cascade,
  auto_reply boolean not null default false,
  changed_by uuid,
  changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on public.review_settings for each row execute function private.set_updated_at();

alter table public.review_settings enable row level security;
revoke all on public.review_settings from anon, authenticated, service_role;
grant select on public.review_settings to authenticated;
grant select, insert, update, delete on public.review_settings to service_role;
create policy review_settings_select on public.review_settings for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- The switch, by the client's owner only, after MFA; each change audited with the owner (who, when).
create function public.review_auto_reply_set(p_client_id bigint, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                 where c.id = p_client_id and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Only the owner can change this.' using errcode = 'CR007';
  end if;
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'on or off' using errcode = '22023';
  end if;
  insert into public.review_settings as s (client_id, auto_reply, changed_by, changed_at)
  values (p_client_id, p_on, (select auth.uid()), now())
  on conflict (client_id) do update set auto_reply = excluded.auto_reply, changed_by = excluded.changed_by, changed_at = excluded.changed_at;
  perform private.audit(c.agency_id, c.id, case when p_on then 'review.auto_reply_on' else 'review.auto_reply_off' end, 'client', c.id::text,
                        null, null, (select auth.uid()))
  from public.clients c
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.review_auto_reply_set(bigint, boolean) from public, anon, service_role;
grant execute on function public.review_auto_reply_set(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- the location choice (service role)

-- The locations an owner or admin chose, as Google listed them ([{ref, title, new_review_uri}], at most 50): new ones are polled at once,
-- kept ones keep their cursor, the others go with their reviews. Audited once with the count, the member as actor.
create function public.review_locations_set(p_client_id bigint, p_locations jsonb, p_actor uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if jsonb_typeof(p_locations) is distinct from 'array' or jsonb_array_length(p_locations) > 50 then
    raise exception 'a list of at most 50 locations' using errcode = '22023';
  end if;
  delete from public.review_locations l
  where l.client_id = p_client_id and l.location_ref not in (select x ->> 'ref' from jsonb_array_elements(p_locations) x where x ->> 'ref' is not null);
  insert into public.review_locations as l (client_id, location_ref, title, new_review_uri)
  select p_client_id, x ->> 'ref', x ->> 'title', nullif(x ->> 'new_review_uri', '')
  from jsonb_array_elements(p_locations) x
  on conflict (client_id, location_ref) do update set title = excluded.title, new_review_uri = excluded.new_review_uri;
  perform private.audit(c.agency_id, c.id, 'review.locations_chosen', 'client', c.id::text, null,
                        jsonb_build_object('locations', jsonb_array_length(p_locations)), p_actor)
  from public.clients c
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.review_locations_set(bigint, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.review_locations_set(bigint, jsonb, uuid) to service_role;

-- ---------------------------------------------------------------- a reply posted (service role)

-- The reply Google accepted, with its moderation state; audited with ids only. p_actor: the member who posted it, null for a workflow.
create function public.review_replied(p_client_id bigint, p_review_id bigint, p_text text, p_state text, p_actor uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.reviews r set reply_text = p_text, replied_at = now(), reply_state = p_state
  where r.client_id = p_client_id and r.id = p_review_id;
  if not found then
    raise exception 'review not found' using errcode = 'P0002';
  end if;
  perform private.audit(c.agency_id, c.id, 'review.replied', 'review', p_review_id::text, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.review_replied(bigint, bigint, text, text, uuid) from public, anon, authenticated;
grant execute on function public.review_replied(bigint, bigint, text, text, uuid) to service_role;

-- ---------------------------------------------------------------- the poll's page of reviews (service role)

-- p_reviews: [{ref, rating, reviewer_name, anonymous, comment, reviewed_at, updated_at, reply_text, replied_at, reply_state}], as
-- src/lib/connectors/google/gbp.ts maps Google's. Every one is stored or refreshed (fetched_at now; Google's reply replaces ours). One
-- stored for the first time and written after p_after (the location's cursor; null: the first read, which starts nothing) emits
-- review.received. Returns how many it emitted.
create function public.reviews_record(p_client_id bigint, p_location_ref text, p_reviews jsonb, p_after timestamptz) returns integer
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
    v_emitted := v_emitted + 1;

    -- two or more fit: no run ends; the owner gets one task and each owner and admin an alert
    if cardinality(v_contacts) > 1 then
      v_title := 'Who left this review? ' || left(v_name, 100) || ' matches ' || cardinality(v_contacts) || ' customers';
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

-- ---------------------------------------------------------------- the daily purge (EN172)

create function private.reviews_purge() returns void
language sql set search_path = ''
as $$
  delete from public.reviews r where r.fetched_at < now() - interval '30 days';
$$;
revoke execute on function private.reviews_purge() from public, anon, authenticated, service_role;

select cron.schedule('reviews-purge', '59 3 * * *', 'select private.reviews_purge()');
