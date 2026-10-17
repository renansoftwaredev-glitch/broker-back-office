-- Task R4a-3 (Ruling EN257, r4-conversations-spec.md "R4a"; GHL-PARITY E2, E10, E14, E17): internal notes with @mentions, message search,
-- bulk actions, the export's audit line and live updates.
--  * public.conversation_notes: a team member's note in a conversation. Members of the client read them (accessible_client_ids: aal2);
--    nobody writes the table but the three definers below. The body is masked as a message's is (private.redact_text, which
--    private.redact_message applies to messages) by a trigger before it is stored, so no note ever holds an SSN or a card number. A
--    deleted note keeps its row ("Note deleted" stays in the thread) and loses its words and mentions.
--  * conversation_note_add / _edit / _delete (definers): the conversation (or the note) of a client the caller reaches comes first, aal2
--    included; any other id and one that does not exist are the same refusal (CV001 for a conversation, CV006 for a note: no oracle).
--    Only the author changes a note, and only for 15 minutes [A] (CV007 after that, or once deleted). Each person mentioned who reaches
--    the client, never the author, gets one alert through public.notification_add, keyed by note and person, so an edit alerts only the
--    newly mentioned. A note never touches its conversation (Ruling EN264): preview, unread, last_at and Awaiting reply stay.
--  * Message search (Ruling EN265): expression GIN indexes to_tsvector('simple', body) on messages and on conversation_notes (a stored
--    column would rewrite messages under a lock). public.conversation_list (invoker, under RLS) is re-created from its newest body
--    (20261017031645_conversation_list_peek.sql): the search also matches the client's message and note text through those indexes
--    (websearch_to_tsquery('simple', ...), the last word as a prefix), and each row gains `inbound_seq` (what the list showed, for a bulk
--    Mark read under Ruling EN261) and `match` (the newest matching text, as stored: masked). The return type changes, so the function is
--    dropped and created again; grants restated; no overload.
--  * public.conversations_bulk (definer): one action on up to 100 [A] conversations of one client (CV008 above that): read (each up to
--    the inbound_seq its row showed, EN261), unread, star, unstar, archive, unarchive, and assign (the contact's owner, as R4a-1 rules,
--    under the contact page's owner rule: any member who reaches the client may change it, to someone who reaches it, else CR038). Rows of
--    a client the caller does not reach and ids that do not exist are skipped alike; it returns how many were the caller's.
--  * public.conversation_export_audit (definer): conversation.exported with the conversation id and the row count only.
--  * Live updates (Ruling EN266): public.conversations joins the supabase_realtime publication; its select policy limits each
--    subscriber to the clients they reach.

-- ---------------------------------------------------------------- notes

create table public.conversation_notes (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  conversation_id bigint not null references public.conversations (id) on delete cascade,
  -- no foreign key: a note outlives its author's account (the thread then says "someone no longer on this client")
  author_user_id uuid not null,
  body text not null,
  mentions uuid[] not null default '{}',
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversation_notes_body_check check (case when deleted_at is null then char_length(body) between 1 and 5000 else body = '' end)
);
create index conversation_notes_client_id_idx on public.conversation_notes (client_id);
create index conversation_notes_conversation_id_created_at_idx on public.conversation_notes (conversation_id, created_at);
create index conversation_notes_body_search_idx on public.conversation_notes using gin (to_tsvector('simple'::regconfig, body));
create trigger set_updated_at before update on public.conversation_notes for each row execute function private.set_updated_at();

alter table public.conversation_notes enable row level security;
revoke all on public.conversation_notes from anon, authenticated, service_role;
grant select on public.conversation_notes to authenticated;
grant select, insert, update, delete on public.conversation_notes to service_role;
create policy conversation_notes_select on public.conversation_notes for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- The stored body is masked as a message's is (private.redact_text, which private.redact_message applies to messages): an SSN or a card
-- number never reaches the table, whoever writes it.
create function private.redact_note() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.body := private.redact_text(new.body);
  return new;
end;
$$;
revoke execute on function private.redact_note() from public, anon, authenticated, service_role;
create trigger redact_note before insert or update of body on public.conversation_notes
  for each row execute function private.redact_note();

-- A note's words: 1 to 5,000 characters, not only spaces (22023 otherwise).
create function private.note_body(p_body text) returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if p_body is null or btrim(p_body) = '' or char_length(p_body) > 5000 then
    raise exception 'a note is 1 to 5,000 characters' using errcode = '22023';
  end if;
  return p_body;
end;
$$;
revoke execute on function private.note_body(text) from public, anon, authenticated, service_role;

-- The people a note may mention: each once, never its author, only those who reach the client now (private.client_ids_of: owners and
-- admins of its agency, staff assigned to it). Anyone else is dropped without a word (no oracle on who exists). At most 50 in a call.
create function private.note_mentions(p_client_id bigint, p_mentions uuid[]) returns uuid[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(cardinality(p_mentions), 0) > 50 then
    raise exception 'at most 50 mentions' using errcode = '22023';
  end if;
  return (select coalesce(array_agg(distinct u order by u), '{}')
          from unnest(coalesce(p_mentions, '{}')) u
          where u is distinct from (select auth.uid()) and p_client_id in (select private.client_ids_of(u)));
end;
$$;
revoke execute on function private.note_mentions(bigint, uuid[]) from public, anon, authenticated, service_role;

-- One alert for each person a note mentions, linked to the conversation: "<author> mentioned you in a note about <contact>: <the note's
-- start>". Keyed by note and person, so nobody is alerted twice for one note however often it is edited.
create function private.note_alerts(p_note public.conversation_notes) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_who text;
  v_text text;
begin
  if cardinality(p_note.mentions) = 0 then
    return;
  end if;
  select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), k.phone, k.email) into v_who
  from public.conversations c join public.contacts k on k.client_id = c.client_id and k.id = c.contact_id
  where c.id = p_note.conversation_id;
  v_text := private.member_words(p_note.author_user_id) || ' mentioned you in a note about ' || coalesce(v_who, 'a contact') || ': '
            || left(regexp_replace(p_note.body, '\s+', ' ', 'g'), 120);
  perform public.notification_add(p_note.client_id, u, v_text, '/clients/' || p_note.client_id || '/conversations?c=' || p_note.conversation_id,
                                  'note:' || p_note.id || ':' || u)
  from unnest(p_note.mentions) u;
