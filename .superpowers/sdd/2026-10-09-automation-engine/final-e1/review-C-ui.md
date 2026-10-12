# Final E1 review — C: UI and server actions (base 20282ad, head 5a7c3b6)

**Release:** Fix first. Nothing Critical: every action validates with zod, takes the actor from the session, maps errors with `dbFailure`, uses no service role, and every owner/admin-only write is refused to staff by the database (definer `require_client_admin` → CR007, or an admin-only RLS policy). One Important, a small fix: saving the sending rules silently drops the counsel hold on any workflow that is in Deleted at the time.

Read in passes: `C-ui-actions.diff` for the pages, the sidebar, client-sections, hq-panels, contact-forms, bulk-add, closed-days-form, connections-panel, contact-automations, dropdown-menu, common.ts and audit labels. For the larger components and the two action files I read the whole file in the frozen copy instead: workflow-list, workflow-builder, step-card, run-log, webhook-endpoints, sending-rules-form, test-run, template-gallery, use-auto-save, `src/lib/actions/connections.ts` and `src/lib/actions/workflows.ts`. Where I needed to see what the actions call, I ran read-only selects against the local stack.

## Critical

None.

## Important

**I1. Saving the sending rules removes the counsel hold on every held workflow that is in Deleted.**
- **Where:** `src/app/(app)/clients/[clientId]/settings/connections/page.tsx:47` and `src/components/sending-rules-form.tsx:80,109-120`.
- **What happens:** the Connections page loads the hold checkboxes with `.is("deleted_at", null)`, so a held workflow in the trash gets no checkbox. The form sends `held_workflow_ids: data.getAll("held")`, which holds only the boxes shown. `saveSendingRules` (`src/lib/actions/connections.ts:294-301`) then writes `holds.workflows` from that list alone. If no live workflow is left, the fieldset is not drawn at all and every hold is cleared.
- **The path:** an admin holds W (a counsel hold, EN29). W is deleted, which keeps its row and id for 90 days. Anyone changes, say, the quiet hours and presses Save sending rules. W's id leaves `holds.workflows` with no question asked, and the audit row shows only "Changed the sending rules". Restore W and switch it on, and `send_gate` (which checks `holds -> 'workflows' @> to_jsonb(p_workflow_id)`) sends its messages with no hold.
- **The page already sees the case:** staff, who get the read-only view, see this hold as "A deleted workflow". Only the admin form loses it.
- **Fix (pick one):** (a) the page lists every workflow named in `holds.workflows`, trashed ones labelled "(in Deleted)", so they stay ticked; or (b) `saveSendingRules` keeps the stored held ids whose workflow has `deleted_at is not null`. Option (b) also covers a stale form. Add a unit test: "a hold on a workflow in Deleted survives a save of the sending rules".

## Minor

1. **The Closed days page names a control that does not exist.** `src/app/(app)/clients/[clientId]/settings/closed-days/page.tsx:18` says "messages wait unless a step says Send anyway". The builder has no Send anyway control: `send_anyway` is only in `definition.ts` and the test run, and no pack sets it. Drop the clause until a step can set it.

2. **A stale builder tab says the wrong thing about a deleted workflow.** On a workflow in the trash, `saveWorkflowDraft` answers WF001 (`workflows.ts:225`): "Someone else changed this workflow. Reload to see their version." Auto-save stops, and Reload gives a 404. `restoreWorkflowVersion` on the same workflow says WF007 ("This workflow is in Deleted. Restore it first."). Fix: when the update finds no row, read `deleted_at` and answer WF007. Make `use-auto-save` treat WF007 as a stop too.

3. **The trash goes by three names.** The view is "Deleted", the template card says "In Deleted", WF007 says "is in Deleted", but the Deleted table's column is "In the trash" (`workflow-list.tsx:524`) and the run-log refusal says "This workflow was deleted. Restore it before…" (`workflows.ts:468`). Use "Deleted" throughout: the column could be "Deleted" and the refusal "This workflow is in Deleted. Restore it before you retry or skip its runs."

