# Task R6a-0 report: verify first and the Overture spike

Status: DONE_WITH_CONCERNS (updated after fix round 1, 2026-10-25). Lane 2, worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-r6a-0` (from `feat/automation-engine` 1a5195c6). Commit 1 is on origin; the fix-round commit is local only (see "Vercel preview builds" below).

This report describes the final script (commit 2). The first-commit measurements and counts it replaces are in "Fix round 1" at the end.

## Commits

- `83d92d82` chore(outreach): R6a-0 Overture probe script (spike, excluded from typecheck): `scripts/spikes/overture-probe.ts` and the `tsconfig.json` exclude (`["node_modules", "scripts/spikes"]`).
- `f2b08748` chore(outreach): R6a-0 fix round 1: probe clips to Overture county polygons, counts bytes read, safer --cold and STAC fetch: `scripts/spikes/overture-probe.ts` only.
- `package.json` and `package-lock.json` unchanged. The package was installed with `npm i --no-save @duckdb/node-api` (2.0.0-r.1, DuckDB v2.0.0) and removed again (`node_modules/@duckdb`) before each gate, so both gates ran without it.
- Nothing deployed by me; nothing read from `.env.local` or `.demo/login.md`; no subagents; no reports sent to other sessions.

## Runner decision: A (in the app), conditional

The brief's test is 300 s and 1 GB. Every run below is on this PC (Windows 11, Node v26.7.0), one run per row unless stated, release 2026-10-21.0, final script. "Run wall" starts inside `main()`: it excludes process start, `tsx` and the import of the native binding (process uptime is printed next to it and is 0.1 to 0.2 s longer). It includes reading the county polygons. "Peak RSS" is the whole process's peak (Node included; Node and tsx alone start at 77 to 93 MB).

| Scope | Settings | Run wall | Peak RSS | Fetched from S3 |
|---|---|---|---|---|
| Tampa Bay, 2 trades (3 runs) | default | 6.8 s, 7.7 s, 7.2 s | 662, 661, 709 MB | 113 to 114 MB |
| Tampa Bay, 2 trades | memory_limit 512MB, 2 threads | 12.9 s | 649 MB | 116 MB |
| Tampa Bay, 2 trades | 256MB, 1 thread | 19.7 s | 624 MB | 117 MB |
| Tampa Bay, 2 trades | 512MB, 2 threads, cold extension dir (httpfs + spatial install 1.5 s) | 13.8 s | 653 MB | 116 MB |
| 3 metros, 5 trades, one process | default | 15.2 s | 749 MB | 184 MB (587 requests) |
| 3 metros, 5 trades, one process | 512MB, 2 threads | 27.4 s | 708 MB | 181 MB |
| Florida statewide box, 5 trades (2 runs) | default | 7.0 s, 7.2 s | 894, 901 MB | 231 MB |
| Florida statewide, 5 trades | 512MB, 2 threads, cold extension dir | 26.2 s | 851 MB | 245 MB |
| Florida statewide, 5 trades | 256MB, 1 thread | 41.9 s | 791 MB | 247 MB |

- Time: the slowest run is 41.9 s against 300 s (about 7 times the room); every metro run is 6.8 to 27.4 s. Run-to-run spread at default settings is about 1 s on Tampa Bay; the constrained settings cost 2 to 6 times the time (one run per setting, so network noise and setting effects are not separated).
- Memory: a single metro area peaks at 624 to 709 MB; the three metros in one process reach 749 MB because the process peak accumulates across areas (so one area per call is lower). A statewide read peaks at 791 to 901 MB, about 88% of the budget at default settings. In the Tampa Bay run the peak is reached during the places scan (about 160 to 250 MB after the polygon step, 620 to 710 MB after the scan).
- What limits do: on the final script they cut peak memory by about 5 to 12% (Tampa Bay 662 to 624 MB at 256MB/1 thread; statewide 894 to 791 MB) and cost 2 to 6 times the time. None got statewide under 790 MB. (The first commit's lighter code path showed about 20% at metro scale; see Fix round 1.)
- **Loads on Vercel: unverified** (EN428 C20, EN383). Windows numbers are not the Linux serverless figure, and Next's own memory is not included.

What the decision rests on, and what flips it to B (monthly GitHub Action):
1. Run one area per call (the coverage plan's areas), never the whole state in one call; hold rows only in batches while writing them to Supabase.
2. The first Vercel preview run of the import itself (needs Renan's yes) must load the native binding and stay under 1 GB with Next's memory on top. If it fails either, choose B.
3. Needs the dependency ruling: `@duckdb/node-api`. The Linux x64 binding is 96 MB unpacked (`@duckdb/node-bindings-linux-x64` 2.0.0-r.1). It must stay out of the bundle (Next `serverExternalPackages`), and the function needs a writable directory for the two DuckDB extensions it downloads on a cold start (httpfs, and spatial for the county clip; 1.4 to 2.6 s here). Without `--cold`, `INSTALL` writes them once to DuckDB's default folder under the home directory. All unverified until a deploy.

No full download: the HTTP log shows what was fetched (table above). One Places part file in that log was 729,511,821 bytes; the whole Tampa Bay read fetched 113 MB in about 360 range requests.

## Verify first (URLs read 2026-10-25) and the release id used

| What | URL | Result |
|---|---|---|
| Getting data | https://docs.overturemaps.org/getting-data/ | Bucket `s3://overturemaps-us-west-2/`, path `release/<id>/theme=<theme>/type=<type>/*`, DuckDB `LOAD httpfs; SET s3_region='us-west-2'`, STAC catalog says it always points to the latest release |
| Release calendar | https://docs.overturemaps.org/release-calendar/ | Latest 2026-10-21.0 (schema v2.0.0); 2026-09-23.0 and 2026-09-23.1 are also v2.0.0; next proposed 2026-11-18.0, then 2026-12-16.0 (quarterly breaking release) |
| STAC catalog | https://stac.overturemaps.org/catalog.json | `"latest":"2026-10-21.0"`; children 2026-09-23.0, 2026-09-23.1, 2026-10-21.0 (the probe reads it, with a 15 s timeout, for its default release) |
| Places guide, "Taxonomy and categories" | https://docs.overturemaps.org/guides/places/ | `categories` removed in the September 2026 release; use `taxonomy` (`primary`, `hierarchy`, `alternates`) and `basic_category`; top-level categories 22 to 13, 209 added, 80 removed, 407 renamed, 482 reparented |
| Place schema | https://docs.overturemaps.org/schema/reference/places/place/ and https://docs.overturemaps.org/schema/reference/places/types/taxonomy/ | `taxonomy.primary` must equal the last entry of `taxonomy.hierarchy` |
| Taxonomy Explorer | https://docs.overturemaps.org/guides/places/taxonomy-explorer/ | Interactive (loads "2026 September (Canonical Taxonomy)"); links the CSVs below |
| Taxonomy list (used for the ids) | https://docs.overturemaps.org/taxonomy/2026-09-23.0/taxonomy.csv (2,302 rows; also `basic_categories.csv`, `taxonomy_to_legacy_categories.csv` in the same folder) | Ids below. A 2026-10-21.0 taxonomy folder does not exist (404), so the September taxonomy is current |
| County polygons | `s3://overturemaps-us-west-2/release/2026-10-21.0/theme=divisions/type=division_area/*` (columns `subtype`, `region`, `class`, `is_land`, `is_territorial`, `geometry`; read by the probe, not a docs page) | One `is_territorial` polygon per county (for coastal counties this is the polygon that includes coastal waters) |
| Not found | https://docs.overturemaps.org/schema/concepts/by-theme/places/ and `.../places/taxonomy/` | 404 (page moved) |

