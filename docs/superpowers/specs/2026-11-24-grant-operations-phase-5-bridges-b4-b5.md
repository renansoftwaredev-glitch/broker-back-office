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
3. The staff see it on the application page, under Versions, as "Written on the platform" with its file name, its fingerprint and "Approved inside the
   agency". The guide's next step is Phase 5's own: ask the client for approval, record it, submit, record the outcome.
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
  package has no version. Owners and admins press it; staff see "An owner or admin needs to use the released package."
- **B4-d. `export_ref` becomes `bigint` with a foreign key** `(workspace_id, export_ref) references public.grant_exports (workspace_id, id)`. Phase 5 is not on any
  live database, so no data moves; the migration refuses loudly if a non-numeric value exists. `registerVersion`'s `exportRef` becomes a number. Contract C-2 goes to
  1.2 and its change log says so.
- **B4-e. The C-2 stand-in goes.** A client package is live data only (`grant_exports_package_live_check`, GR102), so a test-data fixture can no longer be a
  `platform_export`. `tests/fixtures/grants/phase4/export.json` and its seed step are removed; the tests that used it build a real released package
  (Phase 4's live test helpers) or keep an `outside_upload` where the source does not matter. Cleanup deletes the `grant_exports` row with the
  `grant_documents` row (ruling P4-L).
- **B4-f. The outside upload on the platform track stays possible** (staff may still upload a final file by hand at `client_review`), as today.
- **B4-g. Uploading or releasing never submits anything** (Q1). The words on the page say the client approves and submits.

- **B4-h (added while building). A released package's registration tells no one it waits for approval**: the release approves it, so `grant_version_fingerprint_set` skips that notice
  for a platform export; the approval tells the lead "Get the client's written approval next." Cost if wrong: when the approval is refused (B4-b), the other owners and admins
  learn of it from the page and the daily reminder (2 days), not at once.
- **B4-i (added while building). Between a second release and its registration, the old version takes no approval**: a trigger on `grant_client_approvals` refuses (GR504) the client's
  approval of a version registered before the newest release while that release's package is no version, and the page offers "Use the released package" first. Cost if
  wrong: one trigger to drop. A file uploaded by hand after the release is the newer one, and may be approved (B4-f).
- **B4-j (added while building). A package made here is never an upload**: `grant_version_begin` refuses a `platform_export` document as an `outside_upload`, and the page lists no such
  document as a final file, evidence, receipt or notice. Cost if wrong: one condition.
- **B4-k (added while building). The approval wording of a released package names no page count**: it is several files in one ZIP and is never read (T1-a), so asking for its pages
  would have blocked the e-signature for good. The statement version stays `p5-approval-1`. Cost if wrong: one wording.
- **B4-l (added while building). Changes the client asks for on a released package** send staff to the writing ("Change the text and release it again"), not to an upload; at drafting an
  earlier release's version adds no step of its own. Cost if wrong: words and one condition in `opsNextStep`.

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
- **B6-c. Eligibility first.** At those two stages on the platform track a decision that needs verification makes "Check eligibility again" the guide's step, then
  the brief, then the research; an ineligible one keeps its one step and says what to do (correct the fact and check again, or withdraw). The application,
  Strategy and Writing pages name that order and link it; the Writing page says what Phase 3 holds the research back for, with Phase 3's step as its way, in
  place of a "Take the new research" that would be refused. Test data is never decided Eligible (GR047), so it is left out. The steps before eligibility in
  Phase 3's guide (the profile, facts to confirm, the rules) still come before it: the check reads them.
- **B6-d. Nothing is reopened from `client_review` on.** At `client_review` a stale brief shows a note on the three pages with the way back (Phase 4's move to
  drafting); at `ready_to_submit` the note says to withdraw the version first; from `submitted` on nothing is shown.

Migration `20261125004200_grants_brief_while_writing.sql`; pgTAP `grants_ops_brief_while_writing.test.sql`; unit tests of the guides and `strategyState`; e2e: Phase 4's
live journey and the full journey use the real buttons. Cost if wrong: staff may approve a new brief mid-writing; the take path still makes them check the text again.

## Small flow fixes (taken with B4)

- `DOC_KIND_LABELS` names `platform_export` ("Released client package").
- The Writing page's last step, and the Release page once released, link to the application's Versions and client approval.
- The Writing page's steps are shown without numbers: the application page's one list is numbered and counts the whole application, so the two never number a step
  differently. The titles of the shared steps stay equal (they are one constant). Cost if wrong: one line to put the numbers back.
- Without Phase 4's guide (the customers' list, the contact's Grants card, the Strategy page) an application names where it stands from the writing on: "Writing", "Our own
  review", "With the client". What Phase 3 holds comes first.
- "Not ready for writing" stays in the application's guide after the writing opened only while it is the step to do.

## Left out
- B3 (C613): after the grant release, with Phase 3's review.
