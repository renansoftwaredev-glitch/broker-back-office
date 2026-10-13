### Finding Verdicts

- **M1 (a merged alert kept the first alert's link): ADDRESSED.**
  - The new migration `supabase/migrations/20261013094433_team_alerts_fixes.sql:33` adds `and x.link is not distinct from p_link` to the merge match. Same words for another page now make their own row, with that page's link.
  - pgTAP `supabase/tests/team_alerts.test.sql` covers it in three new rows: another link gives another alert, the same link counts as ×2, and there is no third row.
  - The integration burst case (`tests/integration/engine-alerts.test.ts`, "three leads in a burst…") now expects 3 rows of ×1, each with its own contact link.
- **M2 (keyboard focus lost after "Mark all read"): ADDRESSED.**
  - In `src/components/notification-bell.tsx`, `MarkAllRead` now always renders the button with `aria-disabled={busy || unread === 0}`, never the `disabled` attribute, so it stays focusable.
  - `onSubmit` returns early with `if (busy || unread === 0) return;`, which is a guard in the handler, not just styling.
  - e2e `tests/e2e/alerts.spec.ts` presses the button by keyboard, then checks `aria-disabled="true"` and `toBeFocused()`. A second Enter shows no `#alerts-error`.
- **M3 (database-side redaction of /u/ and /r/ tokens): ADDRESSED. My original finding was wrong.**
  - Grep shows three bodies of `private.redact_text`: send_gate, send_gate_fixes and `20261012201958_email_and_alerts.sql:164-178`.
  - The newest one (`email_and_alerts`) already masks `/u/` and `/r/` tokens: lines 174–177, with or without a scheme, and with `%2f`.
  - I had read the older send_gate_fixes body. The implementer's claim is correct, and no SQL change was needed.
  - A pgTAP row now pins this through `notification_add` ("Opt out: [unsubscribe link] review [review link]").

### New Breakage in the Fix Diff

None found.

- **The re-created function:**
  - `notification_add` was re-created from its newest and only body (20261013085325). A mechanical diff of that body against the new one shows exactly one added line.
  - The signature, `security definer`, `search_path=''`, the 22023 checks, the Deleted-client and reach checks, the advisory lock, the key insert, the cap and the redaction are all unchanged.
  - Grants are restated: revoked from public, anon and authenticated, and granted to service_role.
  - The original migration's blob is still `3f830a0`, so it was not edited.
  - The new stamp `20261013094433` sorts last.
- **Double-firing the action:**
  - Enter and submit are discrete events, so React 19 commits `setBusy(true)` before the next event arrives. A second press therefore sees `busy` and returns.
  - There is one remaining window: after success and before `router.refresh()` lands, `busy` is false and the `unread` prop is still above 0, so a press there sends one more `markAllAlertsRead`.
  - That call is harmless. It updates no rows (the `read_at is null` filter) and has no side effect beyond re-showing the same status. The pre-fix button had the same window.
- **pgTAP arithmetic checks out:**
  - Before the loop, M has 4 rows (red:1, red:2, link:1, link:2; link:3 merged).
  - In the 48-iteration loop, 46 fill M to 50, and the 47th and 48th go into the summary line, which shows "2".
  - "Lead 49" then raises the summary line to 3 and leaves 51 rows.
  - The plan count of 45 is 41 + 4.

### Out-of-Scope Observations

- **Merging is narrower than carry 3:** with the link match, a burst of different leads with the same words no longer merges. Each lead keeps its own row and link, and only repeats for the same page merge. This is a reasonable reading of "the same alert", and the 50-an-hour cap still limits the noise. The controller may want to note this as the accepted reading of carry 3.
- **Cosmetic, not blocking:**
  - The dimmed "Mark all read" button now also shows on the empty Alerts page.
  - The Button variant's `not-disabled:hover` styles still apply to an `aria-disabled` button.
  - Inactive controls are exempt from WCAG contrast, and `aria-disabled` conveys the state.
- M4 (who to tell is worked out twice, prepare and execute) is deferred, as ruled.

### Verdict

**Approved.**
- M1 and M2 are fixed with tests.
- M3 needed no change: the newest `private.redact_text` already masks `/u/` and `/r/` tokens, which corrects my earlier finding, and a pgTAP row now pins it.
- The re-created `notification_add` matches its newest body plus the one intended line, with grants restated.
- The fix diff introduces no new defects.
