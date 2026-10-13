-- Automation engine Task 82, fix round 1 (review M1). EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * public.notification_add (newest body: 20261013085325_team_alerts.sql): the same text from the same workflow within 10 minutes is
--    counted into one alert only when it points at the same page (link), so "(3 times)" never hides two other leads behind the first one's
--    link. Every other line is unchanged; grants restated.
--  * Review M3 needs no change here: private.redact_text's newest body (20261012201958_email_and_alerts.sql) already masks unsubscribe
--    (/u/) and review (/r/) link tokens; team_alerts.test.sql now pins it through notification_add.

create or replace function public.notification_add(p_client_id bigint, p_user_id uuid, p_text text, p_link text, p_engine_key text, p_workflow_id bigint default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_text text := left(btrim(private.redact_text(coalesce(p_text, ''))), 300);
  v_own text := '/clients/' || p_client_id || '/';
begin
  if v_text = '' or p_user_id is null or coalesce(p_engine_key, '') = '' or p_engine_key like 'more:%'
     or (p_link is not null and left(p_link, length(v_own)) <> v_own) then
    raise exception 'not an alert this app makes' using errcode = '22023';
  end if;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null)
     or p_client_id not in (select private.client_ids_of(p_user_id)) then
    return;
  end if;
  -- one alert at a time per member and client, so two runs at once cannot both miss the other's row
  perform pg_advisory_xact_lock(hashtextextended('notification:' || p_client_id || ':' || p_user_id, 0));
  insert into private.notification_keys (client_id, engine_key) values (p_client_id, p_engine_key) on conflict do nothing;
  if not found then
    return;
  end if;
  update public.notifications n set repeats = n.repeats + 1, read_at = null, last_at = now()
  where n.id = (select x.id from public.notifications x
                where x.client_id = p_client_id and x.user_id = p_user_id and x.workflow_id is not distinct from p_workflow_id
                  and x.link is not distinct from p_link
                  and x.text = v_text and x.created_at > now() - interval '10 minutes' and x.engine_key not like 'more:%'
                order by x.id desc limit 1);
  if found then
    return;
  end if;
  if (select count(*) from public.notifications x
      where x.client_id = p_client_id and x.user_id = p_user_id and x.created_at > now() - interval '1 hour' and x.engine_key not like 'more:%') >= 50 then
    insert into public.notifications as n (client_id, user_id, text, link, engine_key)
    values (p_client_id, p_user_id, 'More alerts came in this hour than are listed one by one.', v_own || 'workflows',
            'more:' || p_user_id || ':' || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'))
    on conflict (client_id, engine_key) do update set repeats = n.repeats + 1, read_at = null, last_at = now();
    return;
  end if;
  insert into public.notifications (client_id, user_id, workflow_id, text, link, engine_key)
  values (p_client_id, p_user_id, p_workflow_id, v_text, p_link, p_engine_key);
end;
$$;
revoke execute on function public.notification_add(bigint, uuid, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.notification_add(bigint, uuid, text, text, text, bigint) to service_role;
