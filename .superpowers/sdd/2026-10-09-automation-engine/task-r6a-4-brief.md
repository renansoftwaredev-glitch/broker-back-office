### Task R6a-4: Site and address finder (LANE 2; M; spec pipeline steps 4, 5, 8; feasibility §6; EN428 C9, C16, C26)

**Why.** Finding the business's own site and a published address is the funnel's bottleneck; the sample measured where it goes wrong.

**Builds on.** `src/lib/business-audit/reader.ts` (`createReader`, robots, SSRF guard), `parse.ts` (`parsePage`), `normaliseAuditUrl`; R6a-1 `isFreeMail` (imported, not copied).

**Do.**
1. `readSitePages(url, reader)`: the home page, up to five contact, about, booking or request pages and the first privacy-policy link, as `ParsedPage[]`.
2. `prescreen(url, reader)`: DNS resolves, home page HTTP 200 and HTML, robots allows `TrifectaAuditBot`, not parked or domain-sale (marker list), not a national-brand domain (code list from the sample), and the lead-gen pattern as a flag, not a drop.
3. `confirmOwnSite(pages, record)`: the record's phone (last 10 digits) or a licence number matching `licence_records` appears on the pages; a redirect to another registrable domain fails.
4. `findAddresses(pages)` (pure over pages): `mailto:`, Cloudflare-protected (`/cdn-cgi/l/email-protection`) and visible-text addresses (script and style excluded); `noTransferNotice` (`'email'|'sms_only'|null`; the CCPA link alone is not a notice).
5. `normaliseAddress` (parity with `private.email_canonical` through `addresses.json`) and `hasMx` (DNS only; no SMTP); refused prefixes `noreply`, `no-reply`, `donotreply`, `postmaster`, `abuse`, `mailer-daemon`, disposable domains; role and personal-looking flags; free-mail and sister-domain addresses accepted.
6. `OB_WORDS_FL` and `bannedWordIn` in `words.ts`; a hit on the business name or domain (domain split on punctuation) returns `skip: 'restricted_word'`.
7. **Area names (EN428 C16):** `saveRun` (R6a-1's action) refuses an area name with a banned word for `intro_local` use and offers the county name; a test pins it.
8. **The doubled fetch (EN428 C26):** the finder and the later light audit each read the site through the same reader politeness (≥ 1 s per host); the report records the doubled request count and machine time per site from the integration run; sharing one read is the upgrade path, carried.

**Data.** None (pure plus DNS).

**Rules.** Never retry under another user agent after a 403; a 403 makes the lead phone-only. Every fetch through the reader. DNS through `node:dns/promises` with a 2 s timeout, overridable in tests.

**Tests.** Unit and integration below; one fixture per `OB_WORDS_FL` word.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6a-4-report.md` with the doubled-fetch numbers.

**Files:**
- Create: `src/lib/outreach/site/{read,prescreen,confirm,addresses,notice,mx,leadgen}.ts`, `src/lib/outreach/words.ts`, `tests/fixtures/outreach/sites/*.html`
- Modify: `src/lib/actions/outreach.ts` (area-name check in `saveRun`)
- Test: `tests/unit/outreach/site/*.test.ts`, `tests/unit/outreach/words.test.ts`, `tests/integration/outreach-site.test.ts`

**Interfaces:**
- Consumes: `createReader`, `parsePage`, `ParsedPage`, `isFreeMail`.
- Produces: `readSitePages(url: string, reader: Reader): Promise<ParsedPage[]>`; `prescreen(url: string, reader: Reader): Promise<{ok: true; flagged: 'leadgen'|null} | {ok: false; reason: 'dns'|'http'|'robots'|'parked'|'national_brand'|'not_html'}>`; `confirmOwnSite(pages: ParsedPage[], rec: {phone10?: string; licenceNumbers: string[]; host: string}): boolean`; `findAddresses(pages: ParsedPage[]): {addresses: FoundAddress[]; notice: 'email'|'sms_only'|null}` with `FoundAddress = {address: string; domain: string; freeMail: boolean; role: boolean; personal: boolean; page: string}`; `normaliseAddress(a: string): string | null`; `hasMx(domain: string): Promise<boolean>`; `OB_WORDS_FL: readonly string[]`; `bannedWordIn(text: string): string | null`.

- [ ] **Step 1: Failing unit tests**:
```ts
expect(normaliseAddress('Joe+quotes@Acme-Plumbing.COM.')).toBe('joe+quotes@acme-plumbing.com');   // normaliseAddress canonical forms
expect(noTransferNotice('We will never sell or share your email address')).toBe('email');
expect(noTransferNotice('Mobile opt-in data will not be shared with third parties')).toBe('sms_only');
expect(noTransferNotice('Do Not Sell My Personal Information')).toBeNull();
expect(bannedWordIn('First Profit Plumbing')).toBe('profit');
expect(bannedWordIn('Trifecta')).toBeNull();
expect(findAddresses([pageWithCloudflareEmail]).addresses[0].address).toBe('office@harbor-air.example');
```
plus `addresses.json` parity, and `saveRun` refusing an area named "Profit Park" for `intro_local`.
- [ ] **Step 2:** Run `npm test -- outreach/site outreach/words actions/outreach`. Expected: FAIL.
- [ ] **Step 3:** Implement the modules and the `saveRun` check.
- [ ] **Step 4: Failing integration** (site mock): `a redirect to another domain is not the business's site`; a 403 site returns phone-only; the privacy page is read and its notice refuses; a parked page fails the pre-screen; a lead-gen fixture is flagged, not dropped; request counts recorded.
- [ ] **Step 5:** Run unit and int. Expected: PASS.
- [ ] **Step 6:** Commit.

---


---
Plan Global Constraints (docs/superpowers/plans/2026-10-25-r6-lead-engine.md):

## Global Constraints

Every task's requirements include these. Values are copied from the spec.

- **Rulings in force:** EN238 (lawyer questions never block the build), EN292 (every full suite and every Playwright run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`), EN374 and EN405 (no AI, tool or vendor names in client- or prospect-facing words), EN383 (nothing to main or staging, and no deploy, until Renan says so), EN414 (light audits, contract v2), EN415 (free first, paid data an owner's option, never automatic), EN416 (Texas off until registration or counsel), EN417 and EN420 (gates), EN418 and EN421 (company facts, company-subject rule), EN419 (Florida Telemarketing Act defaults), EN424 (`company_name` is "Trifecta"), EN425 (booked calls are video meetings or the prospect calls us), EN426 (spec approved; recommended answers), EN428 (this plan's pre-flight rulings C1–C32).
- **Prospecting runs only in Trifecta's own account** (`OB001`); `private.place_records` is readable only by Trifecta's own account (`OB018`).
- **Caps:** 25 a day per mailbox, 50 per domain, 100 for the account. **Ramp per mailbox:** days 1–14 warm-up (real mail by hand), week 3: 5, week 4: 10, week 5: 15, week 6: 20, week 7 on: 25. One source: the health job writes `sender_mailboxes.cap_today`; `sender_mailbox_take` reads it (EN428 C9).
- **Light audits:** `AUDIT_LIGHT_MONTHLY_CAP = 1000`; the free pre-screen does not count.
- **Yield gates:** fewer than 8 sendable per 100 candidates, or fewer than 40% with a confirmed address after the first 100 qualified leads, shows "Free sources are running low for this run"; nothing is bought automatically.
- **Bounces:** 3% baseline [A]; slow (halve the cap 7 days) at 4 of the last 50 sends; pause at 6 of the last 50; more than 10 of the first 200 stops that address source.
- **Gate 1** (after the first 200 outreach sends per domain, deliverability only): ≤ 10 hard bounces of 200 per address source, 0 spam or abuse replies, Google's spam rate below 0.10% if shown, no Gmail or Microsoft seed in Spam. **Gate 2** (cohort = leads that received any of the first 1,000 sends; each lead matures 10 business days after its last step or its stop; judged when all have matured): at least 2 positive replies and at least 1 booked call.
- **Seed tests:** 8 inboxes; only Spam fails; 1 Gmail or Microsoft seed in Spam holds the ramp; 2 or more pause the mailbox.
- **`OB_WORDS_FL`** (refused for purpose `outreach` only: drafts, answers, subjects, slot values and the footer; folded, whole word, any case): funding, fund, funds, loan, loans, lending, lender, credit, financing, finance, income, profit, profits, profitable, invest, investment, investing, investor, ROI, "return on investment", earn, earnings, revenue, "make money", "business opportunity", "passive income", wealth. Win-back drafts keep the existing marketing checks (EN428 C15). One SQL copy, `private.ob_words()`, parity-tested (EN428 C8).
- **Free-mail and ISP domains, never domain-blocked:** gmail.com, googlemail.com, yahoo.com, ymail.com, aol.com, outlook.com, hotmail.com, live.com, msn.com, icloud.com, me.com, mac.com, comcast.net, att.net, sbcglobal.net, bellsouth.net, verizon.net, cox.net, charter.net, earthlink.net, proton.me, protonmail.com, gmx.com, zohomail.com. One source: `private.free_mail_domains()`, parity-tested with the TS `FREE_MAIL_DOMAINS` through `tests/fixtures/outreach/free-mail.json` (EN428 C9).
- **Canonical address:** `private.email_canonical(text)` (lower, trimmed, trailing dot removed) before `private.email_hash` on every outreach path; TS `normaliseAddress` parity-tested with the same fixture (EN428 C9).
- **Business days:** weekends only, no holidays [A]; one TS helper `src/lib/time/business-days.ts` (built on `src/lib/conversations/hours.ts`) and one SQL helper `private.add_business_days(p_from timestamptz, p_days int, p_tz text)`, both created by R6b-2 (EN428 C9, C10).
- **`company_name` = "Trifecta"** (source: Renan's decision of 2026-10-25, confirmer Renan). Footer: "{Person}, Trifecta, {postal address}. This is a sales email from Trifecta. Why you got it: we looked at {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}."
- **Words on screen:** "Paid contact data", "Google's spam rate", "Fact check", "Rules check", "Open map data". Vendor names only in Settings → Data sources. Required credits where data shows: "© OpenStreetMap contributors", "Google Maps".
- **Error codes** `OB001`–`OB020` in `CODE_MESSAGES` (`src/lib/actions/common.ts`), plain words; **OB006–OB009 reserved** (a comment in `CODE_MESSAGES`, EN428 C30); `BA008` (light-check limit). Each task adds its own.
- **Money is integer cents everywhere**, including the person-time rate (`rate_cents_per_hour`, default 2500) (EN428 C21).
- **House rules:** migrations only via `npx supabase migration new <name> </dev/null`, never edited after push; definers `set search_path = ''`, `require_client_access` first for people's functions, revoked from `public, anon`, grants restated; service-role entry points revoked from `authenticated`; composite `(client_id, id)` keys; an index per foreign key; clients in Deleted skipped by service-role claims (EN100); service-role code only through `scopedDb` and pinned in `tests/unit/admin-client-guard.test.ts`; outside services only through `testBase()` overrides with a mock in `tests/integration/mocks/`; TDD (each test seen failing first, or say why); Verify-first for any outside fact, URL recorded in the report; never `git add -A`; never stage `.superpowers/` or `client-audits/`; never read `.env.local` or `.demo/login.md`.
- **Newest-body pins (EN428 C24):** every task that re-creates a function greps `supabase/migrations/` for its newest body **at dispatch**, re-creates from that, and records the file in its report; the pins in this plan were true on 2026-10-25 and may move while lane 1 works on R5b-4 and R5c.
- **Standard gate** (every task, each once, unless the task says otherwise): `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`; `npm run test:db`; `npm test`; `npm run test:int` (verbose to a file); `npm run typecheck`; `npm run lint`; `npm run build`; `npm run gen:types` (no diff after commit); the task's e2e specs under the lock; `npm run demo:reset`.
- **Report:** `LEDGER\task-<id>-report.md` (LEDGER = `.superpowers/sdd/2026-10-09-automation-engine/`): commits, counts per suite, failing-first evidence, Verify-first URLs, newest-body pins used, what still needs a real account.