- **Release id used for every number: 2026-10-21.0** (confirmed as the STAC latest the same day).
- Places schema checked with `DESCRIBE` on the release: `taxonomy STRUCT(primary, hierarchy, alternates)`, `websites[]`, `emails[]`, `phones[]`, `operating_status`, `confidence`, `brand`, `bbox`, `addresses[]`. There is no `categories` column.

## Taxonomy ids (for `OVERTURE_TRADES`, R6a-2)

| Trade | `taxonomy.primary` id | Level and path | Match on |
|---|---|---|---|
| HVAC | `hvac_service` | 2: services_and_business > home_service > hvac_service | primary (no children) |
| Plumbing | `plumbing` | 2: ... > home_service > plumbing (one child: `backflow_service`) | primary, or hierarchy to include the child (1 Tampa Bay row) |
| Roofing | `roofing` | 3: ... > home_service > ceiling_and_roofing_repair_and_service > roofing | primary (no children). Sibling `ceiling_service` is not roofing |
| Electrical contractors | `electrician` | 2: ... > home_service > electrician | primary (no children). There is no "electrical contractor" id |
| Lawyers | `attorney_or_law_firm` | 2: services_and_business > legal_service > attorney_or_law_firm, with 24 children (`personal_injury_law`, `divorce_and_family_law`, ...) | **hierarchy contains**, not primary. In Tampa Bay only 1,560 of 3,100 law rows have this id as their primary; the rest carry a child id |

