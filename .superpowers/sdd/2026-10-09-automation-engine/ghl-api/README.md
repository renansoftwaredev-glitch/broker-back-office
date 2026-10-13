# GHL API shapes (2026-10-13)

Value-free field shapes of the calls GHL's web app makes per screen, from Renan's live account (read-only; nothing saved, sent or deleted).
- `rea-*.md`: REA 6.4.0 `inspect-web-page` with JSON body shapes (passive CDP observation of the top page; REA keeps no values, headers or cookies). Each screen was opened by an in-app route change during the capture window.
- `nonrea-*.md`: NOT REA. Workflows run in a cross-site frame, which REA refuses ("must be an HTTP(S) page"). A local CDP script reduced those bodies to field paths and types in memory; no values stored.
- Ids, phone numbers and currency codes used as keys are collapsed to `*`; path ids to `:id`. Lists are capped (first 20 items, 200 keys, 4–5 KB per call).
Checklist only: never copy GHL branding or wording.