end;
$$;
revoke execute on function private.note_alerts(public.conversation_notes) from public, anon, authenticated, service_role;

-- Adds a note to a conversation of a client the caller reaches (CV001 otherwise, the same for an id that does not exist), then alerts the
-- people it mentions. Returns the note's id.
create function public.conversation_note_add(p_conversation_id bigint, p_body text, p_mentions uuid[] default '{}') returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_note public.conversation_notes;
begin
  select c.client_id into v_client from public.conversations c
  where c.id = p_conversation_id and c.client_id = any (array(select private.accessible_client_ids()));
  if v_client is null then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  insert into public.conversation_notes (client_id, conversation_id, author_user_id, body, mentions)
  values (v_client, p_conversation_id, (select auth.uid()), private.note_body(p_body), private.note_mentions(v_client, p_mentions))
  returning * into v_note;
  perform private.note_alerts(v_note);
  return v_note.id;
end;
$$;

-- The caller's own note on a client they reach, locked: CV006 otherwise (another member's note, another client's, an unknown id); CV007
-- once it is deleted or 15 minutes [A] after it was written.
create function private.note_mine(p_id bigint) returns public.conversation_notes
language plpgsql security definer set search_path = ''
as $$
declare
  v_note public.conversation_notes;
begin
  select n.* into v_note from public.conversation_notes n
  where n.id = p_id and n.client_id = any (array(select private.accessible_client_ids())) and n.author_user_id = (select auth.uid())
  for update;
  if v_note.id is null then
    raise exception 'note not found' using errcode = 'CV006';
  end if;
  if v_note.deleted_at is not null or v_note.created_at < now() - interval '15 minutes' then
    raise exception 'note can no longer change' using errcode = 'CV007';
  end if;
  return v_note;
end;
$$;
revoke execute on function private.note_mine(bigint) from public, anon, authenticated, service_role;

-- The author's edit within 15 minutes: new words and mentions; only the newly mentioned are alerted.
create function public.conversation_note_edit(p_id bigint, p_body text, p_mentions uuid[] default '{}') returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_note public.conversation_notes := private.note_mine(p_id);
begin
  update public.conversation_notes n
  set body = private.note_body(p_body), mentions = private.note_mentions(n.client_id, p_mentions), edited_at = now()
  where n.id = v_note.id
  returning * into v_note;
  perform private.note_alerts(v_note);
end;
$$;

