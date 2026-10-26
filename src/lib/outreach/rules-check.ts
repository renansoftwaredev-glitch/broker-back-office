// Task R6b-1 (spec "Structured writing" 7 and "The company-subject rule"; Rulings EN418, EN421; EN428 C31): the code check, "Rules check" on
// screen. Pure: every sentence must be a library phrase whose facts exist or a sentence bound to facts on this lead's sheet, and holds no
// number, date, time or name its facts do not hold. A check passes only when this and the Fact check both pass (EN428 C4).
// Lexical on purpose: a sentence that implies a claim with no company word and no unlisted token ("Several Tampa contractors already rely
// on this system.") passes here; the Fact check must catch it (the spec's seventh model class).
// The pack's ai_scripts.never lines are instructions to the writer, not words to match; the writer's prompt carries them (R6b-2).
import { contentCheck } from "@/lib/automation/content";
import { claimProblems, VENDOR_WORDS } from "@/lib/funding/claims";
import { fold, normalise } from "@/lib/proposals/modules";
import { COMPANY_FACTS, type CompanyFact } from "./company-facts";
import type { FactSheet, SheetFact } from "./fact-sheet";
import { type PhraseId, phraseAvailable, phraseOf, slotsOf, subjectOf } from "./phrases";
import { type DraftStructure, draftStructureSchema, type RenderedDraft } from "./structure";
import { bannedWordIn } from "./words";

export type CheckCtx = { kind: "draft" | "answer"; step: number; earlierStepSent: boolean; masks: string[] };

export type RuleCode =
  | "STRUCTURE" | "UNKNOWN_PHRASE" | "PHRASE_UNAVAILABLE" | "SLOT" | "UNBOUND" | "UNKNOWN_FACT" | "UNLISTED" | "COMPANY_CLAIM" | "OFFER_WITHOUT_FINDING"
  | "FIRST_SUBJECT" | "EARLY_FOLLOWUP" | "TOOL_WORD" | "CLAIM" | "RESTRICTED_WORD" | "CONTENT" | "LOOKALIKE" | "FOOTER";
/** `at`: the sentence's index in the structure, or the subject, the footer or the whole draft. */
export type RuleProblem = { code: RuleCode; at: number | "subject" | "footer" | "draft"; message: string };

// ---------------------------------------------------------------- the company-subject rule (EN421)

const COMPANY_WORDS = new Set(["we", "we're", "we've", "we'll", "we'd", "us", "let's", "our", "ours", "ourselves", "i", "i'm", "i've", "i'll", "i'd", "me", "my", "mine"]);
const COMPANY_NAMES = COMPANY_FACTS.filter((f) => f.id === "company_name").map((f) => normalise(f.value));
const APOSTROPHES = /[\u{2018}\u{2019}\u{2BC}`\u{B4}\u{2032}]/gu;
const prep = (text: string) => normalise(text).replace(APOSTROPHES, "'").replace(/\s+/g, " ");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wholeWord = (phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase)}(?![\\p{L}\\p{N}])`, "gu");

// Masked before the scan: each mask as whole words (the prospect's business name, its other names, the text of their reply), and a quote of
// three words or more that a mask holds (what the prospect wrote, quoted back in an answer).
function masked(sentence: string, masks: readonly string[]): string {
  // a mask that is itself one company word ("Us", a business named so) would hide every "us": it masks nothing
  const keys = masks.map((m) => prep(m).trim()).filter((k) => k && !COMPANY_WORDS.has(k));
  let text = prep(sentence).replace(/"([^"]+)"|\u{201C}([^\u{201D}]+)\u{201D}/gu, (all, a?: string, b?: string) => {
    const inner = (a ?? b ?? "").trim();
    return inner.split(" ").length >= 3 && keys.some((k) => k.includes(inner)) ? " " : all;
  });
  for (const key of keys) text = text.replace(wholeWord(key), " ");
  return text;
}

