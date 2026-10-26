# Task R6a-2 report: import runner, outreach job registry and licence files (lane 2)

Status: **DONE_WITH_CONCERNS**. Worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-r6a-2`, BASE origin
`feat/automation-engine` 1e3c27b7 (unchanged at the gate's start, so no rebase). Stack: Supabase 563xx (AI_CRM_Platform_Lane2), app 3200.

## Commits

| Commit | Subject |
|---|---|
| 9250f88b | feat(outreach): R6a-2 import runner, outreach job registry and licence-file parsers |

Pushed: `feat/lane2-r6a-2` to origin at 9250f88b (a Vercel preview build may follow, accepted by EN431). Nothing merged, nothing deployed, no
staging command run. Nothing read from `.env.local` or `.demo/login.md` (the test runner and demo scripts load `.env.local` themselves, as
always). No subagents, no reports to other sessions.

## Runner used: A, in the app (EN430)

- One runner-agnostic function per area box, `importOverture(admin, area, trades, release, deadline)` in `src/lib/outreach/jobs/import.ts`,
  with two thin entry points: the `import` job of the worker registry (POST `/api/outreach-worker`, every minute by pg_cron) and
  `scripts/import-places.ts` (runner B's entry; no `.github/workflows` file, per EN430).
- `@duckdb/node-api` **1.5.6-r.1**, exact (`package.json`; `.npmrc` has `save-exact`). npm registry (`npm view @duckdb/node-api time`,
  read 2026-10-25): 1.5.6-r.1 published **2026-09-28T17:59:06Z** (27 days before 2026-10-25). The newer 1.5.6-r.2 (2026-10-20) and
  2.0.0-r.1 (2026-10-21, `latest`, the version R6a-0 measured with) are under two weeks old, so not used. It brings DuckDB **v1.5.6**, whose
  node binding has `parquet`, `json`, `icu` and `core_functions` built in (checked with `duckdb_extensions()`); `httpfs` and `spatial` are not
  built in and are installed on a cold start. `npm audit --omit=dev`: 0 vulnerabilities.
- `next.config.ts`: `serverExternalPackages: ["@duckdb/node-api"]` (read `node_modules/next/dist/docs/.../serverExternalPackages.md` and
  `maxDuration.md` first). The build's trace for `/api/outreach-worker` (`route.js.nft.json`) lists the native `duckdb.node` binding (187
  DuckDB files; on this PC the win32 one); `/api/audit-worker`'s trace lists none.
- DuckDB is imported only inside the read (`await import("@duckdb/node-api")` in `sources/overture.ts`); a unit test fails if any `src` file
  imports it at a module's top level. The instance is created with `autoinstall_known_extensions` and `autoload_known_extensions` off,
  `extension_directory = <os tmpdir>/duckdb-extensions` and `temp_directory = <os tmpdir>/duckdb-spill` (on Vercel, `/tmp/...`). Production
  then runs `INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region = 'us-west-2'` (R6a-0's settings).
- `maxDuration = 300` on the route; the dispatcher's budget is 240 s; no chunk is claimed in a run's last 30 s.

## What was built

### Migration `supabase/migrations/20261025230225_outbound_imports.sql` (made with `npx supabase migration new outbound_imports </dev/null`)

- `private.import_chunks`: one row per (source, area, trade, release); sources `overture`, `dbpr_construction`, `dbpr_electrical`, `tsbpe`,
  `tdlr`; `spec` (Overture: `{state, counties}`), status `queued|running|done|failed`, `progress` (source rows written: the resume point),
  `written`, `failures`, `locked_until` (the lease while running, the retry wait while queued), `error_code`, `planned_at`, `started_at`,
  `done_at`. No API grant.
- `private.licence_records` gains `trade` (not null; `hvac|plumbing|roofing|electrical`). The table had no rows anywhere (R6a-1 never filled it).
- Service role only (security definer, `search_path = ''`, revoked from public, anon and authenticated, granted to service_role):
  - `import_overture_wanted()`: the coverage-plan areas and our trades of Trifecta's own prospecting runs that are not Done
    (`private.is_trifecta_account`), never a client in Deleted (EN100) or a demo agency.
  - `import_due()`: `{chunks, licences, overture}`: a claimable chunk; no licence chunk planned for 7 days (weekly); a wanted (area, trade)
    without an Overture chunk planned for 30 days (monthly).
  - `import_chunks_plan(p_parts)`: queues each part once; planning it again only refreshes `planned_at` (a done chunk stays done).
  - `import_chunk_claim(p_sources)`: an advisory lock, then the oldest queued chunk (past its retry wait) or one whose lease ran out, leased
    6 minutes; never a second running chunk of the same source (one DuckDB scan at a time; TDLR's crawl delay holds across runs). A lease
    that ran out counts a failed try; the third fails the chunk (`CHUNK_LOST`).
  - `import_chunk_stop(p_chunk, p_lock, p_error default null)`: no error (the run's time is up): queued again at once, not counted; an
    error: queued with a 10-minute wait and counted; the third fails it.
  - `place_records_import(p_chunk, p_lock, p_rows, p_progress, p_done)`: under the lease only (else null, nothing written); upsert by
    `(source, source_id)` (an id twice in one batch counts once); release, area and category (the trade) come from the chunk; a changed
    website drops the old pre-screen; the last batch deletes the area's rows of that trade from an earlier release and marks the chunk done.
  - `licence_records_import(...)`: the same under the lease; the board is the chunk's source; a TDLR chunk writes only its licence type's
    trade; the last batch deletes the board's (TDLR: the trade's) rows imported before this chunk's first write (`started_at`).
- `public.place_records_for_area(p_client_id, p_area)` dropped and created again (its return type changes; one signature) from its newest
  body: `require_client_access` first, then `require_trifecta_account` (OB018), capped at 1,000; it now also returns address, postal, domain,
  brand, confidence, release and `licence_lines` (the sources' credits). Grants restated (authenticated only).
- `private.call_outreach_worker()` (Vault `outreach_worker_url` and `worker_secret`, trimmed; null while either is missing; timeout 300 s),
  revoked from every API role; `cron.schedule('outreach-worker', '* * * * *', ...)`.

### TypeScript

- `src/lib/outreach/jobs/index.ts`: `JOB_NAMES` (the plan's ten), `JobName`, `Job = {due(now, admin), run(admin, now, deadline)}`,
  `JobReport`, `JOBS` (holds `import`), `runJobs(admin, now, deadline, jobs = JOBS)`: each job in order, `due` then `run`, a throw from
  either recorded as that job's code (`ProviderError` code, `DB_<sqlstate>`, else `UNEXPECTED`) and logged with the code only; jobs not
  reached in time are listed `late`.
- `src/lib/outreach/jobs/import.ts`: `importJob`, `importOverture`, `runChunks` (claims and runs chunks until none or the deadline; batch 500;
  pauses between batches at the deadline; a failure is stopped with its code), `overtureWanted`. Licence chunks are planned weekly, named by
  the planning date; TDLR one chunk per licence type, pages of 5,000, a second after each answer before the next request (a module-wide
  clock, so it holds across chunks). A file that parses to no rows fails `IMPORT_EMPTY_FILE` and never replaces last week's rows. A module
  flag keeps one import per process (ponytail note). An Overture planning failure (STAC) is reported and the licence chunks still run.
- `src/app/api/outreach-worker/route.ts`: POST with `Authorization: Bearer <WORKER_SECRET>` (trimmed, the audit worker's pattern), 401 /
  500 "Outreach worker not configured" / 500 "Outreach worker failed" (code only logged); GET 405.
- `src/lib/outreach/sources/overture.ts`: `TRADES`, `Trade`, `OVERTURE_TRADES` (R6a-0's ids: `hvac_service`, `plumbing`, `roofing`,
  `electrician`, `attorney_or_law_firm`), `PlaceRecordInput`, `overtureRowToPlace(row)` (skips `no_id`, `closed`
  (`permanently_closed`), `no_name`, `no_trade`; the trade from anywhere in `taxonomy.hierarchy`; website cut to its origin, no scheme read
  as https, non-http(s) dropped; domain without `www.`; US phones only, E.164 through `normalizePhone`; region `FL` or `US-FL`; emails as
  lower-case hints; the sources' `dataset: license` lines; every value cut to the table's limit), `overtureArea({key, name, state})` (the
  three R6a-0 metros, or one county named "... County"), `latestRelease()` (STAC `latest`), `readOverture(area, trade, release)`.
- `src/lib/outreach/sources/licences/{index,florida,tsbpe,tdlr}.ts`: `LicenceRow`, `licenceUrl`, `fetchLicence` (codes
  `IMPORT_UNREACHABLE`, `IMPORT_HTTP_<status>`), `parseDbpr(csv, 'construction'|'electrical')`, `parseTsbpe(csv)`, `parseTdlr(rows)`,
  `tdlrUrl(type, offset, limit)`. No California parser and no Excel dependency (EN428 C19).
- `src/lib/contacts/phone.ts`: `normalizeUsPhone` (the file's own rule: every libphonenumber function lives there).
- `src/lib/connectors/test-override.ts`: `OVERTURE_BASE_URL` (no vendor origin: the real source is `s3://`) and `LICENCE_BASE_URL`
  (vendor origins `https://www2.myfloridalicense.com`, `https://tsbpe.texas.gov`, `https://data.texas.gov`); set to a closed local port in
  `vitest.config.ts`, `vitest.integration.config.ts` and `playwright.config.ts`; `.env.example` and the go-live variable row list them.
