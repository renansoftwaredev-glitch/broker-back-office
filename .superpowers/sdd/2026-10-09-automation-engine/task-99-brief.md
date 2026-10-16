### Task 99: Speed — make every click feel fast (Ruling EN237; LANE 2 after 92-1)

**Why.** Renan said on 2026-10-15: "feels a little slow when i click things". On staging, the Vercel functions ran in iad1 (US East) while Supabase runs in us-west-2. Renan is moving the Function Region to pdx1 in the dashboard; that is not part of this task. This task fixes what the code controls.

**Goals, measured before and after:**
1. **Instant feedback on every navigation.** Add a `loading.tsx` to every app route group that loads data: agency HQ, clients, a client's Home, Contacts, Deals board, deal page, Workflows, a workflow builder, Payments, Documents, Results, Settings tabs, and the Funding pages. Today there are zero `loading.tsx` files.
   - Each skeleton uses the page's own layout, so nothing jumps when the data arrives.
   - Keep the page header and title visible.
   - Never put a spinner on the whole screen.
2. **No request waterfalls.** For each page's server component and its data loaders (`src/lib/data/*`), find awaits that run one after another but do not depend on each other. Run those together with `Promise.all`, or start them before awaiting.
   - Read `node_modules/next/dist/docs/` (Next 16) for the current data-fetching, streaming and caching guidance before you change anything.
   - Use `<Suspense>` boundaries so slow panels stream while the rest of the page shows.
3. **One auth check per request.**
   - Check that `src/proxy.ts` and the layouts do not repeat `getClaims`, `getUser` or `getSession` and membership reads for the same request. Share them per request with React `cache()` where they repeat.
   - Carry from the funding plan: "cache getClientTeam per request".
4. **Query count per page.**
   - Add a dev-only counter: count Supabase calls per server render and print it to the server log, behind `DEBUG_QUERIES=1`. It never runs in production.
   - Report the count for the 12 busiest pages, before and after.
   - Any page with more than 8 round trips gets a fix: combine reads, or use one SQL function where that is simpler.
5. **Prefetch and links.** Navigation uses `next/link` with the default prefetch. Sidebar links are never plain `<a>` tags.
6. **Client bundle.**
   - Check that no large library is pulled into a client component when a server component could hold it.
   - List the 5 largest client chunks from `npm run build`, before and after.

**Measure.**
- Locally, against the lane-2 stack, time server render for the 12 busiest pages using `next build` + `next start`, three runs each, as the median.
- Report a table: page | queries before → after | render ms before → after.
- Add an e2e check that each `loading.tsx` shows a page title within 300 ms of a click. Use a slowed-down route in test only, behind a test-only header that production refuses.

**Rules.**
- Do not change money, engine, RLS or SQL behaviour. A new SQL read function is allowed only to combine reads. It is security invoker and stays under RLS. Create it with `npx supabase migration new`.
- Never re-create a function lane 1 is changing.
- No new dependency.
- Follow WCAG: skeletons carry `aria-busy` and a visually hidden "Loading <page>".

**Gate.**
- `npm run build` (must pass)
- the full unit suite
- `npm run test:int`
- `npm run test:db`
- typecheck and lint
- the whole e2e suite, once
- then `npm run demo:reset`

Rerun a load flake once and name it.

**Report.** Write it to LEDGER\task-99-report.md, with the before/after table, the commits and the test counts.
