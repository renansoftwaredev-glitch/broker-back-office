# Task R4b-3 fix round 1 report (lane 1)

**Status: DONE_WITH_CONCERNS.**
- **Fixed:** items 1–6 of the review's "Fix round 1 list", plus Rulings EN325, EN326 and EN327.
- **Gate:** green on its first full run, under one lock "R4b-3 fix 1 full gate", 14:59:07 to 15:28:43.
- **Branch:** feat/automation-engine. Nothing is pushed. Staged by path; nothing under `.superpowers/` was staged. `progress.md` shows as modified by the controller and was left alone.

## Commits (on top of adbbf504)

| Hash | Part |
|---|---|
| 146db403 | data (EN325, EN326): `phone_numbers.transcribe_calls` and `number_calls_set` |
| 83e7188d | server: I-1 sweep, I-2 masking, EN325 in `requestTranscript`, M-1, M-2, M-3, M-4 |
| 40a67701 | screens: I-3 refresh, EN327 and M-9 wording, M-5, M-6, the settings switch and hints, go-live checks |

**Migration:** a new one, `20261018184723_call_transcripts_switch.sql`, made with `npx supabase migration new call_transcripts_switch </dev/null`. 20261018172436 was not edited.
- During this round the new migration was changed once, before its first commit. It moved from "nullable column + insert trigger" to "default true + hipaa insert trigger", because the generated insert type then needs no value. It has run nowhere shared.
- **Re-created:** only `public.number_calls_set`, from its newest body (`20261014131505_call_recording.sql`). It gains one trailing argument, `p_transcribe_calls boolean default null`; it is dropped first so no overload is left, and its grants are restated.
- **New:**
  - `private.pack_hipaa(bigint)`: definer, empty search_path, execute revoked from every role. It uses the same pack test as `ai_step_facts`.
  - `private.phone_numbers_transcribe_default()`: a definer trigger, execute revoked.

## What changed, by item

### 1. I-1: the sweep (`src/lib/calls/transcripts.ts` `sweepTranscripts`, called from `src/app/api/engine/route.ts` after `runEngine`)

- **When:** in what is left of the tick, until 50 s [A]. A failure is logged as a code and never fails the tick.
- **(a) Transcripts whose callback never came:**
  - rows that are `requested`, have a GT id, and were created 15 minutes to 24 hours ago [A]; at most 10 per tick [A];
  - each is read by its SID with the client's own credentials (`receiveTranscript`), then summarized;
  - a client in Deleted is skipped.
- **(b) Summaries an `after()` lost:** rows that are `done`, with no summary and no skip code, last updated 10 to 60 minutes ago [A]. At most 3 summaries per tick [A], each started only with 25 s left [A].
- **How it reads:** one cross-client read per kind (ruling 53). Everything after it is `scopedDb`.
- **Wording choice:** "did not arrive" moves to after the 24 h window (EN327); before that, "still being written" shows.

### 2. I-2: masking (`src/lib/calls/transcript-text.ts`)

- After `stripSensitive`, transcripts only lose:
  - every run of **8 or more digits** (single spaces, dashes or dots between them);
  - every run of **8 or more number words** (zero, oh, one … nine; with spaces, commas, dots or dashes between).
- The shared `stripSensitive` is unchanged.
- **Cost:** long order numbers are removed too.

### 3. I-3: live notes (`src/components/call-notes.tsx`, `words.ts`)

- While the notes are not settled (pending, or the summary still being written), `router.refresh()` runs every 20 s [A] through `refreshWhile`. It stops when they settle or on unmount.
- The e2e test no longer reloads: it waits up to 45 s for the summary to appear by itself.

### 4. EN325 and EN326: "Write out recorded calls and voicemails" per number

