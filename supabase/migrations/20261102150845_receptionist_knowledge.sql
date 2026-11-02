-- Task RXc-1 (spec rx-receptionist-spec.md revision 2.2, §8.6, §15.1 to §15.4, §15.6, §15.7; Rulings EN514 Q2, EN518): the receptionist's
-- knowledge base. Every change only adds (§15.8).
--  * public.receptionist_knowledge: a client's pages (read from its own website, 3,000 characters each [A], at most 20 [A], read again weekly,
--    monthly or never), questions and answers (an answer at most 600 characters [A]) and notes (at most 2,000 [A]). Status active (the
--    receptionist reads it), off, or failed (a page that could not be read twice in a row: out of what the receptionist reads, its last text
--    kept). Everything a client stores fits 60,000 characters [A] (RC010; about 15,000 tokens, far under the model's 100,000-token price
--    step), counted on every row whatever its status, so a page read again, or an entry turned on, never pushes past it. Members read it;
--    only these definers write it (no write grant to any API role, the service role included). The words on every row were checked by the
--    app before it was saved (RC009: no prices, links, promises, vendor or AI words), and the loader checks them again before the model
--    reads them, since a member can call the save directly. No foreign key on created_by and updated_by, as calls.placed_by.
--  * receptionist_knowledge_save, _set, _remove (members; access guard first): owners and admins add, change, turn on or off and remove
--    anything; staff only add questions and notes, saved off until an owner or admin turns them on (§15.2 [A]); RC014 otherwise. Pages:
--    owners and admins only, every page on one website (the first page's, www. or not; RC011), never a shared host (a platform, a directory, a
--    site builder's own domain; RC011), at most 20 (RC010), never a site on the agency's opt-out list or a host under it (the audit's list:
--    the same bot; BA002; fix round 1, m2). Never for a funding, credit-repair or hipaa client (RC001), as the receptionist.
--  * receptionist_knowledge_refresh_claim and _refresh_save (the service role; the audit worker's run, which reads sites already): the pages
--    due (weekly: 7 days, monthly: a month after the last try; a try that failed is tried again a day later [A]), never a page that is off
--    or set to never, never a client in Deleted, a demo agency's, one the receptionist is not for, or a site on its agency's opt-out list; a
--    3-minute lease [A]. A good read replaces the text (and a failed page is read again); a failed one keeps the last good text and counts;
--    the second failure in a row takes the page out (failed). A read that would pass the budget fails with RC010 and keeps the old text. A
--    read not made (READER_DEFERRED: its turn came after the run's end) backs the page off an hour [A] and counts nothing (fix round 1, I2).
--    RXa-5's Health reads `failures` (receptionist_refresh_failed, §15.5).
-- Grants restated; search_path '' everywhere; no overloads.

-- ---------------------------------------------------------------- the table

create table public.receptionist_knowledge (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('page', 'faq', 'note')),
  title text check (char_length(title) between 1 and 120 and title = btrim(title) and title !~ '[[:cntrl:]]'),
  question text check (char_length(question) between 1 and 300 and question = btrim(question) and question !~ '[[:cntrl:]]'),
  -- line breaks only; a page is its kept lines, one a line
  body text not null check (char_length(body) between 1 and 3000 and body = btrim(body) and body !~ '[\x01-\x09\x0b-\x1f\x7f]'),
  -- the address read (http or https, no port, query, fragment or credentials, as the reader reads it); its site is the client's own
  source_url text check (char_length(source_url) <= 2048 and source_url ~ '^https?://[^/?#:@[:space:]]+(/[^?#[:space:]]*)?$'),
  refresh text check (refresh in ('weekly', 'monthly', 'never')),
  status text not null default 'active' check (status in ('active', 'off', 'failed')),
  fetched_at timestamptz, -- a page's last good read
  checked_at timestamptz, -- a page's last try, good or not
  failure text check (failure ~ '^[A-Z][A-Z0-9_]{0,63}$'), -- the last try's code, while it failed
  failures int not null default 0 check (failures between 0 and 100000), -- tries failed in a row
  locked_until timestamptz, -- the refresh's lease
  chars int generated always as (coalesce(char_length(title), 0) + coalesce(char_length(question), 0) + char_length(body)) stored,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, source_url),
  constraint receptionist_knowledge_shape check (
    case kind
      when 'page' then source_url is not null and refresh is not null and question is null and fetched_at is not null
      when 'faq' then question is not null and title is null and source_url is null and refresh is null and status <> 'failed' and char_length(body) <= 600
      else question is null and source_url is null and refresh is null and status <> 'failed' and char_length(body) <= 2000
    end)
);
comment on table public.receptionist_knowledge is
  'Task RXc-1: what the receptionist answers from: pages of the client''s own website, questions and answers, notes. Written by its definers only.';
create index receptionist_knowledge_client_id_status_idx on public.receptionist_knowledge (client_id, status);
create trigger set_updated_at before update on public.receptionist_knowledge for each row execute function private.set_updated_at();

alter table public.receptionist_knowledge enable row level security;
revoke all on public.receptionist_knowledge from anon, authenticated, service_role;
grant select on public.receptionist_knowledge to authenticated;
grant select on public.receptionist_knowledge to service_role; -- only definers write it
create policy receptionist_knowledge_select on public.receptionist_knowledge for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- helpers (no API role)

-- An address's site: its host in lower case, without a leading www. (as the reader's siteHost); null when it is not an http(s) address.
create function private.receptionist_knowledge_site(p_url text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select regexp_replace(lower(substring(p_url from '^https?://([^/?#:@[:space:]]+)')), '^www\.', '')
$$;

-- Whether the client's stored entries, but p_except, and p_chars more fit the 60,000-character budget [A]. Its callers hold the client's lock.
create function private.receptionist_knowledge_fits(p_client_id bigint, p_except bigint, p_chars int) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(sum(k.chars), 0) + coalesce(p_chars, 0) <= 60000
  from public.receptionist_knowledge k
  where k.client_id = p_client_id and k.id is distinct from p_except
$$;

-- Fix round 1 (EN537, m2): whether the client's agency's opt-out list (the audit's; the knowledge reader is the same bot) holds this site or a
-- site above it, as business_audit_start reads it.
create function private.receptionist_knowledge_opted_out(p_client_id bigint, p_site text) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.business_audit_optouts o join public.clients c on c.agency_id = o.agency_id
                 where c.id = p_client_id and (p_site = o.domain or p_site like ('%.' || o.domain)))
$$;

revoke execute on function private.receptionist_knowledge_site(text) from public, anon, authenticated, service_role;
revoke execute on function private.receptionist_knowledge_opted_out(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function private.receptionist_knowledge_fits(bigint, bigint, int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the people's functions

-- Adds (p_id null) or changes an entry; returns its id. A page's title and text come from the app's read of it (its address never changes
-- once added): saving one is a new read, so its failures clear. p_on: on (active) or off; staff's new entries are always off.
create function public.receptionist_knowledge_save(p_client_id bigint, p_id bigint, p_kind text, p_title text, p_question text, p_body text,
                                                   p_source_url text, p_refresh text, p_on boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_admin boolean;
  v_row public.receptionist_knowledge;
  v_site text;
  v_id bigint;
  v_status text;
begin
  perform private.require_client_access(p_client_id);
  if private.status_only_sms(p_client_id) or private.pack_hipaa(p_client_id) then
    raise exception 'the receptionist is not for this kind of business' using errcode = 'RC001';
  end if;
  if p_kind is null or p_kind not in ('page', 'faq', 'note') then
    raise exception 'not a kind of entry' using errcode = '22023';
  end if;
  v_admin := private.is_client_admin(p_client_id);
  -- §15.2 [A]: staff add questions and notes, off until an owner or admin turns them on; everything else is owners' and admins'
  if not v_admin and (p_id is not null or p_kind = 'page') then
    raise exception 'owners and admins only' using errcode = 'RC014';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('receptionist_knowledge:' || p_client_id, 0));
  if p_id is not null then
    select * into v_row from public.receptionist_knowledge k where k.client_id = p_client_id and k.id = p_id for update;
    if not found or v_row.kind <> p_kind then
      raise exception 'entry not found' using errcode = 'P0002';
    end if;
    if p_kind = 'page' and v_row.source_url is distinct from p_source_url then
      raise exception 'a page keeps its address' using errcode = '22023';
    end if;
  end if;
  if p_kind = 'page' then
    v_site := private.receptionist_knowledge_site(p_source_url);
    if private.receptionist_knowledge_opted_out(p_client_id, v_site) then
      raise exception 'This site asked not to be read.' using errcode = 'BA002';
    end if;
    if v_site is null or private.outbound_shared_domain(v_site)
       or exists (select 1 from public.receptionist_knowledge k
                  where k.client_id = p_client_id and k.kind = 'page' and k.id is distinct from p_id
                    and private.receptionist_knowledge_site(k.source_url) is distinct from v_site) then
      raise exception 'only pages on the client''s own website' using errcode = 'RC011';
    end if;
    if p_id is null and (select count(*) from public.receptionist_knowledge k where k.client_id = p_client_id and k.kind = 'page') >= 20 then
      raise exception 'at most 20 pages' using errcode = 'RC010';
    end if;
  end if;
  if not private.receptionist_knowledge_fits(p_client_id, p_id,
                                             coalesce(char_length(p_title), 0) + coalesce(char_length(p_question), 0) + coalesce(char_length(p_body), 0)) then
    raise exception 'the knowledge base is full' using errcode = 'RC010';
  end if;
  v_status := case when v_admin and coalesce(p_on, true) then 'active' else 'off' end;
  if p_id is null then
    insert into public.receptionist_knowledge (client_id, kind, title, question, body, source_url, refresh, status, fetched_at, checked_at, created_by, updated_by)
    values (p_client_id, p_kind, p_title, p_question, p_body, p_source_url, p_refresh, v_status,
            case when p_kind = 'page' then now() end, case when p_kind = 'page' then now() end, auth.uid(), auth.uid())
    returning id into v_id;
    return v_id;
  end if;
  update public.receptionist_knowledge k set
    title = p_title, question = p_question, body = p_body, refresh = p_refresh, status = v_status,
    fetched_at = case when k.kind = 'page' then now() else k.fetched_at end,
    checked_at = case when k.kind = 'page' then now() else k.checked_at end,
    failure = null, failures = 0, updated_by = auth.uid()
  where k.client_id = p_client_id and k.id = p_id;
  return p_id;
end;
$$;

-- Turns an entry on or off (p_on; null keeps it) and sets how often a page is read again (p_refresh; null keeps it). Owners and admins.
create function public.receptionist_knowledge_set(p_client_id bigint, p_id bigint, p_on boolean, p_refresh text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'owners and admins only' using errcode = 'RC014';
  end if;
  if p_refresh is not null and p_refresh not in ('weekly', 'monthly', 'never') then
    raise exception 'not a refresh choice' using errcode = '22023';
  end if;
  update public.receptionist_knowledge k set
    status = case when p_on is null then k.status when p_on then 'active' else 'off' end,
    refresh = case when k.kind = 'page' then coalesce(p_refresh, k.refresh) end,
    updated_by = auth.uid()
  where k.client_id = p_client_id and k.id = p_id;
  if not found then
    raise exception 'entry not found' using errcode = 'P0002';
  end if;
end;
$$;

-- Removes an entry for good (§15.6: knowledge is kept until removed). Owners and admins.
create function public.receptionist_knowledge_remove(p_client_id bigint, p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'owners and admins only' using errcode = 'RC014';
  end if;
  delete from public.receptionist_knowledge k where k.client_id = p_client_id and k.id = p_id;
  if not found then
    raise exception 'entry not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.receptionist_knowledge_save(bigint, bigint, text, text, text, text, text, text, boolean) from public, anon, service_role;
revoke execute on function public.receptionist_knowledge_set(bigint, bigint, boolean, text) from public, anon, service_role;
revoke execute on function public.receptionist_knowledge_remove(bigint, bigint) from public, anon, service_role;
grant execute on function public.receptionist_knowledge_save(bigint, bigint, text, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.receptionist_knowledge_set(bigint, bigint, boolean, text) to authenticated;
grant execute on function public.receptionist_knowledge_remove(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- the refresh (the service role)

-- The pages due a new read across clients, oldest try first, each leased for 3 minutes [A], with the business's name (the word checks leave
-- it alone). At most 50 a call.
-- ponytail: scans every client's pages (at most 20 each); add an index on the due time when the table passes a few hundred thousand rows.
create function public.receptionist_knowledge_refresh_claim(p_limit int)
returns table (id bigint, client_id bigint, source_url text, business text)
language sql security definer set search_path = ''
as $$
  with due as (
    select k.id
    from public.receptionist_knowledge k
    join public.clients c on c.id = k.client_id
    join public.agencies a on a.id = c.agency_id
    where k.kind = 'page' and k.refresh <> 'never' and k.status <> 'off'
      and (k.locked_until is null or k.locked_until < now())
      and c.deleted_at is null and not a.is_demo
      and not private.status_only_sms(k.client_id) and not private.pack_hipaa(k.client_id)
      and not private.receptionist_knowledge_opted_out(k.client_id, private.receptionist_knowledge_site(k.source_url))
      and coalesce(k.checked_at, k.fetched_at, k.created_at)
          + case when k.failure is not null then interval '1 day' when k.refresh = 'weekly' then interval '7 days' else interval '1 month' end <= now()
    order by coalesce(k.checked_at, k.fetched_at, k.created_at), k.id
    limit greatest(least(coalesce(p_limit, 0), 50), 0)
    for update of k skip locked
  )
  update public.receptionist_knowledge k set locked_until = now() + interval '3 minutes'
  from due, public.clients c
  where k.id = due.id and c.id = k.client_id
  returning k.id, k.client_id, k.source_url, c.name
$$;

-- One claimed page's read: its new title and text (p_code null), or why it failed (p_code). READER_DEFERRED (the read was not made) backs
-- the page off an hour [A] and changes nothing else. Returns the page's status afterwards, or null when it is no longer there or no longer
-- claimed (removed while it was read).
create function public.receptionist_knowledge_refresh_save(p_client_id bigint, p_id bigint, p_title text, p_body text, p_code text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := p_code;
  v_status text;
begin
  if p_client_id is null or p_id is null or (p_code is null) = (p_body is null) then
    raise exception 'a page''s new text, or the code of its failed read' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('receptionist_knowledge:' || p_client_id, 0));
  perform 1 from public.receptionist_knowledge k
  where k.client_id = p_client_id and k.id = p_id and k.kind = 'page' and k.locked_until is not null
  for update;
  if not found then
    return null;
  end if;
  if v_code = 'READER_DEFERRED' then -- fix round 1 (EN537, I2): no failure, no 3-minute loop; the site is asked again in an hour
    update public.receptionist_knowledge k set locked_until = now() + interval '1 hour'
    where k.client_id = p_client_id and k.id = p_id
    returning k.status into v_status;
    return v_status;
  end if;
  if v_code is null and not private.receptionist_knowledge_fits(p_client_id, p_id, coalesce(char_length(p_title), 0) + char_length(p_body)) then
    v_code := 'RC010'; -- the new text would pass the budget: the old one stays
  end if;
  if v_code is null then
    update public.receptionist_knowledge k set
      title = p_title, body = p_body, fetched_at = now(), checked_at = now(), failure = null, failures = 0,
      status = case when k.status = 'failed' then 'active' else k.status end, locked_until = null
    where k.client_id = p_client_id and k.id = p_id
    returning k.status into v_status;
  else
    update public.receptionist_knowledge k set
      checked_at = now(), failure = v_code, failures = k.failures + 1,
      status = case when k.status = 'active' and k.failures + 1 >= 2 then 'failed' else k.status end, locked_until = null
    where k.client_id = p_client_id and k.id = p_id
    returning k.status into v_status;
  end if;
  return v_status;
end;
$$;

revoke execute on function public.receptionist_knowledge_refresh_claim(int) from public, anon, authenticated;
revoke execute on function public.receptionist_knowledge_refresh_save(bigint, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.receptionist_knowledge_refresh_claim(int) to service_role;
grant execute on function public.receptionist_knowledge_refresh_save(bigint, bigint, text, text, text) to service_role;
