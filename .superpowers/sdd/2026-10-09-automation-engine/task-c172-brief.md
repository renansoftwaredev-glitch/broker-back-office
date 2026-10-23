### Task C172 + C183: Root-cause the flaky e2e sign-in, and the drag-move sentence (LANE 2)

**Why.** Full e2e gates keep losing whole spec files to the same sign-in failure, so every merge needs a ruling (EN356, EN376). EN356 said: if it recurs, find the cause. It has now recurred three times.

**The evidence so far (LEDGER progress.md, merge reports):**
- `grants.spec:51`: an auth-service error page, "Could not sign in right now", under a full run (EN356).
- `design.spec:540`: the MFA code field never appeared at sign-in (Release 7 prep).
- `conversations-autopilot.spec:116`: sign-in stayed on `/login` for 20 s and never reached `/mfa`. The form was empty, with no error (merge-r5a-1-report.md).
- Each file passes alone. They fail in a full 430-test run, with CPU from 20% to 100%.
- C183 (new): `workflows.spec:1509` (line ~1600). After dragging "Speed to lead" onto Leads, the folder tree shows the move, but the status sentence "Moved “Speed to lead” to Leads." does not appear within 5 s. The file passes alone 50/50; CPU was 20%.

**Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, run `git fetch origin && git switch -c feat/lane2-c172 origin/feat/automation-engine`. Use the newest feat; the controller gives the sha.

**Do (systematic-debugging skill; root cause before any fix):**
1. Read the shared sign-in helper (`tests/e2e/helpers.ts` / `users.ts`), the login page and its server action, `/mfa`, and the auth error mapping that produces "Could not sign in right now".
2. Find what a long full run changes that a single file does not. Candidates to prove or rule out, each with evidence:
   - Supabase Auth rate limits on the local stack (sign-ins per IP per hour, OTP/MFA verify limits, in `supabase/config.toml` `[auth.rate_limit]`): a full run signs in hundreds of times;
   - the session cookie or refresh racing a redirect;
   - the dev server's on-demand compile of `/mfa` under load;
   - a helper that types into the form before hydration, so the submit is lost and the form stays empty.

   Write a probe that signs in N times in a row (as the full run does) and see where it breaks. Read the Auth container's logs (`docker logs supabase_auth_AI_CRM_Platform_Lane2`) around the failure for 429s or other errors.
3. Fix the root cause:
   - If it is a local Auth rate limit: raise the limit in the lane's config for tests only. **The config.toml is skip-worktree in lane 2 and is never staged.** Say exactly what the committed `supabase/config.toml` on feat should hold, and whether that is safe for hosted (it is never pushed with `config push`; the hosted limits stay as they are). The controller decides whether it lands in the committed file.
   - Or reuse a signed-in storage state per user, so a full run signs in far fewer times.
   - If it is a product bug (a real person on a slow phone would hit it), fix the product and add a test.
   - No bigger timeouts and no retries as the fix.
4. C183: find why the status sentence is late or missing after a drag-move while the tree already updated (`moveWorkflows` in `src/components/workflow-list.tsx`). Fix the cause (for example, the sentence set after a refresh that replaces the list) and pin it.

**Proof:**
- Run the whole e2e suite twice under the lock, with no sign-in failure in either run. A run that fails for another, known reason counts if it is named.
- Run `workflows.spec.ts` with `--repeat-each=5`.
- Record before and after in the report.

**Rules:**
- EN292: every full suite and every Playwright run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`, and waits while another holder has it.
- Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`, `.superpowers/` or `client-audits/`.
- Never read `.env.local` or `.demo/login.md`.
- No subagents. No reports to other sessions.

**Report:** LEDGER\task-c172-report.md, with the root cause of each (with evidence), the fix, the before and after numbers, and the commits. Push `feat/lane2-c172` when green.
