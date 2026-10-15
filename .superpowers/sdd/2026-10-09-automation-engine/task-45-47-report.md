# Tasks 45 + 47 report (lane 1): Zapier, Make and n8n recipes; Google Ads lead-form webhook

**Status: DONE_WITH_CONCERNS**

Branch feat/automation-engine, not pushed.

## Commits
| Hash | Subject |
|---|---|
| b2bf9d19 | feat(hooks): Zapier, Make and n8n presets with recipes tested against the docs |
| e8a13da7 | feat(hooks): Google Ads lead-form preset with lead_id dedupe |
| ee645130 | fix(hooks): a new lead source's key box says where to paste it ("your Zap", "your lead form") |

## Verify first (live docs, fetched 2026-10-14)
| Source | What it says | Used for |
|---|---|---|
| https://developers.google.com/google-ads/webhook/docs/implementation | Body: `lead_id`, `user_column_data` (`column_id`, `string_value`, `column_name` deprecated), `api_version`, `form_id`, `campaign_id`, `google_key`, `is_test`, `gcl_id`, `adgroup_id`, `creative_id`, `asset_group_id`, `lead_stage`, `lead_submit_time`, `lead_source`. Column ids `FULL_NAME`, `FIRST_NAME`, `LAST_NAME`, `EMAIL`, `PHONE_NUMBER` (E.164). 200 success (body `{}`), 4xx not retried, 5xx retried. "A single lead is not guaranteed to be delivered exactly once": dedupe on `lead_id`. Parse only the fields you need. No example JSON on the page. | `google_ads` preset; tests |
| https://support.google.com/google-ads/answer/9423234 | Names webhook delivery only; setup is in a separate article. Third-party guides (Pabbly, LeadSquared): Webhook URL + Key fields, "Send test data". | Card steps (kept generic: "webhook integration, under lead delivery") |
| https://help.zapier.com/hc/en-us/articles/8496326446989 ("Send webhooks in Zap workflows") | POST/PUT/GET; fields URL, Payload Type (Form, JSON, XML, Raw), Data, Headers, Basic Auth; paid plans only (Professional, Team, Enterprise); no HMAC/signing. | header_key mode; recipe steps |
| https://help.zapier.com/hc/en-us/articles/8496288690317 ("Trigger Zap workflows from webhooks") | Catch Hook gives a URL to POST to; Catch Raw Hook gives the body unparsed with headers; paid plans only. | Outbound recipe |
| https://apps.make.com/http (redirect from make.com/en/help/app/http) | Make a request: POST, Headers, Body content type application/JSON (JSON string or data structure); auth: none, API key, Basic, OAuth 2.0; no word on plans or HMAC. | Make recipe; no plan claim made |
| help.make.com hash functions (via search, 2026-10-14) | Hash functions module computes HMAC-SHA256 with a key. | Doc: Make can verify outbound signatures |
| https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/ | Methods incl. POST; Send Headers (fields or JSON); Send Body JSON; generic credentials incl. Header Auth; no HMAC. | n8n recipe |
| https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/ | Webhook node: POST etc.; test vs production URL (production once published); auth Basic, Header, JWT, None; no HMAC verify. | Outbound recipe |
| n8n Crypto node docs (via search) | Hmac action with SHA256, Base64/Hex. | Doc: n8n can verify outbound signatures |

Conclusion: Zapier cannot sign; Make and n8n can compute an HMAC but not easily the Standard Webhooks way, so all three use `header_key` with `x-trifecta-key`; never a key in the address.

## What was built (file by file)
- `supabase/migrations/20261015033708_lead_source_presets.sql` (via `supabase migration new`):
  - `webhook_endpoint_create` from its newest body (20261011052947) + `p_auth_mode`, `p_header_name`, `p_payload_key_path` (carry → Tasks 45/47). Old 7-arg signature dropped (no overload); grants restated.
  - `webhook_delivery` from its newest body (20261011122555_engine_tags_on_create) + the preset as the lead's match source (`coalesce(nullif(preset,'generic'),'webhook')`) + `p_test` (saved, no event, not counted as a new lead). Old 5-arg dropped; service_role only; definer, `search_path ''`. Diffed against the old body: only those changes.
  - send_gate, call_record, health_check untouched.