Each id returns rows in the data (counts below). Other ids seen but not requested: `building_contractor`, `electrical_supply_store` (a shop, not a contractor), `law_school` (education, not lawyers).

## Counts per trade and area (release 2026-10-21.0, final script)

**What each area is.** Each metro area is the exact county polygon(s) from Overture's division_area, not a rectangle (a rectangle cannot separate Orange County from Seminole): Tampa Bay = Hillsborough + Pinellas + Pasco counties; Orlando = Orange County only; Jacksonville = Duval County only. A place is counted if its point falls inside the polygon (a point exactly on an edge is excluded). Coastal counties use the polygon that includes coastal waters, so waterfront places are kept. The counts are exact for those counties as Overture draws them; "Orlando" does not include Seminole (Sanford, Lake Mary, Oviedo, ...) or Osceola (Kissimmee). The polygons' bounding box only prunes the scan. The Florida statewide figure is a plain box (-87.7,24.4,-79.8,31.1) with no clip: it also takes in south Georgia, south Alabama and offshore.

**What a number is.**
- Rows are places, not distinct businesses or sites. Chains, lead-gen pages and agents' pages share domains; the distinct-sites column counts distinct website hosts among open rows with a website (82 to 92% of those rows).
- "Open" = not marked permanently closed. A missing status counts as open. Only 71 to 88% of the open rows carry an explicit `open` (column "status open"); the rest have no status. So "open" means "not known to be closed", not "confirmed trading".
- "Website" = first `websites` entry present and non-empty; "email field" = first `emails` entry present and non-empty (the field itself; the sample found it unreliable, so it is not a confirmed address).
- Basis: "primary" columns count rows whose `taxonomy.primary` equals the trade id; every "hier" column counts rows with the trade id anywhere in `taxonomy.hierarchy` (for lawyers this includes the 24 child ids; for plumbing one extra row; the other trades have no children, so hierarchy = primary).

Tampa Bay (Hillsborough + Pinellas + Pasco; 5,680 hierarchy rows inside the polygons, 5,745 in their bounding box):

| Trade | Rows, primary | Rows, hier | Open, hier | Status open, hier | Open with website, hier | Distinct sites among those | Open with email field, hier | Open with both, hier |
|---|---|---|---|---|---|---|---|---|
| hvac_service | 941 | 941 | 929 | 686 | 812 | 687 | 333 | 310 |
| plumbing | 536 | 537 | 527 | 411 | 442 | 370 | 146 | 141 |
| roofing | 678 | 678 | 653 | 492 | 562 | 483 | 198 | 190 |
| electrician | 424 | 424 | 406 | 312 | 342 | 300 | 116 | 103 |
| attorney_or_law_firm | 1,560 | 3,100 | 2,884 | 2,457 | 2,537 | 2,093 | 1,054 | 1,032 |

Orlando (Orange County only; 2,859 hierarchy rows inside the polygon, 3,612 in its bounding box):

