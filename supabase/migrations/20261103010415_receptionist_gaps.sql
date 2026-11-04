-- Task RXc-2 (spec rx-receptionist-spec.md revision 2.2, §2 G6, §8.4 note_gap, §8.6, §8.7, §15.1 to §15.4, §15.6, §15.7; Rulings EN514 to
-- EN516): the receptionist's knowledge gaps. Every change only adds (§15.8).
--  * public.receptionist_gaps: a question the receptionist (a call's note_gap, or a call it handed over because the model gave no answer) or
--    Auto-pilot (a handover for "unsure"; web chat later, RXd-3a/3b) could not answer. One row per question and client, grouped by a
--    normalised key (private.receptionist_gap_key: lower case, apostrophes dropped, anything but letters and digits a space, a few filler
--    words dropped [A]), with how many times it was asked and when last. The row holds the newest asker's words, masked by the app before they
--    come here (src/lib/receptionist/gaps.ts: maskVoice and runs of digits and number words, §8.7); a run of 3 or more digits, in any script's
--    digits (private.ascii_digits, C119; fix round 1, EN542 I1), is refused here as well. It points at where those words came from, the
--    call's session or the text, with on delete cascade, so a gap follows its words'
--    retention and erase (§15.6): erasing or purging the session (RXa-5), or deleting the text (its contact's deletion), deletes the gap. Open,
--    answered (with the knowledge entry "Add this answer" saved) or dismissed. Members read their clients' rows; only these definers write
--    them, the service role included.
--  * receptionist_gap_add (the service role): adds a gap, or counts one more ask. Only from a live call's session of this client, claimed by a
--    socket, with the generation that socket holds (RC023; C288, NI1: an older socket's write is refused), or from a text this client
--    received; never for a funding, credit-repair or hipaa client (RC001); nothing for a client in Deleted (EN100), or for words that are all
--    filler. The same session or text asking again counts nothing (once per question per call; a retried write). An answered gap asked again
--    opens again, since its answer did not cover it [A]; a dismissed one stays dismissed and still counts [A]. A gap that opens (a new one,
--    or an answered one asked again; never one more ask of a gap still open) opens the client's one task for its agency's first owner, "Add
--    answers to the questions the receptionist couldn't answer": a fixed title with no caller's words, on no contact, no due date, engine key
--    receptionist_gaps (so one per client; a done one opens again), linked to the Knowledge page on My tasks; the gap names it (task_id, on
--    delete set null) (§8.6, §15.1; fix round 1, EN542 decision 1; fix round 2, EN545).
--  * receptionist_gap_answer (members): "Add this answer": saves the question and answer through receptionist_knowledge_save (RXc-1: its
--    roles, staff's saved off, RC001 and the budget) and marks the gap answered with that entry, in one transaction. The words were checked by
--    the app first (RC009), as every knowledge save. receptionist_gap_dismiss: owners and admins (RC014) [A]. Both only on an open gap (P0002).
--    When the client's last open gap is answered or dismissed, its one task is done (EN545): the task is open while a gap is.
-- Grants restated; search_path '' everywhere; no overloads.

-- ---------------------------------------------------------------- the table

create table public.receptionist_gaps (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  -- the newest asker's words, masked (§8.7): one line of at most 300 characters, never a run of 3 or more digits in any script's digits
  question text not null check (char_length(question) between 1 and 300 and question = btrim(question) and question !~ '[[:cntrl:]]'
                                and private.ascii_digits(question) !~ '[0-9]([[:space:].-]*[0-9]){2}'),
  key_sha256 bytea not null check (octet_length(key_sha256) = 32), -- private.receptionist_gap_key of a question
  source text not null check (source in ('voice', 'autopilot', 'chat')), -- where the words held came from
  session_id uuid, -- voice: the call's session
  message_id bigint, -- autopilot, chat: the text
  times_asked int not null default 1 check (times_asked between 1 and 1000000),
  last_at timestamptz not null default now(), -- last asked; created_at is first asked
  status text not null default 'open' check (status in ('open', 'answered', 'dismissed')),
  knowledge_id bigint, -- the entry "Add this answer" saved
  task_id bigint, -- the client's one task the new gap made or opened again (§15.1)
  closed_by uuid, -- who answered or dismissed it (no foreign key, as receptionist_knowledge.created_by)
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, key_sha256),
  foreign key (client_id, session_id) references public.receptionist_sessions (client_id, id) on delete cascade,
  foreign key (client_id, message_id) references public.messages (client_id, id) on delete cascade,
  foreign key (client_id, knowledge_id) references public.receptionist_knowledge (client_id, id) on delete set null (knowledge_id),
  foreign key (client_id, task_id) references public.tasks (client_id, id) on delete set null (task_id),
  constraint receptionist_gaps_source check ((source = 'voice') = (session_id is not null) and (source = 'voice') = (message_id is null)),
  constraint receptionist_gaps_closed check ((status = 'open') = (closed_at is null) and (knowledge_id is null or status = 'answered'))
);
comment on table public.receptionist_gaps is
  'Task RXc-2: questions the receptionist or Auto-pilot could not answer, one row per question, counted. Written by its definers only.';
create index receptionist_gaps_client_id_status_idx on public.receptionist_gaps (client_id, status, times_asked);
create index receptionist_gaps_client_id_session_id_idx on public.receptionist_gaps (client_id, session_id);
create index receptionist_gaps_client_id_message_id_idx on public.receptionist_gaps (client_id, message_id);
create index receptionist_gaps_client_id_knowledge_id_idx on public.receptionist_gaps (client_id, knowledge_id);
create index receptionist_gaps_client_id_task_id_idx on public.receptionist_gaps (client_id, task_id);
create trigger set_updated_at before update on public.receptionist_gaps for each row execute function private.set_updated_at();

alter table public.receptionist_gaps enable row level security;
revoke all on public.receptionist_gaps from anon, authenticated, service_role;
grant select on public.receptionist_gaps to authenticated;
grant select on public.receptionist_gaps to service_role; -- only definers write it
create policy receptionist_gaps_select on public.receptionist_gaps for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the grouping key (no API role)

-- The same question asked many ways is one row [A]: lower case, apostrophes dropped, anything but letters and digits a space, then the
-- filler words callers and texters add (um, uh, er, erm, hi, hello, hey, please, thanks, thank you, okay, ok, yeah) dropped. Null when
-- nothing is left.
create function private.receptionist_gap_key(p_question text) returns bytea
language sql immutable parallel safe set search_path = ''
as $$
  select case when k <> '' then sha256(convert_to(k, 'UTF8')) end
  from (select btrim(regexp_replace(
                       regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p_question, '')), '[''’]', '', 'g'), '[^[:alnum:]]+', ' ', 'g'),
                                      '\m(um|uh|er|erm|hi|hello|hey|please|thanks|thank you|okay|ok|yeah)\M', ' ', 'g'),
                       ' +', ' ', 'g')) as k) x
