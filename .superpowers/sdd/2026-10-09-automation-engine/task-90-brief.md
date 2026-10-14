### Task 90: Deadlines and installable app (Ruling EN178; R2)

**Renan first:** nothing. (His own action, separate from software: Trifecta Funding registers with Texas through NMLS by 2026-12-31.)

**Why:** the roadmap audit found the Texas HB 700 broker registration deadline (2026-12-31) is stored in `src/lib/funding/state-rules.json` (lines ~120–131) and a registrations record exists (`20261010010329_funding_rules.sql:54`), but nothing reminds anyone; and owners work from phones, but the app cannot be installed (no web app manifest).

**Scope:**
1. **State deadline flags (funding):** for each agency with a funding-pack client, every state rule in `state-rules.json` that has a registration or filing deadline (Texas HB 700 2026-12-31; CA annual report March 15; any other dated duty the file holds — read it, never invent dates) appears on Funding HQ and on Agency HQ as "Due <date>: <what> (<state>)" until a registration/filing record for that state and year says it is done; 60, 30 and 7 days before, owners get one alert each (notification_add, key per rule, year, user) and one task "<what> by <date>" assigned to the agency owner. A "Mark as done" on the HQ line records the registration (who, when) through the existing registrations table. Facts only: each line links the state rule's official source URL from the JSON.
2. **Installable web app:** `app/manifest.ts` (Next.js metadata route) with name "Trifecta", short name, theme/background colours from the existing design tokens, start_url "/", display "standalone", icons generated from the existing Trifecta logo (192 and 512 PNG, plus a maskable one) — Trifecta logo only, never "Trifecta Credit Solutions" (memory brand-trifecta-only); `apple-touch-icon`; no service worker in this task (push alerts come later with #11). Check the install prompt works in Chromium (Playwright: manifest served, icons resolve).
3. **Docs:** a short "Install the app on your phone" help line on the HQ or profile page (iPhone: Share → Add to Home Screen; Android: Install app).

**Tests:** pgTAP (deadline view returns the due rule until a record marks it done; alert keys dedupe per user); unit (rule parsing from state-rules.json; no rule without a source URL); integration (alerts at 60/30/7 days with a fixed clock); e2e (HQ shows the Texas line for a funding agency and "Mark as done" clears it; /manifest.webmanifest served with icons).

**Usability acceptance:** plain words ("Texas: register your business with the state by Dec 31, 2026"), the official link opens in a new tab and says so.
- Also: fix tests/integration/payments-authorizenet.test.ts:238 token-tamper guard (endsWith('A') ? 'B' : 'A'), a 1-in-16 flake.
