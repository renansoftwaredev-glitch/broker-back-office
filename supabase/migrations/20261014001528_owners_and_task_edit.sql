-- Task 86 (ruling EN157): owners you can see and change, and tasks you can edit.
--
-- 1. owner_guard: a signed-in member may make only someone who reaches the client (an owner or admin of its agency, or staff assigned
--    to it; private.client_ids_of) the owner of a contact or deal, or the assignee of a task they change. The app checks the same before
--    it writes (checkTeam); this stops a write sent straight to the API. Only writes from a member's session are checked (the session's
--    role is authenticated, which a security definer function still reads from the role setting): the engine and the server's own code
--    check reach themselves (EN001, EF6), and a record may keep an owner who has since left the client. A new task is not checked: a
--    task made for a deal's owner (offers, checklists) may go to an owner who has left; createTask checks the person a member picks.
-- 2. owner_timeline, task_timeline: a timeline line when an owner changes ("Owner changed to <email>", "Owner removed"; on a deal
--    "Deal owner ...") or an open task's title, due date or assignee changes, whoever changed it (a member, a workflow or a rule).
--    No workflow trigger is added: the engine's catalog has no owner-changed event.
-- 3. search_contacts: the contacts list's owner filter (one person, or no owner) and its Owner column. The return type changes, so the
--    function is dropped and created again from its newest body (20261008062854_search_contacts.sql), grants restated; no overload.

create function private.owner_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if v_user is null
     or (tg_op = 'UPDATE' and v_user is not distinct from (to_jsonb(old) ->> tg_argv[0])::uuid)
     or coalesce(current_setting('role', true), '') not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.client_id not in (select private.client_ids_of(v_user)) then
    raise exception 'That person does not work on this client.' using errcode = 'CR038';
  end if;
  return new;
end;
$$;
revoke execute on function private.owner_guard() from public, anon, authenticated, service_role;

create trigger owner_guard before insert or update of owner_user_id on public.contacts
  for each row execute function private.owner_guard('owner_user_id');
create trigger owner_guard before insert or update of owner_user_id on public.opportunities
  for each row execute function private.owner_guard('owner_user_id');
create trigger owner_guard before update of assignee_user_id on public.tasks
  for each row execute function private.owner_guard('assignee_user_id');

-- The member's email, as the team lists show them; "a team member" when the account has none or is gone.
create function private.member_words(p_user uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((select u.email from auth.users u where u.id = p_user), 'a team member');
$$;
revoke execute on function private.member_words(uuid) from public, anon, authenticated, service_role;

create function private.owner_timeline() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal boolean := tg_table_name = 'opportunities';
  v_what text := case when v_deal then 'Deal owner' else 'Owner' end;
begin
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (new.client_id,
          case when v_deal then (to_jsonb(new) ->> 'contact_id')::bigint else new.id end,
          case when v_deal then new.id end,
          'system',
          jsonb_build_object('text', case when new.owner_user_id is null then v_what || ' removed'
                                          else v_what || ' changed to ' || private.member_words(new.owner_user_id) end),
          auth.uid());
  return null;
end;
$$;
revoke execute on function private.owner_timeline() from public, anon, authenticated, service_role;

create trigger owner_timeline after update of owner_user_id on public.contacts
  for each row when (old.owner_user_id is distinct from new.owner_user_id) execute function private.owner_timeline();
create trigger owner_timeline after update of owner_user_id on public.opportunities
  for each row when (old.owner_user_id is distinct from new.owner_user_id) execute function private.owner_timeline();

-- A task on neither a contact nor a deal has no timeline to write to.
create function private.task_timeline() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_changes text[] := array_remove(array[
    case when new.title is distinct from old.title then 'title' end,
    case when new.due_at is distinct from old.due_at then case when new.due_at is null then 'due date removed' else 'due date changed' end end,
    case when new.assignee_user_id is distinct from old.assignee_user_id then
      case when new.assignee_user_id is null then 'nobody assigned' else 'assigned to ' || private.member_words(new.assignee_user_id) end end
  ], null);
begin
  if new.contact_id is null and new.opportunity_id is null then
    return null;
  end if;
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (new.client_id, new.contact_id, new.opportunity_id, 'system',
          jsonb_build_object('text', 'Task edited: ' || new.title || ' (' || array_to_string(v_changes, ', ') || ')'), auth.uid());
  return null;
end;
$$;
revoke execute on function private.task_timeline() from public, anon, authenticated, service_role;

create trigger task_timeline after update of title, due_at, assignee_user_id on public.tasks
  for each row
  when (old.done_at is null and (old.title, old.due_at, old.assignee_user_id) is distinct from (new.title, new.due_at, new.assignee_user_id))
  execute function private.task_timeline();

-- search_contacts, as in 20261008062854_search_contacts.sql, with the owner filter (p_owner: that person's contacts; p_no_owner: those
-- with no owner; neither: everyone's) and owner_user_id in each row.
drop function public.search_contacts(bigint, text, text, int);
create function public.search_contacts(p_client_id bigint, p_q text, p_tag text, p_page int, p_owner uuid default null, p_no_owner boolean default false)
returns table (id bigint, first_name text, last_name text, email text, phone text, source text, tags text[], owner_user_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select t.q,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.e, q.digits,
           split_part(q.e, ' ', 1) as first_term,
           nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term
    from q
  )
  select c.id, c.first_name, c.last_name, c.email, c.phone, c.source, c.tags, c.owner_user_id
  from public.contacts c
  cross join terms t
  where c.client_id = p_client_id
    and (coalesce(p_tag, '') = '' or c.tags @> array[p_tag])
    and (p_owner is null or c.owner_user_id = p_owner)
    and (not coalesce(p_no_owner, false) or c.owner_user_id is null)
    and (
      t.q = ''
      or c.first_name ilike '%' || t.e || '%'
      or c.last_name ilike '%' || t.e || '%'
      or c.email ilike '%' || t.e || '%'
      or c.phone ilike '%' || t.e || '%'
      or (length(t.digits) >= 3 and t.digits <> t.q and c.phone like '%' || t.digits || '%')
      or (t.rest_term is not null and c.first_name ilike '%' || t.first_term || '%' and c.last_name ilike '%' || t.rest_term || '%')
    )
  order by c.id
  offset p_page * 50
  limit 51;
$$;

revoke execute on function public.search_contacts(bigint, text, text, int, uuid, boolean) from public, anon;
grant execute on function public.search_contacts(bigint, text, text, int, uuid, boolean) to authenticated;
