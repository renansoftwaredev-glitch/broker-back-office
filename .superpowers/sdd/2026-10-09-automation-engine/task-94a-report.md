# Task 94a report: partner portal (spec, partners, staff screens, partner sign-in)

**Status: DONE_WITH_CONCERNS**

Branch `feat/lane2c` (lane-2 checkout), made from `feat/automation-engine` at 1843235b. Not pushed.

| Commit | Subject |
|---|---|
| 6df51717 | feat(db): partner portal programs, partners, sign-in links and sessions (Task 94a) |
| fae88dc1 | feat(engine): partner portal sign-in, partner home and staff Partners screens (Task 94a) |

## Step 1: spec and mockups (written before code)
- `design/partner-portal-spec.md`: where it lives, the data model (94a builds only programs, partners, partner users, links, sessions and sign-in tries), RLS and the partner-side functions, sign-in rules, the screens on both sides, copy rules, tests, decisions.
- Mockups (impeccable, Operate mode, the existing Ink and Brass world): `design/mock-partner-sign-in.html`, `mock-partner-home.html`, `mock-partners-list.html`, `mock-partner-detail.html`. PNGs at 1440 and 390 are in `design/mocks/partners/`. Source: `design/mock-src/partners.mjs`, `partners-base.mjs` (a copy of base.mjs that reads lane 2's icons and logo), `partners-render.mjs`.
- Impeccable's interview step was not run: this is a subagent with no channel to Renan. The brief and the existing DESIGN-DIRECTION.md were used as the direction.

## Step 2: what was built

### Database (`supabase/migrations/20261014173820_partner_portal.sql`)
**Tables**
- `partner_programs`: one per client. It has a random 12-character public `code` (the address `/partners/<code>`), a `name`, and a `kind`. The only allowed kind is `funding`. The kind is a setting, so credit repair can be added back as a new value (EN182).
- `partners`: `code` is P-0001, P-0002 and so on per client. `kind` is one of iso, accountant, agency, past_client, other. `status` is active or paused.
- `partner_users`: the person who signs in. The email is stored lower-case and is unique per client. Holds `last_sign_in_at`.
- `partner_login_links`, `partner_sessions`, `partner_sign_in_tries`: hashes only. Every privilege on these three tables is revoked from anon and authenticated. They have no policies.

**Read access.** Staff read programs, partners and people through `accessible_client_ids`.

**Staff definers** (`require_client_admin`, which means aal2 and CR007 for anyone else). Each one writes an audit row:
- `partner_program_save` (funding clients only, PT002)
- `partner_add`
- `partner_update`
- `partner_user_update`: a new email signs the person out and voids their links.
- `partner_set_status`: pausing signs everyone out and voids their links.

**Service-role functions**
- `partner_link_issue`: runs after the TypeScript admin check (EN153: only the server holds the token). PT004 when the partner is paused, PT005 when 3 links are still live. Audited with the member.
- `partner_sign_in_request` returns `sent`, `none` or `limited`. Limits: 10 tries per address hash per 15 minutes, and 3 live links per person.
- `partner_sign_in_confirm`: one use, the link must be unexpired, the partner must be active. Starts a 7-day session.
- `partner_session_read`: returns only the signed-in person's own partner, and only on its own program's address.
- `partner_sign_out`.

**Error codes:** PT001 to PT005 are in CODE_MESSAGES. The audit actions `partner.*` have labels.

### Partner side (`src/app/(public)/partners/[code]/...`, outside the proxy, light theme, Trifecta logo)
- `sign-in/page.tsx`: the email form. After sending it shows "Check your email" with the same words for every address, and the address never goes into the page URL.
- `sign-in/send/route.ts`: checks Origin, limits the body to 4 KB, validates the email with zod. The email goes after the response through `after()`, so known and unknown addresses take the same time.
- `sign-in/[token]/page.tsx`: shows only a "Sign in" button, so mail scanners cannot use the link.
- `sign-in/[token]/confirm/route.ts`: checks Origin, uses the link once, and sets the cookie `partner_session`: HttpOnly, SameSite=Lax, path `/partners/<code>`, 7 days, Secure on https.
- `sign-out/route.ts`: needs the Origin and a CSRF token. The token is the SHA-256 of "csrf:" plus the session token; it is never stored.
- `page.tsx`: the home page. It shows "Welcome, <first name>", the empty state "Your referrals will show here", and "Your details" (partner, partner code, email). It shows no amounts, fees or rates.
- Headers for `/partners/:path*` are the same as for the other private links, except `Referrer-Policy: same-origin`. `no-referrer` would make browsers send `Origin: null` and break the Origin check.

**Libraries**
- `src/lib/partners/auth.ts`: pure helpers, covered by unit tests.
- `src/lib/partners/portal.ts`: reads the program and the session.
- `src/lib/partners/mail.ts`: the sign-in and invite email, sent through the client's own sender (`businessEmail`). It is not stored in messages, because it carries a live link (EN14). Logs contain error codes only.

### Staff side
- **Menu:** "Partners" in the Funding group (`src/lib/nav.ts`), funding clients only. It is not gated by the plan.
- **Partners list** (`/clients/[clientId]/funding/partners`):
  - Before the program exists: a "Start your partner program" card, with the program name prefilled from the client's name.
  - After: the sign-in address with a Copy button, and a warning when no email sender is connected.
  - The partners list is a table from 768 px and stacked rows below that.
  - "Add a partner" adds the partner and emails an invite with a sign-in link.
  - A "Program settings" section.
- **Partner page** (`.../partners/[partnerId]`): sign-in person, Send a sign-in link, Edit person, Details with Edit details, Pause (with a confirm step) and Resume, and a Referrals placeholder.
- **Who can do what:** owners and admins change things; assigned staff can only read.
- **Files:** `src/lib/actions/partners.ts`, `src/components/funding/partner-forms.tsx`, `partner-list.tsx`, `src/components/partners/portal-frame.tsx`.

### Shared files touched
- `src/proxy.ts`: the matcher skips `partners/`.
- `next.config.ts`: headers for `/partners/`.
- `src/lib/actions/common.ts`: PT codes.
- `src/lib/audit/labels.ts`: partner audit labels.
- `src/lib/database.types.ts`: regenerated.
- `tests/e2e/users.ts`: two new helpers, `seedEmailSender` and `clearPartnerSignInTries`.

Catalog tests updated for the new tables:
- `supabase/tests/schema.test.sql`: grant matrix.
- `supabase/tests/rls.test.sql`: fixtures; the service-only tables are left out of the every-table checks; policy verbs.
- `supabase/tests/access.test.sql`: fixtures; tables the role holds no privilege on are skipped.
- Unit: `admin-client-guard` (the new service-role files, each with a reviewed reason), `audit/labels`, `automation/describe` (partner_portal is left out of the engine scan; its PT codes are CODE_MESSAGES), `next-config`, `nav`.

## Tests (exact counts, lane-2 stack)
| Gate | Result |
|---|---|
| `npm run test:db` | 103 files, 5068 tests, PASS. New file: `partner_portal.test.sql`, 64 tests. |
| Unit (`npx vitest run`) | 204 files, 4971 tests, all passed |
| `npm run test:int` | 53 files, 520 tests, all passed (run alone). New file: `partner-portal.test.ts`, 5 tests. |
| typecheck, lint | clean |
| `npm run build` | compiled; the 8 new routes are listed |
| `gen:types` | no diff after regeneration |
| e2e `partners.spec.ts` | 2 passed |
| e2e `design.spec.ts` + `navigation.spec.ts` | 49 passed (40 + 9) on the final run |
| impeccable detector | `[]`, no findings on the changed UI |
| `npm run demo:reset` | done at the end |

**Tests seen failing first**
- pgTAP `partner_portal.test.sql` failed before the migration was applied (42883, function does not exist).
- Unit `tests/unit/partners/auth.test.ts` and the new nav expectation failed before the code existed. So did the request-helper test (`callerIp is not a function`).
- Integration: with the Origin check disabled on purpose, 2 of 5 tests failed (the round trip and the Origin test). The check was then put back; `auth.ts` has no `|| true`.
- e2e found a real bug. The pause, edit-details and edit-person actions returned `data: null`, which `useSubmit` reads as a failure, so the page never refreshed. They now return `{ id }`, and the e2e covers pause, edit details and edit person.

**Flaky test seen, not mine:** `design.spec.ts › setup: two clients, one seeded` failed in 2 of 4 runs. Creating a client through the UI stayed on `/clients/new` past the 5-second wait, and the dev server logged "The destination stream errored while writing data". This test does not open any partner page. The final run of design + navigation passed 49 of 49. Likewise, `release-safety.test.ts` failed 4 tests in one full integration run while typecheck and build were running at the same time. The file passed 7 of 7 alone, and the full suite then passed 520 of 520 run alone.

## Screenshots of the built screens
In `design/built/94a/`, taken by `partners.spec.ts` from real runs:
- `staff-partners-1440.png`, `staff-partners-390.png`
- `staff-partner-detail-1440.png`, `staff-partner-detail-390.png`
- `partner-sign-in-1440.png`, `partner-sign-in-390.png`
- `partner-home-1440.png`, `partner-home-390.png`
- `partner-link-390.png`

## Deviations
1. **No platform email sender.** The brief says "Resend or Gmail per client, else the platform sender", but the app has no platform sender. Links go through the funding client's own connected email. With none connected, no email goes: the staff page warns in words, the add form says "No email went…", and the partner sees the same "Check your email" screen.
2. **Fields left out until a later task needs them:** `contact_id` on partners (94c, e-sign), `ref_code` and attribution (94b), and a team role or active flag per person (one person per partner for now). The program has no on/off switch; pausing each partner covers that for now.
3. **Catalog tests now allow three service-only tables.** Before, every public table had to be readable by authenticated and have a select policy. `partner_login_links`, `partner_sessions` and `partner_sign_in_tries` are now named exceptions, because acceptance test (7) requires no privilege for anon or authenticated on them.
4. **Mockups vs. build.** In the mockup, "Add a partner" in the header opens a collapsible form. In the build, the form is an open section, and the header button jumps to it. Partners sits last in the Funding group.

## Concerns
- **Shared test files may conflict when merged.** `rls.test.sql`, `access.test.sql`, `schema.test.sql` and the unit catalog tests are edited in lists that the main lane may also change in Task 95-3. The fixes are line additions.
- **The per-address limit is not atomic.** The count and the insert are separate steps, so a burst of parallel requests can get a few extra tries past the limit. This is marked with a `ponytail:` comment in the migration.
- **Someone can block a person's sign-in for 15 minutes.** Ten requests for that person's email (up to the per-address limit) fill their 3 live links, and new links are then refused until those expire. The old portal had the same behaviour.
- **The demo has no partner program.** `demo:seed` does not create one, so Renan sees "Start your partner program" on Trifecta (Demo).
- **Long emails wrap mid-word.** On the staff partner page at 390 px, a long email breaks inside the word. This comes from the shared `Details` component, which works this way across the app.

## Decisions needing Renan
1. Should Trifecta have its own platform email sender for system mail (sign-in links, invites), so it works before a client connects an email account? It is a small task, but it needs a sending domain.
2. Session length is 7 days, the same as the old portal. Should it be shorter once commission amounts appear in 94d?
