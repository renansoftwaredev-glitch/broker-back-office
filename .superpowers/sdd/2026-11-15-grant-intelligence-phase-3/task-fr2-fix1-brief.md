# FR-2 fix round 1

Read the review first: fr2-review.md in this folder. Rulings FR-v and FR-x are in progress.md. FIX BASE is 37614a4c5.

## Changes

1. **Redirect hops read robots (review Minor 1).**
   - A scheduled `fetch_official_document` follows each redirect itself, with `noFollow`, in the job.
   - Before asking for each Location, it runs `robotsOf` and `robotsGap` for that hop's host and path. It keeps the same limit of 3 hops inside the registrable domain.
   - A disallowed hop is never requested. It records `blocked_robots`, as the first URL does.
   - A person's one-off "Check again" is unchanged. Alternatively, give `fetchOfficial` a per-hop check callback, if that is smaller.
   - Integration test against the docs mock, RED first: a 302 to a disallowed path is not requested.
2. **Turn waits have a limit (review Minor 2).**
   - `hostTurn` takes the handler's deadline, or a cap of 120 s when there is none.
   - When the booked wait would pass it, the job ends with a transient JobError, so it runs again later and does not sleep past its time.
   - Unit or integration test, RED first.
3. **Refuse the URL before robots (review Minor 3).** Run `fetchOfficial`'s own refusal check before `robotsOf`: port, host not allowed, blocked terms. A refused item makes no robots request and books no turn. Test, RED first, with the port case.
4. **Playbook notes get the name check (review out-of-scope 1, ruling FR-x).**
   - `public.grant_knowledge_playbook_save` writes an agency playbook's `summary_note`. It gets the same GR059 check as `grant_knowledge_item_add`.
   - Re-create it whole from its newest body: grep every migration for it.
   - pgTAP case, RED first.
5. **Comment fix.** facts-prompt.ts:93: the comment's second `"<"` should read `"&lt;"`.
6. **Re-fetched guidance (ruling FR-v).**
   - `getSection` in src/lib/grants/handoff/packet.ts (near lines 398-402) returns a section only when that section's document version is its item's `current_version_id`.
   - A section from an older version comes back as a section that cannot be retrieved, in the same shape `getSection` already uses for that.
   - No change to `PacketVersions` or any type in handoff/types.ts.
   - Add one row to docs/grants/phase-4-contract-additions.md, next to the `getSection` row: "A section of an older version of its item (the item was fetched again) comes back as not retrievable; load the packet again for the current sections." The sentence is final; place it as a table row.
   - Integration or unit test, RED first.

## Rules

- New migration: `20261115005310_grants_security_fixes_2.sql`, only if item 4 needs SQL. Do not edit 005200, 005210 or 005300. Re-create the function whole, and keep its security setting, `search_path ''`, revokes and grants.
- No test requests a real site. Use the mocks.
- Runs:
  - the changed pgTAP file, then the full `npm run test:db` after a clean reset and the three seeds;
  - grants integration at --maxWorkers=1;
  - e2e grants-sources and grants-knowledge alone, at 1 worker on 4792/4788;
  - the full `npm test` once (only P5's 2 may fail);
  - typecheck and lint.
- Never the full e2e suite. Never touch the e2e lock. Never `next upgrade`.
- Commit by path: `fix(grants): security review fix round 1 (robots on each redirect hop, bounded host waits, refuse before robots, playbook note check, guidance version)`, then a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Append a "## Fix round 1" section to task-fr2-report.md: each item with file:line, its RED and GREEN lines, the run counts and concerns.
