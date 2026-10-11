# Task 76 review: add to / remove from another workflow, and "Calculate a value" (e690ba8..bd961a6)

1. **Spec Compliance:** ✅ (brief, carries 1–8, controller rulings EN32b → Task 83 and "calculate writes back into the same field")
   ⚠️ Not verified here (read-only rules): pgTAP (`engine_other_workflows.test.sql`, `engine_steps.test.sql`), the integration file, the
   two e2e tests, typecheck and lint. I relied on the report's counts for them. I re-ran the focused unit files: calc, registry, step,
   test-run, describe, publish-check and actions/workflows, 7 files, 478/478 pass.

2. **Strengths.**
   - `engine_effect` is re-created from its newest body (`20261011114634_assignment_rotation_fixes.sql` l.76–300, the last of the 5
     migrations that define it). A `diff` of the two bodies shows only the 4 intended changes (`expect` CAS on both field_set branches,
     EN003 + `clock_timestamp()` in run_start, lock-then-settle in runs_exit, two declarations). `language plpgsql set search_path = ''`
     is kept. It stays an invoker helper (it never was a definer), and the only revoke it ever had (public, anon, authenticated,
     service_role) is restated. Signature unchanged.
   - Money is exact: BigInt decimals, one rounding, half away from zero (the brief's rule). Results are checked with
     `isSafeInteger`/`isFinite`, so NaN and Infinity never reach a field. The stored form goes through `validateCustom`, so a calc follows
     the same field rules as a person's edit.
   - The compare-and-set on `field_set` is correct. The UPDATE's `custom -> key = expect` predicate is re-checked on the newest row
     version under READ COMMITTED. 40001 rolls back the whole `engine_apply` (no step run is left), and the step is worked out again from
     the new value. A lost answer is a `repeat` at the same step key, so a calculation is never applied twice.
   - Same-client isolation has three layers: the `scopedDb` read, the SQL `w.client_id = r.client_id`, and the matcher's
     `wf.client_id = e.client_id`. Another client's id gets the same code and words as a missing workflow, and its name is never read.
   - Tests check real behaviour. They cover retry-once, the self-trigger, ping-pong at 10/day, client scoping, the off/no-manual task
     titles, EN10 (vars `{}`, no amount in history), the `expect` race in SQL, and the zombie-send settle.

3. **Issues.**

   **Critical:** none. **Important:** none.

   **Minor**
   - **M1 (concern 4): whole-business workflows can publish steps that always fail.** Where: `src/lib/automation/publish-check.ts:142`
     (the rule belongs next to SEND_NEEDS_CONTACT); `effects.ts:147`; `engine_other_workflows.sql` record check. In a
     `subject: "client"` workflow, "Add to another workflow", "Remove from" (another / all others / all) and "Calculate a value" fail every
     run with 23514, "the record does not allow this change". The same happens for a calc on a Deal in a contact workflow
     (`step-card.tsx:462` always offers Deal), the same class as Task 7 concern 6. Nothing is harmed, but the run fails every time with
     vague words, and two rules already set the precedent (SEND_NEEDS_CONTACT, EN74's SPLIT_NEEDS_RECORD).
     **Verdict: publishing must refuse them. Hiding them in the builder is optional polish.** Hiding alone is not enough: the subject can
     be switched after the step is added (the EN74 e2e shows exactly this), and templates and the RPC bypass the builder. No run check is
     needed, because the run already fails loudly and once, not in a loop.
     Cheapest correct fix: about 6 lines in `check()` plus one `publish-check.test.ts` case:
     ```ts
     const needsContact = node.kind === "workflow.start" || (node.kind === "workflow.remove" && params.from !== "this") || (node.kind === "calc" && params.object !== "deal");
     if (needsContact && def.settings.subject === "client") add(node.id, "STEP_NEEDS_CONTACT", "This step works on a contact, and this workflow runs for the whole business.");
     if (node.kind === "calc" && params.object === "deal" && def.settings.subject !== "opportunity") add(node.id, "STEP_NEEDS_DEAL", `This step changes the run's deal, and this workflow runs for ${SUBJECT_WORDS[def.settings.subject]}.`);
     ```
     The STEP_NEEDS_DEAL line is optional here. It is the set_field/Task 7 concern 6 class and could go in the same later sweep.
     Recommended in this task's fix round because the fix is this small.
   - **M2: an amount read from another field is never type-checked.** Where: `src/lib/automation/effects.ts:152,161`. `loadCalc` checks
     only that the `amount: { field }` field exists and holds a number. A money field holds cents, so "Add the value of Deposit to
     Visits" adds 5000, not 50, and "Multiply Balance by Deposit" multiplies cents by cents. This is latent: the card never offers
     `{ field }`, and no template uses it yet. Fix: require the amount field's type to be `number`, or `money` only when the target is
     money and the op is add or subtract; otherwise `CALC_TYPE`.
   - **M3 (carry 1): the tripwire watches the `call` flag, but the SQL gate watches the kind.** Where:
     `tests/unit/automation/registry.test.ts:524`. The test fails once a trigger spec with `call: true` is registered, which I checked:
     `TRIGGERS` holds the core and every connector spread line, so the pin really trips. But send_gate's gate 1
     (`20261010185448_send_gate_fixes.sql:123–125`) blocks on `trigger_kinds like 'call.%'`. A `call.*` kind registered without the flag
     would slip past the pin. Fix: filter on `spec.call || spec.kind.startsWith("call.")`. The TODO in `effects.ts:44–47` and the pinned
     comment both name EN32b and Task 83 and the fix path. That part is correct.
   - **M4 (concern 6): "turn it on" is the wrong advice for a target that is gone or in the trash.** Where: `describe.ts:147`,
     `effects.ts:91`. A purged id, a foreign id and a trashed workflow all get "Could not add them to … : turn it on and give it a
     'Started from a contact' trigger". A trashed one also shows its name, and the right advice there is to restore it. **Verdict:
     acceptable now, and free of leaks.** The lookup is `scopedDb`; a foreign workflow's name is never read; a foreign id and a missing
     id give the same code and words, so there is no cross-client existence oracle; the SQL 23503 path is never reached. The builder
     already shows "A workflow that no longer exists" on the card. Optional later: TARGET_GONE, "the other workflow no longer exists:
     choose another in this step".
   - **M5 (concern 7): the last-rung 40001 failure says "it tries again".** Where: `step.ts:252–254`. **Verdict: acceptable.** The
     race window is the milliseconds between `loadCalc`'s read and `engine_apply` in the same step. To lose six times in a row, over a
     ladder of up to 72 h, needs a pathological concurrent writer. Engine runs cannot be that writer, because one contact's runs are
     leased one at a time. The ending is safe (nothing is written; the run fails). The words "the database was busy, so it tries again"
     are wrong on a final failure, but that is pre-existing for every class-40 code at the end of the ladder. Optional: a `CALC_CHANGED`
     code on the last rung.
   - **M6 (info): a run removed while held, whose executor then dies, keeps `started`/`sending` forever.** Where:
     `engine_other_workflows.sql:240–262`. Such a run keeps its step `started` and its message `sending` with nothing left to settle
     them, because exited runs are never claimed. This is reachable only when a zombie R (expired lease, not re-claimed, since
     `engine_lease` matches `locked_until = p_lock` without an expiry test) removes an X that B claimed meanwhile, and then B crashes.
     Before this task every removed run behaved this way, so this is a strict improvement. No re-send is possible. No action.

4. **Answers to the dispatch questions**

   1. **Concern 4.** Publishing should refuse the steps (M1). Hiding them in the builder is optional. The cheapest correct fix is one
      publish rule next to SEND_NEEDS_CONTACT plus one unit test, with no run check.
   2. **Concern 5: never sent twice. Verified.** Claim refuses a run while another run of the same contact holds a live lease
      (`engine_cron.sql:343`). So when R's runs_exit meets X with a `started` step, X's executor A has an expired lease (or X was
      re-claimed by B, the held branch). Checked rule by rule:
      - **EN37.** A's `engine_finish` waits on X's row lock (contact and workflow `for key share` are compatible, so there is no cycle).
        It then finds no `started` row and returns false. The provider id is lost and the message reads `unknown`. This is the same
        trade-off already accepted for claim-settle and for Retry/Skip (Task 10 concern 3).
      - **EN38.** runs_exit never releases a step; it only settles it `unknown`. A's lease-bound release later finds no `started` row and
        no lease.
      - **EN45 / EN45b.** Finish returns, so the open mark is cleared. If finish raised instead, the error goes up, and an exited run is
        never claimed again.
      - **EN46.** Exited runs are not retryable (`enrollments_act` retries only failed or paused runs). Retry/Skip move past
        `unknown`/`done` anyway.
      - If A had not yet called the provider, it still sends once, after the removal. That is the existing lease-expiry limit, not a
        double send.
   3. **Concern 6.** Acceptable and free of leaks (M4).
   4. **Concern 7.** Acceptable (M5).
   5. **`engine_effect`.** Built from the newest body: yes; it is the 5th and newest of 5 definers (diff above). Grants restated: yes, the
      revoke is the only grant it ever had. `search_path=''`: yes. Compare-and-set: correct (Strengths).
      - **EN003 holds.** The SQL check sits in the same transaction as the event insert. The executor maps EN003 to
        TARGET_NOT_STARTABLE through `verdict()` ("EN" class → permanent → `failStep`). The task-create at the same key is fresh, because
        the refused apply rolled back. Tested in step.test.ts and pgTAP ×3.
      - **EN39 stamping is right.** `enabled_at := now()` is the enabling transaction's start, which comes before its commit, which
        comes before the snapshot that saw `enabled`, which comes before this insert's `clock_timestamp()`. So a start made now is never
        older than the switch-on it saw. A switch-off and switch-on after the check drops the start silently, which matches EN39 and GHL.
   6. **Carries.**
      - **Carry 1.** ✅ The TODO is in `effects.ts` and registry.test.ts; the pin trips on `call: true` (harden per M3).
      - **Carry 2.** ✅ Same client: the three layers above. Re-entry, runs-per-day and SELF_TRIGGER all come from the matcher, through the
        `manual` event with `match.workflow_id` (int tests: self-trigger pauses, ping-pong 10/10 with RUNS_PER_DAY). Exactly once: the
        step key (`repeat: true`, int test) plus the event's `external_id` `run:node:visit` `on conflict do nothing`. An off, deleted or
        no-manual target gives TARGET_NOT_STARTABLE and the brief's task title verbatim. EN39 is not applied to manual starts (stamp).
      - **Carry 3.** ✅ runs_exit is built from the newest body, with "this / another / all others / all".
        - "this" is one `engine_stop`; "all" is the runs_exit apply plus a `wait.stop` mark. `engine_apply`'s repeat path still
          advances to that mark, so a lost answer also ends the run.
        - Removal is exactly once: a repeat at the same key does nothing, and exited runs no longer match.
        - A mid-send step is settled `unknown INTERRUPTED`, never re-sent (Q2).
        - The history lines are plain: "Removed by the workflow «X»" (named at render time, client-scoped), "Ended: a step removed it
          from this workflow", "the step was cut off before its outcome was known".
      - **Carry 4.** ✅ Cents use half away from zero (the brief's rule; the carry's "half-up" is the same for positives, and the brief
        governs negatives). There are no floats. Divide by zero is a permanent `fail()` with words, never stored. EN70 needs no zone:
        date fields hold calendar days and no "today" is involved (concern 8 accepted). Types are number, money or date only. The write
        goes through `field_set` after `validateCustom`; the CR020 and funding guards fire in the database as for any field_set.
      - **Carry 5 (EN10).** ✅ The result goes only into the field. `field_set`'s history detail is `{kind, contact_id}`. `step_runs`
        stores no effect (`engine_apply` inserts status only). Vars are untouched; the int test shows vars `{}` and no amount in history.
      - **Carry 6.** ✅ The picker reads `workflows` through RLS with `client_id`, not trashed, and not this one. It uses native labelled
        selects, unavailable options carry their reason in text, and axe is clean in e2e.
      - **Carry 7.** ✅ One new migration, made with `migration new` and sorting last. The newest body is used, the revoke is restated,
        EN13 is noted in the header, and `demo:reset` was run (per the report).
      - **Carry 8.** ✅ `test-run.ts` split case: for `subject === "client"` it records one `failed` step, SPLIT_NEEDS_RECORD, with
        `reasonText`'s words plus "The run would stop here.", and ends the walk with no "always" promise. Unit-tested.

5. **Assessment**

   **Task quality:** Approved

   **Reasoning:** The SQL is built from the newest body and changes only the intended lines. Exactly-once, same-client isolation, EN10,
   EN37–EN46 and the money rules all hold, and the tests check real behaviour. M1 (a whole-business publish rule) is a small, worthwhile
   fix-round item, and the rest are latent or wording points.

---

## Re-review: fix round 1 (bd961a6..ef782b0), scoped to M1–M3

**Verdict: Approved.** There are no new findings. I re-ran 6 focused unit files at ef782b0 (publish-check, step, registry,
actions/workflows, describe, calc): 462/462 pass. Not re-run here: the integration file (the report says 10/10), typecheck and lint.

- **M1: fixed.** `publish-check.ts` adds STEP_NEEDS_CONTACT next to SEND_NEEDS_CONTACT.
  - It refuses these steps in a whole-business workflow: "Add to another workflow", "Remove from" with another workflow, every other one
    or all of them, and a calculation on a contact field.
  - "this" is rightly allowed: it is a plain `engine_stop` and needs no contact.
  - STEP_NEEDS_DEAL refuses a calculation on a deal's field in any workflow that does not run for deals (contact, client, invoice,
    appointment). Each step gets one code, never both.
  - Neither code is in RUN_CHECKS, so `run.ts:57` keeps running versions that were already published. That is the intended "publish
    only" choice, and the run still fails loudly with 23514.
  - Both codes have words in `REASON_TEXT`, so the code-scan and the "no line shows a code" tests still hold.
- **M2: fixed on both paths.**
  - `amountFieldType` encodes the rule I gave: money only for money added or taken away, otherwise number.
  - At run time, `loadCalc` checks the source field's type right after the target's type check and before any read or write. A mismatch
    goes through `fail()`, a permanent failure with words and nothing written.
  - At publish, `publishErrors(def, fields)` checks only when the app passes the client's fields. `publishWorkflow` reads
    `field_definitions` through the member's row-level security with `client_id = row.client_id`, after `adminOf`, and only when a
    calculation takes its amount from a field.
  - A field the client does not define is left to the run (FIELD_UNKNOWN), which is right.
  - The other callers (`run.ts`, `packs/load.ts`, `describe-it.ts`) pass no fields, so their behaviour is unchanged.
- **M3: fixed.** The pin now trips on `call: true` or a kind starting with `call.`, matching gate 1's `like 'call.%'`. It also asserts
  its own predicate.
- **Tests are real.**
  - publish-check: five STEP_NEEDS_CONTACT cases plus negatives, STEP_NEEDS_DEAL in three subjects, and four kinds that fit plus five
    that do not. Each yields `[]` without the rule.
  - step.test: without the check, the step goes on to `engine_apply` (10 + 5000), so `["engine_stop"]` fails.
  - workflows.test: without the check, publish succeeds. The test also pins the `client_id` filter and that a typed amount reads no
    fields.
  - The tripwire passes on today's registry by design. Its predicate assertion is what pins the hardening.
- **No regression in the touched code.** `fromField` walks nested nodes, as `check()` does, and `paramsOf` was already imported. A
  draft with no calculation from a field makes no extra read. Packs use none of the new steps, and the report's full unit run (4035) and
  the integration file pass.
- **(a) Acceptable.** The builder still offers the steps, and publishing refuses them with a plain message on the card. This is the
  required half. Hiding them from the add menu, as EN74 does for a split, stays optional polish.
- **(b) Acceptable.** An RPC publish already skips every TS-only publish rule. Only RUN_CHECKS are enforced again at run time, and this
  rule cannot be one, because a field's type can change after publishing. So the run's own check is the authoritative one, and it fails
  permanently with words and writes nothing. That is the safe outcome.
