// Task R6a-4 (spec pipeline step 8, feasibility §6 item 3): a "we will not share" notice on the site. One about email addresses or personal
// information refuses the site's addresses; one only about mobile numbers or text-message consent ("sms_only") does not (lawyer packet item 9).
// The CCPA "Do Not Sell My Personal Information" link alone is not a notice. Pure.
// ponytail: a lexical rule, sentence by sentence: the negation within two words of the verb ("will never sell", "will not be shared"), or a
// "No ... will be shared" sentence. It leans to finding a notice (a lead lost, never a notice missed); a person sees where it was found.
import { normalise } from "@/lib/proposals/modules";

export type Notice = "email" | "sms_only" | null;

const CCPA = /\bdo not sell(?: or share)? my (?:personal )?(?:information|info|data)\b/g;
const VERB = "(?:sell|sells|selling|sold|share|shares|shared|sharing|rent|rents|rented|renting|trade|trades|traded|trading|lease|leased|leasing|give|gives|"
  + "given|giving|transfer\\w*|disclos\\w*|distribut\\w*)\\b";
const NEGATED = new RegExp(`\\b(?:not|never|don't|won't|doesn't|isn't|aren't)\\s+(?:\\S+\\s+){0,2}?${VERB}`);
const NO_SUBJECT = new RegExp(`\\bno\\b[^.]{0,80}?\\b(?:will|shall|is|are)\\s+(?:ever\\s+)?(?:be\\s+)?${VERB}`);
const EMAIL = /\be-?mail/;
const SMS = /\b(?:sms|text messag\w*|mobile|opt-in|phone numbers?|cell)\b/;
const PERSONAL = /\b(?:personal\w*|information|data|details|contact)\b/;

export function noTransferNotice(text: string): Notice {
  let found: Notice = null;
  const folded = normalise(text).replace(/[’‘]/g, "'").replace(CCPA, " ");
  for (const sentence of folded.split(/[.!?;]+(?:\s+|$)/)) {
    if (!NEGATED.test(sentence) && !NO_SUBJECT.test(sentence)) continue;
    if (EMAIL.test(sentence)) return "email";
    if (SMS.test(sentence)) found = "sms_only";
    else if (PERSONAL.test(sentence)) return "email";
  }
  return found;
}
