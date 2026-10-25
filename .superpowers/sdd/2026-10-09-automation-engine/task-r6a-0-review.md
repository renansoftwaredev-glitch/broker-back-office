# Task R6a-0 review: Overture probe spike

Reviewed 2026-10-25. Branch `feat/lane2-r6a-0`, HEAD `83d92d82`, worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`. Nothing committed, switched or pushed by this review.

Report refs: `task-r6a-0-report.md` (R). Script refs: `scripts/spikes/overture-probe.ts` (S), line numbers of the committed file.

## What I checked and ran

- `git show --stat HEAD`: exactly two files, `scripts/spikes/overture-probe.ts` (+128) and `tsconfig.json` (+1/-1). `git diff 1a5195c6 HEAD -- package.json package-lock.json` is empty. `node_modules/@duckdb` is absent. Commit message matches the brief word for word.
- `npm run typecheck` in lane 2: exit 0; `tsc --listFilesOnly` lists 0 files under `scripts/spikes`, so the exclude works without the package.
- `npx eslint scripts/spikes/overture-probe.ts`: no output, exit 0.
- Re-derived every sum and ratio in R from its own tables (five-trade totals 4,173 / 2,634 / 1,561; the 2,548 / 1,481 / 974 open home-trade totals behind "about 2,500 / 1,500 / 970"; website rate 75.0 to 90.0%; email-field rate 22.4 to 36.9%; 3.3 times the sample; 29 s against 300 s). All agree. Every row also satisfies both <= open and both >= website + email - open.
- Not done (no installs allowed): the probe was not run, so the measured times, memory and counts are taken from R, not reproduced. The Overture and taxonomy URLs were not re-fetched.

## Findings

### Critical

None.

### Important

**I1. The Orlando box is not "Orange County" and the counts are not "upper bounds" (R:71, R:134, R:94; S:17).**
`-81.66,28.34,-81.07,28.8` takes in most of Seminole County: Sanford (28.80, -81.27), Lake Mary (28.76, -81.32), Oviedo, Winter Springs, Casselberry, Altamonte Springs and Longwood all fall inside it. It also cuts off Orange County's eastern strip (the county runs to about -80.9; Christmas is near -81.0). The report says boxes "reach into neighbouring counties at the edges" and calls every count an upper bound. For Orlando the over-reach is a county-sized block, not an edge, and the east cut-off means the number is not an upper bound for Orange. (From coordinates, not re-run. The Tampa Bay and Jacksonville boxes are close to their counties; Jacksonville takes in Orange Park, the north of Clay County, at the south-west corner.)
Failure scenario: R6a-5 takes "Orlando about 1,500, Orange County" as the Orange County default, plans coverage and reads the yield on that basis, and a later exact-county filter returns a different number with no explanation.
Fix (report wording only): rename the row "Orlando metro box (Orange plus most of Seminole)", say the counts are approximations in both directions, and keep the existing note that exact counties need a locality, postcode or Overture divisions filter.

**I2. Two memory and time statements contradict the report's own table (R:31, R:33).**
- R:31 says "the same statewide query took 6.7 s and 18.5 s" to show network variance. The table (R:26 and R:28) shows the 18.5 s run was the ad hoc streamed, no-temp-table variant, not the same query. The 23.5 s and 25.3 s runs also used 1 to 2 threads, which slows a read regardless of network.
- R:33 says "a memory limit or streaming does not lower it". At metro scale it does: Tampa Bay 256MB / 1 thread peaked at 483 MB against 594 to 628 MB at defaults (about 20% lower), and Tampa Bay streamed at 512MB / 2 threads peaked at 487 MB against 608 MB unstreamed (about 20% lower). Statewide the cut is about 10% (782 and 804 against 864). The sentence is true only as "barely, statewide".
Failure scenario: R6a-1 drops the memory limit and chunked reads as useless, when about 120 MB is the difference between 610 MB and 490 MB with Next's own memory still unmeasured on top. The streamed variant is not committed, so no one can reproduce the 487 MB or 804 MB figures.
Fix: reword R:31 to say the runs used different settings and one run per setting, so network noise and setting effects cannot be separated (the 300 s conclusion still holds: worst case 28.8 s). Reword R:33 to "limits and streaming cut metro peaks by about 20% and statewide by about 10%; none got statewide under 780 MB". Either commit the streamed variant as a `--stream` flag or say plainly the figures cannot be reproduced from the repo.

### Minor

**M1. Counting basis is mixed in the table and the method note is wrong (R:72, R:74 to 90; S:97 to 103).**
R:72 says counts use "primary (other trades, which give the same number)". The script counts website, email and both by hierarchy for every trade (S:101 to 103 have no `cat = t` guard), and plumbing differs by one row (543 against 544 Tampa Bay, 233 against 234 Orlando). The lawyer row shows "All rows 1,560" beside "Open 2,886", so open appears larger than all.
Fix: add a "Hierarchy rows" column, label the open and website columns "by hierarchy", and reword R:72.

**M2. "Open" counts missing status as open without saying how many that is (S:98, S:100 to 103; R:72, R:107).**
Only 12 of 954 Tampa Bay HVAC rows are permanently closed (1.3%) and 2 of the 5 sample rows have a null status, so "Open" mostly means "not known to be closed".
Failure scenario: R6a-5 reads 942 as confirmed trading businesses.
Fix: add `count(*) FILTER (WHERE operating_status = 'open')` as a column, or state in R:72 that "open" is "not marked permanently closed" and that most rows carry no status.

**M3. Counts are rows, not distinct sites or sendable leads (R:95).**
`r6-feasibility-sample.md` found 8 to 15% of Overture rows share a domain with another row (chains, lead-gen pages). "Open with website" and "both" therefore overstate leads for the coverage-plan defaults.
Fix: one line in R:95, or `count(DISTINCT regexp_extract(websites[1], ...))` in the probe.

**M4. "wall" excludes startup and library load (S:58, S:117; R:19 to 29).**
`t0` is set inside `main()`, after the top-level import of the 96 MB native binding and after `tsx` startup. The cold-start cost of that binding is one of the Vercel risks.
Fix: label the figure "run wall (excludes process start and module load)", or add `process.uptime()` to the TOTAL line.

**M5. `--cold` writes outside the repo and leaves it behind; the path is not escaped (S:66).**
`mkdtempSync(join(tmpdir(), "duck-ext-"))` creates a folder in the OS temp directory that is never removed. A temp path containing `'` would break the SQL or inject. Without `--cold`, `INSTALL httpfs` writes to DuckDB's default extension directory under the home folder, which the report does not mention. Local only, no secrets, and the release, trades, memory limit and threads are all validated before they reach SQL (S:35 to 42, S:61), so this is hygiene.
Fix: `rmSync` the folder in a `finally`, double any `'` in the path, and add one sentence to R about the home-folder write.

