# Grant platform integration contracts, version 1.5

Date: 2026-11-16. Written by the Phase 5 session (branch `claude/grant-operations-p5`). Status: **proposed**. A contract becomes **agreed** when the owning sessions have acknowledged it; the acknowledgement is recorded in §10.

These contracts let Phases 3, 4 and 5 be built at the same time and merged without surprises. Each contract names its owner, what it guarantees, what the other side must do, and how it is tested before the other side exists.

Phase 1–2 (`2026-11-13-grant-intelligence-design.md`) and Phase 3 (`2026-11-15-grant-intelligence-phase-3-design.md` §18, the Phase 4 handoff) are existing contracts. Nothing here changes them.

**Versioning.** Every contract carries a version. A change that only adds is a minor version (1.1). A change that removes, renames or tightens anything is a major version (2.0) and needs an acknowledgement from every session it touches before code relies on it. Each session records the version it builds against in its ledger.

## C-1 Stage authority on `grant_applications.stage` (v1.0)

Owner: shared. Each phase moves only its own stages.

| From → to | Owner | Function |
|---|---|---|
| discovered ↔ eligibility_review ↔ client_information_needed | Phase 2 | `grant_check_save` |
| any open stage → withdrawn | Phase 2 | `grant_application_withdraw` |
| → strategy_in_progress → strategy_approval, and back | Phase 3 | `grant_application_stage_move` |
| strategy_approval → drafting → internal_review → client_review (`prep_track` null or `platform`), ending with an owner's or admin's "Release to the client"; and client_review → drafting on the platform track when changes are needed before the client approves (v1.1, Phase 4's R-a) | Phase 4 | Phase 4's functions |
| eligibility stages → drafting → client_review (`prep_track = 'outside'`) | Phase 5 | `grant_application_outside_move` |
| client_review ↔ ready_to_submit | Phase 5 | `grant_client_approval_record`, `grant_client_approval_revoke`, version triggers |
| ready_to_submit ↔ submitted | Phase 5 | `grant_submission_record`; back only through a `rejected_technical` funder event |
| submitted → awarded, declined, withdrawn | Phase 5 | `grant_outcome_record` |

Guarantees:
- No phase re-creates another phase's move function.
- Phase 5's trigger `private.grant_ops_stage_guard` enforces only the invariants of the Phase 5 spec §5.8. It refuses a move into a strategy stage only when `prep_track = 'outside'`. Every other Phase 2, 3 or 4 move passes it unchanged.
- Phase 4's functions treat `prep_track` null as `platform` and refuse `outside` applications. Phase 4 never writes `prep_track`; it reads it as `to_jsonb(a) ->> 'prep_track'`, so its code runs before the Phase 5 column exists (v1.1, Phase 4's R-b).
- Phase 4 never moves an application into or out of `ready_to_submit`.

Test before merge: Phase 5's pgTAP drives every Phase 5 move and every refusal. A pgTAP case moves `strategy_approval → drafting` with a plain `update` as the database owner to prove the guard lets other phases' moves through.

## C-2 Version handoff, Phase 4 → Phase 5 (v1.5)

Owner: Phase 5 (provides). Consumer: Phase 4.

```ts
// src/lib/actions/grant-versions.ts (server action; member session, then the service role for the fingerprint)
registerVersion(input: {
  applicationId: number;
  grantDocumentId: number;            // a grant_documents.vault_document_id of the application's own workspace (R1)
  source: "outside_upload" | "platform_export";
  exportRef?: number;                 // grant_exports.id of the released client package, required when source = "platform_export" (v1.2)
}): Promise<ActionResult<{ versionId: number; versionNo: number }>>
```

Database side: `public.grant_version_begin(p_application_id bigint, p_grant_document_id bigint, p_source text, p_export_ref bigint) returns bigint` (member, definer, audited), then `public.grant_version_fingerprint_set(p_version_id bigint, p_fingerprint text, p_byte_size int)` (service role only).

