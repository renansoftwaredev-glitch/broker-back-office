# Merge F1-2f (EN727, EN728): gate report

**Status: GREEN.** The rebase onto origin feat had no conflicts. EN724's named one-time exception, widened by EN728 to four files, is in its
own commit. Every gate step passed:
- db reset (427 migrations), seed:packs and gen:types;
- test:db and unit, with no failure;
- integration, with one load flake that passed alone;
- typecheck, lint and build;
- demo:seed;
- the whole e2e: 568 passed; 5 failed and 20 did not run (later tests in the same serial files), and all 52 of those files' tests passed
  in the batch rerun;
- npm audit and demo:reset.

`tests/e2e/funding-apply.spec.ts` passed 4/4 in the whole run, its step 5 hash check included. Nothing was pushed to feat, main or staging.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Before: `9ddc4e72`. That is old base `06fb78c3` plus 22 commits:
  - F1-2f's 14 code commits, `c08a002f` to `787c84ee`, C459's `cb7ccb10` among them;
  - the controller's 8 ledger commits.
- Rebased with a plain `git rebase` onto FETCH_HEAD = `0fe6d59b` (Merge F1-9).
  - All 22 commits replayed with **no conflicts**. The subjects match one for one.
  - No tracked change was in the way, and no untracked file blocked the rebase, so **nothing was moved**.
  - F1-9 and F1-2f touch no file in common:
    - F1-9's 22 files are the Funding HQ screens and words, the staff apply form, three e2e files (`deadlines`, `funding-hq`, `plans`),
      and four unit files;
    - among those unit files are `statement-scan.test.ts` (C451) and `statement-eval.test.ts`;
    - C459's `tests/integration/funding-statements.test.ts` is not one of them, so both watched spots replayed cleanly.
  - After the rebase, the only difference from the old head is exactly F1-9's 22 files.
- EN724 and EN728 commit on top: `51d9ebfb` (below).
- Final head **`51d9ebfb08e3a1f2c3b4f0f673475da6f413d326`** (`51d9ebfb`), pushed as the new branch `origin/feat/lane1-f1-2f-b` (no force).
  `origin/feat/lane1-f1-2f` is unchanged at `787c84ee`. HEAD did not move during the gate.
- Backups:
  - `origin/feat/lane1-f1-2f` at `787c84ee`, the fix round 1 code head;
  - the new `origin/feat/lane1-f1-2f-b`;
  - the old head `9ddc4e72`, in the reflog.
- After a final fetch at the end, origin feat is still `0fe6d59b`, and it is an ancestor of HEAD (checked with `git merge-base --is-ancestor`).
- `package.json` and `package-lock.json` did not change, neither in `06fb78c3..0fe6d59b` nor in F1-2f, so no `npm ci` was run.

| Old | New | Subject |
|---|---|---|
| c08a002f | cce27f4b | test(funding): F1-2f C441 and C445 failing first: the text signed kept at sign, the portal's offer figures |
| 9e6ac9f8 | 9ca0e9d4 | docs(ledger): F1-9 fix round 1 done, re-review dispatched |
| cc7b3307 | f32b5784 | docs(ledger): F1-10 brief (C440 and C448 release conditions, C441, C445, C452) |
| 3ea21318 | a75a7cb4 | docs(ledger): F1-9 re-review ready to merge, carry C458, Merge F1-9 dispatched (EN721) |
| a9eaf4e5 | 30b58ae9 | feat(funding): F1-2f C441 and C445: the text signed kept at sign and given back; the portal's offer figures |
| f8a77a1c | 1c2ef11d | test(funding): F1-2f C448 failing first: portal signing's own e-records disclosure |
| 0744909d | 48f15b81 | feat(funding): F1-2f C448: portal signing's own e-records disclosure, version 3 |
| ad4fd0ee | 7794ce15 | test(funding): F1-2f C449 failing first: no /d/ or /apply client module reaches the module registry or the tool words |
| 864876cd | e8756c7e | refactor(funding): F1-2f C449: fold in an import-free module, so /d/ and /apply scripts carry no module registry |
| 6d4fc3c7 | ea515611 | test(funding): F1-2f C450 failing first: the application page's facts carry the business's phone |
| 8a10c1b2 | a782a3f7 | feat(funding): F1-2f C450: intakePage returns the business's phone |
| 0f3dc96a | eada9071 | test(funding): F1-2f C452 failing first: the preferences save takes null as leave it as it is |
| 1d24fbed | 08104dcb | feat(funding): F1-2f C452: the preferences save takes null as leave it as it is |
| cb7ccb10 | b9103d1d | test(funding): C459: the statement worker's temp check looks at its own temp folder only |
| 43a121dd | 90b208dd | docs(ledger): Merge F1-9 done (feat 0fe6d59b), C459, F1-6b dispatched (EN723) |
| 095f6f04 | b0199841 | docs(ledger): F1-2f done by its implementer, EN724, carries C460-C462, review dispatched |
| 562c0cd4 | 2d1b4f15 | docs(ledger): F1-2f review, fix round 1 ruling (EN725) |
| 877e16c7 | cb1d64d8 | test(funding): F1-2f fix round 1 (EN725) failing first: multi-line answers sign, agreed boxes kept, the disclosure's contacts, the kept text's clock |
| e3f50c57 | b5997f78 | fix(funding): F1-2f fix round 1 (EN725): multi-line answers sign, agreed boxes kept, the disclosure's contacts, the kept text's clock |
| 787c84ee | c1383864 | test(funding): F1-2f fix round 1: the footer test's read pin names the broker profile's email |
| 680d814e | 679be2d3 | docs(ledger): F1-2f fix round 1 done, EN726, re-review dispatched |
| 9ddc4e72 | 8b26558c | docs(ledger): F1-2f re-review ready to merge, Merge F1-2f dispatched (EN727) |
| (new) | 51d9ebfb | fix(funding): EN724 and EN728 step 5 shows the portal's own disclosure, version 3 |