**M6. "No full download" is inferred, not measured (S:1 to 3).**
Nothing records bytes read. The only evidence is a wall time of 3.6 s to 29 s. `read_parquet` with a bbox filter and the S3 glob does not fetch the release, so the claim is very likely true.
Fix: say "inferred from wall time" in R, or log bytes read.

**M7. The Florida statewide counts do not say the box includes other states and sea (R:92; S:19).**
The code comment says so; the report line "29,305 rows by primary, 39,125 by hierarchy" does not. Fix: add "(includes south Georgia, south Alabama and offshore)".

**M8. Branch pushed to origin although the brief has no push step (R:3).**
Memory rule `keep-going` says pushes are asked for, and the brief says no Vercel preview deploy without Renan's yes (EN383). The Vercel project imports this repo. Many `feat/lane*` branches are already on origin, so this is probably routine, but R does not say whether a preview build was triggered.
Fix: add one line to R stating whether Vercel built the branch (or that no preview build runs for branches).

**M9. No timeout on the STAC `fetch` (S:50).** A stalled catalog hangs the spike forever. Fix: `fetch(url, { signal: AbortSignal.timeout(15_000) })`.

## Answers to the review questions

- **Measures what it claims?** Mostly. Peak memory is `process.resourceUsage().maxRSS` in KB (S:45), the process's own peak, DuckDB included, which is correct for a one-process run; it is not the Linux serverless figure (R:133 says so). Counts follow the queries: open = `coalesce(operating_status,'open') <> 'permanently_closed'`; website and email = first entry non-empty (S:101 to 103); the bbox keeps only places whose whole box is inside the area (S:87); the hierarchy filter reads the primary matches plus child ids, and `cat = t` separates the primary count (S:97). The count the brief asks for (primary) is the one printed on the area line (S:92). Wall time excludes load (M4).
- **Unsafe?** No secret, no `.env` read, no credentials (anonymous S3, region only), no whole-release download, no write into the repo. The only out-of-repo writes are DuckDB's extension folder and the `--cold` temp folder (M5).
- **Limits honest?** Vercel unverified: yes (R:34, R:130). Windows memory: yes (R:34, R:133). Box over-counting: stated, but wrong in kind for Orlando (I1). Dependency ruling, 96 MB binding, `serverExternalPackages`, `/tmp` extension folder and Next's memory not measured: all stated (R:36 to 39).
- **Figures agree?** Arithmetic yes. Two prose claims do not match the table (I2), and the table mixes bases (M1).
- **Decision (A, conditional)** is supported by the numbers and is correctly tied to the first Vercel preview run and the dependency ruling. No change needed there.

## Verdicts

Spec: ✅
Quality: changes needed
