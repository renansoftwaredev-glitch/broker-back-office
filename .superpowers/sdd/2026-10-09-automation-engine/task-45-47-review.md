# Tasks 45 + 47 review: Zapier/Make/n8n presets and recipes; Google Ads lead-form webhook

Reviewer, 2026-10-15. Commits b2bf9d19, e8a13da7, ee645130 on feat/automation-engine (base b2026c79). Read-only: no tests run; the
implementer's gate numbers are not re-verified here. Vendor docs re-fetched 2026-10-15: Google Ads webhook implementation guide, Zapier
"Send webhooks in Zap workflows".

## Verdict: Changes needed

No Critical findings. Four Important findings: two lose leads without anyone seeing it, one shows a green "It was saved" when nothing was
saved, and one leaves the setup card stuck on "Waiting" until the page is reloaded.

## What holds (checked)

- **Key handling.** The key comes from `webhook_endpoint_create` (`whsec_` + 32 random bytes), sits in Vault (`conn_hook_<id>`), and is
  returned once to an owner or admin (`require_client_admin` + aal2). It shows once in SecretBox, and "Make a new key" rotates it. It is
  compared with `timingSafeEqual` on SHA-256 digests (`keyMatches`, webhooks.ts:49). It never appears in the address, a log (route logs
  codes and endpoint id only) or a response. The Google sample holds a placeholder, not a key. Deviation 1 (Vault, not hash-only) is
  accepted.
- **google_key.** It is read from the parsed body by path. It must be a string, then goes through the same `keyMatches`
  (route.ts:122-126). The body is capped (content-length check + `readCapped` 256 KB) before any parse.
- **Unauthenticated requests.** A wrong or missing key writes no contact, consent or event. The one write is the existing
  `last_delivery_at/last_status` stamp (see M3). An unknown id answers 404 and a known id with a wrong key answers 401. That oracle predates
  this task, and with 144-bit public ids it is accepted.
- **lead_id dedupe.** `pg_advisory_xact_lock` on client+source+external_id, then the exists check, all in one transaction. Concurrent
  redeliveries serialise, and the second answers `duplicate`. Test: "a repeated lead_id makes one run".
- **Test leads.** `is_test === true` (preset `test_path`) tags `test_lead`. `webhook_delivery` returns before `engine_event_add`, so no
  event, no tag events, no kick and no new-lead mark. Deviation 3 is accepted: it is better than the plan.
- **UTM first touch.** The UTM tags name the source only when no source was sent and the source is not fixed (Google), and only for a row
  with a person. The fill-only import keeps an existing source, as a single-row update with no read-then-write race in app code.
- **Consent.** The presets map no consent, and `send_gate` refuses SMS when there is no consent row (`v_consent is null and v_sms`).
  Inbound leads from these tools get no texts without consent, which matches the funding offer policy. The card says so in plain words.
- **Migration.** `webhook_endpoint_create` was diffed against 20261011052947 (newest) and `webhook_delivery` against 20261011122555
  (newest). The only changes are the named ones. The old signatures are dropped (no overloads), grants are restated (create:
  authenticated + service_role; delivery: service_role only), and both are `security definer set search_path = ''`. send_gate, call_record
  and health_check are untouched.
- **Recipes doc against the live docs.** The Google fields, column ids, 200/4xx/5xx semantics and the lead_id dedupe advice match. Zapier
  is paid plans only (Professional/Team/Enterprise), offers POST, URL/Payload Type/Data/Headers, and has no signing. Catch Hook versus
  Catch Raw Hook (headers) is right. The Standard Webhooks signing recipe (`id.timestamp.body`, base64-decoded secret after `whsec_`)
  matches send.ts's `trifecta.workflow.step` body. The exceptions are I2 (missing column ids) and the `429` line (I1).

## Important

**I1. The rate limit loses leads: Google never retries the 429, and a client's own batch trips it.**
`src/app/api/hooks/in/[publicId]/route.ts:41`, `src/lib/automation/webhooks.ts:304-319`, `docs/connectors/recipes.md:25`,
`src/lib/automation/describe.ts:607`.
- *Scenario A:* someone who has the Google Ads address but not the key (a former agency employee, or a leaked screenshot of the form
  settings) posts junk 121 times a minute. Every real Google lead in those minutes gets a 429. Google does not retry 4xx, so those leads
  are gone.