Phase 4 does (v1.1, from Phase 4's contract `2026-11-16-grant-writer-phase-4-contract.md` §12 on `claude/grant-writer-p4`):
- Stores each client package once as a workspace document (vault plus `grant_documents`, kind `platform_export`, never read for facts); `public.grant_exports.id` is the `export_ref` target.
- Moves the application to `client_review` through an owner's or admin's "Release to the client".
- Never writes `grant_application_versions` directly.

Phase 5 does: because Phase 5 merges after Phase 4, the `registerVersion` call on release belongs to Phase 5's bridge task B4. A version registered from a Phase 4 release counts as approved inside the agency, since the release is already an owner's or admin's step (no second internal approval).

Phase 5 guarantees:
- A new version supersedes older ones; approvals of older versions stop counting; an application at `ready_to_submit` goes back to `client_review`.
- Approval, submission and outcome work the same for both sources.
- `export_ref` is `grant_exports.id` (bigint) with the foreign key `(workspace_id, export_ref)`, one version per export (v1.2; it was text until bridge B4).

v1.2 (2026-11-25, bridge B4): the release registers its own package. `releaseToClient` calls `public.grant_version_from_release(p_application_id, p_export_id)` (owners and
admins; only the application's own client package released last, at client review on the platform track; the same call again returns the same version), then
`grant_version_fingerprint_set` and `grant_version_internal_approve` with the release's note. `grant_version_begin(bigint, bigint, text, bigint)` takes a `platform_export` only as
that package with its own stored file, and never takes a package made here as an upload. A client's approval of a version registered before the newest release is
refused (GR504) until that release's package is a version. `registerReleasedPackage({ applicationId, exportId })` is the retry. `exportRef` became a number: a tightening no other
phase's code relied on (nothing but Phase 5's bridge calls it). A client package names no page count in the approval wording.

v1.3 (2026-11-25, bridge fix round 1). `grant_version_begin` takes a `platform_export` from owners and admins only (GR004). A platform export's `file_name` is the name the client
gets the package under (`private.grant_package_name`: `<Grant-Slug>-client-package-v<N>.zip`), and the fingerprint every page and the approval wording show for it is the first 12
characters of `grant_exports.content_hash`, the hash of the bytes the client downloads; `fingerprint` on the version stays the hash of the stored file. A package made here is never
the evidence of a client's written approval (GR506) nor of a disclosure (22023). An e-signature is asked for the current version only (GR504 before anything is sent). The client's
decision on a platform export is compared with its release (`grant_exports.consumed_at`) to the minute. The release's note approves the version only for the person who recorded
the release. These tighten what only Phase 5's bridge calls; Phase 4's release is unchanged.

v1.4 (2026-11-25, bridge fix round 2). The name is `<Customer>-<Grant>-client-package-v<N>.zip`: `private.grant_package_name` of the customer's company name and the grant's
title, its letters written as Phase 4's `asciiName` writes them, so two customers' packages for one grant differ (older rows keep their names). A release becomes a version
only while no version other than its own, neither superseded nor withdrawn, was registered at or after it (`private.grant_release_export`, 22023 hint `package`): a file
uploaded by hand since is the client's file. A package made here is the evidence of no decision of the client (GR506 for changes asked for too). The mapping of the two
hashes: `grant_client_approvals.fingerprint_approved` and the version's `fingerprint` are the hash of the sealed file in the vault; the approval wording, the pages and the
file the client holds carry `grant_exports.content_hash` (its first 12 characters shown). The `grant_client_approval.record` audit row of a platform export holds both,
`fingerprint_approved` and `content_hash`, so the row matches what the client signed. These tighten what only Phase 5's bridge calls; Phase 4's release is unchanged.

v1.5 (2026-11-25, bridge fix round 3). `<Customer>` in the name is the applicant's legal name from the research the package was made from (the manifest's `inputId`, as
the package's own "Applicant:" line reads it), the company's name only when none is on file; a released package that is no version downloads under the same name without
`-v<N>`. `grant_version_begin` returns a platform export's own version (this application's, of this file and this export) before the release is checked, as
`grant_version_from_release` does. Phase 4's release is unchanged.

Test: the released package itself is tested on live rows (`grants_ops_bridge_releases.test.sql`, `writer-release.test.ts`, the writer live journey and the full journey e2e). The seed-only stand-in `tests/fixtures/grants/phase4/export.json` is gone (v1.2, B4-e): a client package is live data only, so a fixture application at client review keeps a file uploaded by hand.

## C-3 Phase 5 read model for other phases (v1.4)

Owner: Phase 5. Consumers: Phase 3's guide (after merge), any dashboard.