-- The author's delete within 15 minutes: the row stays ("Note deleted"), its words and mentions go.
create function public.conversation_note_delete(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_note public.conversation_notes := private.note_mine(p_id);
begin
  update public.conversation_notes n set deleted_at = now(), body = '', mentions = '{}' where n.id = v_note.id;
end;
$$;

revoke execute on function public.conversation_note_add(bigint, text, uuid[]), public.conversation_note_edit(bigint, text, uuid[]),
                           public.conversation_note_delete(bigint)
  from public, anon;
grant execute on function public.conversation_note_add(bigint, text, uuid[]), public.conversation_note_edit(bigint, text, uuid[]),
                          public.conversation_note_delete(bigint)
  to authenticated;

-- ---------------------------------------------------------------- message search (Ruling EN265)

-- A GIN build over messages holds a SHARE lock (reads go on, writes wait for the build): seconds at today's sizes.
-- ponytail: build it CONCURRENTLY in a migration of its own once messages nears millions of rows.
create index messages_body_search_idx on public.messages using gin (to_tsvector('simple'::regconfig, body));

-- conversation_list as in 20261017031645_conversation_list_peek.sql, plus:
--  * the search also matches message text (texts and emails with the contact, never a staff notice) and the text of notes that are not
--    deleted, through the two GIN indexes: websearch_to_tsquery('simple', ...) over every word but the last, and the last word as a prefix
--    ("furn" finds "furnace") when it has 3 or more characters and is not in a quoted phrase, a "-word" or "or"; a search under 2
--    characters matches names, phones and emails only;
--  * `inbound_seq`: the conversation's count of inbound events as the list shows it, which a bulk Mark read sends back (EN261);
--  * `match`: the newest matching message or note text of the row's contact (as stored, so masked), for the list's snippet; null when the
--    search matched only the name, phone or email, or there is no search.
-- ponytail: a common word is read through the whole index (every client's matches, then this client's); add the btree_gin extension and
-- an index on (client_id, to_tsvector(...)) if a search gets slow.
drop function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int);
create function public.conversation_list(p_client bigint, p_tab text default 'all', p_unread boolean default false, p_starred boolean default false,
                                         p_awaiting boolean default false, p_channel text default null, p_tag text default null, p_q text default null,
                                         p_before timestamptz default null, p_before_id bigint default null, p_limit int default 50)
returns table (id bigint, contact_id bigint, last_at timestamptz, last_direction text, last_channel text, preview text, unread int,
               last_inbound_at timestamptz, archived_at timestamptz, first_name text, last_name text, phone text, email text,
               owner_user_id uuid, tags text[], starred boolean, inbound_seq bigint, match text)
language sql stable security invoker set search_path = ''
as $$
  with q as (
    select t.q,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits,
           substring(t.q from '(\S+)$') as last_word,
           btrim(regexp_replace(t.q, '\S+$', '')) as head
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.e, q.digits, split_part(q.e, ' ', 1) as first_term, nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term,
           case
             when length(q.q) < 2 then null
             when char_length(q.last_word) < 3 or q.last_word ~ '["()]|^-' or lower(q.last_word) = 'or'
                  or (length(q.q) - length(replace(q.q, '"', ''))) % 2 = 1 or numnode(plainto_tsquery('simple', q.last_word)) = 0
               then websearch_to_tsquery('simple', q.q)
             when q.head = '' or numnode(websearch_to_tsquery('simple', q.head)) = 0
               then (plainto_tsquery('simple', q.last_word)::text || ':*')::tsquery
             else websearch_to_tsquery('simple', q.head) && (plainto_tsquery('simple', q.last_word)::text || ':*')::tsquery
           end as tsq
    from q
  ), hits as (
    -- the newest matching text per contact of this client, from its messages and notes, each found through its GIN index
    select distinct on (h.contact_id) h.contact_id, h.body
    from (
      select m.contact_id, m.body, m.created_at as at
      from public.messages m
      where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal'
        and to_tsvector('simple'::regconfig, m.body) @@ (select t.tsq from terms t)
      union all
      select v.contact_id, n.body, n.created_at
      from public.conversation_notes n
      join public.conversations v on v.id = n.conversation_id
      where n.client_id = p_client and n.deleted_at is null
        and to_tsvector('simple'::regconfig, n.body) @@ (select t.tsq from terms t)
    ) h
    order by h.contact_id, h.at desc
  )
  select c.id, c.contact_id, c.last_at, c.last_direction, c.last_channel, c.preview, c.unread, c.last_inbound_at, c.archived_at,
         k.first_name, k.last_name, k.phone, k.email, k.owner_user_id, k.tags,
         exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid())),
         c.inbound_seq, h.body
  from public.conversations c
  join public.contacts k on k.client_id = c.client_id and k.id = c.contact_id
  cross join terms t
  left join hits h on h.contact_id = c.contact_id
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
      or h.contact_id is not null
      or k.first_name ilike '%' || t.e || '%'
      or k.last_name ilike '%' || t.e || '%'
      or k.email ilike '%' || t.e || '%'
      or k.phone ilike '%' || t.e || '%'
      or (length(t.digits) >= 3 and t.digits <> t.q and k.phone like '%' || t.digits || '%')
      or (t.rest_term is not null and k.first_name ilike '%' || t.first_term || '%' and k.last_name ilike '%' || t.rest_term || '%')
    )
    and (p_before is null or (c.last_at, c.id) < (p_before, coalesce(p_before_id, 9223372036854775807)))
  order by c.last_at desc, c.id desc
  limit greatest(1, least(coalesce(p_limit, 50), 51));
