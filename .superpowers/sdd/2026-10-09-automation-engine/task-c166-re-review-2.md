# Task C166 re-review 2: fix round 2 (re-review I-1)

**Verdict: Approved.** 0 Critical, 0 Important, 0 Minor. I-1 is closed, and the deviation is right (ruling below). There is one merge-time note.

Code: lane 2, feat/lane2-c166 340571cd on 4d4460aa. `git diff 4d4460aa 340571cd` is byte-identical to task-c166-fix-2-package.diff.

## What I ran
Nothing. At 22:23Z the e2e.lock was held ("lane1 R4b-4 fix 1 implementer … 2026-10-19T22:22:16Z"), so this is a static read. The implementer's runs stand: pgTAP 42/42, int payments-schedules and invoices-run 43/43, unit 1256/1256.

## Ruling on the deviation (the wait gives the claim's try back): accepted
My brief's test made 3 claims while one lease lived. A function that sets only `lease_until` reaches `tries = 3` on the third claim and gives up, so the brief contradicted itself.

The real reason to accept it is the meaning, not the test:
- a claim that meets its own live lease tried nothing;
- `invoice_send_claim` has already counted it (+1);
- giving exactly that +1 back, never below 0, makes `tries` count real attempts only.

In production only one waiting claim happens per lease, because the wait moves `lease_until` to the lease end. So the give-back costs nothing there, and it keeps the count right if a tick still claims early, for example after a manual queue edit.

## The six questions

**1. Can a stopped try go uncounted? No.**
- A stopped try took a real claim, and that claim's +1 is never given back.
- `invoice_send_wait` runs only on `busy`, and `busy` only comes from the claim that met the lease. It returns before taking anything (send.ts:303–306).
- Each wait gives back only its own +1 (`greatest(tries - 1, 0)`, and the claim made it at least 1), so the net change for a waiting claim is 0.
- If the wait RPC fails, the try stays counted and the 2-minute queue lease stands. That errs toward telling the owners, never toward a silent loop.

**2. Can the drain wait forever? No.**
- `busy` needs a live lease whose holder's request id is the engine's.
- A lease is renewed only by a new claim on a lapsed lease. That is either the engine's own real try, which counts, or a member's Send. A member's re-take keeps the engine's request id, so it reads as `busy`, and it lasts no longer than that Send.
- Each engine-held lease therefore costs one counted try. After `INVOICE_SEND_TRIES` of them, the next busy claim gives up (question 3).
- A loop would need a member to start a new Send at every lease end. Human activity is the only bound there, as with every other member hold.
- `sent.until` is always set for `busy`. BeingSent is built only from a non-null `until`.

**3. Is the `row.tries - 1 >= INVOICE_SEND_TRIES` boundary right? Yes.**
- `row.tries` includes the waiting claim's own +1, so `row.tries - 1` is the number of earlier counted tries.
- The trace: stop at T (tries 1) → wait (1) → T+15 real try, stopped again (2) → wait (2) → T+30 real try, stopped (3) → the next claim sees 4 − 1 = 3 ≥ 3 and runs `done(true)`.
- So the owners are told after 3 stopped tries. That is the same count as the catch path, which gives up when the third try that throws has `tries = 3`.
- At that moment the engine's lease is still live. A member's Send gets BEING_SENT until it lapses, then finishes under the engine's request id, so no second email goes.

**4. Does a member-held lease behave as before? Yes.**
- A lease whose request id is not `requestId(invoice.id)` answers `held` and goes through `done(false, until)` (lease to the lease end, `tries = 0`), exactly as before.
- The test "the engine waits for a member's send in flight…" is unchanged.

**5. Grants and search_path: correct.**
- `public.invoice_send_wait` is `language sql`, security definer, `search_path ''`, and its one table is qualified as `private.invoice_send_queue`.
- EXECUTE is revoked from public, anon and authenticated and granted to service_role.
- It is a new name with no overload, and it is client-scoped by `p_client_id` from ScopedDb.
- pgTAP checks all of this, plus the give-back (2 → 1) and the new `lease_until`.

**6. Does the migration sort correctly? Yes.**
- 20261019221838 sorts after C166's 20261019193230 and after R4b-4's 20261019192940, the newest on feat and on origin/feat.
- **Merge-time note:** lane 1's R4b-4 fix round is running now. If it adds a migration stamped after 22:18:38 and merges first, this one becomes out of order for `db push`. Check the order at the cherry-pick. If needed, re-stamp it before the push, since neither is on staging yet.

## The test would fail on the old code
- **The m3 code:** the third forced tick reaches `tries = 3` in the catch path, runs `done(true)` and adds a notification, which fails `notifications = []`. The implementer saw it red at this exact check.
- **A wait that only set `lease_until`:** the third tick also gives up, so the test pins the give-back too.
- **The second phase** (lapsed lease, one tick): it proves the engine finishes under its own request id with the email that already went (no second email). The queue row is gone and nobody is notified.

## Findings
- **Critical:** none.
- **Important:** none.
- **Minor:** none. C170 (Remove and Void taking the lease, re-review 1 m-1) stays a carry.

## Fix-round list
None. C166 is ready to merge. At the cherry-pick, check the migration order against whatever lane 1's R4b-4 fix round adds (question 6).