```ts
// src/lib/grants/ops/contract.ts
export const OPS_CONTRACT_VERSION = "1.4";

export type OpsSnapshot = {
  applicationId: number;
  lead: { userId: string; name: string } | null;
  prepTrack: "platform" | "outside" | null;
  milestones: { id: number; kind: MilestoneKind; dueAt: string; dueTz: string; done: boolean; assigneeId: string | null }[];
  checklist: { required: number; ready: number; missing: number; expiring: number };
  currentVersion: { id: number; versionNo: number; status: VersionStatus; fingerprint: string | null; source: "outside_upload" | "platform_export" } | null; // source: v1.2
  approval: { state: "none" | "waiting" | "approved" | "changes_requested"; approvalId: number | null };
  submission: { id: number; submittedAt: string; onTime: boolean | null } | null; // onTime: a deadline day with no time ends at 23:59:59 that day in its zone (ruling D-1); null only with no deadline date
  outcome: { decision: "awarded" | "declined" | "withdrawn"; decidedOn: string; amountAwardedCents: number | null } | null;
  closedOutOn: string | null;
  testData: boolean;
  // v1.1: the funder's deadline (private.grant_ops_deadline). at: the instant, null when the time is not stated; date: its day (YYYY-MM-DD)
  // in its zone; tz: the zone, America/New_York when the record names none. null when the grant states no date (rolling or none).
  deadline: { at: string | null; date: string; tz: string } | null;
  // v1.2 (bridge B4): at client review on the platform track, the newest released client package while no version holds it; next: it comes before
  // the version the application has. v1.4: null once a version was registered after the release (a file uploaded by hand), so next is always true
  releasedPackage: { exportId: number; next: boolean } | null;
  // v1.3 (bridge fix round 1): at client review on the platform track after a release, whether or not its package is a version: the text can be changed
  // and released again
  releasedHere: boolean;
  // v1.4 (bridge fix round 2): with no current version, the source of the newest one, which was withdrawn; null while a version is current or none was made
  withdrawnSource: "outside_upload" | "platform_export" | null;
};

export type OpsStep = {
  key: OpsStepKey;              // "choose_lead" | "plan_dates" | "build_checklist" | "register_version" | "approve_inside"
                                // | "get_client_approval" | "record_submission" | "record_decision" | "add_reporting_dates" | "record_closeout"
  title: string; why: string;   // plain words
  who: "you" | "ask_client" | "owner_or_admin";
  href: string;
  blockedBy: string | null;
};

getOpsSnapshot(db: Supabase, applicationId: number): Promise<OpsSnapshot | null>  // RLS of the caller; null when unreachable. Needs a request
                                                                                    // context: the lead's team is read from the request's session
opsNextStep(snapshot: OpsSnapshot, stage: Stage, role: "owner" | "admin" | "staff", now?: Date): OpsStep | null  // pure given now (default: the current time);
                                                                                    // null too on the platform track between the preparation and Phase 4's release
```

Request context: `getOpsSnapshot` reads the rows through `db`, but the lead's name and reach come from the client's team, read from the signed-in request's own session (`getClientTeam`). It works only inside a request (a page, a server action or a route handler). A consumer outside one, such as a cron job, a script or a service-role `db`, needs a different path, which this version does not offer.

Guarantee: adding a field is minor; removing or renaming one is major. Phase 3's `guideFor()` can append `opsNextStep()` after the strategy steps in a bridge task (C-4).

## C-4 What Phase 5 takes from Phase 3 (v1.1)

Owner: Phase 3 (provides). Consumer: Phase 5, in bridge tasks after Phase 3 merges. Phase 5 needs nothing from Phase 3 to work now.

| Need | Phase 3 source | Until then |
|---|---|---|
| Checklist items from the funder's own rules | `grant_profile_items` with `part = 'submission_rule'` of the approved profile, its quote and `value.doc_kind` | Staff add items by hand with the funder's words and link. Tests use `FixtureChecklistSource` (`src/lib/grants/ops/sources/checklist-source.ts`) reading `tests/fixtures/grants/phase3/submission-rules.json`, marked test data |
| Next steps on the application page | `guideFor()` in `src/lib/grants/guide/steps.ts` | Phase 5 shows its own "What happens next" line from `opsNextStep()` |
| Required attachments in Application Readiness (`package`) | P3 §11.2 counts a workspace document of the right kind | Proposal to Phase 3, not required: after the merge, count an attachment as in hand when its Phase 5 checklist item is `accepted` or `waived` |

The adapter:

```ts
export interface ChecklistSource {
  readonly kind: "staff" | "funder_research" | "fixture";
  items(db: Supabase, applicationId: number): Promise<{ title: string; kind: PackageKind; required: boolean;
                                                       citationUrl: string | null; citationQuote: string | null; ref: number | null }[]>;
}
```

