### Merge 99: Task 99 Speed from lane 2 onto feat/automation-engine (Ruling EN249)

Work in the main checkout (lane 1), on branch feat/automation-engine at f415c076. The source is origin/feat/lane2h. It branched from feat at aee13304. Never run `git add -A`.

**0. First commit: Task 92-8 re-review minor R1-m1.**
- Add one pgTAP case to `supabase/tests/engine_steps.test.sql`: a message step whose outcome is `unknown` adds its "tag when it goes" tag. A mutation that makes `engine_finish` tag only on `done` must fail it.
- Commit it as `test(engine): an unknown send outcome still tags (Task 92-8 R1-m1)`.

**1. Cherry-pick these 15 commits, in this order:**
- e71c232f 65fad0a9 eab7a7b2 3ee996b2 09087ba8
- 9ee0233d 31bba1f6 4ad005b9 3bf7aa27 75085631
- e9dc6613 d7e48b5d 786bdf86 df91f098 f710f435

Follow the approach in LEDGER\merge-92-report.md.

**2. Re-stamp the migrations.** Both Task 99 migrations sort before feat's newest migration, `20261016150426_engine_fix_round_1`:
- `20261016050035_app_shell.sql`
- `20261016055605_clients_with_contacts.sql`

For each one:
- Make a new stamp with `npx supabase migration new <same name>`.
- Move the content in with `git mv` over the new empty file (or copy, then delete the empty one). Keep the content byte-for-byte, and keep the order app_shell before clients_with_contacts.
- Byte-compare old against new.
- Amend the cherry-pick that brought each one in, so no commit holds the old stamp.

**3. Newest bodies and columns.** feat changed a lot after aee13304: Merge 92, 98-3, 100, 92-4 and 92-8.
- Check that `app_shell` and `clients_with_contacts` still read columns and tables that exist with the same meaning on feat (memberships, roles, plans, entitlements, packs, contacts).
- Check that neither re-creates a function that feat changed.
- If anything clashes, rebuild it from feat's newest version, in a NEW migration.

**4. Conflicts.** Keep both sides. These are the likely files:
- the page server components and `src/lib/data/*` that 98-3, 100 and 92-4 also touched (funding pages, HQ, the deal page, Payments, Workflows);
- `src/proxy.ts`;
- the layouts;
- `database.types.ts`;
- e2e helpers (`hydrated()`, axe);
- the specs that lane2h and feat both changed.

Every page that gained a `loading.tsx` on lane2h must still answer 404 behind its role and pack gates (EN246; e9dc6613). A page added on feat after aee13304 that loads data also needs a `loading.tsx` in the same style: aria-busy, a visually hidden "Loading <page>", and the header kept.

**5. Gate.** Run each once, on the lane-1 stack:
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (NODE_OPTIONS=--max-old-space-size=4096)
- typecheck
- lint
- `npm run build`
- gen:types (no diff)
- the FULL e2e suite (never at the same time as unit)
- then demo:reset

Rerun a load flake once and name it. The known flakes are what-if.test (C-row in 92-12), C128, C129 and C133.

**6. Report.** Write LEDGER\merge-99-report.md with:
- the commit map (old to new hashes);
- the stamp check, with the old and new names and the byte-compare;
- the column check from step 3;
- each conflict and how it was resolved;
- the exact counts.

Do not push. Do not dispatch subagents. Send no cross-session messages.