| Trade | Rows, primary | Rows, hier | Open, hier | Status open, hier | Open with website, hier | Distinct sites among those | Open with email field, hier | Open with both, hier |
|---|---|---|---|---|---|---|---|---|
| hvac_service | 335 | 335 | 328 | 232 | 273 | 244 | 117 | 107 |
| plumbing | 172 | 173 | 170 | 149 | 141 | 129 | 49 | 46 |
| roofing | 410 | 410 | 389 | 304 | 344 | 309 | 103 | 102 |
| electrician | 161 | 161 | 158 | 122 | 135 | 121 | 38 | 37 |
| attorney_or_law_firm | 932 | 1,780 | 1,661 | 1,401 | 1,471 | 1,309 | 605 | 588 |

Jacksonville (Duval County only; 1,858 hierarchy rows inside the polygon, 2,051 in its bounding box):

| Trade | Rows, primary | Rows, hier | Open, hier | Status open, hier | Open with website, hier | Distinct sites among those | Open with email field, hier | Open with both, hier |
|---|---|---|---|---|---|---|---|---|
| hvac_service | 230 | 230 | 228 | 169 | 200 | 180 | 72 | 70 |
| plumbing | 171 | 171 | 165 | 132 | 140 | 119 | 42 | 40 |
| roofing | 313 | 313 | 301 | 235 | 253 | 231 | 87 | 82 |
| electrician | 183 | 183 | 179 | 154 | 136 | 119 | 39 | 35 |
| attorney_or_law_firm | 516 | 961 | 910 | 795 | 793 | 689 | 311 | 307 |

- Five trades together, primary match: Tampa Bay 4,139, Orlando 2,010, Jacksonville 1,413. Florida statewide box: 29,305 by primary, 39,125 by hierarchy.
- Open rows in the four home trades (hier): Tampa Bay 2,515, Orlando 1,045, Jacksonville 873; with a website: 2,158, 893, 729. Lawyers (hier) open: 2,884, 1,661, 910.
- Website rate among open rows in the four home trades runs 76 to 88%; email-field rate 22 to 36% (HVAC highest). These are shares of places, not of distinct sites.
- For the R6a-5 coverage-plan defaults, use the "open with website" and "distinct sites" columns, not the raw row counts, and treat them as the ceiling before the finder and the yield gates.

## Five sample rows (Tampa Bay, hvac_service or plumbing, first five by id; phones masked here, the script prints them in full)

| id | name | website | phone | status | confidence | brand |
|---|---|---|---|---|---|---|
| 0030f543-4e55-46ce-8d81-550bca1db5a0 | Nuccio Heating & Air Conditioning Inc | https://nuccioac.com | 1813961xxxx | open | 0.92 | null |
| 004c6158-a8e6-4d8c-9c46-20650713cdf9 | Woodson Plumbing | https://woodsonplumbing.com/ | +1727966xxxx | null | 0.085 | null |
| 008508b2-9df6-4927-8e49-6583d1104431 | Amen Air, Inc. | null | 1727862xxxx | open | 0.92 | null |
| 009a9891-3d8a-42fb-8eb6-c5e7ce0161af | Century Plumbing | ratraceexit.net | +1727862xxxx | open | 0.55 | null |
| 00f5a1d5-96c9-4f7e-a9aa-d262d3df77a9 | Gulf Coast Air Systems | http://gulfcoastairsystems.com/ | 888928xxxx | null | 0.966 | null |

