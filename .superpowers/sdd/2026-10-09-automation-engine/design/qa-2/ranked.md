# QA-2: security, speed and scale, ranked (2026-11-11)

Five agents attacked, timed and stretched the code on staging (release/r8, as a local production build; staging itself look-only).
Details: `findings-access.md` (SA), `findings-input.md` (SI), `findings-leaks.md` (SL), `findings-perf.md` (P), `findings-scale.md` (SC),
`advisors-staging.md`.

**Security totals: 0 Critical, 1 High, 7 Medium, 8 Low, 12 Info.** No one could read or change another agency's data through any door
(all 257 elevated database functions called with other tenants' ids, every table, server actions, files, live updates, the partner portal).
No SQL injection, no script injection on 34 pages, no secret in anything the browser downloads, every webhook and worker refuses fakes,
no known vulnerability in production packages, uploads and email headers locked down, 29 of 30 internal-address tricks refused.

## 1. Fix before the first real client (security)

| # | What | Severity | Where |
|---|---|---|---|
| 1 | Any agency owner or admin can add another agency's existing user to their agency with no consent and no email; the victim is locked out of their own agency's client creation, Team and Audit pages; the invite message also reveals whether an email has an account | High | SA1 |
| 2 | A signed-out access token keeps database access for up to an hour (the database checks the token, not the session) | Medium | SA2 |
| 3 | Page scripts can read the session cookie and the page policy allows inline scripts: one future script injection would take over a whole session, second code included (none found today) | Medium | SL1 = SI6 |
| 4 | Sessions never end on their own (400-day cookie, no time-box); more important now that one vault code lasts until sign-out (EN779) | Medium | SL2 |
| 5 | Backups never test-restored; the vault's files are in no backup; losing the vault key loses every vault file | Medium | SL3 |
| 6 | A crafted email full of `<` freezes the email-to-text code for minutes; on outreach it can stop reply and stop-request reading while sending goes on | Medium (High once outreach mailboxes are live) | SI1 |
| 7 | A stranger can block a business's online application form for a day with junk posts | Medium | SL4 |
| 8 | Any signed-in user can write fake "failed open" rows into another agency's vault access log | Medium | SA3 |
| 9 | No per-account lockout on sign-in or the second code; leaked-password check off | Low | SL5 |
| 10 | Two standard headers missing; anyone can fill the browser half of HQ's error list; hidden direction-flipping characters kept in names; a few IPv6 ranges missing from the address guard; an admin can change a client's pack through the API; a password-only session learns client ids | Low | SL6, SL7 = SI3, SI2, SI4, SA5, SA4 |

## 2. Broken at volume

| # | What | Where |
|---|---|---|
| 11 | Deals shows only the newest 500 deals of a pipeline; with 1,500, 1,000 cannot be reached from Deals and every column's count and value is wrong | SC1 |
| 12 | Agency HQ undercounts stuck funding files past 1,000 open files ("963 stuck" where 1,112 are) | SC2 |

## 3. Speed (biggest gains first)

| # | What | Gain | Where |
|---|---|---|---|
| 13 | **Functions run in Washington, the database in Oregon.** One Vercel setting (Function Region → Portland pdx1), no code | about 150-350 ms off every signed-in page, 70-200 ms off every button | P1 |
| 14 | Every link on screen preloads its page on the server (about 130 database requests per contacts view, against 14 for the page) | about 60 fewer requests per list view | P2 |
| 15 | The funding deal page makes 57 requests in 3-5 rounds; lender-hub permission checks cost about 1 ms per table | 10-15 ms DB and 1-2 rounds per deal page | P3 |
| 16 | Agency HQ does the most database work; one extra round on every page | 30-80 ms on HQ, one round everywhere | P4 |
| 17 | Team emails looked up one person at a time on about 25 pages | one round per page | P5 |
| 18 | Phones download 343-548 KB of code per signed-in page; zod (31 KB) loads on every page through the error reporter | 60-120 KB, 0.5-1 s on a mid-range phone | P6, P7 |
| 19 | Big pages at volume: deals board and list 1.1-1.3 MB (9-10 s on a throttled phone, 12 s in Safari); calendar month 669 KB; Payments 551 KB; name search scans every contact | seconds on phones | SC3, SC5, SC6, SC7 |
| 20 | Public pages never cached (sign-in about 1 s cold); creating a client 1.6-2.7 s | | P9, P10 |

The database advisor's speed warnings are false alarms or harmless (P, "Advisors' performance items").

## 4. Looks and browsers

Firefox and Safari's engine draw every page like Chrome and pass every flow. Dark mode is clean on all 222 pages (0 contrast problems).
To fix: Contacts lists the oldest first with no total (SC4); the 404 follows the OS colour, not the app's (SC8, fixed by QF-1); the deals
list breaks words on phones (SC9); counts lack thousands separators (SC11); Firefox logs one harmless policy error per page (SC10); in
Safari's engine bold text may render regular and selects look native (SC13, SC14: check on a real iPhone); the phone's dark setting is
ignored (SC15, a product call).

## 5. Renan's settings (no code; full click paths in findings-leaks.md "Renan's settings" and findings-perf.md P1)

1. **Vercel → Functions → Function Region: Portland (pdx1)**, then redeploy (biggest speed win).
2. **Supabase → Authentication → Attack Protection: prevent leaked passwords** (Pro plan).
3. **Supabase → Authentication → Sessions: time-box 7 days, inactivity 24 hours** (Pro plan; matters more with EN779).
4. **Supabase → Backups: Pro daily backups, Point in Time Recovery on production;** one test restore; a second encrypted copy of the dumps
   and of the vault key.
5. **Vercel → Environment Variables: mark the 11 secrets Sensitive, Production only.**
6. **Vercel → Firewall:** 60 requests a minute per IP on the public and webhook routes; Bot Protection on `/apply/*` and `/b/*`.
7. Supabase sign-up off, secure password and email change on, minimum password 12; SSL enforced; exposed schemas `public` only; rotate
   staging's secret key; two-factor on every Vercel, Supabase and GitHub account.
8. The AI key: a workspace-scoped key (C491, found by the C454 read).

## 6. Fix plan

- **QF-3 (lane 1, security):** SA1 (refuse a member of another agency now; an accept step later), SA2 (require a live session in the
  access helpers), SA3, SA4, SA5, SI1 (one linear HTML-to-text helper), SI2, SI4, SI7, SL4, SL7 = SI3, and C490 (EN779: the vault code
  once per sign-in). Before Release 9.
- **QF-4 (lane 2, browser and speed):** SL1 (a per-request script nonce and secure cookie options), SL6 headers, P2 (hover prefetch), P7
  (zod off the client), P9 (theme before paint), SC1 (deals paging and SQL totals), SC4 (newest first and a total), SC9, SC11.
- **Later rounds:** P3, P4, P5, P6, SC2, SC3, SC5, SC6, SC7, P10, SC10, SC13 to SC15.
- Each round: tests first, a fresh review, the merge test run, then Release 9 (its database push asks Renan).
