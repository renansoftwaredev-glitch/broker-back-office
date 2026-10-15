-- Automation engine Task 87 (Ruling EN175), part 2: bulk send. One template to many contacts, each its own request with its own fields
-- filled from that contact, sent through the send's own sending hours and the send gate like every other send. No new queue engine:
-- the selection is resolved once (the bulk add's private.enrollment_job_contacts, Task 77), each contact is an item, and the engine tick
-- claims due items with the CTE claim (EN190) and makes each request in one transaction. No signing function is re-created:
-- private.signing_start (the engine step's path: the server's own first link, an engine key) and private.send_gate are called as they are.
--  * public.signing_bulk_sends: one row per send (the template, its title at send, the selection in words, how many, optional sending hours,
--    paused or not, who started it). public.signing_bulk_items: one per contact: queued (with not_before: the time it may go), made (its
--    request), skipped (NO_EMAIL, DUPLICATE: an open request of the same template for the same contact) or failed (with its reason).
--    Members who reach the client read both; only the definers below write them.
--  * signing_bulk_create (owners and admins, MFA): the template must have the contact as a signer (SG019); more than 500 contacts [A] is
--    SG017, none SG018. signing_bulk_preview (members): the counts and the names of those who would be skipped. signing_bulk_pause
--    (owners and admins): Pause and Resume.
--  * signing_bulk_claim (service role, the tick): items given up after 3 claims [A] whose leases ran out (INTERRUPTED), then at most
--    p_limit due items of sends not paused, of clients not in Deleted, oldest first, each with a 2-minute lease [A].
--  * signing_bulk_send (service role): for the item it holds the lease of: a demo client sends nothing (DEMO); the contact (gone: failed,
--    no email or an open request of the template: skipped, checked again); the template (archived or its file gone: TEMPLATE_GONE); the
--    send's hours in the contact's zone (else the business's): shut, it waits for them (SEND_WINDOW); the contact's email through the
--    send gate: a block fails it with the gate's reason and makes no request, a hold (a closed day) makes it wait when the contact signs
--    first; then the request from the template (sent by the member who started the send, audited with the bulk's id). The request email
--    then goes through signing_message_begin and the gate again, as every signing email. A refusal of the request fails the item with
--    words. A wait is not a try (attempts back to 0).

create table public.signing_bulk_sends (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  template_id bigint not null,
  title text not null check (char_length(title) between 1 and 200),
  -- the list's name, or the conditions in words: never contact data
  selection_label text not null check (char_length(selection_label) between 1 and 100 and selection_label !~ '[[:cntrl:]]'),
  total int not null check (total between 1 and 500), -- [A]
  -- {"weekdays": [0..6], "start": "HH:MM", "end": "HH:MM"} (a workflow's sending hours, Task 81), in the contact's zone; null: any time
  send_window jsonb check (send_window is null or jsonb_typeof(send_window) = 'object'),
  paused_at timestamptz,
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, template_id) references public.signing_templates (client_id, id)
);
create index signing_bulk_sends_template_idx on public.signing_bulk_sends (client_id, template_id);
create index signing_bulk_sends_created_by_idx on public.signing_bulk_sends (created_by);
create trigger set_updated_at before update on public.signing_bulk_sends for each row execute function private.set_updated_at();

create table public.signing_bulk_items (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  bulk_id bigint not null,
  contact_id bigint,
  status text not null default 'queued' check (status in ('queued', 'made', 'skipped', 'failed')),
  reason text check (reason ~ '^[A-Z0-9_]{1,64}$'),
  request_id bigint,
  not_before timestamptz not null default now(),
  locked_until timestamptz,
  attempts int not null default 0 check (attempts between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, bulk_id) references public.signing_bulk_sends (client_id, id) on delete cascade,
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, request_id) references public.signing_requests (client_id, id) on delete set null (request_id)
);
create index signing_bulk_items_bulk_idx on public.signing_bulk_items (client_id, bulk_id);
create index signing_bulk_items_contact_idx on public.signing_bulk_items (client_id, contact_id);
create index signing_bulk_items_request_idx on public.signing_bulk_items (client_id, request_id);
create index signing_bulk_items_due_idx on public.signing_bulk_items (not_before, id) where status = 'queued';
create trigger set_updated_at before update on public.signing_bulk_items for each row execute function private.set_updated_at();

alter table public.signing_bulk_sends enable row level security;
alter table public.signing_bulk_items enable row level security;
revoke all on public.signing_bulk_sends, public.signing_bulk_items from anon, authenticated, service_role;
grant select on public.signing_bulk_sends, public.signing_bulk_items to authenticated;
grant select, insert, update, delete on public.signing_bulk_sends, public.signing_bulk_items to service_role;
create policy signing_bulk_sends_select on public.signing_bulk_sends for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy signing_bulk_items_select on public.signing_bulk_items for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- helpers

-- A live template of the client (private.signing_template: 22023 gone, SG002 its file) with the contact as one of its signers (SG019).
create function private.signing_bulk_template(p_client_id bigint, p_template_id bigint) returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  t jsonb := private.signing_template(p_client_id, p_template_id);
begin
  if not (t -> 'roles') @> '[{"signer": "contact"}]' then
    raise exception 'The contact is not one of this template''s signers.' using errcode = 'SG019';
  end if;
  return t;
end;
$$;
revoke execute on function private.signing_bulk_template(bigint, bigint) from public, anon, authenticated, service_role;

-- Whether the contact already has an open request of the template.
create function private.signing_bulk_open(p_client_id bigint, p_contact_id bigint, p_template_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.signing_requests q
                 where q.client_id = p_client_id and q.contact_id = p_contact_id and q.template_id = p_template_id
                   and q.status in ('sent', 'viewed', 'partly_signed'));
$$;
revoke execute on function private.signing_bulk_open(bigint, bigint, bigint) from public, anon, authenticated, service_role;

-- The item's outcome (made, skipped or failed), its lease ended.
create function private.signing_bulk_done(p_item_id bigint, p_status text, p_reason text) returns jsonb
language sql set search_path = ''
as $$
  update public.signing_bulk_items x set status = p_status, reason = p_reason, locked_until = null where x.id = p_item_id;
  select jsonb_build_object('outcome', p_status, 'reason', p_reason);
$$;
revoke execute on function private.signing_bulk_done(bigint, text, text) from public, anon, authenticated, service_role;

-- The item waits until p_until (the sending hours or the gate's hold), its lease ended; a wait is not a try.
create function private.signing_bulk_wait(p_item_id bigint, p_until timestamptz, p_reason text) returns jsonb
language sql set search_path = ''
as $$
  update public.signing_bulk_items x set not_before = p_until, reason = p_reason, locked_until = null, attempts = 0 where x.id = p_item_id;
  select jsonb_build_object('outcome', 'waiting', 'reason', p_reason, 'until', p_until);
$$;
revoke execute on function private.signing_bulk_wait(bigint, timestamptz, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- members

-- How many contacts the selection holds, how many have no email, how many already have this template open, and those skipped by name.
-- It informs only: signing_bulk_create takes its own snapshot and the send gate decides each email.
create function public.signing_bulk_preview(p_client_id bigint, p_template_id bigint, p_selection jsonb)
returns table (total int, no_email int, duplicates int, skipped jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.signing_bulk_template(p_client_id, p_template_id);
  return query
  with s as (
    select k.id, nullif(btrim(k.email), '') is null as no_email, private.signing_bulk_open(p_client_id, k.id, p_template_id) as dup,
           coalesce(nullif(concat_ws(' ', nullif(btrim(k.first_name), ''), nullif(btrim(k.last_name), '')), ''), 'No name') as name
    from private.enrollment_job_contacts(p_client_id, p_selection) x (id)
    join public.contacts k on k.id = x.id and k.client_id = p_client_id)
  select count(*)::int, (count(*) filter (where s.no_email))::int, (count(*) filter (where s.dup and not s.no_email))::int,
         coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'reason', case when s.no_email then 'NO_EMAIL' else 'DUPLICATE' end) order by s.id)
                  filter (where s.no_email or s.dup), '[]'::jsonb)
  from s;
end;
$$;
revoke execute on function public.signing_bulk_preview(bigint, bigint, jsonb) from public, anon;
grant execute on function public.signing_bulk_preview(bigint, bigint, jsonb) to authenticated;

-- Starts a bulk send (owners and admins, MFA): the snapshot of the selection, one item each. Returns its id.
create function public.signing_bulk_create(p_client_id bigint, p_template_id bigint, p_selection jsonb, p_selection_label text, p_send_window jsonb)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb;
  v_ids bigint[];
  v_bulk bigint;
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  t := private.signing_bulk_template(p_client_id, p_template_id);
  if p_send_window is not null then
    if jsonb_typeof(p_send_window) <> 'object' or exists (select 1 from jsonb_object_keys(p_send_window) x where x not in ('weekdays', 'start', 'end'))
       or jsonb_typeof(p_send_window -> 'weekdays') is distinct from 'array'
       or (p_send_window ->> 'start') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or (p_send_window ->> 'end') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or exists (select 1 from jsonb_array_elements(p_send_window -> 'weekdays') d where d::text !~ '^[0-6]$') then
      raise exception 'sending hours need days 0 to 6 and times as HH:MM' using errcode = '22023';
    end if;
    -- 22023 for no day, or an end not after the start
    perform private.window_open_at(array(select jsonb_array_elements_text(p_send_window -> 'weekdays')::int), (p_send_window ->> 'start')::time,
                                   (p_send_window ->> 'end')::time, 'UTC', now());
  end if;
  if p_selection_label is null or char_length(btrim(p_selection_label)) not between 1 and 100 or p_selection_label ~ '[[:cntrl:]]' then
    raise exception 'describe the selection in 100 characters or fewer' using errcode = '22023';
  end if;
  v_ids := array(select x.id from private.enrollment_job_contacts(p_client_id, p_selection) x (id));
  if cardinality(v_ids) > 500 then -- [A]
    raise exception 'At most 500 contacts in one send.' using errcode = 'SG017';
  end if;
  if cardinality(v_ids) = 0 then
    raise exception 'No contact matches.' using errcode = 'SG018';
  end if;
  insert into public.signing_bulk_sends (client_id, template_id, title, selection_label, total, send_window, created_by)
  values (p_client_id, p_template_id, t ->> 'title', btrim(p_selection_label), cardinality(v_ids), p_send_window, (select auth.uid()))
  returning id into v_bulk;
  insert into public.signing_bulk_items (client_id, bulk_id, contact_id, status, reason)
  select p_client_id, v_bulk, k.id, case when x.reason is null then 'queued' else 'skipped' end, x.reason
  from unnest(v_ids) with ordinality u (id, n)
  join public.contacts k on k.id = u.id and k.client_id = p_client_id
  cross join lateral (select case when nullif(btrim(k.email), '') is null then 'NO_EMAIL'
                                  when private.signing_bulk_open(p_client_id, k.id, p_template_id) then 'DUPLICATE' end as reason) x
  order by u.n;
  perform private.audit(c.agency_id, p_client_id, 'signing.bulk_started', 'signing_template', p_template_id::text, null,
                        jsonb_build_object('bulk_id', v_bulk, 'contacts', cardinality(v_ids)), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_bulk;
end;
$$;
revoke execute on function public.signing_bulk_create(bigint, bigint, jsonb, text, jsonb) from public, anon;
grant execute on function public.signing_bulk_create(bigint, bigint, jsonb, text, jsonb) to authenticated;

-- Pause (p_paused true) or resume a bulk send (owners and admins, MFA). Items already made are not touched.
create function public.signing_bulk_pause(p_client_id bigint, p_bulk_id bigint, p_paused boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  update public.signing_bulk_sends x set paused_at = case when p_paused then coalesce(x.paused_at, now()) end
  where x.id = p_bulk_id and x.client_id = p_client_id;
  if not found then
    raise exception 'bulk send not found' using errcode = '42501';
  end if;
  perform private.audit(c.agency_id, p_client_id, case when p_paused then 'signing.bulk_paused' else 'signing.bulk_resumed' end, 'signing_bulk_send',
                        p_bulk_id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.signing_bulk_pause(bigint, bigint, boolean) from public, anon;
grant execute on function public.signing_bulk_pause(bigint, bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- the engine tick (service role)

-- Gives up items claimed 3 times [A] whose leases ran out, then claims at most p_limit due items across clients (EN190: the CTE claim,
-- materialized, so the row-picking runs once and the batch cannot overrun), each with a 2-minute lease [A].
create function public.signing_bulk_claim(p_limit int) returns table (client_id bigint, item_id bigint, locked_until timestamptz)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  update public.signing_bulk_items x set status = 'failed', reason = 'INTERRUPTED', locked_until = null
  where x.status = 'queued' and x.attempts >= 3 and x.locked_until < now();
  return query
  with claimed as materialized (
    select i.id from public.signing_bulk_items i
    join public.signing_bulk_sends b on b.id = i.bulk_id
    join public.clients c on c.id = i.client_id
    where i.status = 'queued' and i.not_before <= now() and (i.locked_until is null or i.locked_until < now())
      and b.paused_at is null and c.deleted_at is null
    order by i.not_before, i.id
    limit greatest(coalesce(p_limit, 0), 0)
    for update of i skip locked)
  update public.signing_bulk_items x set locked_until = now() + interval '2 minutes', attempts = x.attempts + 1
  from claimed where x.id = claimed.id
  returning x.client_id, x.id, x.locked_until;
end;
$$;
revoke execute on function public.signing_bulk_claim(int) from public, anon, authenticated;
grant execute on function public.signing_bulk_claim(int) to service_role;

-- One item, for the caller holding its lease (p_lock): see the header. p_token_hash is the server's first link (32 bytes). Returns
-- {"outcome": "made", "request_id", "signer_id", "expires_at"} (the tick then emails signer 1), or waiting / skipped / failed with a
-- reason, or stale / paused (nothing done).
create function public.signing_bulk_send(p_client_id bigint, p_item_id bigint, p_lock timestamptz, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  i public.signing_bulk_items;
  b public.signing_bulk_sends;
  k public.contacts;
  t jsonb;
  v_opens timestamptz;
  v_gate jsonb;
  v_expires timestamptz;
  v_request bigint;
  v_code text;
  v_message text;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  select * into i from public.signing_bulk_items x where x.id = p_item_id and x.client_id = p_client_id for update;
  if i.id is null or i.status <> 'queued' or i.locked_until is distinct from p_lock then
    return '{"outcome": "stale"}';
  end if;
  select * into b from public.signing_bulk_sends x where x.id = i.bulk_id;
  if b.paused_at is not null then
    update public.signing_bulk_items x set locked_until = null, attempts = greatest(x.attempts - 1, 0) where x.id = i.id;
    return '{"outcome": "paused"}';
  end if;
  if exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id and a.is_demo) then
    return private.signing_bulk_done(i.id, 'failed', 'DEMO');
  end if;
  select * into k from public.contacts x where x.id = i.contact_id and x.client_id = p_client_id;
  if k.id is null then
    return private.signing_bulk_done(i.id, 'failed', 'NO_CONTACT');
  end if;
  if nullif(btrim(k.email), '') is null then
    return private.signing_bulk_done(i.id, 'skipped', 'NO_EMAIL');
  end if;
  if private.signing_bulk_open(p_client_id, k.id, b.template_id) then
    return private.signing_bulk_done(i.id, 'skipped', 'DUPLICATE');
  end if;
  begin
    t := private.signing_bulk_template(p_client_id, b.template_id);
  exception when others then
    return private.signing_bulk_done(i.id, 'failed', 'TEMPLATE_GONE');
  end;
  if b.send_window is not null then
    v_opens := private.window_open_at(array(select jsonb_array_elements_text(b.send_window -> 'weekdays')::int), (b.send_window ->> 'start')::time,
                                      (b.send_window ->> 'end')::time,
                                      coalesce(k.timezone, (select c.timezone from public.clients c where c.id = p_client_id)), now());
    if v_opens is not null then
      return private.signing_bulk_wait(i.id, v_opens, 'SEND_WINDOW');
    end if;
  end if;
  v_gate := private.send_gate(p_client_id, k.id, 'email', 'transactional', null, 'signing_request', 'document', false, now());
  if v_gate ->> 'decision' = 'block' then
    return private.signing_bulk_done(i.id, 'failed', coalesce(v_gate ->> 'reason', 'BLOCKED'));
  end if;
  if v_gate ->> 'decision' = 'hold' and (t -> 'roles') @> '[{"position": 1, "signer": "contact"}]' then
    return private.signing_bulk_wait(i.id, coalesce((v_gate ->> 'until')::timestamptz, now() + interval '1 hour'), coalesce(v_gate ->> 'reason', 'HELD'));
  end if;
  -- a minute over the template's days, as a member's send
  v_expires := now() + make_interval(days => (t ->> 'expires_in_days')::int) + interval '1 minute';
  begin
    v_request := private.signing_start(p_client_id, k.id, null, t ->> 'title', 'upload', (t ->> 'document_id')::bigint,
                                       decode(substr(t ->> 'original_sha256', 3), 'hex'), (t ->> 'page_count')::int, v_expires,
                                       (t ->> 'remind_every_days')::int, t -> 'roles', b.created_by, b.template_id, t -> 'fields', p_token_hash,
                                       jsonb_build_object('template_id', b.template_id, 'bulk_id', b.id), 'bulk:' || i.id);
  exception when others then
    get stacked diagnostics v_code = returned_sqlstate, v_message = message_text;
    if v_code like '40%' then
      raise; -- a serialization failure or deadlock: the lease runs out and the item is claimed again
    end if;
    return private.signing_bulk_done(i.id, 'failed',
      case when v_code = 'SG012' then 'SIGNER_NOT_MEMBER'
           when v_code in ('SG002', 'SG010') then 'TEMPLATE_GONE'
           when v_code = '22023' and v_message ~ 'prefilled' then 'MISSING_VALUE'
           when v_code = '22023' and v_message ~ 'once' then 'SIGNER_TWICE'
           when v_code in ('SG001', 'SG011', '22023') then 'SIGNER_INVALID'
           else 'SEND_FAILED' end);
  end;
  update public.signing_bulk_items x set status = 'made', request_id = v_request, reason = null, locked_until = null where x.id = i.id;
  return jsonb_build_object('outcome', 'made', 'request_id', v_request, 'expires_at', v_expires,
                            'signer_id', (select s.id from public.signing_signers s where s.request_id = v_request and s.position = 1));
end;
$$;
revoke execute on function public.signing_bulk_send(bigint, bigint, timestamptz, bytea) from public, anon, authenticated;
grant execute on function public.signing_bulk_send(bigint, bigint, timestamptz, bytea) to service_role;