$$;
revoke execute on function private.receptionist_gap_key(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a gap noted (the service role)

-- One question a call's session (p_source 'voice', p_session and its socket's p_gen) or a text (p_source 'autopilot' or 'chat',
-- p_message_id) could not answer: a new gap (with the client's one task), or one more ask of the same question. Returns the gap's id, or null
-- when nothing was written.
create function public.receptionist_gap_add(p_client_id bigint, p_source text, p_question text, p_session uuid, p_gen int, p_message_id bigint)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_key bytea;
  v_id bigint;
  v_opened boolean;
begin
  if p_client_id is null or p_source is null or p_source not in ('voice', 'autopilot', 'chat')
     or (case when p_source = 'voice' then p_session is null or p_gen is null or p_message_id is not null
              else p_message_id is null or p_session is not null or p_gen is not null end) then
    raise exception 'a gap comes from a call''s session or from a text' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    return null; -- EN100: nothing is written for a client in Deleted
  end if;
  if private.status_only_sms(p_client_id) or private.pack_hipaa(p_client_id) then
    raise exception 'the receptionist is not for this kind of business' using errcode = 'RC001';
  end if;
  if p_source = 'voice' then
    -- a live call's session of this client, claimed by a socket, written with that socket's generation (C288, NI1)
    perform 1 from public.receptionist_sessions s
    where s.id = p_session and s.client_id = p_client_id and s.kind = 'live' and s.key_used_at is not null and s.socket_gen = p_gen;
    if not found then
      raise exception 'This call has ended.' using errcode = 'RC023';
    end if;
  else
    perform 1 from public.messages m where m.id = p_message_id and m.client_id = p_client_id and m.direction = 'in';
    if not found then
      raise exception 'not a text this client received' using errcode = '22023';
    end if;
  end if;
  v_key := private.receptionist_gap_key(p_question);
  if v_key is null then
    return null; -- nothing but filler words
  end if;
  insert into public.receptionist_gaps as g (client_id, question, key_sha256, source, session_id, message_id)
  values (p_client_id, btrim(p_question), v_key, p_source, p_session, p_message_id)
  on conflict (client_id, key_sha256) do nothing
  returning g.id into v_id;
  v_opened := v_id is not null; -- a new gap
  if not v_opened then
    -- one more ask of a gap already there: counted, holding the newest words and where they came from, unless the same session or text asked
    -- it again (counted once). [A] an answered gap asked again opens again; a dismissed one stays dismissed.
    select g.id, g.status = 'answered' into v_id, v_opened from public.receptionist_gaps g
    where g.client_id = p_client_id and g.key_sha256 = v_key for update;
    update public.receptionist_gaps g set
      times_asked = g.times_asked + 1,
      last_at = now(),
      question = btrim(p_question), source = p_source, session_id = p_session, message_id = p_message_id,
      status = case when g.status = 'answered' then 'open' else g.status end,
      knowledge_id = case when g.status = 'answered' then null else g.knowledge_id end,
      closed_by = case when g.status = 'answered' then null else g.closed_by end,
      closed_at = case when g.status = 'answered' then null else g.closed_at end
    where g.id = v_id and (g.session_id, g.message_id) is distinct from (p_session, p_message_id);
    v_opened := v_opened and found; -- an answered gap asked again, now open
  end if;
  if v_opened then
    -- a gap opened (new, or answered and asked again): the client's one task for its agency's first owner, open while the client has an open
    -- gap: a fixed title with no caller's words, on no contact, no due date; a done one opens again (§8.6; EN542 decision 1, EN545). Its engine
    -- key makes it one per client; on My tasks it links to the Knowledge page. A count of a gap still open makes nothing new.
    insert into public.tasks as t (client_id, title, due_at, assignee_user_id, engine_key)
    select c.id, 'Add answers to the questions the receptionist couldn''t answer', null, m.user_id, 'receptionist_gaps'
    from public.clients c join public.agency_members m on m.agency_id = c.agency_id and m.role = 'owner'
    where c.id = p_client_id
    order by m.created_at, m.id limit 1
    on conflict (client_id, engine_key) do update set done_at = null, due_at = null where t.done_at is not null;
    update public.receptionist_gaps g set task_id = t.id
    from public.tasks t where g.id = v_id and t.client_id = p_client_id and t.engine_key = 'receptionist_gaps';
  end if;
  return v_id;
end;
$$;
revoke execute on function public.receptionist_gap_add(bigint, text, text, uuid, int, bigint) from public, anon, authenticated;
grant execute on function public.receptionist_gap_add(bigint, text, text, uuid, int, bigint) to service_role;

-- ---------------------------------------------------------------- the people's functions

-- "Add this answer": the question (as the owner words it) and its answer saved through RXc-1's save, then the gap answered with that entry.
-- Returns the entry's id.
create function public.receptionist_gap_answer(p_client_id bigint, p_id bigint, p_question text, p_answer text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_entry bigint;
begin
  perform private.require_client_access(p_client_id);
  perform 1 from public.receptionist_gaps g where g.client_id = p_client_id and g.id = p_id and g.status = 'open' for update;
  if not found then
    raise exception 'gap not found' using errcode = 'P0002';
  end if;
  -- RXc-1's save decides who may save and how (RC001, staff's saved off, the shape, the 60,000-character budget RC010)
  v_entry := public.receptionist_knowledge_save(p_client_id, null, 'faq', null, p_question, p_answer, null, null, true);
  update public.receptionist_gaps g set status = 'answered', knowledge_id = v_entry, closed_by = auth.uid(), closed_at = now()
  where g.client_id = p_client_id and g.id = p_id;
  -- the client's last open gap: its one task is done (EN545)
  update public.tasks t set done_at = now()
  where t.client_id = p_client_id and t.engine_key = 'receptionist_gaps' and t.done_at is null
    and not exists (select 1 from public.receptionist_gaps g where g.client_id = p_client_id and g.status = 'open');
  return v_entry;
end;
$$;

-- Takes an open gap off the list. Owners and admins [A].
create function public.receptionist_gap_dismiss(p_client_id bigint, p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'owners and admins only' using errcode = 'RC014';
  end if;
  update public.receptionist_gaps g set status = 'dismissed', closed_by = auth.uid(), closed_at = now()
  where g.client_id = p_client_id and g.id = p_id and g.status = 'open';
  if not found then
    raise exception 'gap not found' using errcode = 'P0002';
  end if;
  -- the client's last open gap: its one task is done (EN545)
  update public.tasks t set done_at = now()
  where t.client_id = p_client_id and t.engine_key = 'receptionist_gaps' and t.done_at is null
    and not exists (select 1 from public.receptionist_gaps g where g.client_id = p_client_id and g.status = 'open');
end;
$$;

revoke execute on function public.receptionist_gap_answer(bigint, bigint, text, text) from public, anon, service_role;
revoke execute on function public.receptionist_gap_dismiss(bigint, bigint) from public, anon, service_role;
grant execute on function public.receptionist_gap_answer(bigint, bigint, text, text) to authenticated;
grant execute on function public.receptionist_gap_dismiss(bigint, bigint) to authenticated;
