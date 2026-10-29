// Task R6b-1 (spec "Structured writing" 7 and "The company-subject rule"; Rulings EN418, EN421, EN444; EN428 C31): the code check, "Rules check"
// on screen. Pure: every sentence must be a library phrase whose facts exist or a sentence bound to facts on this lead's sheet, and holds no
// number, date, time, name or link its facts do not hold. A check passes only when this and the Fact check both pass (EN428 C4).
// Every rule reads `canon` text (review I2: NFKD, marks stripped, look-alike letters mapped, case folded); look-alike, hidden and spaced
// characters are refused outright.
// Lexical on purpose: a sentence that implies a claim with no company word and no unlisted token ("Several Tampa contractors already rely
// on this system.") passes here; the Fact check must catch it (the spec's seventh model class). So must a lower-case name ("cool breeze
// air"), which no word list can tell from plain words.
// The pack's ai_scripts.never lines are instructions to the writer, not words to match; the writer's prompt carries them (R6b-2; EN444).
import { contentCheck } from "@/lib/automation/content";
import { LIGHT_CHECKS } from "@/lib/business-audit/checks";
import { claimProblems, VENDOR_WORDS } from "@/lib/funding/claims";
import { COMPANY_FACTS, type CompanyFact } from "./company-facts";
import type { FactSheet, SheetFact } from "./fact-sheet";
import { type PhraseId, phraseAvailable, phraseOf, slotsOf, subjectOf } from "./phrases";
import { type DraftStructure, draftStructureSchema, type RenderedDraft } from "./structure";
import { bannedWordIn, canon } from "./words";

export type CheckCtx = {
  kind: "draft" | "answer";
  step: number;
  earlierStepSent: boolean; // an earlier step of this lead's sequence was really sent
  conversationOnRecord: boolean; // the prospect replied, or a call with them is on record (review I5)
  names: string[]; // the prospect's other names, masked as whole words (the business's own name always is)
  replyText: string | null; // the prospect's reply (answers): masked only where it is quoted back (review M1)
  avoid?: readonly string[]; // Task R6e-1: the library phrases this run's emails leave out on this step (outbound_runs.avoid_phrases)
};

export type RuleCode =
  | "STRUCTURE" | "UNKNOWN_PHRASE" | "PHRASE_UNAVAILABLE" | "SLOT" | "UNBOUND" | "UNKNOWN_FACT" | "UNLISTED" | "COMPANY_CLAIM" | "OFFER_WITHOUT_FINDING"
  | "FIRST_SUBJECT" | "EARLY_FOLLOWUP" | "NO_CONVERSATION" | "LINK" | "TOOL_WORD" | "CLAIM" | "RESTRICTED_WORD" | "CONTENT" | "LOOKALIKE" | "FOOTER";
/** `at`: the sentence's index in the structure, or the subject, the footer or the whole draft. */
export type RuleProblem = { code: RuleCode; at: number | "subject" | "footer" | "draft"; message: string };

// ---------------------------------------------------------------- the company-subject rule (EN421)

const COMPANY_WORDS = new Set(["we", "we're", "we've", "we'll", "we'd", "us", "let's", "our", "ours", "ourselves", "i", "i'm", "i've", "i'll", "i'd", "me", "my", "mine"]);
const COMPANY_NAMES = COMPANY_FACTS.filter((f) => f.id === "company_name").map((f) => canon(f.value));
const APOSTROPHES = /[\u{2018}\u{2019}\u{2BC}`\u{B4}\u{2032}]/gu;
const prep = (text: string) => canon(text).replace(APOSTROPHES, "'").replace(/\s+/g, " ");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wholeWord = (phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase)}(?![\\p{L}\\p{N}])`, "gu");
const tokens = (text: string) => [...text.matchAll(/[\p{L}\p{N}']+/gu)].map((m) => ({ word: m[0].replace(/^'+|'+$/g, ""), end: m.index + m[0].length }));

// Masked before the scan: each name as whole words (a one-word name that is itself a company word masks nothing), and a quote of three words
// or more that the prospect's reply holds (what they wrote, quoted back). The reply is never masked where it is not quoted (review M1).
function masked(sentence: string, names: readonly string[], replyText: string | null): string {
  const reply = replyText ? prep(replyText) : null;
  let text = prep(sentence).replace(/"([^"]+)"|\u{201C}([^\u{201D}]+)\u{201D}/gu, (all, a?: string, b?: string) => {
    const inner = (a ?? b ?? "").trim();
    return reply && inner.split(" ").length >= 3 && reply.includes(inner) ? " " : all;
  });
  for (const key of names.map((n) => prep(n).trim()).filter((k) => k && !COMPANY_WORDS.has(k))) text = text.replace(wholeWord(key), " ");
  return text;
}

