# Task R6a-2 review: import runner, outreach job registry, licence-file parsers

Reviewed: `feat/lane2-r6a-2` at 9250f88b (base 1e3c27b7) in `Worktrees\lane2`, against `task-r6a-2-brief.md`, the plan's Global
Constraints, spec rev 8 ("The import runner", "Licence records import"), R6a-0's probe (`scripts/spikes/overture-probe.ts`) and R6a-1's
migration. Read: the whole package diff, the probe's SQL, `src/lib/sync/worker.ts` (`bearerMatches`), the audit worker route and
`private.call_audit_worker`, `test-override.ts`, `admin-client-guard.test.ts`, Next's `serverExternalPackages.md` and `maxDuration.md`.

What I ran (lane 2's stack, 563xx; no reset, no full suite, no network):
- `npx supabase test db supabase/tests/outbound_imports.test.sql`: 45/45.
- Offline DuckDB check on the pinned 1.5.6-r.1 binding (`duckdb_functions()`, `duckdb_settings()`, `duckdb_extensions()`): `list_contains`
  and `list_has_any` both exist; `enable_geoparquet_conversion` is `true` by default; `json` and `parquet` are built in; `httpfs` and
  `spatial` are not installed; the instance options the code passes are accepted; `count(*)::INT` reads as a JS number, BIGINT as a string.
- Three mutants (files restored, worktree clean afterwards; table at the end).

## Spec compliance

| Brief item | Status |
|---|---|
| 1. `/api/outreach-worker`: POST, secret header, `maxDuration` per the runner, dispatcher over `jobs/index.ts`, `Job` shape, time budget, one job's error isolated | Done. `JOBS` is `Partial<Record<JobName, Job>>` (see concern 4). |
| 2. `import` job: `importOverture` upserting by Overture id and replacing an area's rows per release; DBPR construction and electrical (CAC, RA, CMC, RM; CFC, RF; CCC, RC from DBPR's code page), TSBPE RMP (phone flagged), TDLR by API with a 1 s delay (name, licence, county); no owner phone, mailing address or full owner name; resumable per (area, trade) with `private.import_chunks` | Done (signature gains `admin`, `deadline`, `options`). |
| 3. California deferred, no Excel dependency | Done. |
| 4. pg_cron `outreach-worker` every minute, Vault URL and worker secret | Done, the audit pattern exactly (timeout 300 s). |
| 5. Runner B files only if R6a-0 chose B | A chosen; `scripts/import-places.ts` added as EN430's runner-agnostic entry, no workflow file. Acceptable. |
| Data: migration `outbound_imports` (chunks, cron, the two service-role import functions, `place_records_for_area` re-created from its newest body with the access check first); `@duckdb/node-api` exact and two weeks old; `serverExternalPackages`; `/tmp` extension directory; one import call per area | Done. 1.5.6-r.1 published 2026-09-28 (27 days). `place_records_for_area` re-created from `20261025192817_outbound_core.sql`, its only body on lane 2 and in the Automations worktree (lane 1's newest migration, `20261025213333_round_robin_groups`, sorts before `20261025230225`). |
| Rules: fetches only through `testBase` overrides with fixtures; TDLR's CSV never fetched; Texas rows import while Texas prospecting is off | Done. |
| Tests: unit parsers (with Review Focus 1's parsing half), integration import job, pgTAP grants; Step 1's named pins | Done, with the gaps in M7. Integration written after the job (concern 3). |
| Report: rows from fixtures, runner used | Done. |

Nothing required is missing. Extras are justified in the report (decision 9).

## Findings

### Important

**I1. A place can belong to one area only, so overlapping areas silently move rows from one area to the other.**
`supabase/migrations/20261025230225_outbound_imports.sql:170-171` (`on conflict (source, source_id) do update set ... area =
excluded.area`), over R6a-1's `unique (source, source_id)` (`20261025192817_outbound_core.sql:61`).
Coverage-plan areas are free `{key, name, state}` entries (R6a-1 checks only their shape), and `overtureArea` accepts any "... County".
Scenario: Trifecta has a "Tampa trades" run with `tampa-bay` (Hillsborough + Pinellas + Pasco) and adds a second run, or a second area in
the same run, `pinellas` ("Pinellas County"), both HVAC. The `pinellas:hvac` chunk upserts every Pinellas HVAC place that `tampa-bay:hvac`
already imported and rewrites its `area` to `pinellas`. From then on `place_records_for_area(..., 'tampa-bay')` and R6a-5's pull ("the
current area of the coverage plan", spec step 1) miss about a third of Tampa Bay's HVAC businesses, with no error. Each month the rows
flip to whichever chunk ran last. The per-release delete (line 183) does not help: it only sees rows still labelled with its own area.
Fix (smallest): make the key per area. In this migration drop R6a-1's constraint and add `unique (source, area, source_id)`, and change
the conflict target to `(source, area, source_id)`. The per-release delete then works per area unchanged. R6a-5's dedupe (domain, then
phone, spec step 3) already handles one business in two areas. The brief says "upserts place_records by Overture id", so the
controller should confirm this reading. The alternative is to refuse overlapping areas when a run is saved, but that cannot be checked
without the polygons.

### Minor

**M1. The registry runs `import` first, and the comment says the opposite.** `src/lib/outreach/jobs/index.ts:21-23, 33`. The comment
says "a job that can use the whole budget (import) takes what the ones before it left", but `import` is the first key, and "append-only"
means every later job (find, expire, callback, dnc, release, health, gates, poll, grading) comes after it. `runJobs` iterates
`Object.entries` in insertion order. Scenario: during the weekly licence window, each overlapping invocation holds a different source's
chunk until about 210 to 240 s. Every later job in those invocations then gets 30 s or less, or is listed `late`, for as long as the
window lasts (`poll` and `dnc` included). Invocations whose import has nothing to claim return at once, so the delay is minutes, not
hours, but the first later task will inherit the wrong order. Fix: one line in `runJobs`, running `import` last (for example, sort
`Object.entries(jobs)` so `import` comes last), plus a unit test that a fake `import` job runs after a fake `find` job.

**M2. A failed Overture chunk stays failed for about 30 days, even for a new area with no earlier rows.** Migration line 97
(`on conflict ... do update set planned_at = now()` keeps `failed`) and `import_due`'s `overture` flag (lines 76-79: due only when the
pair was not planned for 30 days). Three tries 10 minutes apart cover a 20-minute window. Scenario: a new area is added. Its chunks are
claimed during a 20-minute S3 or extension-repository outage (or on the first deploy before DuckDB loads), fail `OVERTURE_READ` three
times, and the run gets no candidates until the pair is planned again 30 days later. A new Overture release does not wake it either,
because planning is keyed on the 30 days. No Health signal exists yet. The report's decision 3 assumes "the previous release's rows
stay", which is not true for a new area. Fix: in `import_chunks_plan`, re-queue a failed chunk whose `updated_at` is more than a day old
(`status = 'queued', failures = 0`). Also make `import_due.overture` true for a wanted pair whose newest chunk is `failed` and more than a
day old. Add one pgTAP case. Also say in go-live section 3 how to re-queue failed chunks by hand after fixing an `OVERTURE_READ` deploy.

