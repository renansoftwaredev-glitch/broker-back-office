-- Automation engine Task 15, fix round 2. EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * EN60: some tools put the token in the host name (xxxx.m.pipedream.net), so members see only the registrable domain of an outbound
--    URL: its last two labels ("pipedream.net"); a one-label host, an IP literal in brackets or anything the pattern cannot read shows as
--    the host. url_host (20261011062525_connections_fixes.sql) is dropped, and with it its column grant; url_domain replaces it, with a
--    column grant of its own. Owners and admins still read the whole URL through webhook_endpoint_urls.
--  * private.webhook_endpoint_updated is re-created from 20261011062525_connections_fixes.sql with url_domain left out instead of url_host.

alter table public.webhook_endpoints drop column url_host;
alter table public.webhook_endpoints
  add column url_domain text generated always as (
    coalesce(substring(url from '^https://(?:[^/?#@]*@)?(?:[^/?#:@]*\.)?([^/?#:@.]+\.[^/?#:@.]+)(?=[:/?#]|$)'),
             substring(url from '^https://(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]+)'))
  ) stored;
grant select (url_domain) on public.webhook_endpoints to authenticated;

-- As in 20261011062525_connections_fixes.sql, with url_domain among the columns left out (it follows url).
create or replace function private.webhook_endpoint_updated() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_changed jsonb;
begin
  select jsonb_agg(n.key order by n.key) into v_changed
  from jsonb_each(to_jsonb(new)) n
  where n.key not in ('updated_at', 'last_delivery_at', 'last_status', 'vault_secret_name', 'url_domain') and n.value is distinct from to_jsonb(old) -> n.key;
  if v_changed is null then
    return null;
  end if;
  perform private.audit(c.agency_id, c.id, 'webhook.updated', 'webhook_endpoint', new.id::text, null, jsonb_build_object('changed', v_changed),
                        (select auth.uid()))
  from public.clients c
  where c.id = new.client_id;
  return null;
end;
$$;
revoke execute on function private.webhook_endpoint_updated() from public, anon, authenticated, service_role;