## The EN724 and EN728 commit

`51d9ebfb`, made with `git commit -F`, with the four files staged by name. It ends with the Co-Authored-By line. 4 files, +16 -15.

### How it came to four files

At first I made only EN724's two-file change in the working tree and ran five unit files: 87 of 88 tests passed.
- `email-paths.test.ts` passed without the dropped line, so that line was truly stale.
- `tests/unit/funding/portal-page.test.ts` failed: its scoped-db mock could not serve `portalDisclosure`'s reads, and line 152 still
  expected version 2.
- By reading the code, `funding-apply.spec.ts` would also fail:
  - line 312 expected version 2's "this document on paper";
  - line 345 expected "reply to office@…", which version 3 does not say.

I put the trial change back, saved it as `en724.patch` and handed back. EN728 widened the exception to those two test files.

### What each file does

- **The page.** `src/app/(public)/d/[token]/page.tsx` passes `(await portalDisclosure(db, link.business)).lines` to step 5. Its own
  `businessEmail` read and the `disclosureText` and `businessEmail` imports go.
- **The guard.** `email-paths.test.ts` drops the stale CHECKS_ONLY line for that page. The guard passes without it, because the page no
  longer names `businessEmail`.
- **The page's unit test.** `portal-page.test.ts` mocks `portalDisclosure` (not the scoped db), as EN728 asked. The mock passes the
  page's business name through. Line 152 now expects `portalDisclosureText({ name: "Example Plumbing", email, phone })`.
- **The e2e.** In `funding-apply.spec.ts`:
  - line 312 reads "this application";
  - line 345 reads `` `email office@${DOMAIN}` ``;
  - the hash check at 346-348 is unchanged.
- **Checks before the commit.** The five unit files passed 88/88: email-paths, portal-page, application-steps, link and
  admin-client-guard. eslint on the four files passed.

