// Task R6a-4 (spec pipeline step 8, feasibility §6 item 3): a "we will not share" notice on the site. One about email addresses or personal
// information refuses the site's addresses; one only about text messages ("sms_only": SMS or mobile opt-in data) does not (lawyer packet
// item 9). The CCPA "Do Not Sell My Personal Information" link alone is not a notice. Pure.
// Fix round 1 (EN441, review C1): fail closed. A sentence is a notice when a negation (not, never, nor, cannot, ...; or no and none with a
// verb form: "under no circumstances will", "at no time will", "in no event be") comes up to six words before a transfer verb (share, sell,
// disclose, provide, release, rent, trade, transfer, give, pass on, make available, supply, ...) and the sentence names email, personal or
// contact details, information or data. Only text-messaging data ("mobile information", "SMS opt-in data", "phone numbers" with no other information named) makes it
// sms_only; personal information that also names a phone is an email notice. Unsure is a notice: the lead goes phone-only.
// ponytail: lexical, sentence by sentence; a sentence like "we cannot guarantee ... you share" is set aside by its first word after the
// negation (want, wish, guarantee, ...). Add phrasings to tests/fixtures/outreach/notices.json as runs meet them.
import { normalise } from "@/lib/proposals/modules";

export type Notice = "email" | "sms_only" | null;

const CCPA = /\bdo not sell(?: or share)? my (?:personal )?(?:information|info|data)\b/g;
const NEGATION = "(?:not|never|nor|neither|cannot|can't|don't|doesn't|didn't|won't|wouldn't|shan't|isn't|aren't|wasn't)";
// "no" and "none" only with a verb form after them ("no information is sold", "under no circumstances will we share", "in no event be
// sold"), so "no hidden fees: we provide ..." is not a notice
const NO = "(?:no|none)";
const AUX = "(?:will|shall|would|could|can|may|do|does|did|is|are|was|were|be|been)";
// a negation that governs something else: "if you do not want us to share", "we cannot guarantee ... you share"
const ELSEWHERE = "(?:want|wish|like|agree|consent|object|opt|choose|accept|guarantee|warrant|control|knowingly collect|responsible|liable)";
const VERB = "(?:sell|sells|selling|sold|share|shares|shared|sharing|disclose\\w*|provide|provides|provided|providing|release\\w*|rent|rents|rented|"
  + "renting|trade|trades|traded|trading|transfer\\w*|give|gives|given|giving|gave|lease|leased|leasing|distribut\\w*|supply|supplies|supplied|"
  + "supplying|exchange\\w*|reveal\\w*|pass(?:es|ed|ing)?(?: \\S+){0,3}? on|(?:make|makes|made|making)(?: \\S+){0,3}? available)";
// on the sentence as its words, single spaces, no punctuation ("not, under any circumstances, sell" reads "not under any circumstances sell")
const NOTICE = [
  new RegExp(`\\b${NEGATION} (?!${ELSEWHERE}\\b)(?:\\S+ ){0,6}?${VERB}\\b`),
  new RegExp(`\\b${NO} (?:\\S+ ){0,6}?${AUX} (?:\\S+ ){0,3}?${VERB}\\b`),
];
const EMAIL_OR_PERSON = /\b(?:e ?mail\w*|personal\w*|contact|details)\b/;
// text-messaging data: "mobile information", "text messaging originator opt in data", "phone numbers", "sms opt in data", "sms"
const SMS_DATA = /\b(?:sms|text messag\w*|texting|mobile|cell(?:ular)?|phone)(?: (?!information|info|data|numbers?)\S+){0,3}? (?:information|info|data|numbers?)\b|\bopt ?in (?:data|information|info)\b|\b(?:sms|text messag\w*)\b/g;
const OTHER_DATA = /\b(?:information|info|data)\b/;

export function noTransferNotice(text: string): Notice {
  let found: Notice = null;
  const folded = normalise(text).replace(/[’‘]/g, "'").replace(CCPA, " ");
  for (const sentence of folded.split(/[.!?;]+(?:\s+|$)/)) {
    const words = (sentence.match(/[\p{L}\p{N}']+/gu) ?? []).join(" ");
    if (!NOTICE.some((re) => re.test(words))) continue;
    if (EMAIL_OR_PERSON.test(words)) return "email";
    const rest = words.replace(SMS_DATA, " ");
    if (OTHER_DATA.test(rest)) return "email"; // information or data not tied to text messages
    if (rest !== words) found = "sms_only";
  }
  return found;
}