- *Scenario B:* a client's Make scenario loops over a 500-row sheet, or a Zapier replay runs. Post 121 and every post after it get a 429,
  and Make does not retry without an error handler.
- *Scenario C:* `hits.clear()` at 10,000 entries lets 10,000 random well-formed ids reset every counter, so the limit can be bypassed.

**Ruling on concern 3:** the limit's job is to stop key-less floods from costing a Vault read each. It should not throttle a sender that
has the key, and it must never answer in a way Google treats as final.
- Count only refused posts from a resolved endpoint (401 and 400): check the counter before the body is read, as now, and increment it
  after `deliver` returns 401/400.
- Over the limit, answer **503** with `Retry-After: 60`, not 429. Google retries 5xx, and Standard Webhooks senders retry any non-2xx.
- With only real endpoint ids counted, the map is bounded by the number of endpoints, so drop the `clear()` or keep it only as a cap.
- Remove `REFUSED[429]`, because the route never stores it. Fix the doc's answers line.
- Tests: 121 good-key posts all answer 200; 121 wrong-key posts, then a good-key post, answer 503 with Retry-After.

**I2. Google Ads B2B forms lose the email and phone, and a form with only a work email drops the whole lead.**
`src/lib/automation/webhooks.ts:268-283`, `docs/connectors/recipes.md:166-167`. Google's column list includes `WORK_EMAIL`, `WORK_PHONE`
and `PHONE_NUMBER_VERIFIED`, and the preset reads only `EMAIL` and `PHONE_NUMBER`.
- *Scenario:* a funding client runs a business lead form (Full name, Work email, Work phone, Company). The contact arrives with a name and
  no way to reach it, so speed-to-lead emails nobody.
- Variant: the form asks only for a work email. `mapPayload` yields no row, the route answers 200 (route.ts:159), nothing is saved, and
  Google never resends.

Trifecta's funding clients are businesses, so this is the common case.
- **Fix:** read fallbacks: email = `EMAIL` else `WORK_EMAIL`; phone = `PHONE_NUMBER` else `PHONE_NUMBER_VERIFIED` else `WORK_PHONE`.
  Either allow a list of paths on email/phone in `mappingSchema` (first non-empty wins), or normalise Google's columns in the route before
  mapping.
- Add a test with a WORK_EMAIL-only lead, and name the extra column ids in the doc.