- **Default:** on (column default true); off for a hipaa client's new number (insert trigger). Existing hipaa numbers were turned off by the migration.
- **Where it is set:** `number_calls_set`, through `saveNumberCalls` (`transcribe_calls`; left out means unchanged).
- **The form:** a checkbox after "What callers hear first", with the hint: "Each recorded call and voicemail is written out on the contact's page, with a short AI summary where the plan includes AI. Twilio bills writing them out to your Twilio account, about $0.024 a minute."
- **The recording hint** adds: "Writing them out is set below."
- **The staff sentence** adds "Recorded calls and voicemails are written out." (or "Voicemails are written out." when there is no forwarding).
- **What decides:** `requestTranscript` reads the **call's own number** (`calls.phone_number_id` → `phone_numbers.transcribe_calls`), so calls out are covered. Off, or no number, means no row, no Service and no Transcript.

### 5. The minor items

- **M-1:** a transcript still queued or in progress leaves the row requested; the sweep reads it again. Only failed, canceled or error is stored as failed (`TRANSCRIPT_FAILED`).
- **M-2:** an existing Service is put back when its webhook URL, its method, AutoTranscribe (not false) or AutoRedaction (not true) differ. All four fields are sent.
- **M-3:** the parent leg is channel 1, or 0 when any sentence carries 0. It is never "the lowest that spoke".
- **M-4:** the voice route's `maxDuration` is 20 → 60.
- **M-5:** each card is named by its call's time: "Call notes, 12:56 PM" in the thread, and the timeline's date and time on the contact page.
- **M-6:** Copy is `try`/`await`; a missing clipboard says "Copy did not work. Select the text and copy it."
- **M-9 with EN327:**
  - before 30 minutes: "Writing out the call. This takes a minute or two.";
  - from 30 minutes to 24 hours: "The transcript is still being written.";
  - after 24 hours: "The transcript did not arrive. Play the recording to hear the call." (for a voicemail: "Play the voicemail to hear it.");
  - "The transcript could not be made." now adds the same next step;
  - a summary is "being written" for up to an hour (the sweep's window).

### 6. Go-live and lawyer packet

**`docs/go-live.md` §12 (c)** gets a "Twilio call transcripts" entry with checks (a) to (e). None blocks go-live, since the sweep fetches by id even when callbacks are refused. The checks:
- (a) does the signature pass, and is it a form or JSON;
- (b) the Service, its settings and its SID prefix;
- (c) Contact and Team on a call in, a ring-my-phone call out and a browser call out;
- (d) Twilio's redaction of names and dates, plus **Renan's decision** whether ordinary clients read the unredacted text (our masking stays);
- (e) the time from hang-up to the summary.

The same entry also notes:
- HIPAA: Voice Intelligence is HIPAA-eligible since 2025-09-30 under the client's BAA, and the switch starts off for hipaa clients. It is not PCI compliant.
- M-7: the Twilio-side Transcript stays in the client's account after our trim or purge.
- The voice route's 60 s limit.

**Lawyer packet** (to be added to the existing "For Renan" list when the packet is made; no counsel question was raised):
- transcription and an AI summary of recorded calls and voicemails in two-party-consent states;
- callers hear only "may be recorded";
- voicemails are sent to Twilio's transcription;
- an AI reads the masked transcript (never for funding, credit or healthcare clients);
- Voice Intelligence is HIPAA-eligible under a BAA but not PCI;
- Twilio keeps its Transcript after our retention ends.

## Tests

### Seen failing first (before the code)

| Test | How it failed first |
|---|---|
| unit `calls/transcript.test.ts` | 7 failed: M-3; I-2; EN327 timing; failure words; summary window; `settled` and `refreshWhile` were not functions. |
| pgTAP `call_transcripts.test.sql` and `calls.test.sql` | The column did not exist; the plan ran short. |
| integration `call-transcripts.test.ts` | 4 failed: EN325 switch off; M-1 (stored failed); I-1 (`sweepTranscripts` missing); the renamed failure code. Then 2 more during the work: M-2 (the mock did not apply the fields) and the sweep's summary (my test hit `set_updated_at`; fixed in the test with a DO block under `session_replication_role = replica`). |
| unit `connectors/twilio-card.test.ts` | 2 failed: the switch label and checked state, the hint, the staff sentence. |

**Written with the code, not seen failing:**
- the `call-notes` unit edits (aria-label with the time);
- the `calls.spec` additions (default checked, accessible hint, off saved, back on);
- the `calls-transcripts.spec` change (no reload).

**Not tested:** M-6's failing-clipboard path. A static render cannot click.

### New tests by kind

- **pgTAP** `call_transcripts.test.sql`, 36 → 46:
  - on by default; off for a hipaa client's new number;
  - the owner turns it on; `number_calls_set` turns it off; left out, it stays;
  - not null; `number_calls_set` grants; no overload;
  - `pack_hipaa` revoked; the trigger is a definer.
- **pgTAP** `calls.test.sql`: the regprocedure strings take the new signature.
- **Integration:** +3 tests (8 in the file):
  - EN325 off means no Service, no Transcript and no row, and back on it is requested;
  - M-1 plus M-2;
  - I-1: too new, nothing; after 15 min, done plus summary; a lost summary after 10 min, written; then nothing twice, a still-in-progress row stays requested, and a row older than 24 h is left alone.
- **Unit:** +5 transcript cases, +1 refresh test, +1 settled test; the card's switch and sentence.
- **e2e:**
  - `calls.spec`: the switch's default, its accessible hint, saving it off and on, and the staff sentence;
  - `calls-transcripts.spec`: the summary appears without a reload.

### Gate (each step once, in order, under the lock)

| Step | Result |
|---|---|
| `supabase db reset` + `seed:packs` (13) + `demo:seed` | OK |
| `npm run test:db` | **6786 / 138 files PASS** |
| unit | **5661 / 252 files passed** |
| `npm run test:int` | **775 / 77 files passed** |
| typecheck | 0 errors |
| lint | 0 errors, 2 warnings (older ledger mock files) |
| build | compiled |
| `gen:types` | no diff |
| e2e: calls, calls-out, calls-browser, calls-transcripts, conversations, design, plus the temporary shots spec | **71/71 passed** in 6.2 min, CPU average 70.0% over 109 samples, no flakes |
| `demo:reset` | done |

## Screenshots (`LEDGER\design\built\r4b-3\`, retaken in the gate run)

- `r4b-3-pending`, `-thread`, `-timeline` and `-funding`, at 1440 and 390;
- **new:** `r4b-3-switch-1440/390` (the number's switch and its cost hint).

The temporary shots spec is kept at `design\mock-src\shots-r4b3.spec.ts.txt`, now with the switch shot; it was never staged.

## Deviations

1. **A new migration, not an in-place edit** of 20261018172436. The fix round could then be applied to the local stack mid-round.
2. **EN325's default:** "on where recording is on" became "on" (except hipaa). Voicemails are always recorded and are written out under the same switch, so making the default depend on call recording would have left voicemails out.
3. **EN326 only acts on insert,** plus the one-time backfill. A client whose pack becomes hipaa later keeps its numbers' current setting.
4. **Labels:** the M-5 label uses the call's time as the thread shows it ("12:56 PM"), and the timeline's full date and time.

## Concerns

1. **Refresh cost:** while a page is left open on a call whose transcript is still coming, it refreshes the server render every 20 s, for up to 24 h. This happens only on pages showing an unsettled call.
2. **Lost order numbers:** I-2 also removes long order or reference numbers that callers say.
3. **Unrecoverable gap:** the sweep cannot recover a row whose Twilio request was cut before its GT id was saved (M-4 makes this rarer). Such a row shows "did not arrive" after 24 h.
4. **Go-live checks** (a) to (e) remain for the first real call.

Ruling proposals (unnumbered): none new beyond EN325–EN327 as built. Deviation 2 may want the controller to confirm the default.
