-- Task R4a-1 (Ruling EN257, r4-conversations-spec.md): the Conversations inbox's data. One conversation per (client, contact), kept by
-- triggers on messages and calls; read state, archive and stars; the list and its tab counts.
--  * public.conversations: last_at, last_direction (in/out), last_channel (sms/email/call), preview (at most 140 characters of the stored
--    body, which redact_message has already masked; a call reads "Missed call", "Call, 3 min", "Voicemail, 0:42"), unread (one shared count,
--    as in GHL), last_inbound_at, archived_at. Members read the conversations of the clients they reach (accessible_client_ids: aal2); nobody
--    but the definers below writes them.
--  * private.conversation_touch (definer): the upsert both triggers use. An entry at or after the conversation's newest moves last_* and the
--    preview; an older one (a call's later callback after a text came in) changes nothing there. A new inbound entry adds 1 to unread and
--    to inbound_seq (in the same statement, under the row's lock, so inbound_seq counts the conversation's inbound events in commit order),
--    sets last_inbound_at and clears archived_at.
--  * messages, after insert: every message with a contact (a staff notice has none, purpose internal). Inbound adds to unread; outbound
--    moves last_* only.
--  * calls, after insert or update: call_record inserts a call with its direction only and sets the contact, the answer and the voicemail
--    in later writes (one per Twilio callback, in any order), so the trigger follows those columns. The first write that makes a call an
--    unanswered inbound call with a contact (a missed call or a voicemail) adds 1 to unread, once per call; every write refreshes the
--    preview while the call is still the conversation's newest entry.
--  * private.conversations_backfill: every conversation from the stored messages and calls, unread 0 (nothing old shows as unread on day
--    one); run below, and again it adds nothing and changes nothing. One set-based statement (a window for the newest inbound): it runs while
--    this migration holds the triggers' lock on messages and calls, so it must stay linear (20k conversations, 60k messages: 1.2 s; the
--    first, correlated version took 255 s, review M2).
--  * public.conversation_stars (user_id, conversation_id): each person's own, on conversations they can see.
--  * conversation_read / conversation_unread / conversation_archive (definers): a conversation of a client the caller reaches; any other id,
--    and one that does not exist, is the same CV001 (no oracle). conversation_read(p_id, p_seen_seq) clears only what the reader saw:
--    p_seen_seq is the inbound_seq the page showed, and every inbound event counted after it stays unread (Ruling EN261: an unread message is
--    never lost). A count, not a time: a missed call becomes inbound at its no-answer callback, dated at its ring, and a text can commit after
--    a later-dated one (re-review R1-M1); the counter moves in the order the events reach the row.
--  * conversation_list / conversation_counts (invoker, under RLS): the list by tab (mine: I own the contact; unassigned: nobody does; all;
--    archived), chips, channel, tag, a search on name, phone or email, newest first, 50 at most, then (p_before, p_before_id) for the next 50;
--    and each tab's count of unread conversations, for the tab badges and the menu badge.

-- ---------------------------------------------------------------- tables

create table public.conversations (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  last_at timestamptz not null,
  last_direction text not null check (last_direction in ('in', 'out')),
  last_channel text not null check (last_channel in ('sms', 'email', 'call')),
  preview text not null default '' check (char_length(preview) <= 140),
  unread int not null default 0 check (unread >= 0),
  -- how many inbound events (texts in, missed calls) reached this row, in the order they did: what a read compares with what its page showed
  inbound_seq bigint not null default 0 check (inbound_seq >= 0),
  last_inbound_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, contact_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);
create index conversations_client_id_last_at_idx on public.conversations (client_id, last_at desc, id desc);
create index conversations_client_id_unread_idx on public.conversations (client_id) where unread > 0;
create trigger set_updated_at before update on public.conversations for each row execute function private.set_updated_at();

create table public.conversation_stars (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  conversation_id bigint not null references public.conversations (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, conversation_id)
);
create index conversation_stars_conversation_id_idx on public.conversation_stars (conversation_id);
create trigger set_updated_at before update on public.conversation_stars for each row execute function private.set_updated_at();