`funder_research` items require a citation URL and quote (database check). A `fixture` item needs the seed flag (GR008).

v1.1 (2026-11-24, bridge B1): each item gains `ref`, the `grant_profile_items` id it came from (null for `staff` and `fixture` items), and
`FunderResearchChecklistSource` reads `grant_package_research_items`; the database builds each `funder_research` item from its rule
(`grant_package_items_from_research`) and records the rule in `grant_package_items.profile_item_id`. Adding a field is a minor change.

## C-5 What Phase 5 takes from Phase 4 (v1.0)

| Need | Phase 4 source | Until then |
|---|---|---|
| Platform-track versions | The released client package (C-2 v1.2, bridge B4, done) | A file uploaded by hand (B4-f) on a fixture application |
| `client_review` reached on the platform track | Phase 4's stage moves (C-1) | The fixture seed sets the stage on a fixture application |
| A foreign key for `export_ref` | `grant_exports (workspace_id, id)` (done in B4) | Text column |
| Phase 4's internal review counted in analytics | Phase 4's review rows | Analytics count `internal_review` stage time from `grant_application_events` only |

## C-6 Shared tables, closed lists and shared code (v1.0)

| Object | Rule |
|---|---|
| `grant_applications` | Each phase adds only nullable columns under its own names. Phase 3: `latest_assessment_id`. Phase 5: `lead_user_id`, `prep_track`. Triggers are prefixed by phase (`grant_ops_` for Phase 5). |
| Closed lists Phase 3 widens (P3 §4.9: `grant_jobs.kind`, `grant_documents.kind`, `vault_access_log.reason`, `grant_sources.coverage`, the AI step kinds, `SourceKey`) | Phase 5 adds no value to any of them. Phase 4 lists the closed lists it widens in its own spec. If two phases must widen the same list, the later migration re-adds the full union. |
| `tasks`, `notifications`, `document_links`, `signing_*`, `retention` functions, `audit_log` | Phase 5 calls their existing functions. It adds no column, trigger or value to them. |
| `private.grant_notify` | Called from SQL writers only, as Phases 1–3 do. |
| Send gate, demo guard | Phase 5 adds no send path. Client-facing mail goes only through the signing system and the document link, which already pass them. |
| `src/lib/nav.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `src/lib/actions/common.ts` (`CODE_MESSAGES`), `supabase/tests/rls.test.sql` and `schema.test.sql` table lists | Each phase appends in its own block, headed by a comment `-- Phase N` or `// Phase N`. A merge keeps every block. |
| `src/lib/database.types.ts` | Regenerated with `npm run gen:types` after each merge. Never hand-merged. |

## C-7 Ranges and machine use (v1.0)

| Item | Phase 3 | Phase 4 | Phase 5 |
|---|---|---|---|
| Migration timestamps (re-stamped at the merges, 2026-11-24) | `20261124100001` to `20261124100212` (with Phases 1 and 2) | `20261124100300` to `20261124100550` | `20261125NNNNNN` (task × 100, fix round + 10) |
| Error codes | GR029 to GR099 (at GR048) | GR100 to GR149 (reserved by Phase 4) | GR500 to GR599 |
| pgTAP files | `grants_p3_*` | `grants_p4_*` (proposed) | `grants_p5_*` |
| Supabase ports | 583xx | 593xx | 603xx |
| App port | 3580 | 3590 | 3600 |
| Docker project id | `AI_CRM_Platform_Grants` | `AI_CRM_Platform_GrantWriter` | `AI_CRM_Platform_GrantOps` |

Machine rules for every phase: the machine-wide lock `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` serializes full e2e runs, `supabase start`, `test:db` and `test:int`. Targeted e2e runs with 1 worker and no lock. Integration never runs beside e2e. A failure is rerun alone; passing alone means a load flake.

Merge order: Phase 3, then Phase 4, then Phase 5. Phase 5's migrations sort last and depend only on Phase 1–2 objects. Bridge migrations that touch Phase 3 or 4 objects are written after those phases merge.

## C-8 Test data (v1.0)

- `test_data` on every Phase 5 row is computed by the writer from the grant's `data_origin`. No caller passes it.
- Fixture rows for unfinished interfaces (C-2, C-4) are written only by seed scripts with `app.grants_seed = 'on'` (GR008).
- A test-data application may take the outside track at NEEDS VERIFICATION, because fixture grants can never be ELIGIBLE (GR047). A live one needs ELIGIBLE. Every row it creates is test data.
- Screens show `TestDataNote` on every test-data row. Analytics exclude test data and say how many rows were left out.
- A test-data approval, submission or outcome is never shown as real. Words on those rows start with "Test data:".

