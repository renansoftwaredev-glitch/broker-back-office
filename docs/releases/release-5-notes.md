# Release 5 notes (stub)

Started in Task 92-13 (2026-10-17). The controller completes these notes at release time, in the shape of Release 4's (steps 0 to 13). Until then this file lists what Release 5 holds so far. `docs/go-live.md` section 11 is the checklist every release repeats; its lists (scheduled jobs, Stripe webhook events) are kept equal to the code by `tests/unit/docs/go-live-lists.test.ts`.

## Database (`db push`)

New migrations since Release 4, in the order they apply:

| Migration | What it does |
| --- | --- |
| `20261016205743_deadline_audit_and_hq_setup` … `20261016205813_deadline_job_locks_acting_lines` (four files) | Funding state deadlines (Task 92-9); re-stamped at Merge 92-9, content unchanged |
| `20261016214710_inbound_text_activity` | Inbound texts on the contact page (Task 102, C138): see below |
| `20261017014903_redact_text_cap` | Redaction speed cap (Task 92-12) |
| `20261017031025_conversations`, `20261017031624_inbox_core`, `20261017031645_conversation_list_peek` | Conversations (R4a-1). **Re-stamped** at Merge R4a-1 to sort after `20261017014903_redact_text_cap`; no hosted database applied them under their old stamps |
| `20261017082209_workflow_folders_polish` | Drops `workflows.folder` and `private.workflow_folders_from_labels()` (Task 92-10a): see below. Its stamp sorts before R4a-2's; it is re-stamped when lane 2 merges after R4a-2 |

- **`workflows.folder` goes** (Task 92-10a, C65), with `private.workflow_folders_from_labels()`, which read it once to make the folders. Nothing reads the column now. Before the push (staging SQL editor), optional: `select count(*) from public.workflows where folder is not null and btrim(folder) <> '' and folder_id is null;` counts labels that never became a folder; the push drops them.
- **Inbound texts show on the contact page** (Task 102, C138). The push adds the timeline line for every new inbound text, and backfills one for every inbound text stored before it: the backfill runs inside the `db push`, so a large `messages` table makes that push take longer.
- **Scheduled jobs:** no new job so far; still the 23 of `docs/go-live.md` section 11 (b).

## App

- **Conversations** is a new menu item for each client (R4a-1): the inbox of texts, with unread counts.
- **Inbound texts** appear on the contact page's timeline (above).
- **Send later** (R4a-2): to be added when it lands.
- **An `/api` address with no route answers 404 JSON** for every method (Task 92-13, C137). Before, Next answered a POST there with its not-found page and 200, so a provider posting to an old or wrong webhook address saw success and never retried. The proxy now runs only on the `/api` routes that need a session (`/api/shell` and the two OAuth callbacks).

## Vendor dashboards

- **Stripe:** the "Connected accounts" destination's 17 events and the "Your account" destination's 7 are in `docs/go-live.md` section 11 (d), copied from the code (C136). Unchanged since Release 4.

## Checks after the deploy

- `curl.exe -i -X POST https://<app>/api/nope` answers `404` with `{"error":"Not found"}` (C137).
- Realtime for Conversations, once R4a-3 lands: `docs/go-live.md` section 1, step 4.