$$;

revoke execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) from public, anon;
grant execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) to authenticated;

-- ---------------------------------------------------------------- bulk actions

-- One action on up to 100 [A] conversations of p_client. Ids of another client, of a client the caller does not reach, and ids that do
-- not exist are skipped alike (no oracle); returns how many were the caller's. p_seen: for 'read', the inbound_seq each row showed, in
-- the order of p_ids (EN261: what came in after the list was drawn stays unread). p_owner: for 'assign', each contact's new owner, or
-- null for nobody; someone who does not reach the client is refused (CR038, as the contact page's owner field) and nothing changes.
create function public.conversations_bulk(p_client bigint, p_action text, p_ids bigint[], p_seen bigint[] default null, p_owner uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
begin
  if p_action is null or p_action not in ('read', 'unread', 'star', 'unstar', 'archive', 'unarchive', 'assign') then
    raise exception 'unknown action' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_ids), 0) > 100 then
    raise exception 'at most 100 conversations at a time' using errcode = 'CV008';
  end if;
  if p_action = 'read' and (p_seen is null or cardinality(p_seen) <> coalesce(cardinality(p_ids), 0)) then
    raise exception 'p_seen is required, one per id' using errcode = '22023';
  end if;
  -- the caller's rows, locked in id order (two bulk actions at once never wait on each other in a circle)
  select coalesce(array_agg(x.id order by x.id), '{}') into v_ids
  from (select c.id from public.conversations c
        where c.id = any (p_ids) and c.client_id = p_client and p_client = any (array(select private.accessible_client_ids()))
        order by c.id
        for update) x;
  if cardinality(v_ids) = 0 then
    return 0;
  end if;

  case p_action
    when 'read' then
      -- an id sent twice counts what the lower of its two rows showed
      update public.conversations c set unread = least(c.unread, greatest(0, c.inbound_seq - s.seen))::int
      from (select u.id, min(coalesce(u.seen, 0)) as seen from unnest(p_ids, p_seen) u (id, seen) group by u.id) s
      where c.id = s.id and c.id = any (v_ids) and c.unread > greatest(0, c.inbound_seq - s.seen);
    when 'unread' then
      update public.conversations c set unread = 1 where c.id = any (v_ids) and c.unread = 0;
    when 'star' then
      insert into public.conversation_stars (user_id, conversation_id) select (select auth.uid()), u from unnest(v_ids) u on conflict do nothing;
    when 'unstar' then
      delete from public.conversation_stars s where s.user_id = (select auth.uid()) and s.conversation_id = any (v_ids);
    when 'archive' then
      update public.conversations c set archived_at = now() where c.id = any (v_ids) and c.archived_at is null;
    when 'unarchive' then
      update public.conversations c set archived_at = null where c.id = any (v_ids) and c.archived_at is not null;
    when 'assign' then
      if p_owner is not null and p_client not in (select private.client_ids_of(p_owner)) then
        raise exception 'That person does not work on this client.' using errcode = 'CR038';
      end if;
      update public.contacts k set owner_user_id = p_owner
      from public.conversations c
      where c.id = any (v_ids) and k.client_id = c.client_id and k.id = c.contact_id and k.owner_user_id is distinct from p_owner;
  end case;
  return cardinality(v_ids);
end;
$$;
revoke execute on function public.conversations_bulk(bigint, text, bigint[], bigint[], uuid) from public, anon;
grant execute on function public.conversations_bulk(bigint, text, bigint[], bigint[], uuid) to authenticated;

-- ---------------------------------------------------------------- the export's audit line

-- conversation.exported: the conversation's id and how many rows the file held, never a value from it. A conversation of a client the
-- caller does not reach, or none, is CV001.
create function public.conversation_export_audit(p_id bigint, p_rows integer) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_agency bigint;
begin
  select c.client_id, k.agency_id into v_client, v_agency
  from public.conversations c join public.clients k on k.id = c.client_id
  where c.id = p_id and c.client_id = any (array(select private.accessible_client_ids()));
  if v_client is null then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  if p_rows is null or p_rows < 0 or p_rows > 10000 then
    raise exception 'p_rows is 0 to 10,000' using errcode = '22023';
  end if;
  perform private.audit(v_agency, v_client, 'conversation.exported', 'conversation', p_id::text, null, jsonb_build_object('rows', p_rows),
                        (select auth.uid()));
end;
$$;
revoke execute on function public.conversation_export_audit(bigint, integer) from public, anon;
grant execute on function public.conversation_export_audit(bigint, integer) to authenticated;

-- ---------------------------------------------------------------- live updates (Ruling EN266)

alter publication supabase_realtime add table public.conversations;