Things the rows show for R6a-2: phones come in mixed shapes (`+1727...`, `1727...`, `888...`), websites may lack a scheme (`ratraceexit.net`), `operating_status` is often null, `confidence` ranges from 0.085 to 0.97 (the 0.085 row has a website and a plausible name; the 0.55 row's website looks wrong for a plumber), and `brand` was null on all five.

## Gate (after fix round 1)

- `npm run typecheck`: pass (exit 0) with `scripts/spikes` excluded and the package not installed.
- `npm run lint`: 0 errors, 2 warnings, both in `.superpowers/sdd/.../design/mock-src/*.mjs` (existing, not in this task's files).
- Extra: the probe alone type-checks clean with the package installed (strict, `noUncheckedIndexedAccess`), and `npx eslint scripts/spikes/overture-probe.ts` is clean.
- Not run (not in this task's gate): unit, integration, e2e, build. No e2e lock taken.

## Probe usage

```
npm i --no-save @duckdb/node-api
npx tsx scripts/spikes/overture-probe.ts --area tampa-bay --trades hvac_service,plumbing
npx tsx scripts/spikes/overture-probe.ts --area all --trades hvac_service,plumbing,roofing,electrician,attorney_or_law_firm
  --area tampa-bay | orlando | jacksonville | florida | all (the three metros)
  --release <id> (default STAC latest)  --memory-limit 512MB  --threads 2  --cold (fresh extension dir)
```

It prints the release, DuckDB version, start RSS, extension install time, then per area: the county polygons used, rows in the box and inside the area, wall split into polygons, places scan and clip, peak RSS after the polygon step and after the scan, the per-trade table (columns prefixed `prim_` or `hier_`) and (first area) 5 rows; then run wall, process uptime, peak RSS, DuckDB memory, spill, requests and MB fetched from S3, and a verdict line against 300 s / 1 GB. `--cold` uses `%TEMP%\overture-probe-ext`, emptied at the start of each `--cold` run; Windows locks the loaded extension files, so the script cannot remove it at the end and says so (delete the folder by hand if wanted).

## Open issues and concerns

1. Vercel is unverified (by ruling); the decision to use A depends on the first preview run of the import, which needs Renan's yes.
2. Statewide memory (791 to 901 MB) sits near the 1 GB budget before Next's own memory is added. Per-area runs (624 to 709 MB) are the safe shape.
3. The dependency ruling is still needed (`@duckdb/node-api`, 96 MB Linux binding, `serverExternalPackages`, writable extension directory for httpfs and spatial).
4. Peak memory is the process's peak RSS on Windows; Linux serverless will differ.
5. Overture's email field is not a confirmed address (sample finding, not re-tested here).
6. Texas was not measured (EN416).
7. **A Vercel preview build ran for the pushed branch** (next section).

## Vercel preview builds (review M8)

Pushing `feat/lane2-r6a-0` triggered a Vercel Preview deployment for `83d92d82`: GitHub shows a "Vercel" commit status "Deployment has completed" (success) and a Preview deployment created 2026-10-25T18:54:50Z; Preview deployments also exist for other pushed commits (`1a5195c6`, `d3e0ca93`), so every pushed branch gets one. I did not know this when I pushed (the task said to push and also not to deploy). The spike script is not part of the app and nothing invoked a function, so **"loads on Vercel" is still unverified**, but a preview build of this branch does exist, against the spirit of EN428 C20. The fix-round commit `f2b08748` has **not** been pushed, so no second preview build was triggered. Whether to push is Renan's or the coordinator's call.

# Fix round 1

Review: `task-r6a-0-review.md` (Spec ✅, Quality: changes needed). Commit `f2b08748`, `scripts/spikes/overture-probe.ts` only. Gate: typecheck exit 0, lint 0 errors (same 2 existing warnings). Not pushed (see above).

## What changed, per finding

| Finding | Change |
|---|---|
| I1 Orlando box | A rectangle cannot hold Orange County without most of Seminole, so the metro areas are no longer rectangles: the probe reads the county polygons from Overture's division_area (`subtype='county'`, `region='US-FL'`, `is_territorial`; it throws unless it finds exactly one per requested county), uses their bounding box only to prune the scan, then clips places with `ST_Within`. Tampa Bay = Hillsborough + Pinellas + Pasco, Orlando = Orange County, Jacksonville = Duval County. The spatial extension is now required. The report says what each area covers; counts are exact for the polygons, and "upper bound" is no longer claimed anywhere. |
| I2 contradictions | Run table rebuilt from the final script with each figure tied to its row and settings; the "6.7 s and 18.5 s" network-variance claim is gone (the two runs differed in settings). The memory sentence now says limits cut peaks by about 5 to 12% on the final script and about 20% on the first commit's lighter path. The streamed variant is not committed; its figures are listed below as ad hoc and not reproducible from the repo. |
| M1 basis | Every column is labelled primary or hier; the lawyer row shows primary and hier rows side by side; the method note no longer says "same number". |
| M2 null status | A null status counts as open (stated), and a "status open" column gives the explicit-`open` share (71 to 88% of the open rows; the remainder have no status). |
| M3 rows vs sites | A distinct-sites column (distinct website hosts among open rows with a website, 82 to 92% of those rows) and a line saying rows are places. |
| M4 wall | Labelled "run wall (excludes process start and module load)" in the script and the report; process uptime is printed beside it. |
| M5 `--cold` | The extension folder is one fixed folder inside the OS temp dir (`overture-probe-ext`), the path is quote-escaped in the SQL, it is emptied at the start of each `--cold` run, and a removal at the end is attempted. On Windows that removal fails while the process holds the loaded extension files (seen in testing), so the script prints a one-line note instead of erroring. I deleted the folders my earlier runs left (`duck-ext-*` and `overture-probe-ext`). Report also says non-cold runs write the extensions once to DuckDB's default folder under the home directory. |
| M6 no full download | Measured, not inferred: the script counts HTTP requests and bytes from DuckDB's HTTP log (113 MB for Tampa Bay, 181 to 184 MB for three metros, 231 to 247 MB statewide; one Places part file is 729.5 MB). |
| M7 Florida box | The report and script comment say it takes in south Georgia, south Alabama and offshore. |
| M8 Vercel | Checked with `gh`: a Preview deployment was built for the pushed commit (section above). The fix-round commit was not pushed. |
| M9 STAC timeout | `fetch(..., { signal: AbortSignal.timeout(15_000) })`. |

## Corrected Orlando counts (Orange County; first commit used a box that held Orange plus most of Seminole)

| Trade | Rows (primary), first commit box | Rows (primary), Orange County polygon | Open, hier, now | Open with website, hier, now |
|---|---|---|---|---|
| hvac_service | 460 | 335 | 328 | 273 |
| plumbing | 233 | 172 | 170 | 141 |
| roofing | 602 | 410 | 389 | 344 |
| electrician | 228 | 161 | 158 | 135 |
| attorney_or_law_firm | 1,111 | 932 | 1,661 | 1,471 |
| five trades, primary | 2,634 | 2,010 | | |

The old Orlando figures were 19 to 47% too high (five trades: 31%) because the box held most of Seminole. Tampa Bay and Jacksonville change too, because their rectangles were also replaced by the counties' own polygons:

| Area | HVAC, box then polygon | Plumbing | Roofing | Electrician | Lawyers (primary) | Five trades (primary) |
|---|---|---|---|---|---|---|
| Tampa Bay | 954 to 941 | 543 to 536 | 688 to 678 | 428 to 424 | 1,560 to 1,560 | 4,173 to 4,139 |
| Jacksonville | 262 to 230 | 191 to 171 | 350 to 313 | 196 to 183 | 562 to 516 | 1,561 to 1,413 |

## Superseded first-commit measurements (box-only code, no spatial extension, no clip; reproducible from `83d92d82`)

- Tampa Bay, 2 trades, default (3 runs): 3.6 to 4.4 s, 594 to 628 MB. 512MB/2 threads: 8.7 s, 608 MB. 256MB/1 thread: 5.9 s, 483 MB (about 20% below default). Cold extension dir, 512MB/2: 6.4 s, 537 MB.
- Three metros, 5 trades: 7.3 s, 709 MB. Florida statewide, 5 trades: default 6.7 s, 864 MB; 512MB/2 cold 23.5 s, 835 MB; 256MB/1 thread 25.3 s, 782 MB.
- Ad hoc streamed variant (a throwaway script, not committed, so **not reproducible from the repo**): statewide default 18.5 s, 804 MB; statewide 512MB/2 28.8 s, 805 MB; Tampa Bay 512MB/2 7.0 s, 487 MB (about 20% below the unstreamed 608 MB).
- The new code is slower and heavier than the first commit (the polygon read adds about 3 s and the geometry column plus the spatial extension add peak memory); the decision (A, conditional, one area per call) is unchanged on the new numbers.
