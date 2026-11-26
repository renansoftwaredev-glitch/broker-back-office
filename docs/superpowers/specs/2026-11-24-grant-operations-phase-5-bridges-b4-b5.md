# Grant Phase 5 bridges B4, B5 and B6 (design and plan)

Date: 2026-11-24. Branch `claude/grant-operations-p5`, after the merge of `merge/grant-p3` that holds Phase 4.
Source rows: dependency map B4 and B5, contracts C-2 and C-5 (`2026-11-16-grant-platform-contracts-v1.md`), Phase 4's contract §12 on C-2 and C-5.

Renan's rules that bind here: decide from facts and log each decision; design for an operator who knows nothing about grants; every feature is a
whole flow (where results land, who is told, what comes next); client-facing words promise nothing and name no tool (FC32).

## B4. The released client package becomes the version the client approves

### The flow

1. An owner or admin presses "Release to the client" on Phase 4's Release page (`releaseToClient`, `src/lib/actions/grant-release.ts`). It builds the package,
   stores it as a workspace document of kind `platform_export`, and moves the application to `client_review`.
2. NEW: the same action then registers that stored document as the application's newest version and fingerprints it. The version reads as approved
   inside the agency, by the same person, with the release note.
3. The staff see it on the application page, under Versions, as "Client package" with the name and the fingerprint of the file the client gets (B4-k) and
   "Approved inside the agency". The guide's next step is Phase 5's own: ask the client for approval, record it, submit, record the outcome.
4. When the writing goes back to drafting (the client asked for changes) and is released again, the new package is a new version that replaces the old one,
   and any approval of the old one stops counting (already so in `grant_version_begin`).

### Decisions