**M3. A licence chunk resumes by row index into a file that may have changed, and the final delete then removes what it skipped.**
`src/lib/outreach/jobs/import.ts:134, 143` (re-download, then `rows.slice(progress)`), with the delete at migration lines 220-222. DBPR is
refreshed weekly and TSBPE daily. TDLR's `$offset` paging over `:id` has the same problem when the dataset changes between pages or runs.
Scenario: the TSBPE chunk pauses at the deadline after 500 rows. The next run downloads a newer file in which 3 licences moved into rows
0-499, so they are never written. The last batch deletes every row with `imported_at < started_at`, and those 3 licences are gone for a
week. A related gap: the empty-file guard catches only zero rows, so a truncated download that still parses replaces the board with
part of it. Fix: for DBPR and TSBPE, ignore `progress` and write the whole file each claim (upserts are idempotent, and about 60 batches
fit in one run). Optionally refuse a file that parses to less than half of the board's current row count (`IMPORT_SHORT_FILE`). For TDLR,
accept the risk and note it.

**M4. The 1-second TDLR gap holds within one process only.** `import.ts:165-172` (`lastTdlrRequest` is module state). The migration
comment (line 6) says the crawl delay "holds". Scenario: run 1 pauses a TDLR chunk at its deadline, and an overlapping invocation on
another instance claims it at once and sends its first request about 100 ms after run 1's last answer. Fix: wait `TDLR_DELAY_MS` before
the first request of every claimed chunk (one line at the top of `tdlr()`), then keep the module clock between pages.