- `scripts/import-places.ts`: runner B's entry (newest release, each wanted area through `importOverture`, counts printed). Not run (it
  would reach S3).
- `docs/go-live.md`: section 3 (the Vault secret, what the job does, the 300-second function, the **first staging deploy check** for
  runner A and what fails it), the `outreach-worker` cron row, the two test-only variables.
- `src/lib/database.types.ts`: regenerated.

## Licence files and fields (Verify first, URLs read 2026-10-25)

| What | URL | Used |
|---|---|---|
| DBPR construction licensee file and its layout | https://www2.myfloridalicense.com/construction-industry/public-records/ | file `/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv` (the page links it with a double slash, `extracts//CONSTRUCTIONLICENSE_1.csv`; the import asks for the single-slash path); "File Layout Information": Board Number, Occupation Code, Licensee Name, Doing Business as Name, Class Code, Address Line 1-3, City, State, Zip, County Code, License Number, Primary Status, Secondary Status, Original Licensure Date, Effective Date, Expiration Date, Blank, Renewal Period, Alternate Lic# |
| DBPR electrical licensee file | https://www2.myfloridalicense.com/electrical-contractors/public-records/ | `/sto/file_download/extracts/lic08el.csv`, same layout; "NULL & VOID, delinquent and involuntarily inactive records are not included" |
| DBPR codes | https://www2.myfloridalicense.com/about-us/understanding-dbpr-codes/ | HVAC CAC (0601), RA (0614), CMC (0606), RM (0620); plumbing CFC (0604), RF (0617); **roofing CCC (0603), RC (0616)**; electrical EC (0801), ER (0805); alarm EF, EG, EY, EZ (not imported); statuses C current, A active; county codes 11-77 in DBPR's own order (23 Dade, 39 Hillsborough, 65 St. Johns, 66 St. Lucie, 67 Santa Rosa, 77 Washington) |
| TSBPE lists | https://tsbpe.texas.gov/free-licensee-list/ | RMP file `https://tsbpe.texas.gov/download-csv/RMP/`, "Tables are updated daily", no column list on the page |
| TDLR dataset metadata | https://data.texas.gov/api/views/7358-krk7.json | "TDLR - All Licenses", resource `7358-krk7`; columns read: `license_type`, `license_number`, `business_county`, `business_name`, `license_expiration_date_mmddccyy` (the owner, mailing and telephone columns exist and are never asked for) |
| Overture place schema | https://docs.overturemaps.org/schema/reference/places/place/ | `names.primary`, `taxonomy.{primary,hierarchy}`, `websites`, `emails`, `phones`, `addresses[].{freeform,locality,postcode,region,country}`, `operating_status`, `confidence`, `brand.names.primary`, `sources[].{dataset,license}` |
| npm registry | `npm view @duckdb/node-api time` | the version dates above |

