-- Task R4b-4 (Ruling EN345): Settings > Phone numbers.
--  * phone_numbers.label: a name an owner or admin gives a number ("Front desk"), at most 60 characters [A], trimmed, null when none.
--  * phone_numbers.number_type: Twilio's type of the number when Trifecta knows it (a number bought in the app is 'local'); null otherwise.
--    Nothing calls Twilio to fill it.
--  * phone_numbers.is_default: the client's one default number, used for calls and texts out when nothing else picks one (a conversation
--    that never texted, a call to a contact who never texted). Exactly one per client that has numbers: a partial unique index; the first
--    number in becomes it; when it is deleted the oldest number left takes over; the backfill makes each client's oldest number its default.
--    Workflow texts are unchanged: they go through the client's Messaging Service, which picks the sender (no From).
--  * messaging_settings.number_buy_claimed_at: a number being bought for the client (Add a number), so a double click or a retry never buys
--    two; the service role sets and clears it after the owner's or admin's check in TypeScript.
--  * Row-level security unchanged: members read phone_numbers; the name and the default change only through the two definer functions below,
--    for owners and admins (CR007), with one refusal (PN001) for a number that is missing, another client's, or unreachable (no MFA).

alter table public.phone_numbers
  add column label text constraint phone_numbers_label_check check (label is null or (label = btrim(label) and char_length(label) between 1 and 60)),
  add column number_type text constraint phone_numbers_number_type_check check (number_type is null or number_type in ('local', 'toll_free', 'mobile')),
  add column is_default boolean not null default false;

create unique index phone_numbers_one_default on public.phone_numbers (client_id) where is_default;

alter table public.messaging_settings add column number_buy_claimed_at timestamptz;

-- ---------------------------------------------------------------- the first number in becomes the default

-- one writer at a time per client for its default (the insert below, the delete trigger and phone_number_default_set)
create function private.phone_numbers_default_lock(p_client_id bigint) returns void
language sql security definer set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('phone_numbers_default:' || p_client_id, 0));
$$;
revoke execute on function private.phone_numbers_default_lock(bigint) from public, anon, authenticated, service_role;

create function private.phone_numbers_default_first() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.phone_numbers_default_lock(new.client_id);
  if not exists (select 1 from public.phone_numbers n where n.client_id = new.client_id and n.is_default) then
    new.is_default := true;
  end if;
  return new;
end;
$$;
revoke execute on function private.phone_numbers_default_first() from public, anon, authenticated, service_role;

create trigger phone_numbers_default_first before insert on public.phone_numbers
  for each row execute function private.phone_numbers_default_first();

-- ---------------------------------------------------------------- the default deleted: the oldest number left takes over

-- An after-row trigger runs once the whole delete is done, so a Disconnect (every number of the client in one delete) promotes none.
create function private.phone_numbers_default_gone() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.phone_numbers_default_lock(old.client_id);
  update public.phone_numbers n set is_default = true
  where n.id = (select x.id from public.phone_numbers x where x.client_id = old.client_id order by x.created_at, x.id limit 1)
    and not exists (select 1 from public.phone_numbers d where d.client_id = old.client_id and d.is_default);
  return null;
end;
$$;
revoke execute on function private.phone_numbers_default_gone() from public, anon, authenticated, service_role;

create trigger phone_numbers_default_gone after delete on public.phone_numbers
  for each row when (old.is_default) execute function private.phone_numbers_default_gone();

-- ---------------------------------------------------------------- the backfill: each client's oldest number

create function private.phone_numbers_default_backfill() returns int
language plpgsql set search_path = ''
as $$
declare
  v_count int;
begin
  update public.phone_numbers n set is_default = true
  where n.id in (select distinct on (x.client_id) x.id from public.phone_numbers x order by x.client_id, x.created_at, x.id)
    and not exists (select 1 from public.phone_numbers d where d.client_id = n.client_id and d.is_default);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function private.phone_numbers_default_backfill() from public, anon, authenticated, service_role;

select private.phone_numbers_default_backfill();

-- ---------------------------------------------------------------- owners and admins: a number's name, and the default

-- The number this member reaches (aal2, their clients), locked; else PN001, the same for a missing id and another client's number.
create function private.phone_number_reached(p_phone_number_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
begin
  select n.client_id into v_client from public.phone_numbers n
  where n.id = p_phone_number_id and n.client_id = any (array(select private.accessible_client_ids()));
  if v_client is null then
    raise exception 'number not found' using errcode = 'PN001';
  end if;
  perform private.require_client_admin(v_client);
  return v_client;
end;
$$;
revoke execute on function private.phone_number_reached(bigint) from public, anon, authenticated, service_role;

-- The name, trimmed; blank clears it. More than 60 characters is refused by the column's check (23514).
create function public.phone_number_label_set(p_phone_number_id bigint, p_label text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.phone_number_reached(p_phone_number_id);
  update public.phone_numbers n set label = nullif(btrim(p_label), '') where n.id = p_phone_number_id;
end;
$$;
revoke execute on function public.phone_number_label_set(bigint, text) from public, anon, service_role;
grant execute on function public.phone_number_label_set(bigint, text) to authenticated;

-- This number becomes the client's default; the one before stops being it (first, so the unique index holds at every statement).
create function public.phone_number_default_set(p_phone_number_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint := private.phone_number_reached(p_phone_number_id);
begin
  perform private.phone_numbers_default_lock(v_client);
  update public.phone_numbers n set is_default = false where n.client_id = v_client and n.is_default and n.id <> p_phone_number_id;
  update public.phone_numbers n set is_default = true where n.id = p_phone_number_id and not n.is_default;
end;
$$;
revoke execute on function public.phone_number_default_set(bigint) from public, anon, service_role;
grant execute on function public.phone_number_default_set(bigint) to authenticated;
