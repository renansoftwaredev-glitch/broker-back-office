-- Automation engine Task 81: a workflow's sending hours ("send only Mon–Fri 9 to 5"). EN13: re-stamped before the engine merges; nothing
-- depends on the stamp. No existing function is changed.
--  * private.window_open_at(p_weekdays, p_start, p_end, p_zone, p_at): null when p_at falls inside the window (one of the weekdays, 0 =
--    Sunday, from p_start up to but not including p_end, in p_zone), else the next opening, built as (local date + start) at time zone
--    p_zone. At most 8 days of candidates (carry 5). A window with no day, a day outside 0–6 or an end not after its start is refused
--    (22023): a window that cannot be read never sends.
--  * public.engine_window_open_at(p_client_id, p_window jsonb, p_zone, p_at): the engine's wrapper (service role; it has no usage on
--    schema private). p_window is the workflow's settings.send_window {weekdays, start, end}; p_zone null is the client's own zone. It takes
--    p_client_id because the executor reaches the database only through scopedDb, which passes the client (as engine_next_fire, Task 74).

create function private.window_open_at(p_weekdays int[], p_start time, p_end time, p_zone text, p_at timestamptz) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_local timestamp := p_at at time zone p_zone;
  v_day date := v_local::date;
begin
  if coalesce(cardinality(p_weekdays), 0) = 0 or p_end <= p_start or exists (select from unnest(p_weekdays) d where d is null or d not between 0 and 6) then
    raise exception 'a send window needs a day of the week and an end after its start' using errcode = '22023';
  end if;
  if extract(dow from v_day)::int = any (p_weekdays) and v_local::time >= p_start and v_local::time < p_end then
    return null;
  end if;
  for i in 0..7 loop
    if extract(dow from v_day + i)::int = any (p_weekdays) and (i > 0 or v_local::time < p_start) then
      return ((v_day + i) + p_start) at time zone p_zone;
    end if;
  end loop;
  raise exception 'no opening in 8 days' using errcode = '22023'; -- cannot happen: every weekday comes within 8 days
end;
$$;
revoke execute on function private.window_open_at(int[], time, time, text, timestamptz) from public, anon, authenticated, service_role;

create function public.engine_window_open_at(p_client_id bigint, p_window jsonb, p_zone text, p_at timestamptz) returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select private.window_open_at(
    array(select jsonb_array_elements_text(p_window -> 'weekdays')::int),
    (p_window ->> 'start')::time,
    (p_window ->> 'end')::time,
    coalesce(p_zone, c.timezone),
    p_at)
  from public.clients c where c.id = p_client_id;
$$;
revoke execute on function public.engine_window_open_at(bigint, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.engine_window_open_at(bigint, jsonb, text, timestamptz) to service_role;
