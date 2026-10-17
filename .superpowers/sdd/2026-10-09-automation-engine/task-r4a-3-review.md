# Task R4a-3 review: notes and @mentions, message search, bulk actions, export, live updates (lane 1)

Package `66d1c68f..56a1b4c4` (10 commits, feat/automation-engine, unpushed). Migration `20261017122949_conversation_notes_search.sql`.
Reviewer: opus, 2026-10-17. No code edited, nothing committed. No Playwright (EN292: lane 2 holds `e2e.lock`); focused runs only.

**Spec: NOT MET on one item** (EN265: the GIN indexes are never used by the real search path; everything else in the brief is built).
**Quality: Needs fixes** (0 Critical, 3 Important, 5 Minor, 5 Nit).

## What I ran (553xx, HEAD 56a1b4c4)

- pgTAP `conversation_notes.test.sql` **105/105**.
- Unit `notes`, `next-config`, `labels`, `describe` **49/49**. Integration `conversation-export` **3/3**.
- DB inspection: the five public functions are `prosecdef` (bar `conversation_list`, invoker) with `search_path=""`; EXECUTE for
  `authenticated` only (not anon, not service_role); the five private helpers executable by nobody. `conversation_notes`: authenticated
  SELECT only, service_role DML. Policies on `conversations`, `messages`, `conversation_notes`, `contacts` all
  `client_id = any(array(select private.accessible_client_ids()))` (membership + aal2). `supabase_realtime` holds `conversations` only;
  replica identity default.
- Plans and timings in rolled-back transactions on 100,000 extra messages (below), as `postgres` and as `authenticated` with a member's
  aal2 claims. Read `realtime.apply_rls` / `realtime.is_visible_through_filters` in the stack's own database.

## Focus answers

1. **Security: holds, with M-1.**
   - Notes RLS: select by reach (aal2 included); no write grant; writes only through the three definers. Each definer checks reach first
     (`accessible_client_ids`), then the body; another client's id, an unknown id and aal1 get the same CV001 (add) / CV006 (edit, delete,
     also another member's note). `search_path=''`, explicit revoke/grant.
   - Masking: trigger `redact_note` applies `private.redact_text`, the same function the newest `private.redact_message` (send_gate)
     applies to messages; `notification_add` masks the alert text again. See M-2 for the length edge.
   - Mentions: `note_mentions` drops the author and anyone `client_ids_of` does not give; `notification_add` re-checks reach; key
     `note:<note>:<person>` alerts each person once per note. Verified in pgTAP.
   - Search: invoker under RLS plus `client_id = p_client` on every table; another agency gets nothing (pgTAP). Safe, but see I-1.
   - Bulk: reach + `client_id = p_client` filter rows (locked in id order); not-yours = unknown (count of own rows only); CV008 above 100;
     Mark read = `least(unread, inbound_seq - seen)` per row, lower seen for duplicates (EN261), same formula as `conversation_read`.
   - Bulk Assign (EN294): matches `contacts_update` (reach) and the contact page; CR038 before any change, and only after the reach check,
     so no oracle on another client; `owner_guard` and `owner_timeline` still fire (role GUC stays `authenticated` inside the definer).
   - Export (EN295): POST, same-origin `Origin` check, id in the body, member-session reads so not-reached = unknown = 404, audit first
     with `{"rows": n}` only, file name holds a date only, `csvCell` guards `= + - @ \t \r`, `no-store`.
   - CSP (EN298): only `connect-src` gains `ws(s)://` of the same Supabase origin; nothing else widened.
2. **Realtime: holds, with I-3 and M-1.** INSERT/UPDATE events are RLS-checked per subscriber with the claims of the token it joined
   with; `live.ts` calls `realtime.setAuth(access_token)` before joining (fe151630) and supabase-js keeps it current. `removeChannel` on
   unmount and on client change. Every failure path is caught or only flips `live` off: silent. Debounce batches within 500 ms; selection
   (`picked`), scroll and search survive `router.refresh()`; an open search is re-run.
3. **Newest bodies: hold.** `conversation_list` = 20261017031645 body plus `last_word/head`, `tsq`, `hits`, `inbound_seq`, `match`;
   no other change; dropped and re-created (return type changed), one signature, grants restated. Masking uses the newest `redact_text`
   (20261017014903). `client_ids_of` (20261012170749), `notification_add` (20261013094433), `member_words`, `owner_guard` used as they are.
   No later migration redefines any of these; lane 2's `20261017151402` touches only workflow folders.