**M5. One malformed website fails the whole (area, trade) chunk.** `src/lib/outreach/sources/overture.ts:59-60`. The URL parser accepts
hostnames longer than 253 characters (checked: a 312-character host parses). The domain then breaks `place_records.domain`'s check
(<= 253), the 500-row batch fails `DB_23514`, the third try fails the chunk, and that trade is missing from the area for the release.
Fix: in `site()`, return null when `url.hostname.length > 253`, and add a case to "values are cut to the table's limits".

**M6. The STAC read takes a path the probe never ran, with no explicit timeout.** `overture.ts:146, 162`. The probe read STAC with
`fetch` and a 15 s timeout. The job reads it with DuckDB's `read_json` over httpfs. That path needs a HEAD and a GET the catalog host
must answer, falls back on httpfs's own timeout and retries (up to about two minutes of the run while STAC is down, every minute,
concern 5 of the report), and installs and loads `spatial` only to read one JSON file. Fix: `latestRelease()` uses
`fetch(STAC, { signal: AbortSignal.timeout(15_000) })` as the probe did. With the test root set, read `<root>/catalog.json` with
`readFileSync`. DuckDB then loads only for the scan.

**M7. Fetch timeouts are not bounded by the run.** `src/lib/outreach/sources/licences/index.ts:36` (120 s for every request). A TDLR page
or the 47 MB DBPR file started at 239 s can outlive `maxDuration = 300`. The function is killed, the lease runs out, and the run counts
as a failed try (three of them fail the chunk `CHUNK_LOST`). Fix: pass the deadline to `fetchLicence` and use
`AbortSignal.timeout(Math.min(120_000, deadline + 50_000 - Date.now()))`.

**M8. Test gaps the mutants show.** (a) `import_due`'s `licences` flag with `k.source <> 'overture'` removed: 45/45 still pass, because
no case plans only Overture chunks. If that predicate broke, the licence files would wait up to a week after each monthly plan. Add a case
that plans only an Overture chunk and expects `licences: true`. (b) `parseDbpr` with `primary !== "C"` removed: 8/8 still pass, because
the NULL & VOID fixture row is also dropped by its empty secondary status. Give it secondary `A`, or add a row with primary `X` and
secondary `A`. (c) The one-import-per-process flag (`import.ts:209-213`) and `START_MARGIN_MS` are not tested. The flag also has a small
race: `due` checks it but `run` does not set it until after `due`'s await. Optional: set it in `due`.

**M9. Runner B would fight the app's own import.** `scripts/import-places.ts:18-19` and `docs/go-live.md` section 3. If the first
deploy shows runner A cannot load DuckDB and runner B is added, the app's `import` job keeps planning and claiming Overture chunks every
minute. It fails them `OVERTURE_READ` three times, and the monthly script then finds them `failed` and imports nothing (it plans with
`on conflict` and never re-queues). Fix (when B is added, and noted in go-live section 3 now): take `overture` out of the job's sources
(an env flag or a one-line code change) and re-queue the release's failed chunks before the script's first run.

## The implementer's concerns

1. **The live Overture path never ran; 1.5.6 versus 2.0.0.** Valid, and the first staging deploy remains the check. I compared the SQL
   with the probe. The county polygon query (`subtype = 'county'`, `country = 'US'`, `region = 'US-<state>'`, `is_territorial`,
   `names.primary IN (...)`), the bbox prune, `ST_Within`, `hive_partitioning = 1` and `s3_region` are the same.
   `list_contains(hierarchy, id)` replaces `list_has_any(hierarchy, [ids])` and exists in 1.5.6 (checked offline). GeoParquet conversion
   is on by default in 1.5.6 (checked), so `geometry` reads as GEOMETRY once `spatial` loads, as in the probe. The instance options are
   accepted (checked). Differences that remain unmeasured:
   - the clip is now one query with a correlated `EXISTS`, where the probe materialised the scan first (same result; the plan, time and
     memory are not re-measured);
   - one scan per (area, trade), where the probe did one per area (up to 5 times the S3 reads, flagged by the ponytail note);
   - the STAC read moved into DuckDB (M6);
   - whether `httpfs` and `spatial` builds for v1.5.6 exist on the extension repository, and how Overture's current GeoParquet encoding
     reads in 1.5.6, cannot be checked offline.

   A cheap hardening for the deploy: also pass `home_directory: tmpdir()` to `DuckDBInstance.create`, because serverless runtimes often
   have no usable home directory (the secret directory defaults under it). SQL injection and path traversal: none. The release is
   checked by `RELEASE_ID` before any SQL or path, the state by `^[A-Z]{2}$`, counties and the root go through `lit()` (DuckDB string
   literals treat only `'` specially), taxonomy ids are constants, bbox numbers are checked finite, and the root is test-only (refused in
   production by `testBase`).
