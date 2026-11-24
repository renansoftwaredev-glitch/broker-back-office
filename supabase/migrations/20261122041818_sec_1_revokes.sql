-- Task SEC-1 (Rulings EN965, EN966): no API role reaches pg_net or pg_stat_statements. The cron callers are postgres's own definers
-- (net.http_post's grant to postgres is its own), so they keep working.
--
-- Each revoke is tried on its own, so one that cannot be made never stops the migration. Both extensions' objects are owned by
-- supabase_admin, who made the grants to PUBLIC, anon and authenticated, and a non-owner can revoke only what it granted itself: where the
-- migration runs as postgres (Supabase, local and hosted), PostgreSQL answers "no privileges could be revoked" (a warning) and nothing
-- changes. The notice at the end says what is still granted. Neither schema is exposed through the Data API (config.toml [api] schemas:
-- public and graphql_public), so no API call reaches them; taking the grants away needs Supabase support or supabase_admin.

do $$
declare
  v_sql text;
begin
  foreach v_sql in array array[
    'revoke usage on schema net from public, anon, authenticated',
    'revoke all on all tables in schema net from public, anon, authenticated',
    'revoke all on all sequences in schema net from public, anon, authenticated',
    'revoke all on all functions in schema net from public, anon, authenticated',
    'revoke select on extensions.pg_stat_statements, extensions.pg_stat_statements_info from public, anon, authenticated'
  ] loop
    begin
      execute v_sql;
    exception when insufficient_privilege or undefined_object or undefined_table or invalid_schema_name then
      raise notice 'SEC-1: % was refused (%)', v_sql, sqlerrm;
    end;
  end loop;
  if to_regnamespace('net') is not null and (has_schema_privilege('anon', 'net', 'usage') or has_schema_privilege('authenticated', 'net', 'usage')) then
    raise notice 'SEC-1: anon and authenticated still have usage on schema net (owned by supabase_admin)';
  end if;
  if to_regclass('extensions.pg_stat_statements') is not null
     and (has_table_privilege('anon', 'extensions.pg_stat_statements', 'select') or has_table_privilege('authenticated', 'extensions.pg_stat_statements', 'select')) then
    raise notice 'SEC-1: anon and authenticated may still select extensions.pg_stat_statements (owned by supabase_admin)';
  end if;
end $$;
