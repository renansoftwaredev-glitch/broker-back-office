### Tasks 45 + 47: Zapier, Make and n8n recipes, and the Google Ads lead-form webhook (R3; LANE 1, feat/automation-engine)

**Plan text:** docs/superpowers/plans/2026-10-09-automation-engine.md "### Task 45" and "### Task 47". Do both, Verify first for each (live docs; record URLs and dates), one commit per task.
**Changes to the plan:**
- The redesigned UI (Tasks 95–97) is where the cards and setup live: each preset gets a plain-words setup card on Connections ("Send leads from Zapier": the address, the key, a Copy button for each, the sample payload, and "Send a test lead" status showing the last test received). Mock first (impeccable, Operate mode), screenshots 1440 + 390 into LEDGER\design\built\45-47\.
- Keys are shown once on creation and stored hash-only if the existing webhook code supports it; never put a key in a URL (spec §6).
- First-touch UTM carry (roadmap R3): if the payload has utm_source/utm_medium/utm_campaign (or Google Ads' campaign fields per Verify first), store them as the contact's first-touch source only when the contact has none yet.
- Funding offer policy: leads from these sources follow the same consent rules as other inbound leads (no texting without consent).
**Rules:** newest bodies for any engine function you re-create; send_gate/call_record/health_check untouched; migrations via `npx supabase migration new` (none expected); plain words; WCAG.