4. **Indexes: built acceptably for the push, but not used. See I-1, I-2.** Plain `create index` (SHARE lock, inside the migration's
   transaction, so CONCURRENTLY is not possible there anyway); seconds at staging size; the `ponytail:` note stands.
5. **EN264: holds.** None of the note functions or triggers touches `conversations`; pgTAP pins preview, unread, last_at,
   last_direction, inbound_seq, archived_at and updated_at after add, edit and delete.
6. **UI: holds, with M-3.** Textarea `role=combobox` + `aria-activedescendant` + listbox "Team members"; row checkboxes "Select
   <contact>"; `role=toolbar` with label and `aria-controls="inbox-rows"` (exists); `role=status` for results; focus to "Select all"
   (or the active tab) after an action; `flex-wrap` toolbar, 390 covered by e2e (not re-run here).
7. **The render-to-subscribe gap: not acceptable as is for an inbox. See I-3.**

## Measurements (rolled back; 100,000 extra messages, one test client holding 28,583 of them in run A and 57,154 in run B)

| Query | as postgres (no RLS) | as authenticated (real path) |
|---|---|---|
| message part, search "furnace" (run A) | BitmapAnd with `messages_body_search_idx`, **3.0 ms** | client_id bitmap only, `to_tsvector` in Filter, 28,521 rows removed, **98.8 ms** |
| `conversation_list(p_q => 'furnace')` (run A) | **6.5 ms** | **121–131 ms** |
| message part, no search (run B) | — | `to_tsvector` on all 57,154 rows, **146.9 ms** |
| `conversation_list` no search (run B) | — | **135–162 ms** |
| definer helper (reach check + client filter), "furnace" (run B) | — | GIN used, **3.4 ms** |
| no-search part gated by `(select tsq) is not null` (run B) | — | One-Time Filter, **0.9 ms** |

## Findings

### Important

**I-1. EN265: the GIN indexes are never used by the real search path.** `ts_match_vq` (`@@`) and `to_tsvector` are not leakproof
(`pg_proc.proleakproof = f`). Under RLS the planner may not run a non-leakproof qual before the policy qual, so it cannot be an index
condition: as `authenticated`, both `messages` and `conversation_notes` are read through the client_id index with `to_tsvector(body) @@`
in the Filter, i.e. every message of the client is tokenised on each search (table above: 98.8 ms vs 3.0 ms; the list 121–131 ms vs 6.5 ms).
The report's EXPLAINs were taken as postgres, and the pgTAP plan checks run after `reset role` (`conversation_notes.test.sql` 228–241), so
neither covers the invoker path. Fix: move the two text lookups into one `public` definer helper (`search_path=''`; first
`p_client in (select private.accessible_client_ids())`, else no rows; explicit `client_id = p_client`; revoke public/anon, grant
authenticated; it must live in `public` because `authenticated` has no USAGE on `private` and the invoker list resolves names as the
caller). `conversation_list` stays invoker and joins it. Re-run the EXPLAIN pgTAP as `authenticated` (with seqscan off it fails today).
Measured 3.4 ms with such a helper.

**I-2. Every inbox load without a search now tokenises all of the client's messages.** With no search `tsq` is null, but the `hits`
CTE still runs and, under RLS, evaluates `to_tsvector(body)` for every message of the client before the strict `@@` yields null:
146.9 ms for 57k messages, linear, on every page load, every Load more, every bulk action's refresh and every live refresh of every
open inbox. The report's "under 2 ms" concern was measured as postgres. Fix: gate the hits on `(select t.tsq from terms t) is not null`
(a One-Time Filter, measured 0.9 ms), or call I-1's helper only when there is a search.

**I-3. Live updates miss changes made before "Subscribed" and during every reconnect.** A text arriving between the page's render and
the postgres_changes `system` "ok" (seconds: lazy chunk, getSession, socket, join), or while the socket is down (laptop sleep, network
blip, rejoin), is never heard; the list stays stale until some other change, possibly for hours, which is what live updates exist to
prevent. Fix (about 3 lines in `live.ts`): when the `system` status turns ok (first join and each rejoin), call the change handler once
with a "refresh" marker so the list runs its existing refresh path (`router.refresh()`, badge, open search). Cost: one extra refresh per
inbox open and per reconnect.

### Minor

**M-1. Realtime DELETE events on `conversations` bypass RLS.** In `realtime.apply_rls` a DELETE is visible to every subscription whose
filters pass, with no RLS check; a subscription without filters always passes. So any signed-in user who opens their own unfiltered
postgres_changes subscription on `public.conversations` receives the id (pk only, replica identity default) and time of every
conversation deleted in every agency. The app's own filtered channel never receives deletes (`client_id` is not in the old record), so
the app itself is fine. Ids only, no content. Fix: record as an accepted risk in a ruling, or later move to private broadcast
(`realtime.send` from a trigger + `realtime.messages` RLS).

