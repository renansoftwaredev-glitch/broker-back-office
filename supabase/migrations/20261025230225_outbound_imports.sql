-- Task R6a-2 (lead engine spec rev 8 "The import runner", "Data", "Jobs"; Rulings EN416, EN430; EN428 C13, C19, C22): the import runner's
-- database side. The import job (src/lib/outreach/jobs/import.ts) fills the platform tables R6a-1 made: Overture Places monthly into
-- private.place_records, the licence files weekly into private.licence_records (Florida DBPR construction and electrical, Texas TSBPE and
-- TDLR; California deferred, EN428 C19). Texas rows import even while Texas prospecting is off (EN416): nothing here reads the setting.
--  * private.import_chunks: one row per (source, area, trade, release) chunk. A claim leases one chunk for 6 minutes (longer than the
--    route's 300 s) and never two of one source at once (one DuckDB scan at a time; TDLR's 1-second crawl delay holds). Each write saves
--    how far the chunk got (progress), so an interrupted chunk goes on from its last batch. A failed try waits 10 minutes; a lease that
--    ran out is a failed try; the third fails the chunk.
--    A failed chunk is due and queued again a day after it failed (fix round 1, M2), so a new area never waits a month.
--  * private.import_runner: one import anywhere at a time (fix round 1, M4), a lease the job (and runner B's script) takes first.
--  * place_records_import upserts by (area, Overture id) under the chunk's lease: a place in two coverage areas keeps a row in each (fix
--    round 1, I1; R6a-5 dedupes across areas through the seen ledger). The chunk's last batch removes the area's rows of that trade from
--    an earlier release (an area's rows are replaced per release). A new website drops the row's old pre-screen.
--  * licence_records_import upserts by licence under the lease; the last batch removes the board's (TDLR: the licence type's) rows the
--    import did not see again (a licence file's rows are replaced each week), unless the import holds fewer than half of the board's rows
--    (a truncated file never replaces them). A chunk keeps its file's SHA-256: a different file starts its rows over (fix round 1, M3).
--    licence_records gains its trade.
--  * The service role's entry points: import_due, import_overture_wanted, import_chunks_plan, import_chunk_claim, import_chunk_stop,
--    place_records_import, licence_records_import. Cross-client by design (platform tables; no client's data), as engine_claim.
--  * public.place_records_for_area re-created from its newest body (20261025192817_outbound_core.sql) with the fields the import fills,
--    the release and the sources' licence lines (for the credits): its access check stays first (require_client_access, then OB018).
--  * private.call_outreach_worker: the audit worker's pattern (Vault outreach_worker_url and worker_secret, trimmed), every minute as
--    outreach-worker.
-- Called, not re-created: private.is_trifecta_account and private.require_trifecta_account (20261025192817_outbound_core.sql),
-- private.require_client_access (20261009064258_client_assignments.sql), private.set_updated_at.

-- ---------------------------------------------------------------- chunks

create table private.import_chunks (
  id bigint generated always as identity primary key,
  source text not null check (source in ('overture', 'dbpr_construction', 'dbpr_electrical', 'tsbpe', 'tdlr')),
  area text not null default '' check (area = '' or area ~ '^[a-z0-9-]{1,60}$'),       -- Overture's coverage-plan area
  trade text not null default '' check (trade in ('', 'hvac', 'plumbing', 'roofing', 'electrical', 'law')),
  release text not null check (release ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(\.[0-9]+)?$'), -- Overture's release id; a licence file's import date
  spec jsonb not null default '{}' check (jsonb_typeof(spec) = 'object' and octet_length(spec::text) <= 2000), -- Overture: {state, counties}
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  progress bigint not null default 0 check (progress >= 0), -- source rows written: where an interrupted chunk goes on
  written int not null default 0,
  failures int not null default 0,
  locked_until timestamptz, -- running: the lease; queued: the retry wait
  error_code text check (char_length(error_code) <= 60),
  planned_at timestamptz not null default now(),
  started_at timestamptz, -- its first write (of this file): a licence row imported before it was not seen again
  file_sha256 text check (char_length(file_sha256) <= 64), -- the licence file its progress is in
  done_at timestamptz, -- done or failed
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source, area, trade, release)
);
create trigger set_updated_at before update on private.import_chunks for each row execute function private.set_updated_at();
revoke all on private.import_chunks from public, anon, authenticated, service_role;

alter table private.licence_records add column trade text not null check (trade in ('hvac', 'plumbing', 'roofing', 'electrical'));

-- A place is one row per coverage area it was imported for (R6a-1 keyed it on the Overture id alone, so a second area took the first's rows).
alter table private.place_records drop constraint place_records_source_source_id_key;
alter table private.place_records add constraint place_records_source_area_source_id_key unique (source, area, source_id);

-- One row: the lease of the import that runs now, anywhere (a function instance, or runner B's script).
create table private.import_runner (
  id boolean primary key default true check (id),
  holder uuid,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on private.import_runner for each row execute function private.set_updated_at();
insert into private.import_runner default values;
revoke all on private.import_runner from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- what to import

-- The areas ({key, name, state}) and our trades of Trifecta's own prospecting runs that are not Done; never a client in Deleted (EN100)
-- or a demo agency's.
create function public.import_overture_wanted() returns table (area jsonb, trade text)
language sql stable security definer set search_path = ''
as $$
  select distinct on (a ->> 'key', t) jsonb_build_object('key', a ->> 'key', 'name', a ->> 'name', 'state', a ->> 'state'), t
  from public.outbound_runs r
  join public.clients c on c.id = r.client_id
  join public.agencies g on g.id = c.agency_id
  cross join lateral jsonb_array_elements(case jsonb_typeof(r.coverage_plan -> 'areas') when 'array' then r.coverage_plan -> 'areas' else '[]' end) a
  cross join lateral unnest(r.trades) t
  where r.kind = 'prospecting' and r.status <> 'done' and c.deleted_at is null and not g.is_demo
    and private.is_trifecta_account(r.client_id)
    and t in ('hvac', 'plumbing', 'roofing', 'electrical', 'law') and coalesce(a ->> 'key', '') ~ '^[a-z0-9-]{1,60}$'
  order by a ->> 'key', t, r.id;
$$;

-- What the import job has to do: a chunk to run; the licence files not planned for 7 days (weekly); a wanted (area, trade) whose Overture
-- chunk was not planned for 30 days (monthly), or whose chunk failed more than a day ago (fix round 1, M2: a new area's import that met an
-- outage is tried again the next day, not the next month).
create function public.import_due() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'chunks', exists (select 1 from private.import_chunks k where k.status in ('queued', 'running') and (k.locked_until is null or k.locked_until < now())),
    'licences', not exists (select 1 from private.import_chunks k where k.source <> 'overture' and k.planned_at > now() - interval '7 days'),
    'overture', exists (select 1 from public.import_overture_wanted() w
                        where not exists (select 1 from private.import_chunks k
                                          where k.source = 'overture' and k.area = w.area ->> 'key' and k.trade = w.trade
                                            and k.planned_at > now() - interval '30 days'
                                            and not (k.status = 'failed' and k.done_at < now() - interval '1 day'))));
$$;

-- Queues each part ({source, area?, trade?, release, spec?}) once: a part planned again notes when; a done chunk stays done, and one that
-- failed more than a day ago is queued again with its tries counted afresh (M2). Returns how many were new.
create function public.import_chunks_plan(p_parts jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_new int;
begin
  if jsonb_typeof(p_parts) is distinct from 'array' then
    raise exception 'the parts are a list' using errcode = '22023';
  end if;
  with planned as (
    insert into private.import_chunks as k (source, area, trade, release, spec)
    select p ->> 'source', coalesce(p ->> 'area', ''), coalesce(p ->> 'trade', ''), p ->> 'release', coalesce(p -> 'spec', '{}')
    from jsonb_array_elements(p_parts) p
    on conflict (source, area, trade, release) do update set
      planned_at = now(),
      status = case when k.status = 'failed' and k.done_at < now() - interval '1 day' then 'queued' else k.status end,
      failures = case when k.status = 'failed' and k.done_at < now() - interval '1 day' then 0 else k.failures end
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted) into v_new from planned;
  return v_new;
end;
$$;

-- ---------------------------------------------------------------- claims

-- The oldest chunk of these sources that is queued (past its retry wait) or whose lease ran out, leased for 6 minutes; none while another
-- chunk of its source runs.
create function public.import_chunk_claim(p_sources text[])
returns table (id bigint, source text, area text, trade text, release text, spec jsonb, progress bigint, locked_until timestamptz, file_sha256 text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  -- one claim at a time, so two runs claiming together still never run two chunks of one source
  perform pg_advisory_xact_lock(hashtextextended('import_chunk_claim', 0));
  -- a lease that ran out is a lost run, a failed try; the third fails the chunk
  update private.import_chunks k set status = 'failed', failures = k.failures + 1, error_code = 'CHUNK_LOST', locked_until = null, done_at = now()
  where k.status = 'running' and k.locked_until < now() and k.failures >= 2;
  return query
  update private.import_chunks k
  set status = 'running', locked_until = now() + interval '6 minutes', failures = k.failures + (k.status = 'running')::int
  where k.id = (
    select c.id from private.import_chunks c
    where c.source = any (p_sources) and c.status in ('queued', 'running') and (c.locked_until is null or c.locked_until < now())
      and not exists (select 1 from private.import_chunks o where o.source = c.source and o.status = 'running' and o.locked_until >= now())
    order by c.id
    limit 1)
  returning k.id, k.source, k.area, k.trade, k.release, k.spec, k.progress, k.locked_until, k.file_sha256;
end;
$$;

-- Lets go of a claimed chunk: without an error (the run's time is up) it is queued again at once; with one it waits 10 minutes, counted,
-- and the third failed try fails it. Nothing when the lease is not this one.
create function public.import_chunk_stop(p_chunk bigint, p_lock timestamptz, p_error text default null) returns void
language sql security definer set search_path = ''
as $$
  update private.import_chunks k
  set status = case when p_error is not null and k.failures >= 2 then 'failed' else 'queued' end,
      failures = k.failures + (p_error is not null)::int,
      error_code = coalesce(left(p_error, 60), k.error_code),
      locked_until = case when p_error is not null and k.failures < 2 then now() + interval '10 minutes' end,
      done_at = case when p_error is not null and k.failures >= 2 then now() else k.done_at end
  where k.id = p_chunk and k.status = 'running' and k.locked_until = p_lock;
$$;

-- ---------------------------------------------------------------- writes

-- One batch of an Overture chunk's places (src/lib/outreach/sources/overture.ts overtureRowToPlace), under the chunk's lease: the rows
-- written, or null when the lease is not this one (another run holds the chunk; nothing is written). p_progress: how far the chunk got
-- with this batch. p_done: the chunk's last batch.
create function public.place_records_import(p_chunk bigint, p_lock timestamptz, p_rows jsonb, p_progress bigint, p_done boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v private.import_chunks;
  v_n int;
begin
  select * into v from private.import_chunks k where k.id = p_chunk for update;
  if not found or v.source <> 'overture' or v.status <> 'running' or v.locked_until is distinct from p_lock then
    return null;
  end if;
  insert into private.place_records as p (source, source_id, release, area, name, category, address, city, state, postal, phone_e164, website,
                                          domain, emails, brand, confidence, operating_status, licence_lines)
  select distinct on (r.source_id) 'overture', r.source_id, v.release, v.area, r.name, v.trade, r.address, r.city, r.state, r.postal, r.phone_e164,
         r.website, r.domain, coalesce(r.emails, '{}'), r.brand, r.confidence, r.operating_status, coalesce(r.licence_lines, '{}')
  from jsonb_to_recordset(coalesce(p_rows, '[]')) as r (source_id text, name text, address text, city text, state text, postal text, phone_e164 text,
                                                       website text, domain text, emails text[], brand text, confidence real, operating_status text,
                                                       licence_lines text[])
  order by r.source_id
  on conflict (source, area, source_id) do update set
    release = excluded.release, name = excluded.name, category = excluded.category, address = excluded.address,
    city = excluded.city, state = excluded.state, postal = excluded.postal, phone_e164 = excluded.phone_e164, website = excluded.website,
    domain = excluded.domain, emails = excluded.emails, brand = excluded.brand, confidence = excluded.confidence,
    operating_status = excluded.operating_status, licence_lines = excluded.licence_lines,
    -- a pre-screen is of the site it read (R6a-5 screens a new one again)
    prescreen = case when p.website is distinct from excluded.website then null else p.prescreen end,
    prescreened_at = case when p.website is distinct from excluded.website then null else p.prescreened_at end;
  get diagnostics v_n = row_count;
  update private.import_chunks k set progress = greatest(coalesce(p_progress, 0), 0), written = k.written + v_n, started_at = coalesce(k.started_at, now())
  where k.id = p_chunk;
  if p_done then
    -- the area's rows of this trade from an earlier release: Overture no longer has them there
    delete from private.place_records p where p.source = 'overture' and p.area = v.area and p.category = v.trade and p.release <> v.release;
    update private.import_chunks k set status = 'done', done_at = now(), locked_until = null, error_code = null where k.id = p_chunk;
  end if;
  return v_n;
end;
$$;

-- One batch of a licence chunk's rows (src/lib/outreach/sources/licences), under the lease, as above. The board is the chunk's source; a
-- TDLR chunk (one licence type, its trade) writes and replaces only that trade's rows. p_file_sha256: the downloaded file's hash (DBPR and
-- TSBPE; none for TDLR's pages); a different one than the chunk holds means the import started that file over, so the replacement counts
-- from now. The last batch replaces the board's rows only when this import holds at least half of them; otherwise it returns -1 and the
-- chunk stays running (the import then fails it IMPORT_SHORT_FILE). Confirm-only: no owner phone, mailing address or owner name is a column.
create function public.licence_records_import(p_chunk bigint, p_lock timestamptz, p_rows jsonb, p_progress bigint, p_done boolean,
                                              p_file_sha256 text default null) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v private.import_chunks;
  v_n int;
  v_new bigint;
  v_all bigint;
begin
  select * into v from private.import_chunks k where k.id = p_chunk for update;
  if not found or v.source = 'overture' or v.status <> 'running' or v.locked_until is distinct from p_lock then
    return null;
  end if;
  insert into private.licence_records as l (state, board, licence_type, trade, licence_number, business_name, address, county, phone_e164, phone_personal,
                                            expires_on, imported_at)
  select distinct on (r.state, r.licence_type, r.licence_number) r.state, v.source, r.licence_type, r.trade, r.licence_number, r.business_name, r.address,
         r.county, r.phone_e164, coalesce(r.phone_personal, false), r.expires_on, now()
  from jsonb_to_recordset(coalesce(p_rows, '[]')) as r (state text, licence_type text, trade text, licence_number text, business_name text, address text,
                                                       county text, phone_e164 text, phone_personal boolean, expires_on date)
  where v.trade = '' or r.trade = v.trade
  order by r.state, r.licence_type, r.licence_number
  on conflict (state, board, licence_type, licence_number) do update set
    trade = excluded.trade, business_name = excluded.business_name, address = excluded.address, county = excluded.county,
    phone_e164 = excluded.phone_e164, phone_personal = excluded.phone_personal, expires_on = excluded.expires_on, imported_at = now();
  get diagnostics v_n = row_count;
  update private.import_chunks k
  set progress = greatest(coalesce(p_progress, 0), 0), written = k.written + v_n, file_sha256 = p_file_sha256,
      started_at = case when k.started_at is null or k.file_sha256 is distinct from p_file_sha256 then now() else k.started_at end
  where k.id = p_chunk
  returning k.started_at into v.started_at;
  if p_done then
    select count(*) filter (where l.imported_at >= v.started_at), count(*) into v_new, v_all
    from private.licence_records l where l.board = v.source and (v.trade = '' or l.trade = v.trade);
    if v_new * 2 < v_all then
      return -1; -- a truncated file: the board keeps its rows
    end if;
    -- the file's licences this import did not see again (only one chunk of a source runs at a time, so an older import finished first)
    delete from private.licence_records l
    where l.board = v.source and (v.trade = '' or l.trade = v.trade) and l.imported_at < v.started_at;
    update private.import_chunks k set status = 'done', done_at = now(), locked_until = null, error_code = null where k.id = p_chunk;
  end if;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------- one import anywhere (fix round 1, M4)

-- The import lease for p_seconds (the job: a little longer than its function may live; runner B's script: its whole run), or null while
-- another import holds it. A lease that ran out (a run that died) is taken over.
create function public.import_run_take(p_seconds int) returns uuid
language sql security definer set search_path = ''
as $$
  update private.import_runner r set holder = gen_random_uuid(), locked_until = now() + make_interval(secs => least(greatest(p_seconds, 1), 14400))
  where r.id and (r.locked_until is null or r.locked_until < now())
  returning r.holder;
$$;

-- Lets go of the lease, if this token holds it.
create function public.import_run_release(p_token uuid) returns void
language sql security definer set search_path = ''
as $$
  update private.import_runner r set holder = null, locked_until = null where r.id and r.holder = p_token;
$$;

revoke execute on function public.import_overture_wanted(), public.import_due(), public.import_chunks_plan(jsonb), public.import_chunk_claim(text[]),
  public.import_chunk_stop(bigint, timestamptz, text), public.place_records_import(bigint, timestamptz, jsonb, bigint, boolean),
  public.licence_records_import(bigint, timestamptz, jsonb, bigint, boolean, text),
  public.import_run_take(int), public.import_run_release(uuid)
  from public, anon, authenticated;
grant execute on function public.import_overture_wanted(), public.import_due(), public.import_chunks_plan(jsonb), public.import_chunk_claim(text[]),
  public.import_chunk_stop(bigint, timestamptz, text), public.place_records_import(bigint, timestamptz, jsonb, bigint, boolean),
  public.licence_records_import(bigint, timestamptz, jsonb, bigint, boolean, text),
  public.import_run_take(int), public.import_run_release(uuid)
  to service_role;

-- ---------------------------------------------------------------- the people's read, re-created

-- The open map data of one area, for Trifecta's own account only (OB018), with what the import fills and the sources' licence lines
-- (the credits shown with the data). The return type changes, so it is dropped and created again; one signature.
-- ponytail: a plain list capped at 1,000 rows; paging when an area holds more than a screen needs.
drop function public.place_records_for_area(bigint, text);
create function public.place_records_for_area(p_client_id bigint, p_area text)
returns table (id bigint, name text, category text, address text, city text, state text, postal text, website text, domain text, phone_e164 text,
               brand text, confidence real, operating_status text, release text, licence_lines text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_trifecta_account(p_client_id);
  return query
    select p.id, p.name, p.category, p.address, p.city, p.state, p.postal, p.website, p.domain, p.phone_e164, p.brand, p.confidence,
           p.operating_status, p.release, p.licence_lines
    from private.place_records p where p.area = p_area order by p.name, p.id limit 1000;
end;
$$;
revoke execute on function public.place_records_for_area(bigint, text) from public, anon;
grant execute on function public.place_records_for_area(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the cron call

-- Returns the pg_net request id, or null when nothing was called. pg_net sends the request after the transaction commits. The timeout
-- covers a run (the route's maxDuration is 300 s).
create function private.call_outreach_worker() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'outreach_worker_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000);
end;
$$;
revoke execute on function private.call_outreach_worker() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('outreach-worker', '* * * * *', 'select private.call_outreach_worker()');
