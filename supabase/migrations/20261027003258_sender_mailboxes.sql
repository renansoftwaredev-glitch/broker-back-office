-- Task R6c-2 (lead engine spec rev 8 "Sending setup", "Data", the tenancy decision; Rulings EN426, EN428 C9, C32; carry C218): the outreach
-- domains and mailboxes of Trifecta's own account.
--  * sender_domains: an outreach domain in the separate outreach workspace, its last live check of MX, SPF, DKIM and DMARC (records, written
--    by the service role after the server looked them up, never by a member), its status from that check, and when it first passed (the
--    ramp counts from it, R6c-4). The account's main email domain (its main Google connection's) is never one (OB027).
--  * sender_mailboxes: a real person's mailbox on one of those domains. Added for a person on the team, only on a domain that passes
--    (OB026), then connected through the outreach workspace's own app: the token is a Vault secret named mbx_<client>_<id> (no column holds
--    it), stored and read by the service role only, for one call; the signed-in address must be on the mailbox's domain, and a connected
--    mailbox reconnects as its own address only. readable: the app read it (a send needs it; R6d-1's poll keeps it). paused_reason and
--    cap_today (EN428 C9, C32): R6c-3's gate reads them, R6c-4's health job writes them; cap_today is 0 until it does.
--  * Owners and admins add and remove domains and mailboxes (a domain with mailboxes, and a connected mailbox, stay: sends point at them).
--  * Carry C218: messages.mailbox_id gets its key to sender_mailboxes and a full (client_id, mailbox_id) index (inbound rows carry mailboxes
--    too). outbound_leads.mailbox_id: the mailbox a lead's emails go out from (R6c-3 sets it; it goes null when the mailbox goes).
-- Called, not re-created (newest bodies at dispatch): private.require_client_admin, require_client_access (20261009064258_client_assignments.sql),
-- private.client_ids_of (20261012170749_client_trash.sql), private.require_own_account and free_mail_domains (20261025192817_outbound_core.sql),
-- private.set_updated_at.

-- ---------------------------------------------------------------- tables

create table public.sender_domains (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  domain text not null check (char_length(domain) <= 253 and domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  -- the last live check (src/lib/outreach/dns-check.ts): the four records, nothing else
  records jsonb check (records is null or (jsonb_typeof(records) = 'object' and records - array['mx', 'spf', 'dkim', 'dmarc'] = '{}'::jsonb
                       and jsonb_typeof(records -> 'mx') = 'boolean' and jsonb_typeof(records -> 'spf') = 'boolean' and jsonb_typeof(records -> 'dkim') = 'boolean'
                       and records ? 'dmarc' and (jsonb_typeof(records -> 'dmarc') = 'null' or records ->> 'dmarc' in ('none', 'quarantine', 'reject')))),
  status text generated always as (case when records is null then 'waiting'
                                        when (records ->> 'mx')::boolean and (records ->> 'spf')::boolean and (records ->> 'dkim')::boolean
                                             and records ->> 'dmarc' is not null then 'passing'
                                        else 'failing' end) stored,
  checked_at timestamptz,
  passed_at timestamptz,
  added_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sender_domains_client_id_id_key unique (client_id, id),
  constraint sender_domains_domain_key unique (client_id, domain)
);
create index sender_domains_added_by_idx on public.sender_domains (added_by);

create table public.sender_mailboxes (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  domain_id bigint not null,
  person_id uuid references auth.users (id) on delete set null, -- the real person who writes from it
  first_name text not null check (char_length(first_name) between 1 and 40 and first_name = btrim(first_name) and first_name !~ '[[:cntrl:]]'),
  last_name text not null check (char_length(last_name) between 1 and 40 and last_name = btrim(last_name) and last_name !~ '[[:cntrl:]]'),
  address text check (char_length(address) <= 254 and address = lower(btrim(address)) and address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status text not null default 'connecting' check (status in ('connecting', 'connected')),
  readable boolean not null default false,
  paused_reason text check (char_length(paused_reason) between 1 and 200),
  cap_today smallint not null default 0 check (cap_today between 0 and 25),
  history_id text check (history_id ~ '^[0-9]{1,20}$'), -- Gmail's history cursor (R6d-1's poll reads from it)
  last_send_at timestamptz,
  last_poll_at timestamptz,
  connected_by uuid references auth.users (id) on delete set null,
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sender_mailboxes_client_id_id_key unique (client_id, id),
  constraint sender_mailboxes_address_key unique (client_id, address),
  constraint sender_mailboxes_connected_check check (status = 'connecting' or address is not null),
  constraint sender_mailboxes_readable_check check (not readable or status = 'connected'),
  -- a domain with mailboxes stays (sender_domain_remove says so, OB028)
  foreign key (client_id, domain_id) references public.sender_domains (client_id, id)
);
create index sender_mailboxes_domain_idx on public.sender_mailboxes (client_id, domain_id);
create index sender_mailboxes_person_id_idx on public.sender_mailboxes (person_id);
create index sender_mailboxes_connected_by_idx on public.sender_mailboxes (connected_by);

create trigger set_updated_at before update on public.sender_domains for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.sender_mailboxes for each row execute function private.set_updated_at();

-- A mailbox's token goes with it. Security definer, owned by postgres: Vault is closed to the roles that delete rows.
create function private.sender_mailbox_secret_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from vault.secrets s where s.name = 'mbx_' || old.client_id || '_' || old.id;
  return null;
end;
$$;
revoke execute on function private.sender_mailbox_secret_delete() from public, anon, authenticated, service_role;
create trigger sender_mailbox_secret_delete after delete on public.sender_mailboxes for each row execute function private.sender_mailbox_secret_delete();

alter table public.sender_domains enable row level security;
alter table public.sender_mailboxes enable row level security;
create policy sender_domains_select on public.sender_domains for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy sender_mailboxes_select on public.sender_mailboxes for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
revoke all on public.sender_domains, public.sender_mailboxes from public, anon, authenticated, service_role;
grant select on public.sender_domains, public.sender_mailboxes to authenticated;
grant select, insert, update, delete on public.sender_domains, public.sender_mailboxes to service_role;

-- ---------------------------------------------------------------- carry C218 and the lead's mailbox

create index messages_mailbox_idx on public.messages (client_id, mailbox_id);
alter table public.messages add constraint messages_mailbox_id_fkey foreign key (client_id, mailbox_id) references public.sender_mailboxes (client_id, id);

alter table public.outbound_leads add column mailbox_id bigint;
alter table public.outbound_leads add constraint outbound_leads_mailbox_id_fkey foreign key (client_id, mailbox_id)
  references public.sender_mailboxes (client_id, id) on delete set null (mailbox_id);
create index outbound_leads_mailbox_idx on public.outbound_leads (client_id, mailbox_id);

-- ---------------------------------------------------------------- the people's functions (owners and admins of Trifecta's own account)

-- An outreach domain, in one form (lower case, no www., no trailing dot). Never a free-mail domain, never the account's main email domain.
create function public.sender_domain_add(p_client_id bigint, p_domain text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_domain text := regexp_replace(rtrim(lower(btrim(p_domain)), '.'), '^www\.', '');
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if v_domain is null or char_length(v_domain) > 253 or v_domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$' then
    raise exception 'Enter a domain, like example.com.' using errcode = '22023';
  end if;
  if v_domain = any (private.free_mail_domains()) then
    raise exception 'A free email domain cannot send prospecting email.' using errcode = '22023';
  end if;
  if exists (select 1 from public.connections c where c.client_id = p_client_id and lower(c.account_ref) like '%@' || v_domain) then
    raise exception 'Prospecting email never goes out from the account''s main email domain.' using errcode = 'OB027';
  end if;
  insert into public.sender_domains (client_id, domain, added_by) values (p_client_id, v_domain, (select auth.uid())) returning id into v_id;
  return v_id;
end;
$$;

-- A domain with no mailboxes (one with mailboxes stays: OB028).
create function public.sender_domain_remove(p_client_id bigint, p_domain_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if exists (select 1 from public.sender_mailboxes m where m.client_id = p_client_id and m.domain_id = p_domain_id) then
    raise exception 'This domain has mailboxes, so it stays.' using errcode = 'OB028';
  end if;
  delete from public.sender_domains d where d.client_id = p_client_id and d.id = p_domain_id;
  if not found then
    raise exception 'domain not found' using errcode = '42501';
  end if;
end;
$$;

-- A mailbox for a person who reaches the account, on a domain whose records pass (OB026). It waits to connect; the name is what the email is
-- sent as (the server checked it for the words prospecting email never uses before calling this).
create function public.sender_mailbox_add(p_client_id bigint, p_domain_id bigint, p_person_id uuid, p_first_name text, p_last_name text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_first text := btrim(p_first_name);
  v_last text := btrim(p_last_name);
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  select d.status into v_status from public.sender_domains d where d.client_id = p_client_id and d.id = p_domain_id;
  if v_status is null then
    raise exception 'domain not found' using errcode = '42501';
  end if;
  if v_status <> 'passing' then
    raise exception 'Connect mailboxes once the domain''s records pass.' using errcode = 'OB026';
  end if;
  if p_person_id is null or not exists (select 1 from private.client_ids_of(p_person_id) x where x = p_client_id) then
    raise exception 'Choose a person on this account''s team.' using errcode = '22023';
  end if;
  if coalesce(v_first, '') !~ '^[^[:cntrl:]]{1,40}$' or coalesce(v_last, '') !~ '^[^[:cntrl:]]{1,40}$' then
    raise exception 'Enter a first and a last name of one line each.' using errcode = '22023';
  end if;
  insert into public.sender_mailboxes (client_id, domain_id, person_id, first_name, last_name)
  values (p_client_id, p_domain_id, p_person_id, v_first, v_last) returning id into v_id;
  return v_id;
end;
$$;

-- A mailbox that never connected; true when it was removed (a connected one stays).
create function public.sender_mailbox_remove(p_client_id bigint, p_mailbox_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  delete from public.sender_mailboxes m where m.client_id = p_client_id and m.id = p_mailbox_id and m.status = 'connecting';
  return found;
end;
$$;

revoke execute on function public.sender_domain_add(bigint, text), public.sender_domain_remove(bigint, bigint),
  public.sender_mailbox_add(bigint, bigint, uuid, text, text), public.sender_mailbox_remove(bigint, bigint) from public, anon, service_role;
grant execute on function public.sender_domain_add(bigint, text), public.sender_domain_remove(bigint, bigint),
  public.sender_mailbox_add(bigint, bigint, uuid, text, text), public.sender_mailbox_remove(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- the service role's (the server's live check, the OAuth callback, the sender)

-- The live check's four records for the domain of this client; the domain's status after it. The first passing check is kept.
create function public.sender_domain_checked(p_client_id bigint, p_domain_id bigint, p_records jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  update public.sender_domains d set records = p_records, checked_at = now()
  where d.client_id = p_client_id and d.id = p_domain_id returning d.status into v_status;
  if v_status is null then
    raise exception 'domain not found' using errcode = '42501';
  end if;
  if v_status = 'passing' then
    update public.sender_domains d set passed_at = now() where d.client_id = p_client_id and d.id = p_domain_id and d.passed_at is null;
  end if;
  return v_status;
end;
$$;

-- The mailbox's refresh token, as the Vault secret mbx_<client>_<id> (created, or replaced on a reconnect). One writer per name.
create function public.sender_mailbox_secret_store(p_client_id bigint, p_mailbox_id bigint, p_secret text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := 'mbx_' || p_client_id || '_' || p_mailbox_id;
  v_id uuid;
begin
  if not exists (select 1 from public.sender_mailboxes m where m.client_id = p_client_id and m.id = p_mailbox_id) then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
  if p_secret is null or btrim(p_secret) = '' then
    raise exception 'secret is empty' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sender_mailbox_secret_store:' || v_name, 0));
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    perform vault.create_secret(p_secret, v_name, 'Outreach mailbox token');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
end;
$$;

-- The mailbox's refresh token, or null when there is none. Read for one call only; never logged.
create function public.sender_mailbox_secret_read(p_client_id bigint, p_mailbox_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.sender_mailboxes m where m.client_id = p_client_id and m.id = p_mailbox_id) then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
  return (select d.decrypted_secret from vault.decrypted_secrets d where d.name = 'mbx_' || p_client_id || '_' || p_mailbox_id);
end;
$$;

-- The callback read the mailbox once: connected and readable, as the signed-in address (on the mailbox's own domain; a connected mailbox
-- reconnects as its own address only), with the history cursor and who connected it.
create function public.sender_mailbox_connected(p_client_id bigint, p_mailbox_id bigint, p_address text, p_history_id text, p_user uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_address text := lower(btrim(p_address));
  v_box public.sender_mailboxes;
  v_domain text;
begin
  select * into v_box from public.sender_mailboxes m where m.client_id = p_client_id and m.id = p_mailbox_id for update;
  if not found then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
  select d.domain into v_domain from public.sender_domains d where d.client_id = p_client_id and d.id = v_box.domain_id;
  if v_address is null or split_part(v_address, '@', 2) is distinct from v_domain or v_address !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'The mailbox is on another domain.' using errcode = '22023';
  end if;
  if v_box.address is not null and v_box.address <> v_address then
    raise exception 'The mailbox reconnects as its own address only.' using errcode = '22023';
  end if;
  update public.sender_mailboxes m
  set address = v_address, status = 'connected', readable = true, history_id = p_history_id, last_poll_at = now(),
      connected_by = coalesce(p_user, m.connected_by), connected_at = coalesce(m.connected_at, now())
  where m.client_id = p_client_id and m.id = p_mailbox_id;
end;
$$;

revoke execute on function public.sender_domain_checked(bigint, bigint, jsonb), public.sender_mailbox_secret_store(bigint, bigint, text),
  public.sender_mailbox_secret_read(bigint, bigint), public.sender_mailbox_connected(bigint, bigint, text, text, uuid) from public, anon, authenticated;
grant execute on function public.sender_domain_checked(bigint, bigint, jsonb), public.sender_mailbox_secret_store(bigint, bigint, text),
  public.sender_mailbox_secret_read(bigint, bigint), public.sender_mailbox_connected(bigint, bigint, text, text, uuid) to service_role;