/** True when the sentence speaks for Trifecta: a first-person word or the company's name, anywhere, once the names and quotes are out (EN421). */
export function isCompanySubject(sentence: string, names: readonly string[], replyText: string | null = null): boolean {
  const text = masked(sentence, names, replyText);
  return tokens(text).some((t) => COMPANY_WORDS.has(t.word)) || COMPANY_NAMES.some((name) => wholeWord(name).test(text));
}

// Rulings EN444 and EN446 (reviews I1, I6, N-2, N-9): a finding backs a sentence that speaks for us only when it is a record of our own action
// on this prospect: every company word is "we" or "I" right before one of the bound finding's own record verbs, the sentence names the
// prospect ("you", "your" or the business), it is not a question, and it is one clause with no outcome (none of the JOINED words). Lead
// facts never back one (a site fact holds the prospect's own words). Anything else needs a company fact. A finding's own stored sentence,
// word for word, is always its record (N-3).
const RECORD_VERBS = {
  call: ["called"],
  site: ["read", "looked at", "checked", "visited", "noticed", "saw", "did not find", "found"],
  reviews: ["read"],
} as const;
const CALL_FINDINGS = new Set(["call_not_answered", "no_callback", "after_hours_not_answered"]);
const SITE_CHECKS: readonly string[] = LIGHT_CHECKS;
const recordKind = (f: SheetFact): keyof typeof RECORD_VERBS | null =>
  CALL_FINDINGS.has(f.key) ? "call" : f.check === "reviews" ? "reviews" : f.check !== null && SITE_CHECKS.includes(f.check) ? "site" : null;
