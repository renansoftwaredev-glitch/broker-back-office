### Task 92-13: The docs and go-live doc, plus C135, C136 and C137 (LANE 2)

**Why.** Before production, `docs/go-live.md` must hold every step the build has collected. One small security fix comes along: unknown `/api/*` addresses must answer 404, so a provider posting to a wrong webhook address retries instead of seeing success.

**Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200), run `git fetch origin && git switch -c feat/lane2p origin/feat/lane2o`. The base is the 92-10a head; the controller gives the sha. Run db reset, seed:packs and demo:seed only if you run the e2e.

**Rows (LEDGER\task-92-plan.md):**
- **C137 (code, first):** add `src/app/api/[...rest]/route.ts`, answering `404` with JSON `{"error":"Not found"}` for every method: GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS.
  - Read the Next 16 route-handler guide in `node_modules/next/dist/docs/` first.
  - Every existing `/api/*` route must keep winning over the catch-all. Prove it with an e2e test (or an integration test against the dev server) that does all of these:
    - POSTs to `/api/hooks/stripe-old-path-that-does-not-exist` and gets 404 JSON;
    - GETs `/api/nope` and gets 404;
    - gets the old status, not 404, from one real hook path (e.g. `/api/engine`, which answers 401 without the secret) and from `/api/shell`.
  - The proxy or middleware must not turn the 404 into a redirect to login for unauthenticated API calls; check `src/proxy.ts` (or the middleware) and say what it does.
- **C136 (code):** `CONNECT_EVENTS` in `src/lib/connectors/stripe/spec.ts` is unused and lacks Release 3's five `customer.subscription.*` events.
  - Make it the single source of the event list that the release notes and go-live.md print: add the five, and add a unit test pinning the list.
  - If nothing could ever read it, delete it instead. Say which, and why.
- **C135 (docs):** `docs/go-live.md` §11 (b) says 17 cron jobs, but staging has 23. List them by name from the migrations (`cron.schedule` calls, newest per name), with their schedules. Add a unit test that counts the `cron.schedule` names in the migrations and compares them with the doc's list, so the doc cannot drift again.
- **C77 (docs):** `docs/connectors/recipes.md:29`: the recipes 503 line is stale ("not JSON" now counts only for Google).
- **C102 (docs):** in `docs/product/GHL-PARITY.md`, re-mark the 50 SKIP rows as LATE (R8), except the vendor-model skips, which stay SKIP. List each row changed.
- **C28 (docs):** go-live deploy checks: Health may flag the new hourly `state-deadlines` job once after deploy.
- **C34 (docs):** hosting: off Vercel, `x-forwarded-for` must be set, or partner sign-in and referral-link limits share one bucket.
- **§4 lines not yet in go-live.md:** add every line of the plan's §4 that `docs/go-live.md` does not already hold. These are the sections:
  - the Stripe sandbox checks;
  - the Authorize.net sandbox checks;
  - the click-throughs on real accounts;
  - the firewall paths `/e/*`, `/i/*`, `/pay/*`, `/s/*` and `/partners/*`;
  - the redirect URLs;
  - the `EST-` pre-check;
  - the deploy checks (`seed:packs` after each pack bump, the new cron jobs);
  - production's own Supabase secret key;
  - rotating the staging service-role key before real client data.
  Also add the Conversations lines:
  - Realtime enabled on the hosted project for `conversations` (R4a-3 adds the publication);
  - Function Region pdx1 (Vercel), still pending with Renan.
- **Release 5 notes stub:** create `docs/releases/release-5-notes.md`, unless the repo keeps notes elsewhere (look first). It lists, so far:
  - the dropped `workflows.folder` column and `private.workflow_folders_from_labels()` (92-10a);
  - the re-stamped migrations of R4a-1;
  - the Conversations menu item;
  - inbound texts visible, with the backfill running during db push;
  - Send later (R4a-2), when it lands.
  The controller completes it at release time.

**Rules:**
- Docs in plain words, with facts only; label estimates [A].
- No AI or tool names in client-facing text (docs for Renan may name providers).
- Never copy GoHighLevel wording into the product. GHL-PARITY.md is internal and may quote row names.
- Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts` or `.superpowers/`.
- EN268: before any Playwright run, check `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`. Run at most the one spec file you add, and never while the lock exists.

**Gate, run each once:**
- unit
- typecheck
- lint
- build
- the C137 test
- int (only if you added an integration test), with the verbose reporter to a file

**Report:** LEDGER\task-92-13-report.md, with a table of row | what changed | file:line, the C137 proof, the cron list, and the commits. Push feat/lane2p when green.