4. **The two condition editors word the same things differently.** `FilterRows` serves the trigger filter and the bulk add's "Everyone who matches"; `ConditionSets` serves If/else and the condition wait.
   - The creation date is "Created" (`step-card.tsx:558`) in one and "Contact created" (`conditions.ts:32`) in the other. The contact page calls it "Added".
   - The day operators read "more than this many days ago" / "less than this many days ago" (`step-card.tsx:530-531`) in one and "more than N days ago" / "within the last N days" (`opWords`) in the other. "N" is shown to users.
   - The controls are labelled "Condition 1: field" / "Condition" / "Value" in one and "Field" / "Compare" / "Value" in the other.
   - `FilterRows` gives its operator and value controls no per-condition accessible name, so a screen reader hears "Condition", "Value", "Condition", "Value"… `ConditionSets` names them "Compare condition 2" and so on.

   Fix: share one word table, and give `FilterRows` the same `aria-label`s.

5. **The business's time zone has two names and two spellings.** The builder says "the client's time zone" (`workflow-builder.tsx:429`, `step-card.tsx:1505`, `bulk-add.tsx:141`) and "the business's time zone" (`step-card.tsx:1414`, the Settings select). The hints print the raw IANA id ("America/New_York"), while the contact page and the time zone form show "America/New York". Pick one noun and run `replaceAll("_", " ")` on the hints.

6. **Step counts carry no visible time frame.** `step-card.tsx:998-999`: "Reached 12 · Held 0 · Failed 1" has its "in the last 30 days" in `sr-only`, so sighted users see numbers with no time frame (product rule: numbers labelled). The split line under it says "in the last 30 days" visibly. Make it visible.

7. **The contact page's start notice may not be announced.** `contact-automations.tsx:72` puts `empty:hidden` on the start notice's `aria-live` region. The region is `display:none` until text lands, and some screen readers then miss the announcement. Every other new screen keeps the region rendered (`min-h-5`). Do the same here.

8. **Some DB refusals are silent, and a comment overstates them.** For staff, `enrollment_retry`, `enrollment_skip` and `enrollment_remove` filter on `admin_client_ids()` (`private.enrollments_act`) and return 0, not CR007. The comments at `workflows.ts:27` and `:454` say "the definers check again: CR007". This is not a hole, since `actOnRuns` refuses staff first and the database changes nothing, but correct the comment, or raise CR007 in `enrollments_act` when `p_ids` holds a run of a client the caller cannot administer.

9. **The "(add a webhook first)" hint counts webhooks of either direction.** `load.ts:72` sets `connected` to include "webhooks" when the client has any endpoint. A client with only an outbound webhook therefore sees no hint on the "Webhook received" trigger, though nothing can post to it yet. Count by direction: inbound endpoints for triggers, outbound for the step.

10. **The run log's "Active" filter also lists runs whose Status reads "Waiting".** The workflow list splits Active and Waiting into two columns. Add "Waiting" as its own filter, or label the filter "Active or waiting".

11. **Small wording mismatches.**
    - The Closed days table header says "Name" for what the form calls "Label" (`closed-days-form.tsx:35`).
    - `use-auto-save.ts:13` says "Could not reach the server. Check your connection." where every other screen adds "and try again".
    - The run links from the contact page lack the `#timeline` anchor the run log's own links carry (`load.ts`, `loadContactRuns`).

## Hosted setup Renan must do

- **`APP_URL`** (Vercel env, EF14), e.g. `https://trifecta-crm.vercel.app`, with no trailing slash. Without it, the Connections page shows "Not available: this app's web address is not set up yet." for every inbound webhook address, and `createWebhookEndpoint` refuses to make an inbound webhook (`NO_APP_URL`, checked before anything is written). The other settings are listed by reviewers A and B.

## Checked

