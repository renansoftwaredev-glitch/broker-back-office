-- Automation engine Task 15, fix round 3 (EN60 failed open). EN13: re-stamped before the engine merges; nothing depends on the stamp.
-- url_domain (20261011064609_connections_domain.sql) fell back to the whole host whenever its pattern did not read, and a host written
-- with a trailing dot (https://tok3n.m.pipedream.net./hook, a valid address that delivers) did not read: members saw the token. Now:
--  * the domain pattern takes an optional trailing dot, so that address shows "pipedream.net";
--  * the whole host is shown only for a bracketed IP literal ("[::1]") or a single-label host ("localhost", with or without its dot);
--  * anything else the patterns cannot read shows nothing (null): it fails closed.
-- A generated column's expression is replaced by dropping and adding the column (ALTER COLUMN ... SET EXPRESSION is PostgreSQL 17 only);
-- its column grant is restated. The name is unchanged, so the edit audit's list of columns left out (private.webhook_endpoint_updated)
-- and webhook_endpoint_urls need no change. The action refuses a trailing dot too (connections.ts).

alter table public.webhook_endpoints drop column url_domain;
alter table public.webhook_endpoints
  add column url_domain text generated always as (
    case
      when url ~ '^https://(?:[^/?#@]*@)?\[' then substring(url from '^https://(?:[^/?#@]*@)?(\[[^\]]*\])(?=[:/?#]|$)')
      else coalesce(substring(url from '^https://(?:[^/?#@]*@)?(?:[^/?#:@]*\.)?([^/?#:@.]+\.[^/?#:@.]+)\.?(?=[:/?#]|$)'),
                    substring(url from '^https://(?:[^/?#@]*@)?([^/?#:@.]+)\.?(?=[:/?#]|$)'))
    end
  ) stored;
grant select (url_domain) on public.webhook_endpoints to authenticated;