Column positions not on any page come from the feasibility sample's own scripts (in this session's scratchpad, `scripts/sample.py`,
`reverse.py`): the construction file read with `header=false`, the occupation letters (CAC ...) in the second column, DBA in the fourth,
status C/A in the 14th and 15th, the full licence number (e.g. `CAC1810001`) in the 21st (Alternate Lic#); TSBPE's header names
`LICENSE_NBR`, `PLUMB_COMPANY`, `PHONE`, `CITY`, `LIC_STATUS = 'Current'`, and `COUNTY` (the sample report). I did not download any licence
file: a file download needs Renan's yes.

What each parser keeps (and never keeps):
- DBPR: current and active licences of our trades; business name = the "Doing Business as" name only (the Licensee Name is the licensed
  person's full name: never imported); address = lines 1-3, city, state and zip; county by code; expiry; licence number = Alternate Lic#,
  else code + number. No phone (the file has none).
- TSBPE: current licences; company name, licence number, county, phone (E.164, `phone_personal: true`). The address and the plumber's own
  name columns are not imported. A file without `LICENSE_NBR`, `PLUMB_COMPANY` and `LIC_STATUS` is refused (`IMPORT_BAD_FILE`).
- TDLR: A/C Contractor (hvac) and Electrical Contractor (electrical) rows only; name, licence, county, expiry. No phone, no address.
- `owner_first_name` is never filled: no source has a verified first-name column.

## How the fixture stands in for S3

`tests/integration/mocks/outreach-data.ts` `overtureFolder(release, rows)` writes a local folder laid out as the bucket is:
`<folder>/catalog.json` (STAC's shape, `latest` = the release) and `<folder>/release/<id>/theme=places/type=place/part-0.parquet`, written
by DuckDB (`COPY (SELECT * FROM read_json(...)) TO ... (FORMAT parquet)`) from `tests/fixtures/outreach/overture-tampa.json` (12 rows in
Overture's own column shape). The test sets `OVERTURE_BASE_URL` to the folder; `latestRelease` and `readOverture` then make the same DuckDB
calls on it (`read_json` of the catalog, `read_parquet(<root>/release/<id>/theme=places/type=place/*, hive_partitioning = 1)` with the same
column list, trade filter and order) with no extension installed or loaded. The rows stand for one area's already clipped scan, so the
county polygons (`division_area`) and the `ST_Within` clip, which need the spatial extension, are skipped in that mode. The licence mock is
one HTTP server answering DBPR's, TSBPE's and the portal's own paths (it pages TDLR by `$offset`/`$limit`, filters by `$where` and keeps only
the `$select` fields, as the portal does). Nothing in unit or integration tests reaches the network.

## Rows imported from the fixtures (integration run)

- Places, area `tampa-bay`, release 2026-10-21.0, the run's trades hvac and plumbing: **7 imported** (hvac 4: Cool Breeze Air Conditioning,
  Gulf Air Systems, Bayside Comfort, Ybor HVAC; plumbing 3: Woodlawn Plumbing, Backflow Pros (a `backflow_service` child), Harbor Drain &
  Plumbing); **3 skipped** (closed 1, no_id 1, no_name 1); the roofer and the law firm are not the run's trades.
- Licences: **15** (DBPR construction 6: CAC, RA, CMC hvac, CFC, RF plumbing, CCC roofing, with a general contractor, a NULL & VOID and an
  inactive row dropped; DBPR electrical 2: EC, ER, with an alarm licence, an inactive row and the header dropped; TSBPE 2 (the expired one
  dropped); TDLR 5: 3 A/C, 2 electrical (a journeyman's licence not asked for)). Texas rows imported with Texas prospecting off (EN416).
- The job's report: `{planned: 7, done: 7, paused: 0, failed: 0, rows: 22, skipped: {closed: 1, no_id: 1, no_name: 1}}`.
- A second release (one place dropped, one renamed) replaced the area's rows: 6 rows, all 2026-11-18.0, the same id kept for the renamed
  place, the dropped one gone.

## Tests and failing-first evidence

| Test | Seen failing first | Then |
|---|---|---|
| `tests/unit/outreach/{licences,overture,jobs}.test.ts`, `tests/unit/api/outreach-worker-route.test.ts` | all 4 files failed (`Cannot find package '@/lib/outreach/sources/...'`, modules missing) | 24 tests pass (licences 8, overture 7, jobs 5, route 4) |
| jobs.test "DuckDB is loaded only inside the import" | failed on the `serverExternalPackages` check before `next.config.ts` had it | pass |
| licences.test TDLR request encoding (a space as `%20`, the `$` names as they are) | failed against the first `URLSearchParams` build (`%24where=...A%2FC+Contractor`) | pass |
| overture.test "a function that cannot load DuckDB fails the chunk as OVERTURE_READ" | written after the code; mutant (no catch on the dynamic import) fails it | pass |
| `supabase/tests/outbound_imports.test.sql` (45) | `npx supabase test db supabase/tests/outbound_imports.test.sql`: Bad plan, 0 of 45 ran (`private.import_chunks` does not exist) | 45/45 |
| admin-client-guard "the outreach worker calls the service role only for the import's definers" | failed with the 26 unpinned uses listed | 20/20 in the file |
| proxy-matcher route list, go-live cron list, describe reason scan | each failed once the route, the job and `CHUNK_LOST` existed | pass |
| `tests/integration/outreach-imports.test.ts` (6) | **written after `jobs/import.ts` (deviation from the brief's step order).** Its first run: 5 passed and the TDLR delay test failed (consecutive requests 492 ms apart: the clock started at the request, and a slow connection shortened the gap the server saw); fixed by starting the clock at the answer | 6/6 |
| the same file, mutants (`scratchpad\r6a2\mutants.sh`) | resume from 0 instead of `progress`: killed (rows 3, want 1); no empty-file guard: killed; TDLR `$select` with `owner_name,owner_telephone`: killed; no TDLR delay: killed (5 ms gap) | restored, 6/6 |
| pgtap-guard (gate unit run) | failed: the agencies delete must stand alone in its guard block | the platform-table deletes moved to a second guarded block; 168/168 |

Unit pins the brief names: `parseDbpr maps CAC to hvac and drops NULL & VOID rows`; `parseTsbpe keeps the phone with personal: true`
(`phone_personal`); `parseTdlr has no phone or address`; `no parser output contains an owner phone or mailing address key` (exact key set,
no owner/mailing/name keys, and none of the fixtures' MARKER owner, mailing, licensee-name or owner-phone values in any output);
`overtureRowToPlace skips malformed rows with reasons` (closed, no_id, no_name, no_trade, a query string and path cut to the host, a
non-US phone to null); `the registry runs only due jobs and isolates one job's throw`.

Integration: the job imports the Tampa fixture and the licence files (counts above; TDLR never asked for owner, mailing, telephone or
address fields; no MARKER value stored; the TSBPE phone flagged); re-running the same release changes no rows (ids included); a new release
replaces the area's rows; a chunk interrupted mid-way (a test trigger fails its second batch once) resumes from its last batch and writes
only the remaining row; TDLR pages at least a second apart; a licence file that fails (503) or gives nothing keeps last week's rows.

pgTAP (45): no API grant on `import_chunks`; the seven entry points service role only, definer, empty search_path; the cron call grant and
schedule; `call_outreach_worker` null without its Vault URL; `place_records_for_area` checks access first and returns the new columns;
`licence_records.trade` not null; wanted areas (not done runs, not a client account's, not a deleted client's, not a demo agency's); due
flags; planning once; claims (oldest, 6-minute lease, one running chunk per source, TDLR alone); the lease refusal; upsert, release/area/trade
from the chunk, pre-screen kept or dropped, progress, per-release replacement; failed try, retry wait, third failure, pause, lost lease
twice; licence upsert, per-board replacement, TDLR per-trade replacement; Trifecta's own account reads the area, a client account gets
OB018; the service role runs the entry points.

## Gate

Lock `Worktrees\e2e.lock` ("lane 2 Task R6a-2 (outbound imports) gate"): waited while lane 1 held it (R5c-1 gate, from 18:31:40), taken
atomically at 19:47:59 when free, released at 20:21:41 after the reruns below.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 new pack versions seeded) |
| test:db | 167 files, **8180/8180** PASS; rerun under the lock after the guard fix: 8180/8180 |
| unit | gate run 306 files, 6458/6459 (the pgtap-guard test above); fixed and rerun under the lock: **6459/6459** |
| int (verbose: `LEDGER\task-r6a-2-int.log`) | 90 files, **935/935** (1,419 s) |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two existing `.superpowers` mock-src files) |
| build | pass (`/api/outreach-worker` listed) |
| gen:types | no diff (and none after the commit) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |
| e2e | none (per the brief) |

## Newest-body pins (EN428 C24), checked at dispatch

- Re-created: `public.place_records_for_area` from `20261025192817_outbound_core.sql` (its only body; `grep` of `supabase/migrations/`).
- Called, not re-created: `private.is_trifecta_account`, `private.require_trifecta_account` (`20261025192817_outbound_core.sql`),
  `private.require_client_access` (`20261009064258_client_assignments.sql`), `private.set_updated_at`.
- Migration order (EN13): `20261025230225_outbound_imports` sorts after lane 1's `20261025172501_google_write_back`. Lane 1's R5c-1
  `*_round_robin_groups` is not on origin yet: whichever merges second re-stamps if it sorts earlier. No overlap in functions.

## Decisions and deviations

1. **`JOBS` is `Partial<Record<JobName, Job>>`**, not `Record<JobName, Job>`: only `import` exists, and a full record would need nine stub
   jobs. Each owner task adds its entry.
2. **`licence_records.trade`** added (R6a-1's table): the parsers map codes to trades, and a TDLR chunk replaces only its trade's rows.
3. **Chunks**: Overture per (area, trade) and release (spec); DBPR and TSBPE one per file; TDLR one per licence type. Licence chunks are named
   by the planning date. A failed Overture chunk of a release is not tried again until a new release or a hand reset (monthly data; the
   previous release's rows stay).
4. **`place_records.category` holds our trade key** (`hvac`, `law`, ...), set from the chunk; the Overture taxonomy id is not stored.
5. **Areas**: R6a-0's three metros by key, or one county named "... County" in the area's state. Any other area is planned with no counties
   and its chunks fail `OVERTURE_AREA` (visible, and not planned again every minute).
6. **Drafts count**: a run's areas import from Draft on (the New run preview, R6a-7, needs the rows); only Done runs are left out.
7. **TSBPE address and the owners' first names are not imported** (column names unverified; the address may be personal).
8. **The integration test was written after `jobs/import.ts`** (the brief's step 4 before step 5); its failing-first evidence is the TDLR
   delay failure it caught and the four killed mutants.
9. Files outside the brief's list: `src/lib/outreach/sources/licences/index.ts` (the shared row and fetch), `src/lib/contacts/phone.ts`
   (`normalizeUsPhone`), `tests/unit/api/outreach-worker-route.test.ts`, `tests/unit/proxy-matcher.test.ts` (EN285 route list),
   `tests/unit/automation/describe.test.ts` (the reason scan skips `outbound_imports`: `CHUNK_LOST` is a chunk's code), the three test
   configs, `.env.example`, `next.config.ts`, `package.json`, `package-lock.json`, `scripts/import-places.ts`.

## Concerns

1. **The production Overture path is unexecuted**: httpfs and spatial install, the S3 read, the county polygons, the bbox prune, the
   `ST_Within` clip and the STAC read over https run in no test and were not run by me (they reach the network and download DuckDB
   extensions). The SQL is R6a-0's probe's, which ran on DuckDB 2.0.0; this task pins 1.5.6 (two-week rule), so R6a-0's time and memory
   figures are not re-measured on it. The first staging deploy (Renan's yes, EN430) is the check; `docs/go-live.md` section 3 says how
   (and that `OVERTURE_READ` there means runner B).
2. **TSBPE's header names** other than the sample's six are unverified (I did not download the file). A changed or different header
   fails `IMPORT_BAD_FILE` at the first weekly import instead of importing nothing.
3. **DBPR**: the construction file is assumed headerless (as the sample read it; a header row is skipped anyway), the occupation letters in
   the second column, and the single-slash download path (the page links a double slash). Unverified against the live file.
4. DuckDB's `memory_limit` is left at its default (R6a-0: limits cost 2 to 6 times the time for 5 to 12% less memory); the 47 MB DBPR file
   is parsed from one string (row by row, keeping only our rows).
5. While Overture planning is due and STAC fails, each minute's run tries STAC again (one request a minute; the licence chunks still run).
6. Shared append-only files touched (`test-override.ts`, `admin-client-guard.test.ts`, `docs/go-live.md`, `.env.example`, the test configs,
   `proxy-matcher.test.ts`, `describe.test.ts`): small merge conflicts with lane 1 are possible.
7. A Vercel preview build of the pushed branch may run (EN431, accepted); it runs no import.

## What still needs a real account or a person

- Staging and production: the Vault secret `outreach_worker_url` (go-live section 3) and `private.platform_settings.own_agency_id`
  (R6a-1's step), then a prospecting run in Trifecta's own account naming an area.
- The first staging deploy, with Renan's yes: confirm `/api/outreach-worker` answers 200 and the area's Overture chunks finish `done`
  (DuckDB's native module and its two extensions load in the function, under its memory). If not: runner B (the GitHub workflow and one
  repository secret, Q8).
- A look at the real TSBPE RMP header and the DBPR construction file's first rows (a download, Renan's yes) to confirm the column names and
  positions above.

# Fix round 1 (review `task-r6a-2-review.md`: Spec ✅, Quality: changes needed; Ruling EN437)

Commits (rebased onto origin `feat/automation-engine` 5d077f74; hashes after the rebase): **5965b046** fix round 1, **5f5ca3b9** the live
check's parser fix; the first commit is now **75120ebc**. The migration `20261025230225_outbound_imports.sql` was edited in place (it was
never on feat).

## What changed, per finding

| Finding | Change |
|---|---|
| I1 | `private.place_records` is unique on `(source, area, source_id)` (R6a-1's `place_records_source_source_id_key` dropped); the upsert's conflict target is the same, and it no longer rewrites `area`. A place in two coverage areas keeps a row in each; R6a-5 dedupes across areas through the seen ledger. |
| M1 | `runJobs` runs `import` last, whatever its place in the registry (a stable sort); the comment says so. |
| M2 | A chunk notes when it failed (`done_at`, set by `import_chunk_stop` and by the claim's `CHUNK_LOST`). `import_due.overture` is true for a wanted pair whose chunk failed more than a day ago; planning it again re-queues it with `failures = 0`. go-live section 3 gives the SQL to re-queue failed chunks by hand. |
| M3 | A licence chunk keeps its file's SHA-256 (`import_chunks.file_sha256`, returned by the claim). The same file goes on from `progress`; a different one starts over from row 0, and `licence_records_import(..., p_file_sha256)` restarts `started_at`, so the cut-off pass's rows that left the file go at the end. The last batch replaces the board's rows only when the import holds at least half of them; otherwise it returns -1, the board keeps its rows and the chunk fails `IMPORT_SHORT_FILE`. TDLR's `$offset` paging risk is noted in the code (ponytail). |
| M4 | `private.import_runner` (one row) with `import_run_take(p_seconds)` and `import_run_release(p_token)` (service role only): a database lease rather than a session advisory lock, because every PostgREST call is its own transaction. The job runs only while it holds the lease (330 s); runner B's script takes it for its whole run. The process flag is now checked and set before any await. Every TDLR chunk's first request waits a full second. |
| M5 | A website host longer than 253 characters skips that row (`bad_website`), never the chunk's batch. |
| M6 | `latestRelease()` fetches STAC with a 15 s timeout (the probe's way); with the test root it reads `<root>/catalog.json`. DuckDB loads only for a scan. |
| M7 | `fetchLicence(url, deadline)`: the timeout is `min(120 s, deadline + 50 s - now)`, at least 1 s. |
| M8 | pgTAP: an Overture-only plan leaves `licences: true`. The DBPR fixture's NULL & VOID row has secondary `A`. Unit: the process flag (a second run while one runs returns `{skipped: "busy"}`, the import is not due meanwhile, the lease is let go at the end) and the 30 s claim margin (29 s: no claim; 31 s: one). |
| DuckDB home | `home_directory: tmpdir()` with the extension and spill folders. |
| DBPR addresses | No street line is imported: `address` is "CITY, ST ZIP", with the county from its code. |
| M9 (carried) | go-live section 3: if runner B is added, the job's Overture chunks are turned off first and the release's failed Overture chunks re-queued. |
| Script | `scripts/import-places.ts` takes `--area`, `--name`, `--state`, `--trades` and `--release`, holds the import lease, and prints wall time and peak memory. |

Concerns 3 and 4 above are answered by the live check (the layout matches; the 47 MB parse now runs in 1 MB chunks). Concern 5 is answered
by M6 (STAC by fetch with a 15 s timeout). Concern 1 is answered locally (below), not on Vercel.

## Failing first (EN413), on 9250f88b with the new tests

Unit (`npx vitest run tests/unit/outreach`), 9 failing before the code:
```
× DuckDB keeps its home, its extensions and its spill files in the OS temp folder    expected [ { …(4) } ] to deeply equal [ { …(5) } ]
× import runs last, after the jobs registered after it    expected [ 'due:import', 'run:import', …(4) ] to deeply equal [ 'due:find', 'run:find', …(4) ]
× one import per process: a second run while one runs does nothing    Test timed out in 5000ms (the second run went on)
× without the import lease the run touches nothing    expected { planned: +0, done: +0, …(5) } to deeply equal { skipped: 'another import runs' }
× parseDbpr maps CAC to hvac and drops NULL & VOID rows    (the street line in the address)
× parseDbpr never keeps a street line ...    expected { state: 'FL', …(10) } to match object { …(2) }
× a licence request's timeout is bounded by the run's deadline    expected 120000 to be less than or equal to 60000
× a website whose host is longer than a domain can be skips that row    expected { …(15) } to deeply equal { skip: 'bad_website' }
× the newest release is read from STAC with fetch and a 15 s timeout, never through DuckDB    (OVERTURE_READ: DuckDB, mocked to fail, was loaded)
```
pgTAP (`supabase/tests/outbound_imports.test.sql`, 60 planned): the file stopped at `relation "private.import_runner" does not exist`.
Run without the lease section (a scratch copy, deleted after): failed tests 2 (the entry points), 18 and 20 (M2: due again, re-queued),
36 (I1: `have: pinellas:2026-10-21.0`, `want: pinellas:2026-10-21.0,tampa-bay:2026-10-21.0`), 39 and 44 (`done_at` on failure), and it
died at the new `licence_records_import(..., p_file_sha256)` signature (M3).

Integration (`tests/integration/outreach-imports.test.ts`), 3 failing before the code:
```
× TDLR is read a page at a time, at least a second between requests    expected [ +0, 993 ] to deeply equal [ 1000, 1000 ]
× a licence file that changed since its chunk was cut off is written again from its first row    expected [ 1, 3 ] to deeply equal [ 1, 5 ]
× a licence file far shorter than the board's rows never replaces them    expected [ 1, +0 ] to deeply equal [ +0, 1 ]
```
Live check: `parseDbpr reads the file in chunks of at most 1 MB` failed (`chunkSize` undefined) before the chunked parse.

Mutants for the review's survivors and the M8 gaps (`scratchpad\r6a2\mutants2.sh`, each reverted): `parseDbpr` without `primary !== "C"`:
killed (`parseDbpr maps CAC to hvac and drops NULL & VOID rows`); the process flag removed from `run`: killed; `START_MARGIN_MS = 0`:
killed; `import_due`'s licences flag counting Overture chunks: killed (pgTAP test 12).

After the code: `tests/unit/outreach` 36/36 (the route's file 4/4), admin-client guard 20/20 (four new pinned uses: `import_run_take`,
`import_run_release`, `withImportLease`, `importRun`), integration 8/8, pgTAP 60/60. The full gate is in `merge-r6a-2-report.md`.

# Live check (Ruling EN437; Renan's yes of 2026-10-25, relayed by the coordinator)

Against lane 2's **local** database only (`http://127.0.0.1:56321` and the local service key, passed explicitly; `.env.local` not read).
Nothing touched staging.

## The DBPR downloads

| File | URL | Size | Rows |
|---|---|---|---|
| Construction | https://www2.myfloridalicense.com/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv (HTTP 200, no redirect) | 47,154,311 bytes | 263,858 |
| Electrical | https://www2.myfloridalicense.com/sto/file_download/extracts/lic08el.csv (HTTP 200, no redirect) | 4,036,629 bytes | 20,297 |

Each went into its own new, empty folder in the OS temp directory (`%TEMP%\r6a2-dbpr-construction-FQTfNG`,
`%TEMP%\r6a2-dbpr-electrical-l1jiUu`), was read only by scripts kept in the scratchpad with the paths as arguments, and was **deleted with
its folder after the check**. DuckDB's downloaded extensions (`%TEMP%\duckdb-extensions`) and spill folder were deleted too. TSBPE was not
downloaded.

## The real DBPR layout against the parser

- No header row. **22 columns** on every row (the 22nd is empty; the fixtures now carry it). Column 1 the board (`06`, `08`), column 2 the
  occupation letters (CAC, RA, CMC, RM, CFC, RF, CCC, RC; EC, ER), columns 14 and 15 the primary and secondary status, column 12 the county
  code (11 to 77 in Florida; 0 and 7xx out of state, imported with no county), column 18 the expiry as MM/DD/YYYY, column 21 the Alternate
  Lic#. This is what the parser reads: **it matches**.
- Our codes are almost all `C/A` (current, active); `C/I`, probation and suspension rows are left out. The Alternate Lic# is code plus
  digits for all but a few (an "A" form, such as `CBCA05721` for CBC 1105721, kept as DBPR writes it).
- Kept by the app's parser: construction **31,725** (hvac 13,190: CAC 10,533, CMC 2,288, RA 298, RM 71; plumbing 8,640: CFC 8,084,
  RF 556; roofing 9,895: CCC 9,425, RC 470), electrical **13,012** (EC 11,536, ER 1,476). Every kept row has an expiry and nearly every
  one a business ("Doing Business as") name; 29,024 and 10,922 have a Florida county. Every address is "CITY, ST ZIP": no street line.
- **Found and fixed:** parsing the 47 MB file as one string grew the process to 2.8 GB (papaparse) and failed under a 384 MB heap. In 1 MB
  chunks it peaks near 300 MB (commit 5f5ca3b9, with a test).

## The imports

| Import | Command | Wall | Peak memory | Rows |
|---|---|---|---|---|
| Overture, Tampa Bay (Hillsborough, Pinellas, Pasco), release 2026-10-21.0, DuckDB 1.5.6-r.1, httpfs and spatial installed cold | `npx tsx scripts/import-places.ts --area tampa-bay --trades hvac,plumbing --release 2026-10-21.0` | 30.6 s | 625 MB | hvac **929**, plumbing **527** (1,456); 22 closed skipped |
| DBPR construction and electrical (the downloaded files served at DBPR's paths through `LICENCE_BASE_URL`) | the import's `runChunks` under the import lease | 7.0 s, then 2.8 s after the fix | 2,836 MB, then **464 MB** after the fix | dbpr_construction **31,725**, dbpr_electrical **13,012** |

The places match R6a-0's counts exactly (open rows 929 and 527; with a website 812 and 442). Peak memory is the whole process (Node, tsx
and DuckDB) on this PC (Windows), not Vercel.

## Tampa Bay places that matched a Florida licence

Exact match of the normalised business name (upper case, `&` as AND, punctuation and spaces dropped, a trailing LLC, INC, CO, CORP,
COMPANY, LTD, LLP, PA or PLLC dropped) against the DBPR "Doing Business as" names of the same trade:

| Trade | Places | Matched, any Florida county | Matched, licence in Hillsborough, Pinellas or Pasco |
|---|---|---|---|
| hvac | 929 | 480 (52%) | 409 (44%) |
| plumbing | 527 | 275 (52%) | 220 (42%) |

A lower bound, as the sample said (21-52% by exact name); R6a-4 confirms by a licence number on the business's own site.