- `src/lib/automation/webhooks.ts`: presets `zapier`, `make`, `n8n` (header_key, `x-trifecta-key`, id_path `id`, first/last name, email, phone, source, message → custom `message`) and `google_ads` (payload_key `google_key`, id_path `lead_id`, test_path `is_test`, `user_column_data[column_id=…]` paths, fixed source "Google Ads"); `Preset` gains `header_name`, `test_path`, `sample`; mapping gains `full_name` (split at the first space only when no first/last name came); first-touch UTM: with no source sent (and not a fixed one), `utm_source / utm_medium / utm_campaign` name it, only for a row with a person (UTM alone is not a lead); `hookAllowed` (120 posts a minute per address, in memory, ponytail ceiling noted).
- `src/app/api/hooks/in/[publicId]/route.ts`: 429 (Retry-After 60) before the body is read or the database asked; a preset's test lead gets the tag `test_lead` and `p_test`; no kick without a new event.
- `src/lib/actions/connections.ts`: `createWebhookEndpoint` passes the preset's sender check (`senderCheck`).
- `src/lib/connectors/webhooks/spec.ts`, `src/lib/automation/registry.ts`: "Only leads from" offers Zapier, Make, n8n, Google Ads lead forms, in words.
- `src/lib/automation/describe.ts`: `leadSourceStatus` (waiting / received / refused with the fix in words, no codes).
- `src/lib/automation/catalog.ts`: the "Webhooks in" card names the tools.
- `src/components/lead-sources.tsx` (new): "Bring in leads from other tools": one row per tool (name, sentence, status chip, Set up / Show setup with aria-expanded), steps in that tool, address (Webhook URL for Google), header name, key shown once (SecretBox) and "Make a new key", the sample lead with Copy, the last post in words. Staff read it; only owners/admins make or rotate keys.
- `src/components/webhook-endpoints.tsx`: `CopyField`, `SecretBox` exported; SecretBox takes `addressLabel`/`secretLabel`; mapping editor gains the Full name path (so saving keeps it).
- `src/app/(app)/clients/[clientId]/settings/connections/page.tsx`: builds the rows (first endpoint with the preset, a switched-on one first).
- `docs/connectors/recipes.md` (new): rules for every tool, then Zapier, Make, n8n (in and out, `json lead` sample each) and Google Ads lead forms.

## Tests
- New: `tests/unit/connectors/recipes.test.ts` (5: each preset maps its doc sample, which equals the preset's own sample; Google mapping and column precedence; no key in an address), `tests/integration/hooks-recipes.test.ts` (5), `tests/integration/hooks-google-ads.test.ts` (5: the plan's five names).
- Added to: `webhooks.test.ts` (UTM, sensitive text in UTM, full name, rate limit), `describe.test.ts` (lead source status; Google column ids whitelisted in the code scanner), `registry.test.ts` (source options and words; n8n/Google Ads spelling exempt from the sentence-case check), `actions/connections.test.ts` (create passes the sender check), pgTAP `webhook_delivery.test.sql` (+5: preset source, "webhook" kept, test lead saved/no event/not a new lead/tagged; signature check updated), `webhook_endpoints.test.sql` (+3: header-key create, missing header refused, stored), e2e `connections.spec.ts` (+2: Zapier set up → 401 wrong key → 200 → "Receiving leads", axe; Google Ads set up → test data → received; staff test updated for the read-only setup buttons).
- Seen failing first: pgTAP (endpoints 3/46 failed, delivery 1 failed + missing 6-arg function); unit webhooks/recipes 8 failed; registry 1; actions 1; int hooks-recipes 429 test failed (the other 4 passed because the migration and presets were in place by then); int hooks-google-ads 5/5 failed; recipes Google test failed. The `leadSourceStatus` test was written with the code in one step (it first failed on its own over-strict assertion). E2E tests were not watched red.
- A regression the tests caught: UTM-only payload created a source-only contact (hooks.test.ts M6) → guarded.

