-- C576 (EN899, EN900): no string in a contact's, company's or deal's custom values is longer than 5000 characters (code points, as
-- validateCustom counts them), the most any custom field type takes (src/lib/fields/validate.ts). The server actions check each field first, so this catches a write that skips them (a crafted
-- request straight to the API). As reject_sensitive does, only strings new to the row are measured: a row that already holds a longer
-- value keeps it, still takes unrelated updates, and is refused only when a new long value is written.
create function private.reject_long_custom() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op = 'UPDATE' then old.custom end;
begin
  if new.custom is not distinct from v_old then
    return new;
  end if;
  if exists (
    select 1 from private.json_strings(new.custom) as s (value)
    where length(s.value) > 5000
      and not exists (select 1 from private.json_strings(v_old) as o (value) where o.value = s.value)
  ) then
    raise exception 'A custom field value is longer than 5000 characters' using errcode = 'CF001';
  end if;
  return new;
end;
$$;

revoke execute on function private.reject_long_custom() from public, anon, authenticated, service_role;

create trigger reject_long_custom before insert or update of custom on public.contacts
  for each row execute function private.reject_long_custom();
create trigger reject_long_custom before insert or update of custom on public.companies
  for each row execute function private.reject_long_custom();
create trigger reject_long_custom before insert or update of custom on public.opportunities
  for each row execute function private.reject_long_custom();