**M-2. Masking can push a valid note over the 5,000 check.** `note_body` checks the raw text; `redact_note` then replaces each SSN or card
number with "[number removed]" (16 characters), and the table CHECK fails with 23514, which the action shows as a generic failure, not the
field message (5,000 raw → 7,080 masked, measured). Fix: check the masked length in `note_body` (`private.redact_text(p_body)`), or let
the CHECK allow the masked growth.

**M-3. Screen readers never hear how many conversations are chosen.** "N selected" is `aria-hidden` and the select-all box keeps the
name "Select all on this page" (its visible label goes sr-only). Fix: drop `aria-hidden` on the count (or put it in the box's
description).

**M-4. A failed export replaces the inbox with a plain-text page.** The hidden form navigates on a 403/404/500 ("Not found.", "Could not
export the conversation…"); the person loses the page and its state. Fix: post with `fetch` and save the blob, showing the error in
the thread's alert; or accept and record.

**M-5. Carry for R4b inbound email: the GIN expression index turns an oversized body into a failed insert.** `to_tsvector` raises "string
is too long for tsvector" above 1 MB, so with `messages_body_search_idx` such a message can no longer be stored. Nothing writes bodies
that big today (actions cap at 5,000; no inbound email yet). Inbound email must cap or truncate the stored or indexed body.

### Nit

**N-1.** The migration stamp `20261017122949` sorts before origin feat's `20261017151402`: re-stamp on the rebase (already planned).
**N-2.** More than 50 mentions (22023) is shown as "Write the note first, in 5,000 characters or fewer".
**N-3.** After "Delete note" the actions unmount and focus falls to the page body; move it to the note card or the composer.
**N-4.** The toolbar puts every control in the Tab order and adds arrow keys; the ARIA toolbar pattern uses one tab stop (roving
tabindex). Works and passes axe; optional.
**N-5.** The same result twice ("3 marked read.") is not re-announced, since the status text does not change; clear it first.

## Concerns in the report

- Int 732/733 (Task 72 Sunday bug): not R4a-3's; EN302 covers it.
- Another member's note not live (EN264/EN266), note Edit without the @ picker, Load-more pages dropped after a bulk action, display
  names absent: acceptable as recorded.
- Render-to-subscribe gap: see I-3 (not acceptable once reconnects are counted; cheap to close).
- "No search still runs the message part, under 2 ms": wrong on the real path; see I-2.

---

# Re-review: fix round 1 (`12b11994..6abd9701`, rebased on origin feat 851fdc60)

Reviewer: opus, 2026-10-17. No code edited. No Playwright (EN292). Rulings in force: EN303 (M-1 accepted, C148), M-5 → C149, N-2/N-4/N-5
→ C142.

**Verdict: Approved** (I-1, I-2, I-3, M-2, M-3, M-4, N-3, EN302 closed; 1 new Minor, 1 Nit, both fine to carry).

## What I ran (553xx, HEAD 6abd9701)

- pgTAP `conversation_notes.test.sql` **118/118**.
- Unit `tests/unit/conversations/` + `describe`, `proxy-matcher`, `next-config`, `labels` **237/237** (9 files).
- Int `conversation-notes`, `conversation-export`, `client-messages` **15/15**.
- My own measurement as a member at aal2 (owner of client 681), rolled back, 100,000 extra texts (16,675 on 681, 1 in 500 "furnace"):

| As the member (aal2) | Before fix (review) | Now |
|---|---|---|
| list, search "furnace" | 121–131 ms (28.5k msgs) | **19.0 / 14.2 ms** |
| list, search "boiler valv" | — | **3.9 ms** |
| list, no search | 135–162 ms (57k msgs) | **11.0 / 1.6 ms** |
| `conversation_search_hits` alone | — | **2.6 ms** |
| `messages_body_search_idx` scans during one member search | 0 | **4 → 5** |
| `messages` seq + index scans during a no-search list | all rows tokenised | **10 → 10 (none)** |

- Unknown client (999999999): the list returns 0 rows; the helper raises 42501 "client not found". aal1: the list (with and without a search)
  returns 0 rows.

## Answers

1. **I-1, `conversation_search_hits`: safe.** `security definer`, `search_path ''`, owner postgres. `private.require_client_access` runs
   first; it is `has_client_access` = `p_client in accessible_client_ids()` (membership, then the aal2 claim). It is the same predicate as
   the `messages`, `conversation_notes` and `conversations` select policies, so the definer shows nothing RLS would hide. Every read is
   pinned to `p_client`: messages, notes, and the notes' join to `conversations` too. Grants: revoked from public and anon, granted to
   authenticated; `private.search_query` is revoked from everyone and reached only through the definer. 42501 against 0 rows: the helper
   raises 42501 alike for another client, a client that does not exist, aal1 and unassigned staff (pgTAP and my run). Through the list,
   RLS empties the outer side first, so it returns 0 rows. Which of the two a caller sees depends on the plan, not on any fact about the
   client: no oracle. pgTAP runs the real checks as `authenticated` with aal2 (`as_user(m)` defaults to aal2, then `set local role
   authenticated`): the GIN scan counters rise during the member's list call, and the helper refusals are asserted. `search_query` is the
   old `tsq` expression unchanged (diffed).
2. **I-2: holds.** `hits` only calls the helper under `(select length(t.q) >= 2 from terms t)` (a one-time filter). The helper also returns
   before any read when `search_query` is null. The pgTAP reads-counter on the real list call (as the member) and my counters both show no
   `messages` or `conversation_notes` scan without a term.
3. **I-3: holds; the 5 s margin is acceptable.** Each `system` ok (join and rejoin) sends "all". `changedSince` asks for one conversation
   with `updated_at > drawnAt` (`now` is taken before the page's reads, minus 5 s), under RLS. `conversations` has `set_updated_at`
   BEFORE UPDATE, and inserts default it. The 5 s covers app/database clock skew (NTP on both sides) and any writing transaction of up to
   5 s (`updated_at` is transaction-start time). Beyond that, the worst case is waiting for the next change: no worse than before the
   fix. An unanswered check counts as changed. **Never overtakes the person's search: mostly; see M-6.**
4. **M-2: correct.** `note_body` (newest body plus one check) raises CV009 when `redact_text(p_body)` exceeds 5,000. `noteFailure` maps
   CV009 to `fieldErrors.body`, so it shows under the composer's box and under the Edit box. pgTAP covers add and edit; int covers the
   action's field error and that nothing is stored.
5. **M-3, M-4, N-3, EN302, 02b279e7: all correct.**
   - M-3: the count is in an always-present `aria-live="polite"` span, outside the checkbox label.
   - M-4: the export is a `fetch` POST and a blob download. `exportProblem` gives fixed words (route text only when it is plain text and
     ≤ 200 characters), and the page stays.
   - N-3: `DeletedNote` takes focus once for the note just deleted, and the flag is reset on failure.
   - EN302: the expectation follows the gate's day rule, pinned for all seven weekdays, and the live check now compares the date too.
   - 02b279e7 is a real catch: `useSubmit.submit` returns `result.data`, which is `null` for both note actions, so Save and Delete looked
     failed. `run` now reads `result.ok`. The other `if (await submit(…))` callers return `{ id }`, not null.
6. **Re-stamps: as reported.**
   - `20261017204337_conversation_notes_search.sql` is byte-identical to the reviewed `20261017122949` (`git diff` of the blobs is
     empty).
   - `20261017204340_conversation_search_fixes.sql` against its earlier stamp (`20261017192627`, blob d8358398 from the reflog): 3 comment
     lines changed, nothing else.
   - Both sort after origin's `20261017200203_vault_orphans`. Lane 2's two new migrations touch only vault functions.
   - `conversation_list` is `create or replace` from 204337's body. Diffed: only `terms` loses `last_word/head/tsq` and `hits` becomes
     the gated helper call. Same signature and return type, one overload (pgTAP), grants restated.
7. **Regressions: none found.**

## New findings

**M-6 (Minor). An "all" re-read can still overtake the person's own search.** In the `heard === "all"` branch, `busy` is read after
`await liveClient()` and `await changedSince(…)`. It is the value captured by the closure when the event arrived, so a search (or Load
more) started during those awaits is not seen. When `changedSince` is true, the live `fetchPage` then takes the newer ticket. The
person's answer is dropped: no "N conversations match." announcement, and a Load more page is lost. The rows shown are still right (same
`q`). The e2e passes because `changedSince` is false right after load. Fix (2 lines): note `latest.current` before the awaits and skip
the re-run if it moved or a fetch is in flight (keep a ref, not state). Carry to C142 or fold into the next change.

**N-6 (Nit).** pgTAP's I-2 EXPLAIN check runs a hand-written copy of the gate, not `conversation_list`. The real proof is the reads
counter on the list call, plus the helper's own early return; the `prosrc` pin is what catches the gate's removal. Fine as is.