```diff
--- a/src/app/(public)/d/[token]/page.tsx
+++ b/src/app/(public)/d/[token]/page.tsx
@@ -14,8 +14,7 @@
-import { disclosureText } from "@/lib/signing/disclosure";
-import { businessEmail } from "@/lib/signing/mail";
+import { portalDisclosure } from "@/lib/signing/steps";
@@ -66,7 +65,7 @@
-    const [summary, { replyTo }] = await Promise.all([noteSummary(link.clientId), businessEmail(db)]); // EN708: the reply-to consentStep reads
+    const summary = await noteSummary(link.clientId);
@@ -79,7 +78,7 @@
-        disclosure={disclosureText({ name: link.business, replyTo })} // C425: the lines consentStep hashes for this signer
+        disclosure={(await portalDisclosure(db, link.business)).lines} // C448 (EN724): the lines the portal's sign route records (version 3)
--- a/tests/e2e/funding-apply.spec.ts
+++ b/tests/e2e/funding-apply.spec.ts
@@ -309,7 +309,7 @@
-    await expect(page.locator("#sign-disclosure")).toContainText("You can have this document on paper instead of signing it electronically.");
+    await expect(page.locator("#sign-disclosure")).toContainText("You can have this application on paper instead of signing it electronically.");
@@ -341,8 +341,8 @@
-    // C425: the lines the page showed are the ones signing recorded the consent to (their SHA-256), the reply-to address included
-    expect(shown.join(" ")).toContain(`reply to office@${DOMAIN}`);
+    // C425, C448 (EN724): the lines the page showed are the ones signing recorded the consent to (their SHA-256), the email to ask included
+    expect(shown.join(" ")).toContain(`email office@${DOMAIN}`);
--- a/tests/unit/funding/email-paths.test.ts
+++ b/tests/unit/funding/email-paths.test.ts
@@ -38,7 +38,6 @@
-  "src/app/(public)/d/[token]/page.tsx": "reads the reply-to address for step 5's e-records disclosure (Task F1-4, EN708)",
--- a/tests/unit/funding/portal-page.test.ts
+++ b/tests/unit/funding/portal-page.test.ts
@@ -5,7 +5,7 @@
-// exactly disclosureText(...) for its e-records box (C425); the held boxes reach the footer's preferences everywhere (C419).
+// exactly portalDisclosure's lines for its e-records box (C448, EN724); the held boxes reach the footer's preferences everywhere (C419).
@@ -36,9 +36,12 @@
-// fix round 1 (EN708): the reply-to address in the e-records disclosure (C425) is signing's own businessEmail's, the one consentStep hashes;
-// the database stands in with a different address, which the page must not read on its own
-vi.mock("@/lib/signing/mail", () => ({ businessEmail: async () => ({ sender: null, replyTo: "office@example.com" }) }));
+// C448 (EN724, EN728): the e-records disclosure is portal signing's own (version 3), the lines the portal's sign route records; its reads
+// (the reply-to, the broker profile, the phone) are portalDisclosure's, stood in for here, so the page must not read them on its own
+vi.mock("@/lib/signing/steps", async () => {
+  const { portalDisclosureText } = await import("@/lib/signing/disclosure");
+  return { portalDisclosure: async (_db: unknown, name: string) => ({ version: 3, lines: portalDisclosureText({ name, email: "office@example.com", phone: "(407) 555-0100" }) }) };
+});
@@ -72,7 +75,7 @@
-import { disclosureText } from "@/lib/signing/disclosure";
+import { portalDisclosureText } from "@/lib/signing/disclosure";
@@ -148,8 +151,8 @@
-  // C425: exactly the lines signing's consent hashes, for the business the signer's link names and its reply-to address
-  expect(steps?.disclosure).toEqual(disclosureText({ name: "Example Plumbing", replyTo: "office@example.com" }));
+  // C448 (EN724): exactly portalDisclosure's lines (the ones the portal's sign route records), for the business the signer's link names
+  expect(steps?.disclosure).toEqual(portalDisclosureText({ name: "Example Plumbing", email: "office@example.com", phone: "(407) 555-0100" }));
```

The full diff is in `en724-commit.diff` in the scratchpad folder below.

**The proof (EN724).** In the whole e2e, `funding-apply.spec.ts` passed 4/4. Its "steps 2 to 5 … sign and send" test (line 176, 19.3 s)
checks, at 341-348, that the consent's recorded SHA-256 is the SHA-256 of the lines step 5 showed. It passed. So step 5 and the record agree
on this head.

## The whole gate

The script is `scratchpad\merge-f1-2f\gate.sh`. It is Merge F1-3b's `gate.sh` with only the folder, the holder line
(`lane1 Merge F1-2f <UTC>`) and the header comment changed.

