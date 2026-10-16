### Task 100: Template quality — best-in-class automation templates (Ruling EN239)

**Why.** Renan said on 2026-10-15: "make sure they are the best of the best for automations". Templates are the first thing a client sees working.

**Source of truth.** LEDGER\template-research.md, with 91 sources. Read all of it:
- section 0.1 lists what the engine already enforces;
- section 0.2 has the ten findings;
- sections 1–3 give the benchmarks, industry details and rules;
- section 4 has the per-template upgrade notes (P1/P2/P3);
- section 5 lists the missing templates per pack;
- section 6 is the draft quality bar.

Every number in a template comes from that file with its source, or carries an [A] label in the template's description.

**Split into three parts. Commit each part as soon as it is green.**

**100a: the quality bar and the lint.**
- Turn the section 6 draft into `docs/templates/quality-bar.md`, written in plain words.
- Add a pack lint test (`tests/unit/packs/template-quality.test.ts`) that enforces every machine-checkable item on every workflow, shared and per pack. Examples:
  - an exit goal or stop-on-reply where the research says one is needed;
  - the first SMS of a sequence has an opt-out line;
  - SMS segments are counted, with a cap;
  - no link-shortener domains;
  - quiet hours on;
  - marketing email carries `{{business.address}}`;
  - each wait carries a `source` or an `[A]` note in its description.
- Run it once against today's templates and record which templates fail. They are fixed in 100b and 100c.

**100b: the P1 upgrades and the engine changes they need.** Templates: `speed_to_lead`, `missed_call_text_back`, `review_request`, `estimate_follow_up` (shared), `subscription_reminder`, `failed_payment`, `deposit_on_won`.
- Engine and data changes allowed, each the smallest that works:
  - a configurable renewal-reminder lead time (it is fixed at 3 days today);
  - a deposit percentage setting with the state caps from section 3.6 (CA the lesser of $1,000 or 10%; MD and PA one third). Keep the cap table in one file, with sources;
  - a dedupe tag or once-per-deal rule for review requests;
  - completion- or paid-based review triggers per pack;
  - multi-channel staff alerts, if the engine already supports them (otherwise in-app plus email).
- Never re-create a function another lane is changing. Task 92-8 owns `step.ts` and `run.ts` changes: if 100b needs either, stop and report BLOCKED with the exact change.
- If a migration is needed, make it with `npx supabase migration new`.

**100c: the P2 and P3 upgrades plus the missing templates.**
- Upgrade everything else in section 4.
- Add the section 5 templates each pack lacks: HVAC seasonal tune-ups, roofing after a storm, law-firm intake, med-spa rebooking, membership renewals and win-back, B2B nurture, referral asks, lost-deal win-back, onboarding.
- Write each one in the client's voice, short and personal. Never copy vendor text.

**Rules for all three parts:**
- New and changed templates install **switched off**.
- Existing clients keep their own copies. New versions reach new clients through pack versions: bump every pack whose definition changes, one past feat's current version.
- Every string passes `claimProblems`. No AI or tool names in client-facing text.
- Funding: never send funding offers by text, and never to consumers (memory "Funding offer policy").
- Credit repair stays on hold: don't add templates to it.
- Carrier and platform rules are hard constraints: 10DLC/CTIA, quiet hours, Google's no review gating, CAN-SPAM postal address. Lawyer questions are not, and go to the packet.

**Gate, run each once:**
- `npx supabase db reset && npm run seed:packs && npm run demo:seed`
- `npm run test:db`
- the full unit suite, including the new lint
- `npm run test:int`
- typecheck and lint
- the e2e specs for workflows, templates/packs, invoices, subscriptions and calls
- `npm run demo:reset`

**Report:** LEDGER\task-100-report.md. Include a table of each template with before and after: touches, timing, exits and channels, each source, the lint results, and the pack version bumps.