**I3. "Lead received. It was saved." is shown when nothing was saved.** `route.ts:159`, `describe.ts:614`.
- *Scenario:* a Zapier user maps "Name" and "Email Address" (Zapier's own labels) or types `Email`. The post maps to nothing and the
  route answers 200. The card turns green with "Receiving leads ... It was saved." The client goes live, and every lead is silently
  dropped.
- **Fix:** answer **422** `{ error: "No name, email or phone" }` when no row results. Zapier, Make and n8n show the error in their test
  step, and Google's outcome is the same as today but now visible.
- Add `REFUSED[422]`: "no name, email or phone came through. Check the names under Data: first_name, last_name, email, phone."
- If the generic signed endpoint must keep answering 2xx, keep 200 for `auth_mode = 'standard'` but store `last_status = 422`.
- Add a test.

**I4. The setup card never updates; it only looks updated after a reload.**
`src/components/lead-sources.tsx:43,59,75,90,191`. The steps say "The status below changes when the lead arrives". The status is
server-rendered and nothing refreshes it (the e2e calls `page.reload()`, connections.spec.ts:119,147).
- *Scenario:* the owner presses Test step in Zapier, comes back, and sees "Waiting for a test lead" indefinitely. They conclude it is
  broken. The brief's core ask, "Send a test lead" status, does not work as described.
- **Fix:** while a row is open and its status is wait or bad, call `router.refresh()` every 5 s. Stop on close, on ok, or after 10
  minutes. `router.refresh` keeps the client state, so a shown key survives.
- Alternatively, add a "Check again" button next to the status and change the step copy to match.
- The e2e should wait for the change without reloading.

## Minor

- **M1** `src/lib/connectors/webhooks/spec.ts:2`: the header comment still says lead.received has `source: "webhook"`. Since deviation 7,
  a preset endpoint reports its preset key. Update the comment.
- **M2** `lead-sources.tsx:155,167-168`: after "Make the address and key", the Webhook URL shows twice (SecretBox, then the side panel;
  see `built/45-47/*-1440.png`). The mock had it once. Hide the panel's address while `shown` is set.
- **M3** `route.ts:61` (pre-existing): a post with a wrong key stamps `last_status = 401`, so anyone with the address alone can flip a
  working card from "Receiving leads" to "Last post refused". This is accepted as useful information; no change needed beyond awareness.
- **M4** `lead-sources.tsx:41,58,74`: the field names are plain text, and `message` is listed although it is dropped unless the client
  has a custom field keyed `message` (deviation 5).
  - Put the names in `code()` so they are copied exactly. This also reduces I3.
  - Either add "message is kept only if you have a custom field named message", or leave `message` out of the step.
- **M5** Zapier's Test step and Make's Run once send a real trigger record (often a real past lead). It becomes a contact and starts New
  lead workflows, so speed-to-lead emails that person. Say so in the step ("This sends a real lead"), or accept `is_test`/`test: true`
  from the tool presets too.
- **M6** Rotating a Google Ads key: leads posted between the rotation and pasting the new key get 401, and Google does not resend them.
  Add "Leads sent in between are lost" to the Google rotate text (`lead-sources.tsx:269`).
- **M7** Concern 2 is accepted: before go-live, click through the Make, n8n and Google UIs. Also check that Google's Key field accepts the
  `whsec_…` value, which is 50 characters with `+/=`.
- **M8** Process: the E2E tests were not watched red. Note it in the next report; no change needed.
- **M9** "I have copied it" in SecretBox reads as plain text (built screenshots) and is weak as a button. This predates the task: carry
  it to the design track (Tasks 95–97).

## Rulings

| Item | Ruling |
|---|---|
| Dev 1: keys in Vault, not hash-only | Accepted (the brief allowed it; constant-time compare, shown once). |
| Dev 2: `p_test` in the Task 45 migration | Accepted. |
| Dev 3: a test lead starts nothing | Accepted, and better than the plan. |
| Dev 4: status from the last delivery, not a stored "last test" | Accepted, with I3 and I4 fixed. |
| Dev 5: `message` only into a custom field | Accepted; card copy per M4. |
| Dev 6: Google campaign fields not stored | Accepted (source stays "Google Ads" for Task 60). |
| Dev 7: lead match source = preset key | Accepted; fix the comment (M1). |
| Dev 8: registry sentence-case exemptions | Accepted. |
| Concern 1 (429 vs Google) | Changes needed: I1 (count refusals only, answer 503 + Retry-After). |
| Concern 2 (UI names from third-party guides) | Accepted; click-through before go-live (M7). |
| Concern 3 (no consent from these tools, so no texts) | Correct per the funding offer policy; no change. |
| Concern 4 (endpoints also under Webhooks) | Accepted. |
| Connections card: plain words, WCAG, 390 px | Plain words and 390 px pass: no sideways scroll, the address truncates but has Copy, targets are 24 px or more, aria-expanded/controls are set, and axe passes in the e2e. The I4 copy is wrong and M2 needs fixing. |

## Fix round list

1. I1: the limiter counts only refused posts from a real endpoint and answers 503 + Retry-After 60 over the limit. Bound or drop
   `clear()`. Remove `REFUSED[429]`. Fix the doc's answers line. Add tests.
2. I2: Google email/phone fallbacks (WORK_EMAIL; PHONE_NUMBER_VERIFIED, WORK_PHONE). Doc column list. Add a test for a WORK_EMAIL-only
   lead.
3. I3: answer 422 when nothing maps (or store 422 for signed generic senders). Add `REFUSED[422]` words. Add a test.
4. I4: the card refreshes while open and waiting (or a "Check again" button). Fix the step copy. The e2e waits without reloading.
5. M1, M2, M4, M5, M6: comment, single address after creation, code-styled field names with the message caveat, the Test step warning,
   and the Google rotate warning.
