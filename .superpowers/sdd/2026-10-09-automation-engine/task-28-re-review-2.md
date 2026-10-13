### Finding Verdicts

- **Re-review-1 Important (OPTOUT read as a phrase) — ADDRESSED.**
  - In `src/lib/connectors/sms-inbound.ts`, the `\boptout\b` → "opt out" rewrite is gone, and `KEYWORDS = new Set(OPT_OUT_KEYWORDS)` again holds all eight words.
  - So "OPTOUT" alone is `opt_out_keyword` and gets no Trifecta confirmation (EN118).
  - "Opt-out" and "opt out" become the two words "opt out" and stay `opt_out_phrase`. Twilio's one-word matcher does not catch them, so Trifecta confirms them.
  - Unit rows: the keyword map covers all eight again, `["OPTOUT","opt_out_keyword"]` and `["Opt-out","opt_out_phrase"]` (`tests/unit/connectors/opt-out.test.ts`). The report gives RED 6, then GREEN 68/68.
- **Re-review-1 Minor (spelt-out keywords read as replies) — ADDRESSED as classification, but with the wrong confirmation class (see the Important item below).**
  - In `classifyInbound`, the new collapse check (`COLLAPSE_MAX_LETTERS = 12`, `text.replaceAll(" ", "")`) now honours "S.T.O.P", "s t o p", "un-subscribe" and "Q-U-I-T!" as opt-outs. Before, they were replies, with no suppression at all.

### New Breakage in the Fix Diff

- **Important — a keyword read only by collapsing its letters gets no confirmation from anyone.**
  - Where: `src/lib/connectors/sms-inbound.ts`, the collapse block in `classifyInbound`: `if (KEYWORDS.has(collapsed)) return "opt_out_keyword";`.
  - Why it is wrong:
    - The collapse check only runs when the normalised text is *not* already exactly one keyword (that check comes first). So every hit here is a text that was not the one word.
    - task-28-verify.md row 11: Twilio's matcher is whole-message and one word only ("Only single-word messages will trigger the block"; "Only when the full message body matches the keyword").
    - Row 13: Twilio says nothing about inner punctuation.
  - What follows:
    - "s t o p" (four words) is certainly not caught by Twilio.
    - "S.T.O.P", "un-subscribe" and "Q-U-I-T!" are, as far as the documents go, not caught either.
    - **"stop all"** is not caught (two words). Before this round it was an `opt_out_phrase` through the filler rule. It now collapses to `stopall` and became `opt_out_keyword`, so this is also a regression.
    - For all of these, Twilio sends no reply and does not block. Classed as a keyword, Trifecta sends nothing either. The person's opt-out is recorded but never confirmed, which breaks the rule of exactly one confirmation in total (CTIA 5.1.3, verify row 42).
  - A Trifecta confirmation cannot become a second text here: Twilio does not block these texts, so it has not replied. The confirmation will also be delivered (no 21610).
  - Fix: in the collapse block, return `"opt_out_phrase"` for every collapsed hit, just as the block already does for `optout`, and drop the separate `optout` case.
  - Tests to update or add: "S.T.O.P", "s t o p", "un-subscribe" and "Q-U-I-T!" → `opt_out_phrase`, and a new row "stop all" → `opt_out_phrase`.
- **Ordinary short replies stay replies (named risk checked).**
  - The collapse check only matches when the joined letters *equal* one of the eight words exactly, in a text of at most 12 letters (digits do not count as letters).
  - I traced short everyday texts: "see you", "the end", "and", "weekend", "end of day", "stop 2", "cancel at 3", "on it", "sure", "ok", "Q?", "no". None joins into a keyword, and the later filler and phrase rules are unchanged.
  - Text that splits a keyword into pieces is not ordinary language (for example "can cel" or "re voke"). I found no realistic false opt-out.
- No other breakage. The change is limited to `classifyInbound` and its unit file. No SQL or route changed, and the guard against upper-case literals is unaffected (describe 26/26 reported).

### Out-of-Scope Observations

- **Punctuated exact keywords ("Stop.", "STOP!!!")** stay `opt_out_keyword` with no Trifecta confirmation. Verify note 2 ruled this: Twilio's punctuation handling is undocumented, and confirming could send a second text if Twilio did match.
  - If the controller now holds a strict "exactly one confirmation", this is the one remaining case where none may be sent.
  - It is a ruling question, not a defect of this round. Send it to the lawyer packet or to a live Twilio check at go-live (send "Stop." to a test number and see whether Twilio replies).
- **The phrase list misses some common wordings.** "Stop all texts", "stop the texts" and "stop sending me texts" are read as replies: "texts" is neither a keyword nor a filler word, and no listed phrase matches.
  - This is the [A] list from the brief (EN118's cost line), not this round.
  - Suggest adding `stop sending`, `stop the texts` and `stop all texts`, or "stop" followed by any word in {texts, messages, sending}, to OPT_OUT_PHRASES. Record it with M5 for the lawyer packet.
- **"s t o p please"** (spelt out, plus a filler word) is a reply, because the collapsed text includes "please". This is rare. It would be covered if the filler words were removed before collapsing.

### Verdict

**Fix round:** Findings remain open:
- New Important: in `classifyInbound`'s collapse block, a keyword recognised only by collapsing its letters ("s t o p", "S.T.O.P", "un-subscribe", "Q-U-I-T!", and now "stop all", a regression from `opt_out_phrase`) is classed `opt_out_keyword`. Twilio's one-word matcher does not catch these texts, so the person gets no confirmation at all.
- Fix: return `opt_out_phrase` for every collapsed hit, and add the "stop all" row.
- Both items from re-review-1 are otherwise addressed.