## Gate (final, after ee645130 except where noted)
- `npm run test:db`: 108 files, 5428 tests, PASS.
- Unit: 213 files, 5086 tests passed (after e8a13da7; ee645130 is copy only, and lint/tsc ran after it).
- `npm run test:int`: 59 files, 551 tests passed.
- typecheck clean; lint 0 errors, 1 warning (pre-existing, `.superpowers/.../mock-src/partners.mjs`, not mine).
- `npm run build`: compiled.
- `npm run gen:types`: no diff (the regenerated types were committed in b2bf9d19).
- E2E connections + workflows + design + navigation: 110/110 passed (after e8a13da7); connections again after ee645130: 12/12.
- `npm run demo:reset` run at the end.
- Impeccable detector on `lead-sources.tsx`: `[]`.

## Design (impeccable, Operate; mock first)
- No PRODUCT.md/DESIGN.md: incumbent system (direction.md, Task 95–97 work) as authority, extension only. Could not probe the user from a subagent; proceeded on the brief.
- Mock: `LEDGER\design\mock-lead-sources.html`, `mock-lead-sources-new.html` (source `design\mock-src\leads-45.mjs`, renderer `leads-45-render.mjs`, `base-local.mjs` = base.mjs pointed at this worktree's own icons/logo instead of release-1). PNGs in `design\mocks\45-47\` (1440 and 390, both states).
- Built screenshots: `LEDGER\design\built\45-47\lead-sources-1440.png`, `lead-sources-390.png`, `connections-page-1440.png`, `connections-page-390.png` (Zapier received and open with its sample; Google Ads just set up with the key shown once). No sideways scroll at 390. Taken from a temporary spec, deleted, never staged. One fix from the inspection: the key box title said "Paste these into Google Ads lead forms now" → "Copy these into your lead form now" (ee645130).

## Deviations
1. **Keys are not hash-only.** The existing code keeps every endpoint secret in Vault and reads it to compare (Standard Webhooks needs the raw secret; one store, one rotate path). The brief said hash-only only "if the existing webhook code supports it"; it does not. Shown once, compared in constant time on SHA-256 digests.
2. **One migration in the Task 45 commit carries Task 47's `p_test`** (and the route's test-lead branch), to re-create `webhook_delivery` once.
3. **A test lead starts nothing** (no event, not a new lead). The plan only said "accepted and tagged test_lead"; I chose this so no workflow emails or tasks a sample address.
4. **"Send a test lead" status** uses the endpoint's existing last delivery time and answer (any post, test or real) rather than a stored "last test"; the card words it ("Waiting for a test lead", "Lead received <time>", "Last post refused <time>: <fix>").
5. **`message`** lands only in a custom field keyed `message` (unknown custom keys are refused by the import); no notes column.
6. **Google campaign fields are not stored** (no column; source stays exactly "Google Ads" for Task 60's cost per lead). UTM carry covers Zapier/Make/n8n/generic.
7. **Lead match source** is now the preset key for preset endpoints (zapier, make, n8n, google_ads); "Only leads from: Webhook" no longer matches those. No such endpoints existed before.
8. `registry.test.ts` sentence-case check exempts `n8n` and `google_ads` (product names).

## Concerns
- **429 vs Google**: Google does not retry a 4xx, so more than 120 posts a minute to one Google Ads address would lose leads. Unlikely for one form; the limiter is per server instance (in memory) and Vercel Firewall rules at go-live (spec "Abuse") are the shared guard. Clearing the map past 10,000 addresses lets a flood of random ids reset the counts.
- Recipe steps for Make/n8n/Google UI names come from the docs above and third-party guides (Google's own setup article was not reachable as text); worth a click-through when Renan has accounts.
- Zapier/Make/n8n leads record no consent, so no texts go out until consent is given (funding offer policy: same rule as other inbound leads). Clients who need consent from these tools can edit the endpoint's mapping (consent field) under Webhooks.
- The lead-source endpoints also appear under Webhooks (name "Zapier leads" etc.), where mapping, switch and delete live.
