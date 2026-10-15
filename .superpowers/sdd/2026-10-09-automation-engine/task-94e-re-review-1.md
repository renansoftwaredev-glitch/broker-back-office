# Task 94e re-review 1: fix round 1

Commits 7f967327, 556e238b, 4a3b3909 on 1c01aad3 (feat/lane2d). Read-only: diff, report and source read; no tests run; the old portal's `app.env`, `dev.env`, `dev.db*` not opened.

**Verdict: Approved.** I1–I6, M1–M4, M6, M7 are fixed. No Critical, no Important. Three Minor: one is a one-line doc change worth doing before cutover (N1), two carry to Task 92.

## Findings from the review

| Finding | Status | Where |
|---|---|---|
| I1 re-run re-adds a changed email | Fixed. A person is added only with a new partner or to a partner with none; otherwise the partner's existing person is used. Test changes TP-0417's email, re-runs, and checks the only person keeps the new email. | import-partner-portal.ts:146-155 |
| I2 deal before the claim is decided | Fixed. A deal only for `outcome = 'created'`, not credit-only. Test: funding `existing_contact` row (matched through `contact_alias`) with an open deal gets none and is the only row in the queue. | :198-203 |
| I3 credit-only referrals | Fixed. Purpose "Credit repair (old portal)"; a credit-only `existing_contact` comes in as `claim_declined` with `decided_at` set and `decided_by` null, so it never enters the queue and `partner_claim_decide` (which selects `outcome = 'existing_contact'` only) can never link it. Tested on referral 23. | :198-200, :228-230 |
| I4 `https://https://` | Fixed (`redir THE-ADDRESS-YOU-COPIED`, with the warning). | doc step 6 |
| I5 Caddy backup, validate, rollback | Fixed: backup before editing, `caddy validate` before reload, "Going back" without setup.sh. See N1 for how the block is pasted. | doc :105-136, :175-188 |
| I6 send to all (EN222) | Fixed; checked below. | partners.ts:155-193 (action :163-192), partner-forms.tsx |
| M1 unset | Fixed. | doc step 5 |
| M2 key and paste | Fixed. | doc step 5 |
| M3 empty code | Fixed (an empty code prints "unknown", "Check the address and the key"; still no error text). | :97-99 |
| M4 tests | Fixed: partner 11 (email taken), 12 (control character), referral 27 (`<b>Bold`), each listed; first test retitled. | partner-import.test.ts |
| M6 push-secrets | Fixed. | doc :9-10 |
| M7 copy fails | Fixed. | doc :45-49 |

## The send-to-all action (sendAllPartnerSignInLinks, partners.ts:163-192)

- **Authority first.** `begin` then `requireClientAdmin` run before any read or send; staff are refused (tested).
- **RLS read.** The active partners and their people are read with the caller's own session, so RLS scopes them to the client; only the link itself is issued by the service role through `partner_link_issue`, as for a single send.
- **Limits.** The same `partner_link_issue` refusals apply: PD002 (paused) gets nothing and is not counted as a failure; PD007 (3 live links) is counted as `limited` and gets nothing. No email account: nothing is issued at all (`noSender`).
- **One link per partner.** The lowest-id person of each active partner, once per press.
- **No partner data in the answer.** `{sent, limited, failed, noSender}` only; the status line is built from counts (`bulkWords`); a thrown error inside the loop is swallowed into `failed`, so no message text from one partner reaches the screen. Tested: no `@` and no names in the answer.
- **Looping to spam.** A person can get at most 3 live links, and links last 15 minutes, so repeated presses reach each person at most 3 times per 15 minutes, the same ceiling as pressing the single "Send a sign-in link" button. Owners and admins only, and every link is audited by `partner_link_issue`. Accepted.
- The single-send path keeps its old messages: `emailLink` turns PD002/PD007 back into `dbFailure`, which maps them through `CODE_MESSAGES` (common.ts:123, 128).

## decided_by null on imported declined claims

Nothing assumes a decider. `decided_by` is nullable and already `on delete set null`. Its readers: none in the UI or SQL (only the index and the claim function, which writes it). `claim_declined` readers: the staff partner page word (partners/[partnerId]/page.tsx:256) and `referred-by.tsx:10` (excludes declined rows from "Referred by", which is right for a credit-only referral). Commission paths go through `opportunity_id`, which is null. No audit row exists for the import's declines, consistent with deviation 6.

## Minor

**N1. The Caddy commands run as one pasted block, so the reload runs even when the check fails.** docs/partner-portal-cutover.md:128-129 and :182-184. The text says "only reload when the check says Valid configuration", but the two lines sit in one code block; pasting it runs `systemctl reload caddy` regardless (and, in "Going back", `enable --now partner-portal` too). Caddy refuses a bad reload and keeps the running config, so nothing breaks at once, but the bad file stays on disk and the next Caddy restart or reboot fails for every site on the VM if Renan misses the error. Fix: `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && sudo systemctl reload caddy` (and the same `&&` chain in "Going back"). One-line doc change; do it before the cutover.

**N2. Imported credit-only referrals read "Already a contact: no credit" to staff, and the "Credit repair (old portal)" purpose is shown nowhere.** partners/[partnerId]/page.tsx:256 (`referralStage`). The word implies a staff decision; the purpose is stored (EN222's data is kept) but no staff screen shows purpose. Carry → Task 92 with M5: show the purpose, or "Credit repair (old portal)" as the word when `consent_version = 'v1'` and the purpose says so.

**N3. An active partner with no person is skipped silently.** partners.ts:180. It is counted nowhere, so "Sent 3" under "all 4 active partners" gives no hint why. Rare (a partner always gets a person on Add, and the import adds one). Carry → Task 92: count it ("1 partner has no one to sign in").

## Report concerns

- Concern 1 (failed sends are not named): accept; counts only is the rule, and pressing again is capped at 3 live links per person.
- Concern 2 (referrals of a partner whose email changed tie to the current person): accept; that is the intended effect of I1.

## Result

Approved. N1 is a one-line doc fix recommended before the cutover (no re-review needed). N2, N3 → Task 92 (with M5).
