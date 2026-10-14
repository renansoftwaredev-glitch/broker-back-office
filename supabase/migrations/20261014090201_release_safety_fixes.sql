-- Automation engine Task 89, security review fix (task-89-security.md, S1): anyone can post a browser error report (POST /api/errors has
-- no session, so public link pages report too), so made-up reports could fill app_errors' caps and crowd out the server's own errors.
-- The caps now count each source on its own: at most 60 new rows a minute and 1,000 in all per source [A], and the daily trim keeps the
-- newest 500 of each. Re-created from their newest bodies (20261014033352_release_safety.sql); only those lines change; grants restated.

create or replace function public.app_error_record(p_source text, p_kind text, p_route text, p_name text, p_code text, p_digest text, p_stack text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  -- the route: no query or fragment, numbers and long tokens as placeholders, redacted (the app scrubs first; this is the second guard)
  v_route text := coalesce(nullif(left(regexp_replace(regexp_replace(regexp_replace(private.redact_text(split_part(split_part(coalesce(p_route, ''), '?', 1), '#', 1)),
                    '/[0-9]+(?=/|$)', '/[id]', 'g'), '/[A-Za-z0-9_-]{20,}(?=/|$)', '/[token]', 'g'), '\s', '', 'g'), 200), ''), '/');
  v_name text := case when p_name ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$' then p_name else 'Error' end;
  v_code text := case when p_code ~ '^[A-Za-z0-9_.-]{1,64}$' then p_code end;
  v_digest text := case when p_digest ~ '^[A-Za-z0-9_-]{1,64}$' then p_digest end;
  v_stack text := nullif(left(regexp_replace(private.redact_text(coalesce(p_stack, '')), '[^[:space:]@]+@[^[:space:]@]+\.[A-Za-z]{2,}', '[email]', 'g'), 4000), '');
  v_print text;
begin
  if p_source not in ('server', 'browser') or coalesce(p_kind, '') !~ '^[a-z_]{1,30}$' then
    raise exception 'not an error this app records' using errcode = '22023';
  end if;
  v_print := md5(concat_ws('|', p_source, p_kind, v_route, v_name, v_code, split_part(coalesce(v_stack, ''), E'\n', 1)));
  update public.app_errors e set count = e.count + 1, last_at = now(), digest = coalesce(v_digest, e.digest) where e.fingerprint = v_print;
  if found then
    return;
  end if;
  -- bounded per source: a flood of new errors (or of made-up browser reports) adds at most 60 rows a minute and 1,000 in all [A], and
  -- browser reports can never crowd out the server's own errors
  if (select count(*) from public.app_errors where source = p_source and created_at > now() - interval '1 minute') >= 60
     or (select count(*) from public.app_errors where source = p_source) >= 1000 then
    return;
  end if;
  insert into public.app_errors as e (fingerprint, source, kind, route, name, code, digest, stack)
  values (v_print, p_source, p_kind, v_route, v_name, v_code, v_digest, v_stack)
  on conflict (fingerprint) do update set count = e.count + 1, last_at = now();
end;
$$;
revoke execute on function public.app_error_record(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.app_error_record(text, text, text, text, text, text, text) to service_role;

create or replace function private.app_errors_trim() returns void
language sql set search_path = ''
as $$
  delete from public.app_errors where last_at < now() - interval '30 days';
  delete from public.app_errors where id in (
    select id from (select id, row_number() over (partition by source order by last_at desc) as n from public.app_errors) x where x.n > 500);
  delete from public.health_problems where resolved_at < now() - interval '90 days';
$$;
revoke execute on function private.app_errors_trim() from public, anon, authenticated, service_role;