const PROSPECT = /(?<![\p{L}\p{N}])(?:you|your|yours)(?![\p{L}\p{N}])/u;
const JOINED = /(?<![\p{L}\p{N}])(?:and|then|having|which|so|more|better|increase|increases|increased|booked)(?![\p{L}\p{N}])/u;
function isRecordOfOurAction(text: string, names: readonly string[], business: string, findings: readonly SheetFact[]): boolean {
  const verbs = [...new Set(findings.flatMap((f): string[] => {
    const kind = recordKind(f);
    return kind ? [...RECORD_VERBS[kind]] : [];
  }))];
  if (verbs.length === 0) return false;
  const verb = new RegExp(`^(?:${verbs.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "u");
  const t = masked(text, names, null);
  if (t.includes("?") || JOINED.test(t) || COMPANY_NAMES.some((name) => wholeWord(name).test(t))) return false;
  const ours = tokens(t).filter((w) => COMPANY_WORDS.has(w.word));
  if (ours.length === 0 || ours.some((w) => (w.word !== "we" && w.word !== "i") || !verb.test(t.slice(w.end).trimStart()))) return false;
  const whole = prep(text);
  return PROSPECT.test(whole) || (business.trim() !== "" && wholeWord(prep(business).trim()).test(whole));
}
/** review N-3: the finding's own stored sentence, word for word once normalised. */
const isOwnSentence = (text: string, findings: readonly SheetFact[]) => findings.some((f) => prep(f.text).trim() === prep(text).trim());

// EN428 C31's passing answer: a thank-you that speaks for the sender and claims nothing. Answers only, matched whole.
const ANSWER_COURTESY = new Set(["thanks for getting back to me", "thank you for getting back to me"]);
const isCourtesy = (text: string) => ANSWER_COURTESY.has(prep(text).trim().replace(/[.!]+$/, ""));

// ---------------------------------------------------------------- numbers, dates, times, names and links

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// review I3: month names count in any case, but for the three that are also plain words; abbreviations only with a capital
const ANY_CASE_MONTHS = MONTHS.filter((m) => !["may", "march", "august"].includes(m));
const ABBREVIATIONS = new Set([...MONTHS.map((m) => m.slice(0, 3)), "sept", "sun", "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat"]);
const isDateName = (lower: string, capital: boolean) =>
  WEEKDAYS.includes(lower) || ANY_CASE_MONTHS.includes(lower) || (capital && (MONTHS.includes(lower) || ABBREVIATIONS.has(lower)));
const NUMBER_WORDS = new Set(
  ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty " +
    "forty fifty sixty seventy eighty ninety hundred hundreds thousand thousands million millions billion billions dozen dozens half twice percent " +
    "percentage dollar dollars bucks cents").split(" "),
);
// review I3: days and times said in words ("last night", "this morning", "over the weekend", "a week ago")
const RELATIVE =
  /(?<!\p{L})(?:(?:last|this|next|that|yesterday|tomorrow)\s+(?:morning|afternoon|evening|night|week|weekend|month|year)|weekends?|yesterday|tonight|today|tomorrow|overnight|ago|recently|lately|noon|midnight)(?!\p{L})/gu;
// Words a sentence may start with (capitalised by grammar, not names). A first word not here, or a month or weekday, counts as a name.
const STARTERS = new Set(
  ("a about absolutely after again all also although an and any anyone are as at because before both but by callers can clients could customers " +
    "did do does during each even every few for from glad good great happy has have he hello her here here's hi his homeowners how however i i'd " +
    "i'll i'm i've if in is it it's its just let's like many maybe more most much my no none nor not nothing now of often ok okay on once only or " +
    "other our people perhaps please right several she should since so some someone still sure thank thanks that that's the their then there " +
    "there's these they they're this those though to too under until visitors was we we'd we'll we're we've well were what when where whether which " +
    "while who why with without would yes yet you you'd you'll you're you've your yours").split(" "),
);

// review M10: a number is read whole ("7:40", "8.2", "1,200"), so "40" is not in "7:40"
const NUMBER = /\p{N}+(?:[:.,]\p{N}+)*/gu;
const MONEY = /[%$\u{20AC}\u{A3}\u{A2}]/gu; // percent, dollar, euro, pound, cent
const AMPM = /\p{N}\s?([ap])\.?\s?m\.?(?!\p{L})/giu;
const words = (text: string) => (text.match(/\p{L}+(?:'\p{L}+)*/gu) ?? []).map((w) => w.toLowerCase().replace(/'s$/, ""));
const factText = (f: SheetFact | CompanyFact) => ("text" in f ? f.text : f.value);
const factDate = (f: SheetFact | CompanyFact) => ("date" in f ? f.date : f.confirmedOn);
const relatives = (lower: string) => [...lower.matchAll(RELATIVE)].map((m) => m[0].replace(/\s+/g, " "));

/** The tokens a fact holds: its words, numbers, signs, a.m. or p.m., days in words, and the weekday, month, day and year of its date. */
function tokensOf(facts: readonly (SheetFact | CompanyFact)[]): Set<string> {
  const out = new Set<string>();
  for (const f of facts) {
    const text = canon(factText(f), true).replace(APOSTROPHES, "'");
    for (const t of [...words(text), ...(text.match(NUMBER) ?? []), ...(text.match(MONEY) ?? []), ...relatives(text.toLowerCase())]) out.add(t);
    for (const m of text.matchAll(AMPM)) out.add(`${m[1]!.toLowerCase()}m`);
    const day = new Date(`${factDate(f)}T12:00:00Z`);
    if (Number.isNaN(day.getTime())) continue;
    const month = MONTHS[day.getUTCMonth()]!;
    for (const t of [WEEKDAYS[day.getUTCDay()]!, month, month.slice(0, 3), String(day.getUTCDate()), String(day.getUTCFullYear())]) out.add(t);
    if (month === "september") out.add("sept");
  }
  return out;
}

/** The allowlist: the business's names, city, county and state, the trade's words, the sender's name and Trifecta's company name. */
function allowlistOf(sheet: FactSheet, r: RenderedDraft, names: readonly string[]): Set<string> {
  const { name, city, county, state } = sheet.business;
  const parts = [name, ...names, city, county, state, sheet.trade?.name, ...(sheet.trade?.words ?? []), r.sender, r.companyName];
  return new Set(parts.flatMap((p) => (p ? words(canon(p, true)) : [])));
}

/** What the text holds that is neither in `allowed` nor a word a sentence may start with: numbers, signs, times, dates and names. */
function unlisted(text: string, allowed: Set<string>): string[] {
  const t = canon(text, true).replace(APOSTROPHES, "'");
  const bad = new Set<string>();
  for (const n of t.match(NUMBER) ?? []) if (!allowed.has(n)) bad.add(n);
  for (const s of t.match(MONEY) ?? []) if (!allowed.has(s)) bad.add(s);
  for (const m of t.matchAll(AMPM)) if (!allowed.has(`${m[1]!.toLowerCase()}m`)) bad.add(m[0].replace(/^\p{N}\s?/u, ""));
  for (const phrase of relatives(t.toLowerCase())) if (!allowed.has(phrase)) bad.add(phrase);
  let end = 0;
  for (const m of t.matchAll(/\p{L}+(?:'\p{L}+)*/gu)) {
    const first = end === 0 ? !/\p{L}/u.test(t.slice(0, m.index)) : /[.!?:]/.test(t.slice(end, m.index));
    end = m.index + m[0].length;
    const raw = m[0].replace(/'s$/i, "");
    const lower = raw.toLowerCase();
    const capital = /^\p{Lu}/u.test(raw);
    const dated = isDateName(lower, capital);
    if (first && !dated && STARTERS.has(lower)) continue;
    if (lower === "i" || lower.startsWith("i'")) continue; // the company-subject rule judges these
    if ((dated || NUMBER_WORDS.has(lower) || capital) && !allowed.has(lower)) bad.add(raw);
  }
  return [...bad];
}

// review I7: a link, a web address or an email address in free text (a slot never holds one; the footer's link is the renderer's)
const LINK = /@|:\/\/|(?<![\p{L}\p{N}])www\.|(?<![\p{L}\p{N}.-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?![\p{L}\p{N}])/u;
// review N-11 (EN446): a link written out reads as one: ideographic and halfwidth full stops, "[.]", "(.)", "(dot)", "[dot]", " dot " before
// com, net, org and the like, spaces around a "." between two words ("harbor . com"), and "(at)" or "[at]" for "@". A bare " at " is English.
const TLDS = "(?:com|net|org|io|co|us|biz|info)(?![\\p{L}\\p{N}])";
const linkText = (text: string) =>
  prep(text)
    .replace(/[\u{3002}\u{FF61}]/gu, ".")
    .replace(/\s*(?:\[\.\]|\(\.\)|\(dot\)|\[dot\]|\{dot\})\s*/gu, ".")
    .replace(new RegExp(`\\s+dot\\s+(?=${TLDS})`, "gu"), ".")
    .replace(/\s*(?:\(at\)|\[at\])\s*/gu, "@")
    .replace(/(?<=[\p{L}\p{N}])\s+\.\s*(?=[\p{L}\p{N}])/gu, ".")
    .replace(new RegExp(`(?<=[\\p{L}\\p{N}])\\.\\s+(?=(?:com|net|org)(?![\\p{L}\\p{N}]))`, "gu"), ".");

// ---------------------------------------------------------------- words outreach never uses

// Anything not plain English letters and digits: other digits, full-width or mathematical forms, hidden marks, a combining mark left after
// NFC ("i" with a dot above), a letter that is not a-z once accents are off (small capitals, a dotless i, another alphabet), and letters
// spelled out one by one ("f u n d s", review M10).
// Review N-7 (EN446): every format character too (U+FFF9 and the like). Review N-10: the a-z letter rule reads only what the writer wrote
// (`letters`): a name a slot or the footer carries from the sheet or the settings may be written in its own letters ("Łódź Roofing").
const ODD_CHARS = /(?=\p{N})[^0-9]|[\u{FF00}-\u{FFEF}]|[\u{1D400}-\u{1D7FF}]|\p{Default_Ignorable_Code_Point}|\p{Cf}/u;
const SPACED = /(?<![\p{L}\p{N}])(?:\p{L}[\s.\-_*]+){3,}\p{L}(?![\p{L}\p{N}])/u;
const lookalike = (text: string, letters: string | null) =>
  ODD_CHARS.test(text) || /\p{M}/u.test(text.normalize("NFC")) || SPACED.test(canon(text)) ||
  (letters !== null && /(?=\p{L})[^A-Za-z]/u.test(letters.normalize("NFKD").replace(/\p{M}/gu, "")));
const VENDOR = new RegExp(`(?<![\\p{L}\\p{N}])(?:${VENDOR_WORDS.map((w) => w.toLowerCase().replace(/ /g, "[-\\s]*")).join("|")})(?![\\p{L}\\p{N}])`, "u");
// review I2: "ai" in any case, and "a.i.", is a tool word in outreach
const AI = /(?<![\p{L}\p{N}])a\.?i\.?(?![\p{L}\p{N}])/u;
const CONTENT_WORDS = {
  CARD_NUMBER: "This holds a card number or a Social Security number.",
  REG_Z_TERM: "This holds payment terms (an amount a month, a number of payments, a down payment).",
  REVENUE_PROMISE: "This promises results.",
} as const;
// Email follow-up wording: false before an earlier step was really sent.
const EMAIL_FOLLOW_UP = new RegExp(
  "(?<!\\p{L})(?:following up|follow(?:ing)?[- ]up on|circling back|checking back|checking in again|touching base again|bumping this|" +
    "as (?:i )?mentioned|(?:in )?my (?:last|previous|earlier|first) (?:email|message|note)|i wrote|we wrote|i reached out|we reached out)(?!\\p{L})",
  "u",
);
// review I5: conversation wording: false unless the prospect replied or a call with them is on record, at any step. Review N-1 (EN446): from
// their side too ("as you asked", "thanks for the call", "good talking with you", "you mentioned", "per your request").
const CONVERSATION = new RegExp(
  "(?<!\\p{L})(?:as (?:we |i )?(?:discussed|agreed|promised|talked about|spoke about)|we (?:spoke|talked|discussed|met)|" +
    "our (?:conversation|call|chat|talk|meeting)|per our|following our|last time we|you and i (?:spoke|talked)|" +
    "as you (?:asked|requested|mentioned|said)|as requested|you (?:asked|mentioned|said|told|requested|wanted)|per your|" +
    "your (?:call|request|question|message|reply)|thanks? (?:you )?for (?:the|your) (?:call|chat|time|reply|message)|" +
    "(?:good|great|nice) (?:talking|speaking|chatting))(?!\\p{L})",
  "u",
);
const FIRST_SUBJECT = /(?<!\p{L})(?:re|fwd?)\s*:/u;

/** The word checks on a text; the a-z letter rule reads `letters` only (null: none of it was written by the writer). */
function wordProblems(text: string, at: RuleProblem["at"], content: boolean, letters: string | null = text): RuleProblem[] {
  const out: RuleProblem[] = [];
  const folded = canon(text);
  if (lookalike(text, letters)) out.push({ code: "LOOKALIKE", at, message: "This has letters, digits or marks that are not plain English. Retype it." });
  const claims = new Map([...claimProblems(text), ...claimProblems(folded)].map((p) => [p.toLowerCase(), p]));
  for (const p of claims.values()) out.push({ code: p.includes("names a tool") ? "TOOL_WORD" : "CLAIM", at, message: p });
  if (AI.test(folded) && !out.some((p) => p.code === "TOOL_WORD")) out.push({ code: "TOOL_WORD", at, message: '"AI" names a tool. Outreach names no software.' });
  const vendor = folded.match(VENDOR);
  if (vendor) out.push({ code: "TOOL_WORD", at, message: `"${vendor[0]}" names software. Outreach names no software, not even the business's own.` });
  const word = bannedWordIn(text);
  if (word) out.push({ code: "RESTRICTED_WORD", at, message: `"${word.replace("*", "")}" is a word outreach never uses, in any form.` });
  const checked = content ? contentCheck(text, { channel: "email", purpose: "marketing", firstSms: false, businessName: "" }) : null;
  if (checked && !checked.ok) out.push({ code: "CONTENT", at, message: CONTENT_WORDS[checked.code] });
  return out;
}

// ---------------------------------------------------------------- the check

const SPEAKS_FOR_US = "This sentence speaks for Trifecta but has no company fact behind it.";

/** Every refusal of the Rules check; [] when the draft passes it. */
export function rulesCheck(s: DraftStructure, r: RenderedDraft, sheet: FactSheet, ctx: CheckCtx): RuleProblem[] {
  const parsed = draftStructureSchema.safeParse(s);
  if (!parsed.success) return parsed.error.issues.map((i) => ({ code: "STRUCTURE", at: "draft", message: i.message }));

  const out: RuleProblem[] = [];
  const add = (code: RuleCode, at: RuleProblem["at"], message: string) => out.push({ code, at, message });
  const names = [sheet.business.name, ...ctx.names];
  const sheetFacts = new Map<string, SheetFact | CompanyFact>([...sheet.facts, ...sheet.company].map((f) => [f.id, f]));
  const findings = sheet.facts.filter((f) => f.kind === "finding");
  const allowlist = allowlistOf(sheet, r, ctx.names);
  // the findings the email states (an offer needs the one it answers among them)
  const stated = new Set(
    s.sentences.flatMap((x) => ("facts" in x ? x.facts : [])).flatMap((id) => {
      const f = sheetFacts.get(id);
      return f && "kind" in f && f.kind === "finding" ? [f.key] : [];
    }),
  );

  const slotValues = (name: string): (string | null)[] => {
    switch (name) {
      case "sender_first_name": return [r.sender];
      case "company_name": return [r.companyName];
      case "trade": return [sheet.trade?.name ?? null];
      case "area": return [sheet.area?.name ?? null];
      case "business_name": return [sheet.business.name || null];
      case "first_name": return [sheet.contactFirstName];
      case "n": return [String(findings.length)];
      // review C1: a follow-up's day, topic and colleague are the sent message's own
      case "previous_send_day": return [r.previous?.sentDay ?? null];
      case "finding_topic": return [r.previous?.topic ?? null];
      case "colleague_first_name": return [r.previous?.senderFirstName ?? null];
      default: return [];
    }
  };
  const checkSlots = (template: string, given: readonly { name: string; value: string }[], at: RuleProblem["at"]) => {
    const wanted = slotsOf(template);
    for (const name of wanted) if (!given.some((g) => g.name === name)) add("SLOT", at, `The slot {${name}} is empty.`);
    given.forEach(({ name, value }, i) => {
      if (!wanted.includes(name)) add("SLOT", at, `This phrase has no slot {${name}}.`);
      else if (given.findIndex((g) => g.name === name) !== i) add("SLOT", at, `The slot {${name}} is given twice.`);
      // review N-7 (EN446): no control or format character at all (a tab, U+FFF9), as in a sentence
      else if (/[\p{Cc}\p{Cf}\u{2028}\u{2029}]/u.test(value) || value.length > 80) add("SLOT", at, `The slot {${name}} must be one line of at most 80 characters.`);
      else if (!slotValues(name).includes(value)) add("SLOT", at, `The slot {${name}} takes only a value from this lead's facts or the run's settings.`);
    });
  };

  // A sentence bound to facts (or, in an answer, a free one): its ids, what it says for us, follow-up and conversation wording, links, tokens.
  const factLine = (text: string, ids: readonly string[], at: RuleProblem["at"]) => {
    if (ids.length === 0 && ctx.kind === "draft") add("UNBOUND", at, "This sentence is not a library phrase and is tied to no fact on this lead's sheet.");
    for (const id of ids) if (!sheetFacts.has(id)) add("UNKNOWN_FACT", at, `"${id}" is not a fact on this lead's sheet.`);
    const bound = ids.map((id) => sheetFacts.get(id)).filter((f): f is SheetFact | CompanyFact => f !== undefined);
    const boundFindings = bound.filter((f): f is SheetFact => "kind" in f && f.kind === "finding");
    // review N-3 (EN446): a finding's own stored sentence, word for word, is its record: every word, number and date in it is that finding's
    if (isOwnSentence(text, boundFindings)) return;
    if (isCompanySubject(text, names, ctx.replyText)) {
      const companyFact = bound.some((f) => !("kind" in f) && f.id !== "company_name");
      const record = isRecordOfOurAction(text, names, sheet.business.name, boundFindings);
      if (!companyFact && !record && !(ctx.kind === "answer" && isCourtesy(text))) add("COMPANY_CLAIM", at, SPEAKS_FOR_US);
    }
    const plain = prep(text);
    if (!ctx.earlierStepSent && EMAIL_FOLLOW_UP.test(plain)) add("EARLY_FOLLOWUP", at, "This reads as a follow-up, but no earlier email was sent.");
    if (!ctx.conversationOnRecord && CONVERSATION.test(plain)) add("NO_CONVERSATION", at, "This speaks of a conversation, but no reply or call from them is on record.");
    if (LINK.test(linkText(text))) add("LINK", at, "Links and email addresses never go in a sentence, written out or not.");
    const bad = unlisted(text, new Set([...tokensOf(bound), ...allowlist]));
    if (bad.length) add("UNLISTED", at, `${bad.map((b) => `"${b}"`).join(", ")} ${bad.length === 1 ? "is" : "are"} not in the facts this sentence is tied to.`);
  };

  // the sentences
  s.sentences.forEach((sentence, i) => {
    const text = r.sentences[i]?.text ?? "";
    if ("phrase" in sentence) {
      const phrase = phraseOf(sentence.phrase);
      if (!phrase) return add("UNKNOWN_PHRASE", i, `"${sentence.phrase}" is not a library phrase.`);
      if (!phraseAvailable(sentence.phrase as PhraseId, sheet.company, sheet)) add("PHRASE_UNAVAILABLE", i, "This phrase needs a company fact or a finding this lead does not have.");
      if (ctx.avoid?.includes(sentence.phrase)) add("PHRASE_UNAVAILABLE", i, "This run's emails leave this phrase out on this step (a suggestion or a gate 2 choice an owner or admin made).");
      if (sentence.phrase === "intro" && !r.sender) add("PHRASE_UNAVAILABLE", i, "The introduction needs a sender who is a real person on the account.");
      const sameSender = r.previous !== null && r.senderPersonId !== null && r.previous.senderPersonId === r.senderPersonId;
      if (sentence.phrase === "followup" && !sameSender) add("PHRASE_UNAVAILABLE", i, '"I wrote" stands only on an earlier email this sender really sent.');
      if (sentence.phrase === "followup_colleague" && (r.previous === null || sameSender)) {
        add("PHRASE_UNAVAILABLE", i, "A colleague's earlier email stands only when another sender really sent it.");
      }
      if (phrase.later && !ctx.earlierStepSent) add("EARLY_FOLLOWUP", i, "This follow-up phrase needs an earlier email that was really sent.");
      if (phrase.answers && !phrase.answers.some((key) => stated.has(key))) add("OFFER_WITHOUT_FINDING", i, "This offer needs a sentence in the email stating the finding it answers.");
      checkSlots(phrase.text, sentence.slots, i);
      // review N-10 (EN446): the a-z rule reads the library's own words; a slot carries a name from the sheet or the settings as it is written
      return out.push(...wordProblems(text, i, true, phrase.text));
    }
    factLine(text, sentence.facts, i);
    out.push(...wordProblems(text, i, true));
  });

  // the subject
  const subjectText = r.subject;
  if ("phrase" in s.subject) {
    const subject = subjectOf(s.subject.phrase);
    if (!subject) add("UNKNOWN_PHRASE", "subject", `"${s.subject.phrase}" is not a library subject.`);
    else checkSlots(subject.text, s.subject.slots, "subject");
    // review M8: "A question for …" heads only an email that asks one
    if (s.subject.phrase === "subject_question" && !r.sentences.some((x) => x.text.trim().endsWith("?"))) {
      add("PHRASE_UNAVAILABLE", "subject", "This subject promises a question the email does not ask.");
    }
  } else {
    factLine(subjectText.replace(/^\s*(?:(?:re|fwd?)\s*:\s*)+/i, ""), s.subject.facts, "subject");
  }
  if (ctx.kind === "draft" && ctx.step === 1 && FIRST_SUBJECT.test(canon(subjectText))) add("FIRST_SUBJECT", "subject", 'A first email\'s subject never starts "Re:" or "Fwd:".');
  const subjectLetters = "phrase" in s.subject ? (subjectOf(s.subject.phrase)?.text ?? "") : subjectText;
  out.push(...wordProblems(subjectText, "subject", true, subjectLetters));

  // the footer, which the renderer builds: every word check but the content rules (review M2); the a-z rule skips the sender's name (N-10)
  if (r.footer === null) add("FOOTER", "footer", "The footer needs the sender, the company name, the postal address, the site and a day we read it.");
  else out.push(...wordProblems(r.footer, "footer", false, r.senderName ? r.footer.split(r.senderName).join(" ") : r.footer));
  return out;
}
