# Spec and correctness review: B4, B5, B6 (35aee4c06..7e1aae0bc), fresh opus reviewer, 2026-11-25

Critical: none. Important: 8. Minor: 12. "app dir" = the application's page folder.

**I1** A closed grant during the writing is a dead end. `src/lib/grants/guide/steps.ts:76,79,110`. Stale brief and closed grant at drafting or internal review: the one step reads "Build the brief again and have it approved… Only Decline is possible now." with the button "Build the brief again"; the Strategy page has no build button then and the database refuses (GR006). Needs verification plus closed: "Check eligibility again", hidden on a closed grant. Run in the pure functions.

**I2** "Check eligibility again" often cannot work (B6-c). `steps.ts:76`, `guide/words.ts:36`. A fact edit makes every confirmed "Judged by hand" answer stale (F-A6); the fact still reads confirmed, so the guide leads with "Check eligibility again", and the check gives Needs verification again. What is needed is an owner or admin confirming the judgement. Same for `source_stale` and a rule waiting for approval. When a fact is missing, the Strategy page's status line says "Check eligibility again" and the guide "Complete the profile".

**I3** After a released version is withdrawn, the guide says "Upload the final file". `src/lib/grants/ops/next-step.ts:95`. Run and confirmed.

**I4** A package registered late cannot take the client's real approval date (B4-c). `20261125000810_grants_ops_esign_fix.sql:206`, `src/lib/actions/grant-versions.ts:210`. Released 10:00, approved 10:30, registered 11:00: refused "The client decided before this version was uploaded." Confirmed in the database, rolled back. A decision in the version's own minute is refused the same way.

**I5** A fingerprint failure tells the owner to upload a file. `src/lib/grants/ops/version-file.ts:94-95`, `words.ts:10`.

**I6** The other writing pages still offer a button that is refused: `writing/sections/[sectionId]/page.tsx:188`, `budget/page.tsx:223`, `plan/page.tsx:153-155`, `review/page.tsx:208-210`. Plan and Section show the sentence at any stage, against B6-d.

**I7** The client signs a file name they never receive (B4-k). `src/lib/grants/ops/approval.ts:22` against `src/app/api/grants/exports/[exportId]/route.ts:86`.

**I8** The full journey still writes as the database owner (`full-journey.spec.ts:99,39`, `live-journey.ts:437`), and key states have no browser test: the pending button, changes asked for and the second release, a withdrawn version, B6 at internal review. No single grant e2e run on the final tip is all green.

Minors: **M1** "share it with the client" and "Waiting for the client's written approval" outside client review (`ops-sections.tsx:206`, `versions-section.tsx:119`). **M2** step numbers on the Strategy page (`ops/guide.ts:24-28`). **M3** "A fact changed" said for every stale cause (`guide/words.ts:36-44`). **M4** B4-j partial, the disclosure's evidence list (`page.tsx:92`). **M5** archived workspace words (`versions-section.tsx:86`). **M6** Release page words after client review (`writing/approve/page.tsx:246`). **M7** no reminder for a pending registration. **M8** the note ignores the track. **M9** the approval notice at internal review. **M10** assertions that cannot fail (`full-journey.spec.ts:121,195`); GR100 check dropped. **M11** three names for one thing. **M12** "1 sections.".

Checked and right: pgTAP (B4 54, B5 8, B6 55, analytics 23, versions 87), 9 unit files 136 tests, typecheck; B5 hand counts; B6 at both stages; B4 database; B4's integration test fails if the registration is removed; the live journey move; accessibility; roles.

Decisions: B4-a, b, d to g, h, i, l, B5-a to d, B6-a, b, e, f and the small fixes built. Partial: B4-c (I4, I5, M5, M7), B4-j (M4), B4-k (I7), B6-c (I1, I2, I6), B6-d (I3, I6, M8).

## Controller rulings (2026-11-25)
All fixed in fix round 1 (`task-b456-fix-1-brief.md`).