alter table public.conversations enable row level security;
alter table public.conversation_stars enable row level security;
revoke all on public.conversations, public.conversation_stars from anon, authenticated, service_role;
grant select on public.conversations to authenticated;
grant select, insert (conversation_id), delete on public.conversation_stars to authenticated;
grant select, insert, update, delete on public.conversations, public.conversation_stars to service_role;

create policy conversations_select on public.conversations for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
-- the subquery runs under conversations' own policy: a star only on a conversation the caller can see
create policy conversation_stars_select on public.conversation_stars for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.conversations c where c.id = conversation_id));
create policy conversation_stars_insert on public.conversation_stars for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.conversations c where c.id = conversation_id));
create policy conversation_stars_delete on public.conversation_stars for delete to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.conversations c where c.id = conversation_id));

-- ---------------------------------------------------------------- previews

-- A message's preview: its stored (masked) body on one line, else its subject, at most 140 characters.
create function private.conversation_preview(p_body text, p_subject text) returns text
language sql immutable set search_path = ''
as $$
  select left(btrim(regexp_replace(coalesce(nullif(btrim(p_body), ''), p_subject, ''), '\s+', ' ', 'g')), 140);
$$;

-- A call's preview, the words of callPreview in src/lib/conversations/words.ts (keep the two the same).
create function private.call_preview(c public.calls) returns text
language sql immutable set search_path = ''
as $$
  select case
    when c.answered is not true and c.voicemail_ref is not null
      then 'Voicemail, ' || (coalesce(c.voicemail_seconds, 0) / 60) || ':' || lpad((coalesce(c.voicemail_seconds, 0) % 60)::text, 2, '0')
    when c.answered is null then 'Call in progress'
    when not c.answered then case when c.direction = 'in' then 'Missed call' else 'Call, no answer' end
    when c.duration_seconds is null then 'Call, answered'
    when c.duration_seconds < 60 then 'Call, ' || c.duration_seconds || ' sec'
    else 'Call, ' || ceil(c.duration_seconds / 60.0)::int || ' min'
  end;
$$;

revoke execute on function private.conversation_preview(text, text), private.call_preview(public.calls) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the triggers

