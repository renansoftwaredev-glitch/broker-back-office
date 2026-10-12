# Task 80 re-review: cleanup round 1 (902a779..844cc45)

Read: the fix diff once, the "Cleanup round 1" report section, and the current source around each change. No suites re-run.

### Finding Verdicts

1. **M2 (`template_key` has no bound): ADDRESSED.**
   - `src/lib/actions/workflows.ts:175-176`: right after `begin(...)`, `if (!WORKFLOW_KEY.test(data.template_key)) throw fail(UNKNOWN_TEMPLATE);`. The client read (line 177) and the packs read (line 180) come after it.
   - The words are the same constant `UNKNOWN_TEMPLATE` used at line 186.
   - The pattern is the finding's `/^[a-z][a-z0-9_]{0,39}$/`. `WORKFLOW_KEY` is now exported from `src/lib/automation/gallery.ts` (diff hunk at the old line 223). It has no `g` flag, so `.test` carries no state.
   - `tests/unit/actions/workflows.test.ts` (new test after the "unknown template" test): six bad keys (10,000 characters, "Speed to lead", "DROP TABLE", "speed-to-lead", "", 41 characters), each with the plain words and `fake.calls` equal to `[]`. The older test keeps "teleport", a well-formed key no pack has.

2. **M3 (step count vs preview): ADDRESSED.**
   - `gallery.ts` `stepCountWords` (new, from line 324) says it: Speed to lead reads "6 steps, 1 of them inside a wait", the finding's own wording.
   - The count is `walkNodes(def).length`. "Inside" is the sum of `walkNodes({ nodes: list }).length` over each top-level node's `childLists`, so a deeper step counts under its top-level step.
   - This matches the preview. `describeDefinition` puts every child list inside the holder's own line through `inner(...)`: the wait's "If it does not come: …", an if/else branch, a split path, an action's "If it fails: …", an approval's timeout.
   - A holder with only empty lists adds nothing. Holder names have a fallback ("another step"). The plurals and the "and" join read right.
   - The card shows it: `template-gallery.tsx:71` (`card.size`), `page.tsx:54` (`size: stepCountWords(t.definition)`). The old `plural` helper is gone.
   - Tests: the new gallery test pins the shipped templates ("6 steps, 1 of them inside a wait", "1 step") and synthetic cases for each holder. The e2e assertion is updated (`workflows.spec.ts:1215`).

3. **M4 ("Starts when" assumed a clause): ADDRESSED.**
   - `gallery.ts` `startsWords` (new, lines 298-310; `CLAUSE` at line 298).
   - "Starts when …" leads only when every sentence matches `CLAUSE = /^(?:A|An|Any|The|One)\s/`. Several are joined with ", or ", and the lowercase first letter is kept as before.
   - I checked this against every registered trigger sentence in `catalog.ts` and `connectors/webhooks/spec.ts`:
     - Clauses, all starting A, The, Any or One: "A contact is created", "The tag … is added/removed …", "Any tag …", "A deal enters …", "A deal is won/lost", "A task is marked done", "A new lead arrives …", "One chosen webhook …", "Any webhook …".
     - Non-clauses, which get the neutral lead: "No stage change for N days …", "Every day at …", "On day N of every month …", "You start it from a contact".
   - Output: "Trigger: No stage change for 3 days in any pipeline." and "Trigger: You start it from a contact.". Several sentences that are not all clauses read "Triggers, any one of them: A. B.". Nothing is hard-coded to a kind, so later templates read right with no change.
   - The test `the card reads every registered trigger's sentence plainly` asserts its sample set equals `listTriggers()`, so a trigger a later task adds fails there until it gets a sample.
   - `page.tsx:52` calls `startsWords(t.triggers)`. The card shows the line whole (`template-gallery.tsx:70`), where it was "Starts when {card.starts}.". The e2e line "Starts when a new lead arrives." is unchanged and still true.

4. **M5 (refused template disappears): ADDRESSED.**
   - `gallery.ts` `refused(packKey, key)` is `console.error("gallery", { code: "TEMPLATE_REFUSED", ids: [packKey, key] })`: a code and ids only, no template text or definition.
   - It is called in `entry()` when the strict schema or `publishErrors` refuses a template (diff lines 257-260). Because `build()` calls `entry()` for the client's own pack first and then for the shared one, a refused own version that falls back to the shared one is logged too. It is also called for a key `workflows_key_check` would refuse; that check moved from the `keys` filter into the loop (diff lines 279-283), so a bad key no longer vanishes silently.
   - `describe.test.ts` lists `TEMPLATE_REFUSED` in `NOT_REASONS`, which is right for a log-only code.
   - The test asserts the exact `["gallery", {code, ids}]` shape for a schema refusal, a publish-check refusal (`{{owner.name}}`) and a bad key. It also asserts that no call carries any key but `code` and `ids`, that the shipped packs log nothing, and that the own-version fallback logs. The spy uses `mockImplementation`, so test output stays clean.
   - The log follows the codebase's existing `console.error(label, { code, ... })` style (`top-bar.tsx:115`, `api/hooks/in/[publicId]/route.ts`).

M1 was ruled by the controller and is not verified here.

### New Breakage in the Fix Diff

None.
- Checks:
  - `begin(...)` still runs first in `addTemplate`, so auth and the client gate are unchanged. The key check only adds an earlier refusal.
  - No other test or page uses the removed `GalleryCard.count`, `lowerFirst` (page) or `plural` (component). The only other assertion on the card words is `workflows.spec.ts` (the "Starts when a new lead arrives." line), which is unchanged and still true.
  - The `Needs` markup and its ARIA are untouched. The two edited `<p>` elements keep their classes and `[overflow-wrap:anywhere]`, so there is no new WCAG exposure.
- Words rules:
  - "Trigger:", "Triggers, any one of them:", "N steps, K of them inside a wait", "a step's failure path", "an if/else", "a split", "an approval" are all plain.
  - No codes, keys, or AI or tool names are shown. `TEMPLATE_REFUSED` only reaches the server log.

### Out-of-Scope Observations

- `describeDefinition`'s fallback for a trigger that is not in the registry is "A trigger that is not available". It passes the clause test, so the card would say "Starts when a trigger that is not available." That text is not from this diff. A template that reaches the gallery has passed the strict schema and `publishErrors`, so it cannot appear today. It is not blocking.
- The preview has extra lines for if/else and split steps: one per branch or path, plus "Otherwise". The count of top-level lines can therefore still differ from "N steps". The new wording does not claim a line count, and none of today's templates has this shape. Not blocking.
- The report's note that `invite.test.ts`'s `afterAll` can strand fixtures when its Mailpit fetch fails is a test-robustness note for that test, not for Task 80.

**Result: all four findings addressed. No new breakage.**
