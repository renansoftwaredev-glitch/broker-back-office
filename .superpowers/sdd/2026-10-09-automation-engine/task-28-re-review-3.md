### Finding Verdicts

- **Re-review-2 Important (a keyword found only by collapsing its letters got no confirmation) — ADDRESSED.**
  - In `src/lib/connectors/sms-inbound.ts`, `classifyInbound` now removes the filler words first (`core`), joins the rest with no spaces (`collapsed = core.join("")`), and checks two things: at most 12 letters, and `KEYWORDS.has(collapsed)`. A match returns `"opt_out_phrase"`. The old block that returned `opt_out_keyword`, and its separate `optout` case, are gone.
  - Only an exact whole-text match (`KEYWORDS.has(text)`, checked first) is still `opt_out_keyword`.
  - Results:

    | Text | Class |
    |---|---|
    | "S.T.O.P" | `opt_out_phrase` |
    | "s t o p" | `opt_out_phrase` |
    | "un-subscribe" | `opt_out_phrase` |
    | "Q-U-I-T!" | `opt_out_phrase` |
    | "o-p-t o-u-t" | `opt_out_phrase` |
    | "stop all" (the regression) | `opt_out_phrase` ("all" is a filler word, so it collapses to `stop`) |
    | "s t o p please" | `opt_out_phrase` |
    | exact "STOP", "OPTOUT" | `opt_out_keyword` |

  - Tests: unit rows in `tests/unit/connectors/opt-out.test.ts` cover each case above. The integration test "a keyword spelt out letter by letter gets exactly one Trifecta confirmation" (`connectors-twilio-inbound.test.ts:392-399`) sends "S.T.O.P" twice and asserts one `opt_out_phrase` suppression and exactly one confirmation. The report gives RED (10 unit, 1 integration), then GREEN (83/83, 16/16).

### New Breakage in the Fix Diff

None found. Checks made:

- **Exactly one confirmation, end to end.**
  - Each opt-out class is now confirmed by exactly one party:

    | What arrives | Class | Who confirms |
    |---|---|---|
    | The whole text equals one of Twilio's eight words (Twilio's whole-message one-word matcher catches it, verify rows 11-12) | `opt_out_keyword` | Twilio's own reply |
    | `OptOutType` present | `opt_out_keyword` | Twilio's own reply |
    | A keyword with filler, a collapsed keyword, "no more", or a phrase (Twilio's matcher cannot catch any of these, rows 11 and 14) | `opt_out_phrase` | Trifecta's one confirmation |

  - Trifecta confirms only when this call made the suppression active (`suppressed`). So a repeat, a retried MessageSid (duplicate), or a later STOP sends no second Trifecta text. The integration tests check this for a phrase, a keyword and a spelt-out keyword.
  - Twilio has not blocked a number that only sent a phrase, so the confirmation is delivered (no 21610).
- **No opt-out reads worse than in round 2.**
  - The round adds phrases and widens the collapse (filler words are now removed before collapsing). Nothing that was an opt-out became a reply.
  - The only theoretical loss is a keyword broken so that one piece is itself a filler word, e.g. "QU IT", which now collapses to `qu`. That is not a realistic spelling.
- **Ordinary replies stay replies.**
  - The collapse check only matches when the non-filler words, joined, *equal* one of the eight words. I traced these and all stay replies: "see you", "the end", "cancel at 3", "stop by at 3", "Stop by, at 3", "end of day works", "on it", "and you", "weekend", "Thanks!", "please", "thank you", "all".
  - An all-filler text collapses to "", which is not a keyword, so it is a reply.
  - Over-reading stays limited to what M5 already accepted ("cancel it", "cancel please").
- **The new "stop <word>" phrases** ("stop texts", "stop messages", "stop sending", "stop the texts", "stop all texts", "stop sending me texts") only add opt-outs, so they cannot under-read anything.
  - "stop texting at 5? I'm driving" contains "stop texting" (in the list since the brief), so it is an opt-out.
  - "Can you stop sending the invoice to my old email?" is now an opt-out.
  - Both err toward suppression, which the controller accepts. The cost is the client's: the person stops getting texts until they send START.
- **12-letter limit:** the longest keyword spelt out (u-n-s-u-b-s-c-r-i-b-e, 11 letters) fits. The limit is now counted after the filler words are removed, so a polite spelt-out keyword still counts.

### Out-of-Scope Observations

- **Unchanged from re-review-2:** a punctuated exact keyword ("Stop.", "STOP!!!") stays `opt_out_keyword` with no Trifecta confirmation, as verify note 2 rules. If Twilio does not match punctuated text, nobody confirms it.
  - This is the one remaining gap in the exactly-one rule.
  - Settle it with a live check on a test number at go-live, or in the lawyer packet.
- **Zero confirmations are still possible:**
  - when the Trifecta confirmation itself fails, e.g. before A2P approval (30034) — the Task 29 carry;
  - for a Deleted client (by design, carry 2);
  - for a sender with no number (`no_number`).
  - In every one of these the opt-out is still recorded, except for `no_number`, where nothing can be.
- **For the lawyer packet:** the report's "Final lists" section gives the exact keyword, phrase and filler lists and the 12-letter collapse rule. Send it with M5.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage.