2. **TSBPE columns and the DBPR layout are unverified.** Valid; most failure modes are loud. A missing TSBPE column fails
   `IMPORT_BAD_FILE`. A DBPR code or status column in another position parses to zero rows and fails `IMPORT_EMPTY_FILE`, keeping last
   week's rows. A silent case remains: if the address, expiry or Alternate Lic# columns shift, rows import with wrong values. A cheap
   guard: use `alternate` only when it matches `^<code>\d+$`, otherwise code plus number. During the same real-file look, also confirm
   what DBPR calls "Address Line 1-3". If DBPR labels it the mailing address of record, the never-import-a-mailing-address rule applies,
   as it did for TSBPE's address. The spec lists it as the business address [M], so the code follows the spec today.
3. **Integration test written after the job.** A process deviation. The substitute evidence is acceptable: the TDLR-gap failure it
   caught and four killed mutants. My pgTAP mutant on the per-release delete was killed too. No action.
4. **`JOBS` is a Partial.** Acceptable. A full `Record` would need nine stub jobs that do nothing, and `JobName` keeps the keys typed.
   What matters more is the order (M1).
5. **`licence_records.trade` added.** Justified and safe. TDLR's per-type replacement needs it, the parsers know it, and the table was
   empty everywhere: R6a-1 never filled it, and nothing has gone to staging (EN383), so `not null` without a default cannot fail. Note it
   in the spec's "Licence records import" line when the spec is next revised.

## Checked and fine

- Route: `bearerMatches` compares SHA-256 digests with `timingSafeEqual` (constant time), the secret is trimmed, 500 when unset, 401
  otherwise, GET 405 (other methods 405 by Next), a 240 s budget inside `maxDuration = 300`, the admin client made inside the `try`,
  failures logged as codes only. `runJobs` catches each job's `due` and `run`, and lists jobs past the deadline as `late`.
- DuckDB: no static import in `src` (unit-pinned), dynamic import only in `sources/overture.ts`, `serverExternalPackages` set, the Linux
  x64 binding in the lockfile, the extension and spill directories under `os.tmpdir()`, autoinstall and autoload off.
- Privacy: DBPR's Licensee Name is never read. TDLR's request names only five fields, and the parser keeps no phone or address. TSBPE's
  person-name and address columns are dropped, and its phone is flagged. `owner_first_name` is never filled. The unit and integration
  pins check keys and MARKER values.
- Chunks: one claim at a time under an advisory lock, one running chunk per source, a 6-minute lease longer than the function, every
  write under the lease (null otherwise), progress saved per batch, three tries. Re-running the same release is idempotent. The new
  release is upserted first and older rows are deleted only in the last batch, so readers never see an empty area (only a short mix of
  two releases).
- Cron and Vault: the same as `call_audit_worker`, revoked from every API role, `cron.schedule` idempotent.
- Grants: the seven entry points are service role only, security definer with an empty `search_path` (pgTAP-pinned).
  `place_records_for_area` is authenticated only, with `require_client_access` first, then OB018 (pinned by position and regex).
- Admin-client guard: the route is on the allow-list, every `admin` use in `src/lib/outreach/**` is pinned, and the rest of the lead
  engine never imports the admin module. Route lists: the session list and `API_ROUTES` both list `/api/outreach-worker` as
  secret-guarded.

## Mutants I ran

| Mutant | Result |
|---|---|
| `place_records_import`'s per-release delete without `and p.category = v.trade` (pgTAP, function replaced inside the test transaction) | Killed: tests 27 and 43 |
| `import_due`'s `licences` flag without `k.source <> 'overture'` (pgTAP) | **Survived**, 45/45 (M8a) |
| `parseDbpr` without `primary !== "C"` (`npx vitest run tests/unit/outreach/licences.test.ts`) | **Survived**, 8/8 (M8b) |

Spec: ✅
Quality: changes needed