/** True when the sentence speaks for Trifecta: a first-person word or the company's name, anywhere, once the masks are out (EN421). */
export function isCompanySubject(sentence: string, masks: readonly string[]): boolean {
  const text = masked(sentence, masks);
  if ((text.match(/[\p{L}\p{N}']+/gu) ?? []).some((w) => COMPANY_WORDS.has(w.replace(/^'+|'+$/g, "")))) return true;
  return COMPANY_NAMES.some((name) => wholeWord(name).test(text));
}

// A sentence backed by our own recorded action says what we did. A question, an offer or a promise is not a record ("Can I send it over?"
// must be a library phrase, EN421 4), so a company-subject sentence with one of these is backed only by a company fact.
// "could not" is a record ("We could not find a booking page."); "could" alone is an offer.
const NOT_RECORDED =
  /\?|(?<!\p{L})(?:can|could(?!\s+not(?!\p{L}))|will|would|shall|should|may|might|let's|we'll|i'll|we'd|i'd|want|wants|hope|happy|glad|love|help|helps|helping|offer|offers)(?!\p{L})/u;

// EN428 C31's passing answer: a thank-you that speaks for the sender and claims nothing. Answers only, matched whole.
const ANSWER_COURTESY = new Set(["thanks for getting back to me", "thank you for getting back to me"]);
const isCourtesy = (text: string) => ANSWER_COURTESY.has(prep(text).trim().replace(/[.!]+$/, ""));

// ---------------------------------------------------------------- numbers, dates, times and names

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DATE_NAMES = new Set([...WEEKDAYS, ...MONTHS, ...MONTHS.map((m) => m.slice(0, 3)), "sept", "tues", "thur", "thurs", "sun", "mon", "tue", "wed", "thu", "fri", "sat"]);
const NUMBER_WORDS = new Set(
  ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty " +
    "forty fifty sixty seventy eighty ninety hundred hundreds thousand thousands million millions billion billions dozen dozens half twice percent " +
    "percentage dollar dollars bucks cents today tonight tomorrow yesterday noon midnight").split(" "),
);
// Words a sentence may start with (capitalised by grammar, not names). A first word not here counts as a name.
const STARTERS = new Set(
  ("a about absolutely after again all also although an and any anyone are as at because before both but by callers can clients could customers " +
    "did do does during each even every few for from glad good great happy has have he hello her here here's hi his homeowners how however i i'd " +
    "i'll i'm i've if in is it it's its just let's like many may maybe more most much my no none nor not nothing now of often ok okay on once only or " +
    "other our people perhaps please right several she should since so some someone still sure thank thanks that that's the their then there " +
    "there's these they they're this those though to too under until visitors was we we'd we'll we're we've well were what when where whether which " +
    "while who why will with without would yes yet you you'd you'll you're you've your yours").split(" "),
);

const words = (text: string) => (text.match(/\p{L}+(?:'\p{L}+)*/gu) ?? []).map((w) => w.toLowerCase().replace(/'s$/, ""));
const MONEY = /[%$\u{20AC}\u{A3}\u{A2}]/gu; // percent, dollar, euro, pound, cent
const AMPM = /\p{N}\s?([ap])\.?\s?m\.?(?!\p{L})/giu;
const factText = (f: SheetFact | CompanyFact) => ("text" in f ? f.text : f.value);
const factDate = (f: SheetFact | CompanyFact) => ("date" in f ? f.date : f.confirmedOn);

/** The tokens a fact holds: its words, numbers, money and percent signs, a.m. or p.m., and the weekday, month, day and year of its date. */
function tokensOf(facts: readonly (SheetFact | CompanyFact)[]): Set<string> {
  const out = new Set<string>();
  for (const f of facts) {
    const text = fold(factText(f)).replace(APOSTROPHES, "'");
    for (const w of words(text)) out.add(w);
    for (const n of text.match(/\p{N}+/gu) ?? []) out.add(n);
    for (const s of text.match(MONEY) ?? []) out.add(s);
    for (const m of text.matchAll(AMPM)) out.add(`${m[1]!.toLowerCase()}m`);
    const day = new Date(`${factDate(f)}T12:00:00Z`);
    if (Number.isNaN(day.getTime())) continue;
    const month = MONTHS[day.getUTCMonth()]!;
    for (const t of [WEEKDAYS[day.getUTCDay()]!, month, month.slice(0, 3), String(day.getUTCDate()), String(day.getUTCFullYear())]) out.add(t);
    if (month === "september") out.add("sept");
  }
  return out;
}

/** The allowlist: the business's name, city, county and state, the trade's words, the sender's name and Trifecta's company name. */
function allowlistOf(sheet: FactSheet, r: RenderedDraft): Set<string> {
  const { name, city, county, state } = sheet.business;
  const company = sheet.company.find((f) => f.id === "company_name")?.value;
  const parts = [name, city, county, state, sheet.trade?.name, ...(sheet.trade?.words ?? []), r.sender, company];
  return new Set(parts.flatMap((p) => (p ? words(fold(p)) : [])));
}

/** What the text holds that is neither in `allowed` nor a word a sentence may start with: numbers, money, percent, times, dates and names. */
function unlisted(text: string, allowed: Set<string>): string[] {
  const t = fold(text).replace(APOSTROPHES, "'");
  const bad = new Set<string>();
  for (const n of t.match(/\p{N}+/gu) ?? []) if (!allowed.has(n)) bad.add(n);
  for (const s of t.match(MONEY) ?? []) if (!allowed.has(s)) bad.add(s);
  for (const m of t.matchAll(AMPM)) if (!allowed.has(`${m[1]!.toLowerCase()}m`)) bad.add(m[0].replace(/^\p{N}\s?/u, ""));
  let end = 0;
  for (const m of t.matchAll(/\p{L}+(?:'\p{L}+)*/gu)) {
    const first = end === 0 ? !/\p{L}/u.test(t.slice(0, m.index)) : /[.!?:]/.test(t.slice(end, m.index));
    end = m.index + m[0].length;
    const raw = m[0].replace(/'s$/i, "");
    const lower = raw.toLowerCase();
    const capital = /^\p{Lu}/u.test(raw);
    if (first && STARTERS.has(lower)) continue;
    if (lower === "i" || lower.startsWith("i'")) continue; // the company-subject rule judges these
    const dated = (capital && DATE_NAMES.has(lower)) || WEEKDAYS.includes(lower);
    if ((dated || NUMBER_WORDS.has(lower) || capital) && !allowed.has(lower)) bad.add(raw);
  }
  return [...bad];
}

// ---------------------------------------------------------------- words outreach never uses

// Anything not plain English letters and digits: another alphabet's look-alikes, full-width or mathematical forms, other digits, hidden marks.
const LOOKALIKE = /(?=\p{L})\P{Script=Latin}|(?=\p{N})[^0-9]|[\u{FF00}-\u{FFEF}]|[\u{1D400}-\u{1D7FF}]|\p{Default_Ignorable_Code_Point}/u;
const VENDOR = new RegExp(`(?<![\\p{L}\\p{N}])(?:${VENDOR_WORDS.map((w) => w.toLowerCase().replace(/ /g, "[-\\s]*")).join("|")})(?![\\p{L}\\p{N}])`, "u");
const CONTENT_WORDS = {
  CARD_NUMBER: "This holds a card number or a Social Security number.",
  REG_Z_TERM: "This holds payment terms (an amount a month, a number of payments, a down payment).",
  REVENUE_PROMISE: "This promises results.",
} as const;
// Follow-up phrasing, which is false before an earlier step was really sent (and "as we discussed" is false in cold outreach at any step).
const FOLLOW_UP = new RegExp(
  "(?<!\\p{L})(?:following up|follow(?:ing)?[- ]up on|circling back|checking back|checking in again|touching base again|bumping this|" +
    "as (?:we |i )?(?:discussed|mentioned|promised|agreed)|my (?:last|previous|earlier|first) (?:email|message|note)|i wrote|we wrote|" +
    "i reached out|we spoke|we talked|our (?:conversation|call|chat|talk)|per our|last time we)(?!\\p{L})",
  "u",
);
const FIRST_SUBJECT = /(?<!\p{L})(?:re|fwd?)\s*:/u;

function wordProblems(text: string, at: RuleProblem["at"]): RuleProblem[] {
  const out: RuleProblem[] = [];
  if (LOOKALIKE.test(text)) out.push({ code: "LOOKALIKE", at, message: "This has letters, digits or marks that are not plain English. Retype it." });
  for (const p of claimProblems(text)) out.push({ code: p.includes("names a tool") ? "TOOL_WORD" : "CLAIM", at, message: p });
  const vendor = normalise(text).match(VENDOR);
  if (vendor) out.push({ code: "TOOL_WORD", at, message: `"${vendor[0]}" names software. Outreach names no software, not even the business's own.` });
  const word = bannedWordIn(text);
  if (word) out.push({ code: "RESTRICTED_WORD", at, message: `"${word}" is a word outreach never uses.` });
  const content = contentCheck(text, { channel: "email", purpose: "marketing", firstSms: false, businessName: "" });
  if (!content.ok) out.push({ code: "CONTENT", at, message: CONTENT_WORDS[content.code] });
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
  const masks = [sheet.business.name, ...ctx.masks];
  const sheetFacts = new Map<string, SheetFact | CompanyFact>([...sheet.facts, ...sheet.company].map((f) => [f.id, f]));
  const findings = sheet.facts.filter((f) => f.kind === "finding");
  const allowlist = allowlistOf(sheet, r);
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
      case "company_name": return [sheet.company.find((f) => f.id === "company_name")?.value ?? null];
      case "trade": return [sheet.trade?.name ?? null];
      case "area": return [sheet.area?.name ?? null];
      case "business_name": return [sheet.business.name || null];
      case "first_name": return [sheet.contactFirstName];
      case "n": return [String(findings.length)];
      case "previous_send_day": return [r.previousSendDay];
      case "colleague_first_name": return [r.colleagueFirstName];
      case "finding_topic": return findings.map((f) => f.topic);
      default: return [];
    }
  };
  const checkSlots = (template: string, given: Record<string, string>, at: RuleProblem["at"]) => {
    const wanted = slotsOf(template);
    for (const name of wanted) if (!Object.hasOwn(given, name)) add("SLOT", at, `The slot {${name}} is empty.`);
    for (const [name, value] of Object.entries(given)) {
      if (!wanted.includes(name)) add("SLOT", at, `This phrase has no slot {${name}}.`);
      else if (/[\r\n\u{85}\u{2028}\u{2029}]/u.test(value) || value.length > 80) add("SLOT", at, `The slot {${name}} must be one line of at most 80 characters.`);
      else if (!slotValues(name).includes(value)) add("SLOT", at, `The slot {${name}} takes only a value from this lead's facts or the run's settings.`);
    }
  };

  // A sentence bound to facts (or, in an answer, a free one): its ids, what it says for us, follow-up phrasing, and what it holds.
  const factLine = (text: string, ids: readonly string[], at: RuleProblem["at"]) => {
    if (ids.length === 0 && ctx.kind === "draft") add("UNBOUND", at, "This sentence is not a library phrase and is tied to no fact on this lead's sheet.");
    for (const id of ids) if (!sheetFacts.has(id)) add("UNKNOWN_FACT", at, `"${id}" is not a fact on this lead's sheet.`);
    const bound = ids.map((id) => sheetFacts.get(id)).filter((f): f is SheetFact | CompanyFact => f !== undefined);
    // a company fact other than the name, or a lead's finding or fact that records our own action, told as what we did (EN421 3, 4)
    const backed = bound.some((f) => ("kind" in f ? f.ours && !NOT_RECORDED.test(prep(text)) : f.id !== "company_name"));
    if (isCompanySubject(text, masks) && !backed && !(ctx.kind === "answer" && isCourtesy(text))) add("COMPANY_CLAIM", at, SPEAKS_FOR_US);
    if (!ctx.earlierStepSent && FOLLOW_UP.test(prep(text))) add("EARLY_FOLLOWUP", at, "This reads as a follow-up, but no earlier email was sent.");
    const bad = unlisted(text, new Set([...tokensOf(bound), ...allowlist]));
    if (bad.length) add("UNLISTED", at, `${bad.map((b) => `"${b}"`).join(", ")} ${bad.length === 1 ? "is" : "are"} not in the facts this sentence is tied to.`);
  };

  // the subject
  const subjectText = r.subject;
  if ("phrase" in s.subject) {
    const subject = subjectOf(s.subject.phrase);
    if (!subject) add("UNKNOWN_PHRASE", "subject", `"${s.subject.phrase}" is not a library subject.`);
    else checkSlots(subject.text, s.subject.slots, "subject");
  } else {
    factLine(subjectText.replace(/^\s*(?:(?:re|fwd?)\s*:\s*)+/i, ""), s.subject.facts, "subject");
  }
  if (ctx.kind === "draft" && ctx.step === 1 && FIRST_SUBJECT.test(normalise(subjectText))) add("FIRST_SUBJECT", "subject", 'A first email\'s subject never starts "Re:" or "Fwd:".');
  out.push(...wordProblems(subjectText, "subject"));

  // the sentences
  s.sentences.forEach((sentence, i) => {
    const text = r.sentences[i]?.text ?? "";
    if ("phrase" in sentence) {
      const phrase = phraseOf(sentence.phrase);
      if (!phrase) return add("UNKNOWN_PHRASE", i, `"${sentence.phrase}" is not a library phrase.`);
      if (!phraseAvailable(sentence.phrase as PhraseId, sheet.company, sheet)) add("PHRASE_UNAVAILABLE", i, "This phrase needs a company fact or a finding this lead does not have.");
      if (sentence.phrase === "intro" && !r.sender) add("PHRASE_UNAVAILABLE", i, "The introduction needs a sender who is a real person on the account.");
      if (phrase.later && !ctx.earlierStepSent) add("EARLY_FOLLOWUP", i, "This follow-up phrase needs an earlier email that was really sent.");
      if (phrase.answers && !phrase.answers.some((key) => stated.has(key))) add("OFFER_WITHOUT_FINDING", i, "This offer needs a sentence in the email stating the finding it answers.");
      checkSlots(phrase.text, sentence.slots, i);
    } else {
      factLine(text, sentence.facts, i);
    }
    out.push(...wordProblems(text, i));
  });

  // the footer, which the renderer builds
  if (r.footer === null) add("FOOTER", "footer", "The footer needs the sender, the company name, the postal address, the site and the day we looked at it.");
  else {
    const word = bannedWordIn(r.footer);
    if (word) add("RESTRICTED_WORD", "footer", `"${word}" is a word outreach never uses.`);
    if (normalise(r.footer).match(VENDOR)) add("TOOL_WORD", "footer", "The footer names software.");
  }
  return out;
}
