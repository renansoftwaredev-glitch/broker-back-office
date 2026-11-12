# Task QF-5: the signing document writer (LANE 2; M; review: fresh reviewer; re-review: yes)

**Why.** On 2026-11-12 Renan tested the signing template page on staging (Release 8) and said the writer is "100 percent not working properly". He picked all four symptoms:
1. He can't type, or the cursor jumps.
2. Inserted values stick together. His screenshot shows two value chips, "Contact first name" and "Business phone", side by side with no space, alone on a short white page.
3. Save or preview fails.
4. The page looks wrong: the white page is a short box, not a document page.

Our tests did not catch any of this. Ruling EN790 sends it to QF-5.

**Facts so far (controller, read-only):**
- On staging, `public.signing_templates` has 0 rows, so no written template has ever been saved there.
- Vercel runtime errors over 7 days show nothing for signing. The failure is in the browser, or a refusal the app shows without logging.
- The writer is `src/components/document-writer.tsx` (916 lines). It uses `contentEditable` sections, `document.execCommand`, chips with `contentEditable=false`, and a selection saved on `selectionchange`. History: Task 88 (`23c1e37c`), its fix round (`1beaa02f`), 92-11 (`665d3e47`) and C142 (`f4813821`, `c960eb4b`).

**Read first:**
- The writer, the template page that hosts it, and its save action.
- The signing specs in `tests/e2e/`. Find out exactly how they drive the writer. If they set its HTML or call functions instead of typing with the keyboard and clicking the toolbar, that is how all four symptoms got past them. Say so in the report.
- Skills: `systematic-debugging`, `test-driven-development`, `accessibility`, `react-best-practices`, `e2e-testing`.
- AGENTS.md: this Next.js has breaking changes. Read the matching guide in `node_modules/next/dist/docs/` before touching rendering or CSP.

**Phase 1: reproduce and find the root cause. No fix before this phase is done.**
- Reproduce each symptom the way a person does it: real mouse clicks and `page.keyboard.type`, never `fill` or setting the HTML.
  - Run it in Chromium, Firefox and WebKit, at 1440 and at 390.
  - Run it on `next dev`, and again on a production build (`next build`, then `next start -p 3200`), because staging is a production build.
- The steps:
  1. Click into the page and type a sentence.
  2. Put the cursor in the middle of a word and insert a value there.
  3. Type after the value.
  4. Insert a second value. Delete a value with Backspace.
  5. Use Bold, Italic and both lists.
  6. Add a signing box, a page break and a logo.
  7. Switch to Preview pages and back.
  8. Save, reload the page, and check that the same document comes back.
- **The CSP:** this branch has QF-4's per-request CSP. Check the console for any CSP refusal while you use the writer (`style-src`, `script-src`, `img-src` for the logo). Compare with the CSP that Release 8 sends, which is in `origin/main`'s config.
- For each symptom, write the root cause with file:line and the evidence: a console message, a DOM snapshot, or the save action's answer. If two symptoms share one cause, say so.
- If a symptom does not reproduce locally, say exactly what you tried. The controller can then compare against staging.

**Phase 2: fix, tests first.**
- **e2e first:** a new e2e that fails first and drives the writer only by keyboard and mouse, covering every step above. It runs in all three browsers.
- **Unit:** a unit test of the read/draw round trip for every block kind (heading, paragraph, bold and italic runs, both lists, a value chip with text on both sides, a signing box, a page break, a logo).
- **Values:** an inserted value keeps a normal space or the typed text around it. The cursor lands right after the chip. Backspace removes a chip as one piece.
- **The page:** the writing page looks like a real page of the size the preview uses, with the same width and margins and a page-shaped minimum height. Text, values and boxes do not overflow at 390.
- **Save and preview:** they work, or they show a plain error next to the field that is wrong. A saved template opens again exactly as written.
- **Accessibility:** keep what Task 88 and 92-11 built, including the toolbar's single tab stop, Escape, the live notes and the pressed states.
- Change only what the root causes need. List anything else you notice as a concern.

**Phase 3: the whole signing flow, by hand, on the local build.**
1. Make a template with the writer.
2. Send it for signature to a test contact.
3. Open the signer's link and sign.
4. Check the finished document and the contact's history.

Fix anything broken on that path if it is small and has a test that fails first. Otherwise report it.

**Scope:**
- `document-writer.tsx`, the template page and its save action, the signing pages and actions the flow above uses, and their tests.
- Not QF-3's files (`team.ts`, the vault, the access helpers, `/api/errors`, `html-text.ts`).
- QF-4's `csp.ts` only if the CSP is a root cause. Say so first.

**Extras at dispatch:**
- **Branch:** in lane 2 (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`), run `git switch -c feat/lane2-qf5` from `feat/lane2-qf4` at `6496b1cd`. That base is QF-1 + QF-2 + QF-4.
  - Do not change their code beyond this task.
  - The controller cherry-picks your commits onto feat after the QF-3 + QF-4 merge.
  - Known: `funding-money.spec` fails on QF-2's duplicate id "title", which feat fixes with `437de5c5`. Ignore it.
  - Backup branch: `origin/feat/lane2-qf5`, fast-forward only.
- **Lock and machine:**
  - Lane 1 is running the QF-3 + QF-4 merge gate, and it holds `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
  - Single repro runs and single spec files need no lock, but keep them short.
  - Take the lock (noclobber, with a holder line; never overwrite another holder) for anything bigger: the whole unit suite, a production build, or more than one spec in a row.
  - Quiet machine: no gate while a game is busy. An idle Roblox client at 3 to 5% is acceptable.
  - Stop every waiter and background process you started before you hand back (EN789).
- **Your gate:**
  - Your own tests green.
  - All signing e2e specs alone, in three browsers.
  - The writer on a production build, with no CSP refusal in the console.
  - The whole unit suite.
  - Typecheck and lint, with `.next` cleared first.
  - EN688: rerun a failure alone. If it passes alone, it is a load flake; if it fails alone twice, it is red. A setup error is not a failure.
- **Screenshots:** before and after at 1440 and 390 under `LEDGER\design\built\qf-5\`: the writer with text and values, the preview, and the saved template reopened.
- **C420, tightened:** restore only rewritten `.png` files under `.superpowers/sdd/**/design/built/`, one `git checkout -- <path>` each. Never restore a folder, `.superpowers` itself, or any `.md` or `.diff` file.
- **Never-rules, commits and report:** as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch".
  - The report is `LEDGER\task-qf5-report.md`, and the package diff is `LEDGER\task-qf5-package.diff`.
  - The report has a "Root causes" section before the fixes.
  - If the harness refuses a write to LEDGER, put the full text in your final message.
- **Staging is look-only.** Do not sign in to staging, and do not change it.
- Leave the QA production app on port 3300 (`Worktrees\release-1`) alone.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