## C-9 Audit and errors (v1.0)

- Every Phase 5 writer writes `audit_log` through `private.audit` with ids and codes only. Labels are listed in the Phase 5 spec §8.
- Every Phase 5 error code has words in `CODE_MESSAGES` and a row in the error-code test.

## 10. Acknowledgements

| Contract | Phase 3 | Phase 4 |
|---|---|---|
| C-1 | acknowledged 2026-11-16 (Phase 3 moves only strategy stages) | acknowledged 2026-11-17 with R-a and R-b, taken into v1.1 |
| C-2 | n/a | acknowledged 2026-11-17; register call moved to Phase 5's bridge (v1.1) |
| C-3 | pending | n/a |
| C-4 | pending | n/a |
| C-5 | n/a | acknowledged 2026-11-17 |
| C-6 | pending | acknowledged 2026-11-17 |
| C-7 | acknowledged 2026-11-16 (no collision with Phase 3) | acknowledged 2026-11-17 (migrations, GR100–GR149, ports 593xx and 3590) |
| C-8 | pending | acknowledged 2026-11-17 |

## Change log
- 1.1 (2026-11-17): Phase 4's R-a (it also owns client_review → drafting on the platform track) and R-b (it never writes `prep_track`); Phase 4 never touches `ready_to_submit`; C-2's register call moves to Phase 5's bridge and a Phase 4 release counts as the internal approval; Phase 4 ports. Additive, so a minor version.
- Document 1.1, C-3 1.1 (2026-11-18, Phase 5 Task 11): `OpsSnapshot.deadline` added, so `opsNextStep` plans dates only when the grant has a deadline (a rolling grant goes on to the checklist). Additive, so a minor version.
- Document 1.1, C-3 1.1, Task 15 note (2026-11-18): `opsNextStep` takes an optional `now`, so "Plan the dates" is not offered when every planned date is already past. A call with three arguments is unchanged and no field changed, so the version stays 1.1.
- Document 1.1, C-3 1.1, stage 2 note (2026-11-19): C-3 says `getOpsSnapshot` needs a request context, and its `deadline` comment says what `at` and `tz` hold. Words only, no field changed, so the version stays 1.1.
- Document 1.1, C-3 1.1, stage 2 rules (2026-11-19): `submission.onTime` is now true or false for a deadline with a day and no time, which counts to 23:59:59 that day in its zone (ruling D-1); null means the grant had no deadline date. Phase 5 error code GR519 (a funder update's follow-up date before the submission) is added under C-9. No field changed, so the version stays 1.1.
- Document 1.1, C-3 1.1, Phase 4 merge note (2026-11-24): on the platform track `opsNextStep` gives no step between the preparation (lead, dates, checklist) and Phase 4's release; the writing steps are Phase 4's. No field changed, so the version stays 1.1. C-7's migration stamps name the re-stamped files.
- Document 1.2, C-2 1.2, C-3 1.2 (2026-11-25, bridge B4): the release registers its own package as the version the client approves; `export_ref` and `exportRef` are the export's id, with a foreign key; a platform export is taken only as the application's own package released last; `OpsSnapshot.releasedPackage` and `currentVersion.source` added (additive); the C-2 fixture is gone.
- Document 1.3, C-2 1.3, C-3 1.3 (2026-11-25, bridge fix round 1): a platform export is registered by owners and admins only, is nobody's evidence, and is named and fingerprinted as the client gets it (C-2 v1.3); `OpsSnapshot.releasedHere` added (additive), so a withdrawn version of a release leads back to the writing.
- Document 1.4, C-2 1.4, C-3 1.4 (2026-11-25, bridge fix round 2): a released package's name holds the customer; a release a newer upload came after is no version; a package made here is the evidence of no decision; C-2 states which hash is whose and the approval's audit row holds both (C-2 v1.4, tightenings only Phase 5's bridge calls); `OpsSnapshot.withdrawnSource` added (additive), and `releasedPackage` is null once a newer version came after the release.
- Document 1.5, C-2 1.5 (2026-11-25, bridge fix round 3): a released package's name holds the applicant's legal name its research holds (the company's only with none on file), and a release's own version comes back by either door. C-3 unchanged (1.4).
