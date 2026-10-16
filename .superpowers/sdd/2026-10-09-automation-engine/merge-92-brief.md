### Merge 92: security parts 92-2, 92-3 and 92-1 from lane 2 onto feat/automation-engine (Ruling EN242)

Work in the main checkout (lane 1), branch feat/automation-engine. The source is feat/lane2g.

Cherry-pick ONLY these commits, in this order:
- b65c86e7, 27dfe101, a6ade600 (Task 92-2/92-3)
- 032a0fbe, 39bb74ce, eee65a8a, 0ba813a6 (Task 92-1)
- a508cf63 (Task 92-1 fix round 4; migration 20261016043443_connection_secret_drop_calendly_only)

Everything below those commits on feat/lane2g is already on feat. Follow the approach in LEDGER\merge-37-report.md. Never run `git add -A`.

1. **Stamps.** feat's newest migration is 20261015192707_partner_staff_words. The lane-2 migrations all sort after it, so no re-stamp should be needed:
   - 20261015204456
   - 20261015224907
   - 20261016015223
   - 20261016023446
   - 20261016033709
   - round 4's migration

   Check this before you start. If feat gains a newer migration first, re-stamp with `git mv`, keep the content unchanged and the order kept, and byte-compare.
2. **Newest bodies.** Since lane 2 branched, feat has added Task 98 batches 2 and 3 (UI only, no SQL). Check that no function these commits re-create was re-created on feat in between: `health_check`, `send_gate`, `call_record`, the connections and webhook functions. Rebuild any clash from feat's newest body, in a NEW migration.
3. **Conflicts.** Keep both sides. These files are the likely ones:
   - `connections.ts`
   - the `src/app/api/hooks/**` routes (renamed to `[hookKey]`)
   - `monitoring/webhooks.ts`
   - the Calendly webhook
   - the Stripe client
   - `docs/go-live.md`
   - `.env.example`
   - the schema/rls/access tests
   - `database.types.ts`

   UI files from 98-2/98-3 should not overlap.
4. **Release notes for Release 4:**
   - `STRIPE_WEBHOOK_PATH_KEY` and the two new Stripe webhook URLs;
   - every Authorize.net client presses Connect again;
   - the gate "Authorize.net connections without hook_key = 0" before real payments;
   - the "one delivery shows 200" check;
   - the new Health alert kinds;
   - the `object-src 'self' blob:` rule on /d/;
   - the `/pay/` masking.
5. **Gate.** Run each once, on the lane-1 stack:
   - db reset, seed:packs, demo:seed
   - test:db
   - unit
   - int (NODE_OPTIONS=--max-old-space-size=4096)
   - typecheck
   - lint
   - `npm run build`
   - gen:types (no diff)
   - FULL e2e (never at the same time as unit)
   - then demo:reset

   Rerun a load flake once and name it.
6. **Report.** Write LEDGER\merge-92-report.md with the commit map (old → new hashes), the stamp check, the conflicts and how they were resolved, the exact counts, and the release notes. Do not push.

Do not dispatch subagents. Send no cross-session messages.
