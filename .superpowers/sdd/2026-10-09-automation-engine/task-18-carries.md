# Task 18 carries (binding, on top of task-18-brief.md)

1. **Ruling EN65 — no tool names in product copy:** `notConfigured` answers "Describe it is not available yet." (or similar plain words) — NOT "…with the Claude panel." Client teams log into this app, and product copy never names an AI vendor or tool (F rules 11–12, GHL-parity copy rule). Keep "the Claude panel" only in code comments if needed.
2. **Catalog for the generator:** `describeCatalog()` reads the registry; `placeholders` must be the author-facing list (EN42: no `owner.name`); goals from GOAL_EVENTS. A connector's actions reach it with no change here.
3. **Duplicate:** creates the copy switched OFF and unpublished, strict-parsed; staff refused (CR007) like other builder writes; client id from the source row read under RLS; the copy's name says it is a copy ("… (copy)"), and the size check (UTF-8 bytes, Task 13) applies. A duplicate never copies run history, versions or `enabled_at`.
4. **Future AI wiring (note only, nothing to build):** when the real generator lands (Claude panel, 2b), it is an AI feature: gate it by the plan's AI tier (plans build: `requireModule`/AI tier) and meter it with `usage_take` (`ai_messages`), as the plans spec says. Leave a `TODO(2b)` comment at the seam naming both.
5. Rules: dispatch-common.md; Next.js 16 guides before server actions/components; no migration expected.