- **Actions** (`connections.ts`, all 13; `workflows.ts`, all 22):
  - Each one `begin`s with a zod schema and takes the user from `supabase.auth.getUser()`; no input carries a user id. Only exported async functions are actions, and the helpers (`insertDraft`, `actOnRuns`, `countSelection`, `selectionLabel`, `addressOf`) are not exported. `mode` and `key` cannot be chosen from the browser.
  - Every database error goes through `dbFailure`/`writeFailure`; no `error.message` reaches the user. `findContactRuns` passes the code only, so a search term never reaches a log.
  - No service role is used: grep for `createAdminClient`, `createAdminSupabase` and `scopedDb` over the actions, components, `(app)` pages and `load.ts` finds only `ghl.ts`, which is on main and not in this diff.
- **Staff refused by the database** (live local DB, `pg_proc` and `pg_policies`):
  - The definers behind the admin actions call `private.require_client_admin`, are `security definer` with `search_path=''`, and grant execute to `authenticated` only: `workflow_publish`, `workflow_set_enabled`, `workflow_move_runs`, `workflow_delete`, `workflow_restore`, `enrollment_job_create`, `enrollment_job_cancel`, `webhook_endpoint_create`, `webhook_endpoint_rotate`, `webhook_endpoint_urls`.
  - The retry, skip and remove definers filter on `admin_client_ids()` (Minor 8).
  - The tables written directly are admin-only by RLS for insert, update and delete: `webhook_endpoints`, `messaging_settings`, `client_closed_days` and `clients` (booking and review links).
  - Members write `workflows` through column grants on `draft`, `folder` and `name`. `enabled`, the published version and `deleted_at` are not granted.
  - `webhook_endpoints.url` is not selectable by `authenticated`: members read `url_domain`, and owners and admins read the full address through `webhook_endpoint_urls`.
  - Any-member actions go through `require_client_access` definers or RLS. This matches the briefs: draft, template (EN81), test run, manual start, preview, folder and contact time zone. `duplicateWorkflow` and `createDraftWorkflow` are owner/admin-only in the action alone; a member can already create a blank workflow and save any draft, so no privilege is gained.
- **Error codes:** every code the user-called definers raise (WF001–WF009, plus 22023, 23503, 42501 and CR007 through the helpers) is either in `CODE_MESSAGES` or blocked earlier by zod.
- **Audit labels:** every action name the engine migrations write (`workflow.*`, `runs.retried|skipped|removed|started`, `webhook.*`) has a label, and so do the two new settings tables. The bulk-add audit carries ids and counts only, no selection label.
- **No contact data or search terms in addresses:**
  - Contact and run searches are POST (server actions, and `search_contacts` through `rpc`).
  - The address filters carry workflow names, folders, trigger kinds, template names, categories, statuses, dates and ids only.
  - Bulk selections travel in the request body.
- **Forms:** every mutation form uses `method="post"`. The GET forms are the read-only filters on the Workflows list, the run log and the gallery.
- **WCAG basics on the new screens:**
  - One h1 each: Workflows, the builder, Run log, Workflow templates, and Settings (from the layout) for Connections and Closed days.
  - Every control is labelled in words.
  - Focus moves after add, move and delete in the builder; after a publish error to the summary; and after a delete, restore, move, run action or cancel to the sentence that says so, or the heading.
  - Results land in live regions.
  - Switches are 24×44, checkboxes sit in rows at least 24 px tall (`min-h-6`) or spaced apart, and the icon buttons are 32 px.
  - Tables scroll inside their cards and the forms wrap at 375 px.
- **Copy:** no AI, CRM or tool names in client-facing text (tool names appear only in the members' Connections hints), and nothing promises results. The status-only (funding and credit repair) path hides Marketing for texts and the invoice values for webhooks, and requires a message type.
- **Not run:** no unit tests. `/home/user/review-e1` has no `node_modules`, and no suites were run, per the brief.