create function private.conversation_touch(p_client_id bigint, p_contact_id bigint, p_at timestamptz, p_direction text, p_channel text,
                                           p_preview text, p_new_inbound boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.conversations as c (client_id, contact_id, last_at, last_direction, last_channel, preview, unread, inbound_seq, last_inbound_at)
  values (p_client_id, p_contact_id, p_at, p_direction, p_channel, coalesce(p_preview, ''), p_new_inbound::int, p_new_inbound::int,
          case when p_new_inbound then p_at end)
  on conflict (client_id, contact_id) do update set
    last_at = greatest(c.last_at, excluded.last_at),
    last_direction = case when excluded.last_at >= c.last_at then excluded.last_direction else c.last_direction end,
    last_channel = case when excluded.last_at >= c.last_at then excluded.last_channel else c.last_channel end,
    preview = case when excluded.last_at >= c.last_at then excluded.preview else c.preview end,
    unread = c.unread + excluded.unread,
    inbound_seq = c.inbound_seq + excluded.inbound_seq,
    last_inbound_at = case when p_new_inbound then greatest(c.last_inbound_at, excluded.last_inbound_at) else c.last_inbound_at end,
    archived_at = case when p_new_inbound then null else c.archived_at end;
end;
$$;
revoke execute on function private.conversation_touch(bigint, bigint, timestamptz, text, text, text, boolean) from public, anon, authenticated, service_role;

create function private.conversation_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.conversation_touch(new.client_id, new.contact_id, new.created_at, new.direction, new.channel,
                                     private.conversation_preview(new.body, new.subject), new.direction = 'in');
  return null;
end;
$$;
revoke execute on function private.conversation_message() from public, anon, authenticated, service_role;

create trigger conversation_message after insert on public.messages
  for each row when (new.contact_id is not null and new.purpose is distinct from 'internal') execute function private.conversation_message();

create function private.conversation_call() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_missed boolean := new.direction = 'in' and new.answered is false;
  v_was boolean := tg_op = 'UPDATE' and old.contact_id is not distinct from new.contact_id and old.direction = 'in' and old.answered is false;
begin
  perform private.conversation_touch(new.client_id, new.contact_id, new.created_at, new.direction, 'call', private.call_preview(new),
                                     v_missed and not v_was);
  return null;
end;
$$;
revoke execute on function private.conversation_call() from public, anon, authenticated, service_role;

create trigger conversation_call_insert after insert on public.calls
  for each row when (new.contact_id is not null) execute function private.conversation_call();
create trigger conversation_call_update after update on public.calls
  for each row when (new.contact_id is not null
                     and (old.contact_id, old.answered, old.duration_seconds, old.voicemail_ref, old.voicemail_seconds)
                         is distinct from (new.contact_id, new.answered, new.duration_seconds, new.voicemail_ref, new.voicemail_seconds))
  execute function private.conversation_call();

-- ---------------------------------------------------------------- backfill

-- Every conversation from what is stored, unread 0: the newest entry (a message or a call) gives last_* and the preview, the newest inbound
-- message or unanswered inbound call gives last_inbound_at. A conversation that exists is left as it is. Returns how many it added.
create function private.conversations_backfill() returns integer
language sql set search_path = ''
as $$
  with entries as (
    select m.client_id, m.contact_id, m.created_at as at, m.direction, m.channel, private.conversation_preview(m.body, m.subject) as preview,
           m.direction = 'in' as inbound, m.id as tie
    from public.messages m
    where m.contact_id is not null and m.purpose is distinct from 'internal'
    union all
    select c.client_id, c.contact_id, c.created_at, c.direction, 'call', private.call_preview(c), c.direction = 'in' and c.answered is false, c.id
    from public.calls c
    where c.contact_id is not null
  ), added as (
    insert into public.conversations (client_id, contact_id, last_at, last_direction, last_channel, preview, unread, last_inbound_at)
    select distinct on (e.client_id, e.contact_id) e.client_id, e.contact_id, e.at, e.direction, e.channel, e.preview, 0,
           max(e.at) filter (where e.inbound) over (partition by e.client_id, e.contact_id)
    from entries e
    order by e.client_id, e.contact_id, e.at desc, e.tie desc
    on conflict (client_id, contact_id) do nothing
    returning 1
  )
  select count(*)::integer from added;
$$;
revoke execute on function private.conversations_backfill() from public, anon, authenticated, service_role;

select private.conversations_backfill();

-- ---------------------------------------------------------------- read, unread, archive

-- The conversation, locked, when the caller reaches its client; anything else is CV001, the same for an id that does not exist.
create function private.conversation_mine(p_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  select c.id into v_id from public.conversations c
  where c.id = p_id and c.client_id = any (array(select private.accessible_client_ids()))
  for update;
  if v_id is null then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  return v_id;
end;
$$;
revoke execute on function private.conversation_mine(bigint) from public, anon, authenticated, service_role;

-- p_seen_seq: the inbound_seq the reader's page showed (null reads as 0: it showed none). Unread becomes the inbound events counted after
-- the page, never more than it was (a read never brings back what another read cleared). Returns the unread count after: 0, or what came in
-- after the page (Ruling EN261).
create function public.conversation_read(p_id bigint, p_seen_seq bigint) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint := private.conversation_mine(p_id);
  v_unread integer;
begin
  update public.conversations c set unread = least(c.unread, greatest(0, c.inbound_seq - coalesce(p_seen_seq, 0)))::int
  where c.id = v_id and c.unread <> 0
  returning c.unread into v_unread;
  if not found then
    select c.unread into v_unread from public.conversations c where c.id = v_id;
  end if;
  return v_unread;
end;
$$;

-- "Mark unread": at least one, so a count that is already higher stays
create function public.conversation_unread(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint := private.conversation_mine(p_id);
begin
  update public.conversations c set unread = greatest(c.unread, 1) where c.id = v_id;
end;
$$;

create function public.conversation_archive(p_id bigint, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint := private.conversation_mine(p_id);
begin
  if p_on is null then
    raise exception 'p_on is required' using errcode = '22023';
  end if;
  update public.conversations c set archived_at = case when p_on then coalesce(c.archived_at, now()) end where c.id = v_id;
end;
$$;

revoke execute on function public.conversation_read(bigint, bigint), public.conversation_unread(bigint), public.conversation_archive(bigint, boolean)
  from public, anon;
grant execute on function public.conversation_read(bigint, bigint), public.conversation_unread(bigint), public.conversation_archive(bigint, boolean)
  to authenticated;

-- ---------------------------------------------------------------- the list and its counts

create function public.conversation_list(p_client bigint, p_tab text default 'all', p_unread boolean default false, p_starred boolean default false,
                                         p_awaiting boolean default false, p_channel text default null, p_tag text default null, p_q text default null,
                                         p_before timestamptz default null, p_before_id bigint default null, p_limit int default 50)
returns table (id bigint, contact_id bigint, last_at timestamptz, last_direction text, last_channel text, preview text, unread int,
               last_inbound_at timestamptz, archived_at timestamptz, first_name text, last_name text, phone text, email text,
               owner_user_id uuid, tags text[], starred boolean)
language sql stable security invoker set search_path = ''
as $$
  with q as (
    select t.q,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.e, q.digits, split_part(q.e, ' ', 1) as first_term, nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term
    from q
  )
  select c.id, c.contact_id, c.last_at, c.last_direction, c.last_channel, c.preview, c.unread, c.last_inbound_at, c.archived_at,
         k.first_name, k.last_name, k.phone, k.email, k.owner_user_id, k.tags,
         exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid()))
  from public.conversations c
  join public.contacts k on k.client_id = c.client_id and k.id = c.contact_id
  cross join terms t
  where c.client_id = p_client
    and p_tab in ('mine', 'unassigned', 'all', 'archived')
    and (case when p_tab = 'archived' then c.archived_at is not null else c.archived_at is null end)
    and (p_tab <> 'mine' or k.owner_user_id = (select auth.uid()))
    and (p_tab <> 'unassigned' or k.owner_user_id is null)
    and (not coalesce(p_unread, false) or c.unread > 0)
    and (not coalesce(p_starred, false)
         or exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid())))
    and (not coalesce(p_awaiting, false) or c.last_direction = 'in')
    and (p_channel is null or c.last_channel = p_channel)
    and (p_tag is null or k.tags @> array[p_tag])
    and (
      t.q = ''
      or k.first_name ilike '%' || t.e || '%'
      or k.last_name ilike '%' || t.e || '%'
      or k.email ilike '%' || t.e || '%'
      or k.phone ilike '%' || t.e || '%'
      or (length(t.digits) >= 3 and t.digits <> t.q and k.phone like '%' || t.digits || '%')
      or (t.rest_term is not null and k.first_name ilike '%' || t.first_term || '%' and k.last_name ilike '%' || t.rest_term || '%')
    )
    and (p_before is null or (c.last_at, c.id) < (p_before, coalesce(p_before_id, 9223372036854775807)))
  order by c.last_at desc, c.id desc
  limit greatest(1, least(coalesce(p_limit, 50), 50));
$$;

create function public.conversation_counts(p_client bigint) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'mine', count(*) filter (where k.owner_user_id = (select auth.uid())),
    'unassigned', count(*) filter (where k.owner_user_id is null),
    'all', count(*))
  from public.conversations c
  join public.contacts k on k.client_id = c.client_id and k.id = c.contact_id
  where c.client_id = p_client and c.unread > 0 and c.archived_at is null;
$$;

revoke execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int),
                           public.conversation_counts(bigint)
  from public, anon;
grant execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int),
                          public.conversation_counts(bigint)
  to authenticated;