- **B4-a. The database registers it, in one function.** New `public.grant_version_from_release(p_application_id bigint, p_export_id bigint) returns bigint`
  (security definer, empty search_path, authenticated only): reach (42501), owner or admin (GR113's code stays Phase 4's; use GR004 as Phase 5's admin
  refusals do), workspace active (GR014), application at `client_review` and not on the outside track (22023), and the export is this application's proposal's `client_package`,
  `consumed_at` set, with its `grant_document_id`, and no newer consumed package exists (22023). It then calls the same code as `grant_version_begin`
  (`platform_export`, the export's document). Calling it again for an export already registered returns the same version id (idempotent), so a retry is safe.
  `grant_version_begin` itself refuses a `platform_export` unless the export id and document match a consumed client package of this application's proposal, so
  no caller can pass a made-up export. Cost if wrong: one function to change.
- **B4-b. A released version is approved inside the agency by the release** (C-2 v1.1). After the fingerprint is set, the action calls
  `grant_version_internal_approve` with the release note. A refusal there (GR516 cannot happen with a note; GR513 ineligible) leaves the version
  registered, says so in plain words, and the existing "Approve inside the agency" button does it later. The release is never undone.
- **B4-c. A failed registration never fails the release.** The release returns ok with `version: "pending"` and the words "The package was released. Open the application and press Use the
  released package." The Versions section shows that button whenever the application is at `client_review` on the platform track and its newest consumed
  package has no version. Owners and admins press it; staff see "An owner or admin needs to use the released package." Fix round 1: in an archived workspace the page
  says so instead (M5); the Release page names the button only while it is there (M6); My grant work lists the package for owners and admins at once, and the daily
  reminder names it once, a day after the release (M7, B4-o). Another admin who presses it never gives the releaser's note: the version is then registered, and an
  incomplete checklist asks that person in their own words (S I-2, B4-n).
- **B4-d. `export_ref` becomes `bigint` with a foreign key** `(workspace_id, export_ref) references public.grant_exports (workspace_id, id)`. Phase 5 is not on any
  live database, so no data moves; the migration refuses loudly if a non-numeric value exists. `registerVersion`'s `exportRef` becomes a number. Contract C-2 goes to
  1.2 and its change log says so.
- **B4-e. The C-2 stand-in goes.** A client package is live data only (`grant_exports_package_live_check`, GR102), so a test-data fixture can no longer be a
  `platform_export`. `tests/fixtures/grants/phase4/export.json` and its seed step are removed; the tests that used it build a real released package
  (Phase 4's live test helpers) or keep an `outside_upload` where the source does not matter. Cleanup deletes the `grant_exports` row with the
  `grant_documents` row (ruling P4-L).
- **B4-f. The outside upload on the platform track stays possible** (staff may still upload a final file by hand at `client_review`), as today. Fix round 2 (M-f): a
  file uploaded by hand after a release is then the client's file, so that release can no longer become a version (`private.grant_release_export`, 22023 hint
  `package`, the rule `private.grant_package_waiting` reads) and no page offers "Use the released package" (`releasedPackageOf` gives none; the Release page names
  no button) until that file is withdrawn. Cost if wrong: an owner withdraws the upload to use the release. Fix round 3: "Use the released package" says that
  refusal in the database's own words (m4), and `grant_version_begin` returns a release's own version first, whatever came after it, as
  `grant_version_from_release` does (m5).
- **B4-g. Uploading or releasing never submits anything** (Q1). The words on the page say the client approves and submits.

- **B4-h (added while building). A released package's registration tells no one it waits for approval**: the release approves it, so `grant_version_fingerprint_set` skips that notice
  for a platform export; the approval tells the lead "Get the client's written approval next." Cost if wrong: when the approval is refused (B4-b), the other owners and admins
  learn of it from the page and the daily reminder (2 days), not at once.
- **B4-i (added while building). Between a second release and its registration, the old version takes no approval**: a trigger on `grant_client_approvals` refuses (GR504) the client's
  approval of a version registered before the newest release while that release's package is no version, and the page offers "Use the released package" first. Cost if
  wrong: one trigger to drop. A file uploaded by hand after the release is the newer one, and may be approved (B4-f).
- **B4-j (added while building). A package made here is never an upload**: `grant_version_begin` refuses a `platform_export` document as an `outside_upload`, and the page lists no such
  document as a final file, evidence, receipt or notice. Cost if wrong: one condition.
- **B4-k (added while building; fix round 1, S M-4, I7). The approval wording of a released package names the file the client gets, and no page count**: it is several files in one ZIP
  and is never read (T1-a), so asking for its pages would have blocked the e-signature for good. The name is the version's `file_name`,
  `<Customer>-<Grant>-client-package-v<N>.zip` (`private.grant_package_name`, from the customer's company name, the grant's title and the version's number; fix round 2,
  M-d: with the customer, so two customers' packages for one grant differ, and the letters NFKD does not take apart written as `asciiName` writes them; older rows keep
  their names. Built in SQL, not passed in from TypeScript: one function changes, no public function takes a new parameter, and the release and its retry cannot name
  it differently. Fix round 3, m7 (ruling): `<Customer>` is the applicant's legal name from the research the package was made from (its manifest's input, the
  package's own "Applicant:"), the company's name only when none is on file, so no CRM note in a company's name reaches the client; m6: a released package that
  is no version downloads as `<Customer>-<Grant>-client-package.zip` by the same rule, `packageName`; fix round 4: `<Grant>` is the record's title in both, as
  the research's frozen title could differ once the record is renamed between the release and its version); the fingerprint is the first 12 characters of
  `grant_exports.content_hash`, the bytes the client downloads. The statement, the Versions section, the e-signature document, the Documents tab, the retention list and
  the download use the same name and the same fingerprint. The vault keeps its own label (`grant-package-N.zip`, its check constraint). The statement version stays
  `p5-approval-1`, since the words around the two values did not change. Fix round 2 (M-c): `fingerprint_approved` stays the sealed file's hash
  (`private.grant_version_approved` needs it equal to the version's), and the `grant_client_approval.record` audit row of a platform export carries both
  `fingerprint_approved` and `content_hash`, so an auditor matches the row to what the client signed (contract C-2 v1.4 states the mapping). Cost if wrong: one
  function and one wording.
- **B4-l (added while building). Changes the client asks for on a released package** send staff to the writing ("Change the text and release it again"), not to an upload; at drafting an
  earlier release's version adds no step of its own. Fix round 1 (I3): a withdrawn version of a release has the same step and the same link. Cost if wrong: words and one
  condition in `opsNextStep`.
- **B4-m (fix round 1, S M-1, S M-2). Only an owner or admin registers a released package, and it is nobody's evidence**: `grant_version_begin` takes a
  `platform_export` from owners and admins alone (GR004), as `grant_version_from_release` did; the client's written approval takes no package made here as its signed
  form (GR506, in `private.grant_client_approval_release()`), and the disclosure takes none as its evidence (its list and `grant_disclosure_record`, 22023). Fix
  round 2 (M-b): nor the evidence of changes the client asked for (GR506 in `grant_client_approval_record`, for every decision). Cost if wrong: one condition in each.
- **B4-n (fix round 1, S I-2). The releaser's note is the releaser's**: "Use the released package" gives the release's note only when the person who presses it recorded it.
  Cost if wrong: the same person types a note twice.
- **B4-o (fix round 1, M7). The unregistered package is work of the owners and admins**: `grant_ops_my_work` lists it (kind `package`) from the release on, and
  `grant_ops_daily` reminds them once per package after a day (key `package_waiting`). None of it while a newer file was uploaded by hand (B4-f); fix round 2
  (M-f): the database refuses the package then too, so My grant work, the reminder, the application page and the Release page agree. Cost if wrong: one
  reminder too many per failed registration.
- **B4-p (fix round 1, I4). The client's decision is compared with the release to the minute**: the form takes whole minutes, so a decision in the release's own minute counts. The
  database and the action cut the release's `consumed_at` the same way; a version uploaded by hand keeps its own rule. Cost if wrong: a decision up to 59 seconds
  before the release.
- **B4-q (fix round 1, I5). A released package that could not be read has its own words**: "Press Check again on its version. If it still cannot be read, send the writing back to drafting
  and release it again." The step is "Check the released package again", and anyone may press it; no page says to upload a file. Cost if wrong: words.
- **B4-r (fix round 1, S M-3). An e-signature of an old version is refused before anything is sent** (GR504), as the record of it was. Cost if wrong: one check.
- **B4-s (fix round 1, M1, M8). One instruction at client review**: the pages ask to share the package, and wait for the approval, only there; with an ineligible decision the Versions
  section asks for nothing and the one step is Withdraw. Cost if wrong: words.
- **B4-t (fix round 2, M-e). A withdrawn version is named by its source**: after a release, the withdrawn newest version says "The version the release made was withdrawn."
  or "The file uploaded by hand was withdrawn.", in the guide and the Versions section alike (`OpsSnapshot.withdrawnSource`, contract C-3 v1.4). Cost if wrong: words.

### Where

- Migration `20261125004000_grants_ops_bridge_releases.sql`: `export_ref` type and foreign key, `grant_version_begin` re-created from its newest body
  with the export check, `grant_version_from_release`, grants, a row in `function_grants.test.sql`.
- `src/lib/actions/grant-release.ts` (one call after the move), `src/lib/actions/grant-versions.ts` (a shared helper for register plus fingerprint plus approve),
  `versions-section.tsx`, `ops-sections.tsx`, `next-step.ts`/`guide.ts` only if the next step needs it, `words.ts`.
- pgTAP `grants_ops_bridge_releases.test.sql`; integration for the action; e2e: Phase 4's live journey continues into Phase 5 (release, version shown, client
  approval recorded, submission recorded, outcome recorded), in a new spec `tests/e2e/grants/full-journey.spec.ts`.

## B5. Strategy and writing time in analytics

- **B5-a.** The Throughput panel's "days between two stages" gains: from the first stage of the research (`eligibility_review`, or the first stage name the enum uses for it) to `drafting`
  ("Finding and strategy"), `drafting` to `internal_review` ("Writing"), `internal_review` to `client_review` ("Our own review"). All come from
  `grant_application_events`, as the existing pairs do. The median rule (under 3 shows the values) stays.
- **B5-b.** A new figure: "Review rounds before release": per released application, the count of finished `grant_reviews` rounds, shown as the median over the
  applications released in the period, with the count, by the same rule. Test data excluded as elsewhere.
- **B5-c.** Nothing is projected or scored. Outside-track applications have no writing on the platform; they are left out of the writing and review pairs only
  when they never had those stages (no row, no figure).
- **B5-d (added while building).** The research's first stage is `eligibility_review` (the stage an application starts in). Review rounds count the `done` rounds up to the
  application's first release, as the stage pairs use first entries; a second release adds none. Cost if wrong: one condition in one subquery.
- `grant_ops_analytics` re-created from its newest body in the same or the next migration (`20261125004100_grants_ops_bridge_analytics.sql`); `analytics.ts` schema and
  words; unit, pgTAP and the analytics e2e updated.

## B6. A fact changed while the application is being written (no dead end)

Found by the Phase 4 merge (2026-11-25 ruling): a fact edit at `drafting` or `internal_review` marks the strategy brief stale. The guide then said "Build the
brief again" and the Writing page "Take the new research", and both were refused, so staff could only withdraw. Every screen must say a next step that works.

### Decisions

- **B6-a. On the platform track, a stale brief is built, submitted and approved again at `drafting` and `internal_review`** (`grant_brief_request`,
  `grant_brief_submit`, `grant_brief_approve`, through `private.grant_brief_while_writing`) without moving the stage: no move, no event; each step keeps its
  audit row and its notices (submitting tells the owners and admins; the approval tells the submitter and the assigned staff "Next: take the new research on
  the Writing page."). Every other check stays: reach, owner or admin, submit before approve, GR035, the strategy guard (GR034, GR006, GR037, GR038), GR050,
  GR051, GR058, GR036 (Eligible for the grant as it is, test data) and GR040 (the client's confirmations and the professional review of this build).
- **B6-e. The submit step stays (added while building).** The ruling named the request and the approval. Without the submission no owner or admin would be told
  the brief waits, so `grant_brief_submit` takes the two stages too, the approval there asks for it ("Submit the brief for approval first."), and the review queue
  (`grant_review_counts`, the Review page) lists it. Cost if wrong: one more press for an owner who works alone.
- **B6-f. A brief approved again as Investigate further may also be built again there (added while building)**, as at strategy approval, and the guide makes it the step to do;
  otherwise that approval would be a new dead end. Cost if wrong: one more brief build.
- **B6-b. Then "Take the new research" works** through Phase 4's take path (`grant_writer_input_take`, unchanged).
- **B6-c. Eligibility first (rewritten in fix round 1: I1, I2, I6).** At those two stages on the platform track a decision that needs verification comes before the brief, and the
  brief before the research. The step is the one that ends it:
  - a check that is queued: "Eligibility is being checked again", with nothing to press (a build would be refused, GR058);
  - a check that could answer differently now: "Check eligibility again";
  - else the first thing the latest check lists for a person, under its own step ("Complete the customer profile", "Add documents and confirm facts" or "Settle what the
    eligibility check lists"), with who does it and the link to where it is done. A rule waiting for approval is known by its cause too, so the size standard's rule
    names an owner or admin (fix round 2, M-a); a judgement the facts changed under links "Record a new judgement", the control its panel has (M-j), and the findings
    table says "out of date: record a new judgement" (fix round 3, m3). The grant's record not current (fix round 3, ruling 1, from `public.grant_record_reads`;
    fix round 5, ruling 1: whether SAM.gov or the portal still lists a grant is the record's own fact, `grant_opportunities.source_seen_at`, the start of the
    newest run whose listing held its source id, read apart from the strict parse, which each sync marks once a page through the service role's
    `grant_opportunities_seen`; the run records with its success when it started, `grant_sources.last_run_started_at`, and only the listings whose id it could
    not read, `last_run_skipped`, which keeps its round 4 name). Each step but the last says what happens to the record in its own words, never opening with the
    finding's "is current and verified" (review-fix3.md m-7), and ends "Then check eligibility again on this page." (m-1: a record read again unchanged queues
    no check). The steps that wait (cases 1 and 7) and cases 5 and 6 hold only while the source is read (fix round 4, ruling 1: `source_reading`, usable, its last
    run a success, within 26 hours); otherwise case 8. Grants.gov's own answer (4) holds whatever its sync does. Cost if wrong: one failed daily run sends an owner or admin to the Sources page while a retry may still succeed.

    | Case | What ends it | Words | Who | Link |
    |---|---|---|---|---|
    | 1. Grants.gov detail read queued or running | the worker's `fetch_detail` | "The grant's record is being read again": "...from Grants.gov by itself. It takes about a minute: open this page again then." (or "It is asked for again at <time>") | no one | none |
    | 2. Grants.gov, no read asked within a day | opening the grant's page asks for one (`detailDue`, `queueDetailFetch`); the daily sync asks for up to 50 its search no longer returns | "Refresh the record from its source." | you | the grant's page |
    | 3. Grants.gov, a read asked within a day did not refresh it | opening the page after the read was asked plus 24 h (C618 carried) | "Grants.gov could not give the grant's record when it was last asked. Next: Open the grant's page after <time>: it is read again then." | you | the grant's page |
    | 4. Grants.gov answered that it has no such record after it last gave it (`source_missing_at`, the worker's) | only Grants.gov giving it again | "The grant is no longer listed": "<source> no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client." The only step left, as for a closed grant | owner or admin | the application page, `#application-actions` |
    | 5. SAM.gov or the portal: the last successful run started after the record was last read, did not list it (`source_seen_at` before that start, or never) and read every listing's id (`last_run_skipped` 0) | as 4 | as 4; SAM.gov's "no longer lists this grant as active", as its sync asks for active listings only | owner or admin | as 4 |
    | 6. SAM.gov or the portal: that run listed it but it was not saved (our reader could not read it, or the database refused it; also a record seen only by a later run that failed), or did not list it but had listings with no id (any of them might be it) | the platform team fixes the reader; the next run saves the record, or finds it not listed (5) | "The grant's listing could not be read": "We could not read this grant's listing on <source>. Next: Ask the platform team to fix the <source> reader."; when it did not list it, "The last <source> sync did not list this grant but had N listings without an id, so whether it still lists the grant is not known. Next: Ask the platform team..." (fix round 6, ruling 6: `grant_record_reads.nameless`, so the platform team sees the gap; the Sources card shows the same count) | owner or admin | none (no page here fixes a reader) |
    | 7. SAM.gov or the portal: the last run's start is not recorded (a run before fix round 5), or it started before the record's last read | the next daily run, within a day (5, 6, or the record saved) | "The grant's record is being read again": "Whether <source> still lists this grant is known after its next daily sync, within a day." | no one | none |
    | 8. Cases 1, 5, 6 and 7 while the source is not read (off, terms not approved, no key, its last run failed, or no success within 26 hours) | the source read again: its key, its terms, a run that succeeds | "The grant's source is not being read": "<source> has not been read since <its last success>" (or "yet") "...Next: See to the source on the Sources page, where its state, key and terms are." | owner or admin | the source's card, `#source-<key>-heading` |

    Phase 3 has no way to verify a public record by hand (`grant_opportunity_review` takes staff records only). Fix round 5 removed the per-source rule of fix
    round 4 (a whole run with `last_run_skipped` 0 or not, "The grant's source was not read in full", `missed`), which on the portal's real data, always with some
    listing skipped, never ended, and the `daily` step ("read again by its daily sync, within a day"), which a stale record with a recent success never reached.
    Cost if wrong: a grant whose listing a run skipped for want of an id waits for the platform team instead of Withdraw. A run that is not whole records no
    success (fix round 5, ruling 2): one that lists nothing while records of its origin are stored (`runSucceeded`, "The last run listed nothing while N records
    from this source are stored..."), and on the portal one whose later page's total differs from page 0's, which every page's job carries with the run's start
    (a later page's job without them is a bad payload). The Sources card of SAM.gov and of the portal shows "Listings with no id at the last sync", "Not counted
    at the last sync" when the count is null (m-B). Fix round 6 (review-fix5.md m-1 to m-3, brief rulings 2 to 5): SAM.gov's run keeps page 1's totalRecords
    and fails (`shape`) when a later page gives another, or when totalPages is not ceil(totalRecords / 1000) ("SAM.gov gave N pages for M programs at 1,000 a
    page..."); its docs and the recorded answer name no sort parameter, so none is sent. The portal's pages are sorted by PortalID (then `_id`), which a daily
    reload that renumbers `_id` keeps. A total that changed mid-run, on either source, is read again once, about an hour later (`totalChanged`: payload
    `retried`, dedupe `<kind>:<date>:retry`, "It is read again in about an hour."); that run's own change stays failed ("The next daily sync reads it
    again."), so a daily reload during the 09:30 UTC run costs an hour, not a day. A run that lists listings but none of the records of its origin stored before
    it (their ids changed form, say) fails too (`runSucceeded`, "...their ids may have changed. Ask the platform team to check this source's reader."), so no
    stored record reads as no longer listed. Other `shape` failures are not retried. `grant_opportunities_seen` refuses (22023) any key but `sam_listings` and
    `ca_grants_portal` and more than 1,000 ids (SAM.gov's page; the portal's is 100). Cost if wrong: a SAM.gov answer that reorders between pages with an
    unchanged total still passes a listing over (unverified until a live run). Fix round 7 (review-fix6.md I-1, m-1, m-3): "stored before it" is stored up to
    the end of the last successful run (`grant_sources.last_success_at`, controller fix 2b600ecab; this run's start when none is recorded), so the records a first
    such run stores in the new form never count, the run after a source's first success is compared too, and every later run fails the same way until the
    platform team fixes the reader ("...none of the N records from this source stored up to its last successful run..."); it has its own code, `ids_changed` (not retried), whose words on the card, in the failed-job list ("The source's
    listings match none of its stored records." / "Ask the platform team to check this source's reader.") and in the owners' and admins' notice
    (`grant_job_failed`, 20261125005100: "...Ask the platform team to check this source's reader." in place of "The next daily sync tries again.") name that
    step. The failed-job list's words for a `shape` failure of SAM.gov or the portal: "Nothing to do: it is read again within the hour or at the next daily
    sync." On the portal, an empty first page while its records are stored is read again once, about an hour later, as a changed total is (same
    `retried` flag and dedupe key; "...so the run is not counted. It is read again in about an hour."); SAM.gov's empty answer and a 404 are not retried.
    - a staff record (I2): "Review this grant record", an owner or admin, in the Review page's queue (`#rechecks`; `#programs` once staff checked it again); a
      rejected one is "Check its official page", for staff, on its verification screen. The Review and Sources pages are owners' and admins' only, so staff see
      "An owner or admin reviews it" and the source steps with no link, "An owner or admin sees to..." and "An owner or admin asks the platform team..."
      (review-fix3.md m-4: `grant_record_reads.caller_admin`; the findings table the same);
    - no close date, or the closing time unknown on the close date (m1): recorded as the funder's stated deadline in the requirement review, which an owner or admin
      approves (the requirements page, `#deadline-heading`);
    - test data is never asked about (below).
    Record codes with no rule built from them (m2) say "Add a rule saying who may apply, quoted from the official documents", on the requirements page, and hold
    the decision as rules not fully recorded, since reading the record again builds no rule; a rule on who may apply there that only can be adjusted links the
    requirements page too (fix round 4, ruling 3) and says "Add a rule that must be met saying who may apply, quoted from the official documents", for anyone, as
    any member adds a rule and an approved one can no longer be rejected (fix round 5, Known 2; `ENGINE_VERSION` grants-eligibility-2, nothing live). Once a
    hard rule on who may apply exists but waits for approval, neither "Add a rule" is given: the pending rule's own "Approve or reject this rule" (owner or
    admin, the requirements page) is the step, with the record's codes or without (fix round 6, review-fix5.md I-1; `ENGINE_VERSION` grants-eligibility-3). A
    grant with no codes whose only rule on who may apply can be adjusted gets the same words as one with codes ("marked Can be adjusted", "Add a rule that must
    be met..."), never "No approved rule of this grant says who may apply" (fix round 7, review-fix6.md m-2). "Review
    the official requirements" names an owner or admin, who alone approves the review (the requirements page's decisions, `grant_requirement_review_approve`,
    GR004; fix round 4, ruling 2). Who is named is one function (`findingWho`) for the guide and the findings table, which names an owner or admin beside the
    step; the record's row in the table says the guide's own step for it (`recordStep`, the table above) while the guide lists that check (fix round 4, ruling
    4); a judgement a new one waits over says the guide's "A new judgement waits. Next: An owner or admin confirms or rejects it." with "Confirm or reject the new
    judgement" (`judgementWaits`, the table given the rules whose judgement waits; fix round 5, m-C); and when the grant is no longer listed every other row says
    "None: the grant is no longer listed." (m-D). Tests: unit `findings.test.ts`, `guide.test.ts`, `findings-table.test.ts`, `sources-page.test.ts`, the
    connectors' ids; pgTAP `grants_ops_bridge_fixes_3.test.sql`, `grants_ops_bridge_fixes_4.test.sql`, `grants_ops_bridge_fixes_5.test.sql`, `grants_ops_bridge_fixes_6.test.sql`, `grants_ops_bridge_fixes_7.test.sql` (each case of the
    table that the database decides, the seen time against the run's start); integration `writing-check.test.ts` (a read Grants.gov answers without the record;
    a read that waits while Grants.gov's sync fails) and `sync.test.ts` (a run with no listing without an id, SAM.gov over two pages, both empty answers, a total
    that changed mid-run); e2e `grants-sources` (the card's row). Carried (C618): a Grants.gov record the database refuses on every read keeps saying "Open the
    grant's page after <time>" each day. Carried (C619): an application already Eligible on a grant its source drops is not told (a record going out of date
    with time starts no re-check). Note (m-F): a portal page job queued before fix round 5 carries no start or total, so it is refused as a bad payload and that
    day's run records no success (only if deployed during the 09:30 UTC run).
  An ineligible decision has one step, Withdraw, and says how to correct a wrong fact; a closed grant has one step, Withdraw (its check and its brief are refused, GR006). The
  application and Strategy pages show the same list, and the Writing page says the list's current step in its words and with its link. The Plan, Budget, Section and
  Review pages show the Writing page's note, and offer "Take the new research" only when nothing holds it back (I6). Test data is never decided Eligible (GR047), so it is
  left out. The steps before eligibility in Phase 3's guide (the profile, facts to confirm, the rules) still come before it: the check reads them.
- **B6-d. Nothing is reopened from `client_review` on.** At `client_review` a stale brief shows a note on the pages with the way back (Phase 4's move to drafting); at
  `ready_to_submit` the note says to withdraw the version first; from `submitted` on nothing is shown. Fix round 1 (M3, M8): the note says "Something the brief rests on changed
  after the client package was made" with the reason the brief was marked out of date for; it shows on the platform track only, and never beside an ineligible decision.
- **B6-g (fix round 1, I2). "Could answer differently" is the engine's own answer**: the pages run `evaluate` in memory, under the reader's row-level security, and compare its decision and
  findings with the latest check's; the queued check comes from `public.grant_rechecks_waiting` (GR058's two keys). Cost if wrong: one set of reads for each written application that
  is not Eligible, and a "Check eligibility again" that answers the same.
- **B6-h (fix round 1, S I-1). The brief is submitted once while the application is written**: a second `grant_brief_submit` of the same build is refused (22023), so the owners
  and admins are told once. Cost if wrong: one condition.
- **B6-i (fix round 1, M9). The approval's notice fits the stage**: at internal review it says to send the writing back to drafting first, since the research is taken at drafting only.
  Cost if wrong: words. Fix round 2 (M-j): the writing pages' note at internal review, with nothing held back, says the same first ("Send the writing back to drafting
  first, then take the new research there."), with its link "Send back to drafting". Fix round 3 (ruling 2): Phase 4's notice of a review round the research stopped
  says the same at internal review ("Review round N stopped. The research changed. Send the writing back to drafting first, then take the new research there.",
  `private.grant_review_ended`). Fix round 4 (review-fix3.md m-3): the section page's note on text left on the earlier research and the Release page's integrity
  list say the same at internal review (`researchChangedWords`, from the export rows' stage).
- **B6-j (fix round 2, M-h, M-i). The check compared is the check made, once a page**: "could answer differently" reads the requirement reviews as `runCheck` does
  (`loadCheckReviews`, the newest 20), and the engine runs once per application and check in a page render, whoever asks (the page's guide, the research's currency,
  Phase 3's packet): React's `cache`, the render's runs by the caller's client; outside a render every call runs. Cost if wrong: one engine run more per reader.

Migration `20261125004200_grants_brief_while_writing.sql`; pgTAP `grants_ops_brief_while_writing.test.sql`; unit tests of the guides and `strategyState`; e2e: Phase 4's
live journey and the full journey use the real buttons. Cost if wrong: staff may approve a new brief mid-writing; the take path still makes them check the text again.
Fix round 1: migration `20261125004300_grants_ops_bridge_fixes.sql`, pgTAP `grants_ops_bridge_fixes.test.sql`, integration `writing-check.test.ts`, and the e2e spec
`tests/e2e/grants/release-loops.spec.ts` (a change at internal review, a failed registration, changes asked for, a package not checked, a withdrawn version, a closed grant).
Fix round 2: migration `20261125004400_grants_ops_bridge_fixes_2.sql`, pgTAP `grants_ops_bridge_fixes_2.test.sql`; the spec's test-only function is no API role's (M-k).
Fix round 3: migration `20261125004500_grants_ops_bridge_fixes_3.sql`, pgTAP `grants_ops_bridge_fixes_3.test.sql`; the integration test runs only its own record's read (m8).
Fix round 4: migrations `20261125004600_grants_ops_bridge_fixes_4.sql`, `20261125004700_grants_ops_bridge_fixes_4b.sql`, pgTAP `grants_ops_bridge_fixes_4.test.sql`.
Fix round 5: migration `20261125004800_grants_ops_bridge_fixes_5.sql`, pgTAP `grants_ops_bridge_fixes_5.test.sql`.

## Small flow fixes (taken with B4)

- `DOC_KIND_LABELS` names `platform_export` ("Client package", fix round 1, M11).
- The Writing page's last step, and the Release page once released, link to the application's Versions and client approval.
- The Strategy page links the application page's Withdraw and Check eligibility again to `#application-actions`, in its list and in its status line alike
  (`fromAnotherPage`, fix round 2, M-g); fix round 3 (I1): both read one anchor map (`APPLICATION_ANCHORS`), so the disclosure step goes to `#disclosure`.
- The Writing page's steps are shown without numbers: the application page's one list is numbered and counts the whole application, so the two never number a step
  differently. The titles of the shared steps stay equal (they are one constant). Cost if wrong: one line to put the numbers back.
- Without Phase 4's guide (the customers' list, the contact's Grants card) an application names where it stands from the writing on by the application page's own titles: "Write the
  application", "Our own review", then "With the client". What Phase 3 holds comes first. Fix round 1 (M2): the Strategy page shows the application page's whole list.
- A finding whose answer does not say enough links "Update in <step>", and a rule that waits links "Approve or reject this rule" (fix round 1, I2).
- "1 section." and a "Released" badge on what was released (fix round 1, M12).
- "Not ready for writing" stays in the application's guide after the writing opened only while it is the step to do.

## Left out
- B3 (C613): after the grant release, with Phase 3's review.