Logs, `summary.txt`, `cpu.log`, `restored.txt`, `mapping.txt`, `lock-wait.log`, `flakes.txt`, `e2e-results.txt`, the e2e JSON files with
their per-file summaries, `en724.patch` and `en724-commit.diff` are in
`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-2f\`.

| Step | Result |
|---|---|
| Lock | Lane 2 held it (`lane2 F1-6b 2026-11-09T13:37:21Z`) when the gate started at 13:47:33Z. The script waited, checking once a minute, and took it atomically (noclobber) at 14:11:39Z after lane 2 released it (`lane1 Merge F1-2f 2026-11-09T14:11:39Z`). It held it without a gap until 16:39:37Z, after demo:reset, then removed it after checking the holder line was its own. Lane 2 took it again at 16:39:39Z (`lane2 F1-6b fix 1`). |
| db reset | pass, **427 migrations** (424 + F1-2f's three), last `20261109132545_funding_f1_signed_text_fix.sql` |
| seed:packs | pass: 14 new packs seeded, 0 already up to date |
| gen:types | line endings only; the file was restored and not committed |
| test:db | PASS: **217 files, 12,504 tests** (252 s) |
| unit | **435/435 files, 10,045/10,045 tests** (60 s). No failure: C451's timing tests (`statement-scan`, `statement-eval`) passed in the whole run. |
| integration (`--max-old-space-size=4096`) | **126 of 127 files, 1,293 of 1,294 tests** (2,710 s). The one failure, `payments-schedules.test.ts`, passed alone 17/17 (a load flake, below). C459's `funding-statements.test.ts` passed in the whole run. |
| typecheck | exit 0 |
| lint | exit 0: 0 errors and 2 warnings, the same two ledger mock files as before |
| build | exit 0, 38 static pages |
| demo:seed | exit 0 (it seeded; no refusal) |
| port 3100 | free before the e2e; nothing listening at the end |
| **whole e2e** (`--workers=1`), try 1 (15:06Z-15:08Z) | **setup error, no test ran.** The dev server could not load `next/font/google` for the Petrona font: "Module not found: Can't resolve '@vercel/turbopack-next/internal/font/google/font' … next/font/google queries have exactly one entry". Earlier reports (F1-7b, F1-9, Merge AU-1) record the same font-fetch error. Google Fonts answered normally right after (HTTP 200 in 0.13 s). The script reran the same whole e2e at once. |
| **whole e2e**, try 2 (15:08:03Z-16:31:40Z) | **568 passed, 5 failed, 20 did not run, of 593** (1.4 h). The 20 that did not run are later tests in the same serial files as the five failures. |
| batch rerun of the 5 files (16:31:47Z-16:39:17Z) | **52 passed, 0 failed** (7.5 min): `funding-portal` 7/7, `google-busy` 4/4, `plans` 27/27, `prospecting-results` 4/4, `prospecting-review` 10/10. No alone runs were needed. |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build and before the e2e. It was not cleared between the setup error and the retry (the
script keeps the dev cache between e2e runs). The gate ran in one part, in the brief's order.

The funding spec files in the whole run:

| File | Tests |
|---|---|
| `funding-apply.spec.ts` | 4/4 |
| `funding-portal.spec.ts` | 6 of 7, then 7/7 in the batch |
| `document-link.spec.ts` | 9/9 |
| `funding-deal.spec.ts` | 9/9 |
| `funding-hq.spec.ts` | 7/7 |
| `funding-money.spec.ts` | 8/8 |
| `funding-consent.spec.ts` | 4/4 |
| `submissions.spec.ts` | 12/12 |

The web server's log has the usual `Error: aborted` lines from cancelled page loads, 249 of them. The last green runs had them too.

## Flakes

### Integration (EN699)

- **What failed.** In the whole run, `tests/integration/payments-schedules.test.ts` "the engine waits for its own lease left by a stopped
  try, never gives up during it, then finishes with no second email" timed out at its 30 s limit (30,598 ms), at about 15:02Z.
- **How it settled.** The file passed alone at once, in its own vitest run: 17/17 at 15:03:35Z. So it is a load flake.
- **Why not this merge.** Neither F1-2f nor F1-9 touches payments or the engine.

### Whole e2e (EN688, EN699)

Five tests failed in try 2. All five files passed together in the batch rerun, so each is a load flake settled in the batch, and no alone
run was needed.

| Test | Failure in the whole run | Batch |
|---|---|---|
| `funding-portal.spec.ts:328` choosing an offer on the page redraws the sentence and the route | 30 s test timeout; `page.goto` of `/d/<token>` got `net::ERR_ABORTED` | 7/7 |
| `google-busy.spec.ts:188` an owner switches busy times from Google off in Preferences | 30 s test timeout | 4/4 |
| `plans.spec.ts:508` a new client from a sent proposal lands on the sent version's Option A | the URL stayed `/clients/new?plan=complete` past 5 s (the same "Create client" slowness F1-9 reported) | 27/27 |
| `prospecting-results.spec.ts:197` Sending today: a failed gate 2 waits for an owner's choice | 30 s test timeout | 4/4 |
| `prospecting-review.spec.ts:172` the structured editor: a fact row's new words keep its bound fact | "Rules check: passed" not visible in 5 s, then the 30 s test timeout | 10/10 |

`funding-portal.spec.ts:328` opens the `/d/` page that the EN724 commit changed. That test opens a file view, though, not the
unfinished-application steps where `portalDisclosure` is read. Its failure was the page load being cancelled, and it passed in the batch.
No failure was in a file F1-2f or F1-9 changed except `plans.spec.ts`, which F1-9 changed and which passed 27/27 in the batch.

### Unit and test:db

None.

## CPU while the gate ran

These are 30 s samples from `cpu.log`, 274 in all.
- Roblox Studio was open the whole time (one process, PID 32944).
- Roblox Player was open until about 16:10Z (PID 7800), then not seen again.
- VALORANT was never seen.
- On the samples at 90% or more, the top process was most often `python` (202 samples), then `vmmemwsl` (91), `node` (81),
  `chrome-headless-shell` (45), `msmpeng` (30) and `robloxstudiobeta` (25).
- No python process of mine was running during the gate: my only python calls were short file edits before 13:47Z.
- I did not start or stop any of these processes.

| Window | Samples | Median | Range | At 100% |
|---|---|---|---|---|
| db reset to unit, 14:11Z to 14:17Z | 12 | 67% | 51 to 100% | 2 |
| integration and its rerun, 14:17Z to 15:03Z | 86 | 71% | 36 to 100% | 17 |
| typecheck to demo:seed, 15:03Z to 15:06Z | 4 | 76.5% | 60 to 88% | 0 |
| the whole e2e (both tries), 15:06Z to 16:31Z | 157 | 88% | 40 to 100% | 46 |
| batch rerun to demo:reset, 16:31Z to 16:39Z | 15 | 88% | 48 to 100% | 2 |

The machine was much busier than during Merge F1-3b (e2e median 88% against 54%), which fits the five e2e timeouts and the one integration
timeout.

## Restored files (C420)

After the e2e runs, tracked files were restored with `git checkout --` and never committed:
- 38 after the whole e2e (try 2);
- 12 after the batch rerun;
- 0 after the try with the setup error.

All of them are ledger screenshots under `.superpowers/sdd/2026-10-09-automation-engine/design/built/`.

After the whole e2e:
- `f1-4/`: `step-5-1440`, `step-5-390` and `staff-apply-390`;
- `f1-5a/`: `close-dialog-390`, `closed-390`, `offers-1440`, `offers-390` and `preferences-390`;
- `f1-5b/`: `file-funded`, `file-lenders`, `file-lost` and `file-offers`, each at 1440 and 390, plus `file-offers-200-percent`;
- `f1-6a/`: `documents`, `funded`, `lost`, `offers` and `passed`, each at 1440 and 390;
- `f1-7/`: `card-1440` and `card-390`;
- `f1-9/`: `hq-money-1440`, `hq-money-390`, `hq-money-200-percent`, `hq-money-processor-1440`, `hq-money-processor-390`, `hq-staff-1440`,
  `hq-staff-390`, `hq-staff-processor-1440` and `hq-staff-processor-390`.

After the batch, `funding-portal` wrote them again:
- `f1-5a/`: `close-dialog-390`, `closed-390` and `preferences-390`;
- `f1-5b/`: the same nine.

No ledger file other than a screenshot changed, so none was left alone. After demo:reset the worktree had no tracked changes.

## Not run, and for the controller

1. The paid statement eval was not run, and no test called the real model.
2. No e2e alone runs were needed: every failed file passed in the batch. Nothing else from the gate was skipped.
3. feat has not been fast-forwarded. The controller fast-forwards `feat/automation-engine` from `0fe6d59b` to `51d9ebfb`.
4. This report is not committed (`.superpowers/` is never staged here).
5. The backup `origin/feat/lane1-f1-2f` is at `787c84ee`, not at the old local head `9ddc4e72`. The ledger commits after it, and the EN724
   commit, exist only in the new `origin/feat/lane1-f1-2f-b` and locally (the old ones in the reflog).
6. In the page, `noteSummary` and `portalDisclosure` are now read one after the other. Before, `noteSummary` and `businessEmail` were read
   in parallel. This is a small latency cost on step 5 only; the one-line form follows EN724's wording.
7. The e2e setup error (the `next/font/google` fetch) is the third report with it. It cost about 2 minutes here; the script's same-run
   retry handled it.

No processes were stopped. Nothing outside the gate's own steps was started or killed.
