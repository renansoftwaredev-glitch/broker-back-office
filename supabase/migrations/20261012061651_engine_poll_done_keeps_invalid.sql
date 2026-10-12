-- Automation engine Task 20, fix round 1 (M5). EN13: re-stamped before the engine merges; nothing depends on the stamp.
-- engine_poll_done no longer clears the code of a connection that is invalid: a poll that finishes after a send found the connection
-- stopped (GOOGLE_AUTH_REVOKED) keeps that code, so the card still says why ("Google stopped this connection. Connect again.").
-- Body from 20261012050308_oauth_and_polls.sql (its only one); only the last_error_code line changed. Same signature, grants restated.

create or replace function public.engine_poll_done(p_client_id bigint, p_connection_id bigint, p_lock timestamptz, p_next_poll_at timestamptz,
                                                   p_cursor text, p_error_code text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_error_code is not null and p_error_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_error_code must be a code' using errcode = '22023';
  end if;
  if p_cursor is not null and char_length(p_cursor) > 4096 then
    raise exception 'p_cursor is too long' using errcode = '22023';
  end if;
  update public.connections c
  set poll_locked_until = null,
      next_poll_at = p_next_poll_at,
      poll_cursor = case when p_error_code is null then p_cursor else c.poll_cursor end,
      -- an invalid connection keeps the code that stopped it (a send's or a poll's)
      last_error_code = case when c.status = 'invalid' then c.last_error_code else p_error_code end
  where c.client_id = p_client_id and c.id = p_connection_id
    and c.poll_locked_until = p_lock and p_lock > now()
  returning c.id into v_id;
  return v_id is not null;
end;
$$;

revoke execute on function public.engine_poll_done(bigint, bigint, timestamptz, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.engine_poll_done(bigint, bigint, timestamptz, timestamptz, text, text) to service_role;
