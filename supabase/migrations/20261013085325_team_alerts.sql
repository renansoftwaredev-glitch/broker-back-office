-- Automation engine Task 82: team alerts in the app, and the assigned person, for "Notify the team" (Task 21's internal_notice). EN13:
-- re-stamped before the engine merges; nothing depends on the stamp. Ruling EN136: texts to the team are NOT built (no A2P use case covers
-- a business's own staff): no alert phone, no staff text log, no text check here.
--  * public.notifications: one member's alert about one client: a short text (redacted: never an SSN, a card number or a link token), a link
--    to a page of that client in the app, how many times the same alert came (repeats), read or not. A member reads only their own, of
--    clients they reach after MFA (so never a Deleted client's), and changes only read_at. Written only by notification_add.
--  * public.notification_add (service role, the engine): once per step key (private.notification_keys, so a retried step adds nothing);
--    the same text to the same member from the same workflow within 10 minutes [A] is one alert with a count, unread again; at most 50 [A]
--    alerts a member an hour for a client, the rest counted in one line for that hour; nothing for a Deleted client or a member who no
--    longer reaches the client.
--  * public.engine_assigned_member (service role): the assigned person of a run: the deal's owner for a deal, else the contact's owner,
--    while they still reach the client; null when there is nobody (the step then tells the owners and admins, ASSIGNED_NONE).
--  * private.alerts_trim, daily (cron alerts-trim): alerts older than 13 months (Decision 5's window) and step keys older than 7 days [A]
--    (a step is retried for 72 hours at most).

-- ---------------------------------------------------------------- the table

create table public.notifications (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  workflow_id bigint, -- the workflow that sent it, for de-duplication only (no foreign key: an alert outlives a purged workflow)
  text text not null check (char_length(text) between 1 and 300),
  link text check (link is null or link ~ '^/clients/[0-9]+/'),
  repeats integer not null default 1 check (repeats >= 1),
  read_at timestamptz,
  last_at timestamptz not null default now(), -- when it last came: the list's order
  engine_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, engine_key)
);
create index notifications_user_id_idx on public.notifications (user_id);
create trigger set_updated_at before update on public.notifications for each row execute function private.set_updated_at();
comment on table public.notifications is
  'Team alerts in the app (engine Task 82). Written only by notification_add; a member reads their own and marks them read.';

alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated, service_role;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.notifications to service_role;
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids())));
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids())))
  with check (user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids())));

-- the step keys an alert was added for (a retried step adds nothing, also after its alert was counted into another)
create table private.notification_keys (
  client_id bigint not null references public.clients (id) on delete cascade,
  engine_key text not null,
  created_at timestamptz not null default now(),
  primary key (client_id, engine_key)
);
revoke all on private.notification_keys from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the engine's writer

create function public.notification_add(p_client_id bigint, p_user_id uuid, p_text text, p_link text, p_engine_key text, p_workflow_id bigint default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_text text := left(btrim(private.redact_text(coalesce(p_text, ''))), 300);
  v_own text := '/clients/' || p_client_id || '/';
begin
  if v_text = '' or p_user_id is null or coalesce(p_engine_key, '') = '' or p_engine_key like 'more:%'
     or (p_link is not null and left(p_link, length(v_own)) <> v_own) then
    raise exception 'not an alert this app makes' using errcode = '22023';
  end if;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null)
     or p_client_id not in (select private.client_ids_of(p_user_id)) then
    return;
  end if;
  -- one alert at a time per member and client, so two runs at once cannot both miss the other's row
  perform pg_advisory_xact_lock(hashtextextended('notification:' || p_client_id || ':' || p_user_id, 0));
  insert into private.notification_keys (client_id, engine_key) values (p_client_id, p_engine_key) on conflict do nothing;
  if not found then
    return;
  end if;
  update public.notifications n set repeats = n.repeats + 1, read_at = null, last_at = now()
  where n.id = (select x.id from public.notifications x
                where x.client_id = p_client_id and x.user_id = p_user_id and x.workflow_id is not distinct from p_workflow_id
                  and x.text = v_text and x.created_at > now() - interval '10 minutes' and x.engine_key not like 'more:%'
                order by x.id desc limit 1);
  if found then
    return;
  end if;
  if (select count(*) from public.notifications x
      where x.client_id = p_client_id and x.user_id = p_user_id and x.created_at > now() - interval '1 hour' and x.engine_key not like 'more:%') >= 50 then
    insert into public.notifications as n (client_id, user_id, text, link, engine_key)
    values (p_client_id, p_user_id, 'More alerts came in this hour than are listed one by one.', v_own || 'workflows',
            'more:' || p_user_id || ':' || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'))
    on conflict (client_id, engine_key) do update set repeats = n.repeats + 1, read_at = null, last_at = now();
    return;
  end if;
  insert into public.notifications (client_id, user_id, workflow_id, text, link, engine_key)
  values (p_client_id, p_user_id, p_workflow_id, v_text, p_link, p_engine_key);
end;
$$;
revoke execute on function public.notification_add(bigint, uuid, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.notification_add(bigint, uuid, text, text, text, bigint) to service_role;

create function public.engine_assigned_member(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint) returns uuid
language sql stable security definer set search_path = ''
as $$
  select x.u
  from (select case when p_opportunity_id is not null
                    then (select o.owner_user_id from public.opportunities o where o.id = p_opportunity_id and o.client_id = p_client_id)
                    else (select k.owner_user_id from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id) end as u) x
  where x.u is not null and p_client_id in (select private.client_ids_of(x.u));
$$;
revoke execute on function public.engine_assigned_member(bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.engine_assigned_member(bigint, bigint, bigint) to service_role;

-- ---------------------------------------------------------------- the daily trim

create function private.alerts_trim() returns void
language sql set search_path = ''
as $$
  delete from public.notifications where last_at < now() - interval '13 months';
  delete from private.notification_keys where created_at < now() - interval '7 days';
$$;
revoke execute on function private.alerts_trim() from public, anon, authenticated, service_role;

select cron.schedule('alerts-trim', '47 3 * * *', 'select private.alerts_trim()');
