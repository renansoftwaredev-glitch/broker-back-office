// Task DS-4 (demo-sprint-spec.md §4.5, §2 D-e 1): the demo form's pre-fill from the prospect's own website. The audit's reader (robots.txt,
// the SSRF guard, size and time limits, redirects within the site only), used unchanged: the address the owner typed, then at most 2 links
// of that page to the same site whose path or words hold service, hours, contact, about or area (siteLinks). Each page's kept text (as the
// receptionist's knowledge keeps it: keptPage) is saved as a knowledge page through the member's own session (receptionist_knowledge_save);
// a refused page is skipped and its code logged. Then, under the demo client's own AI guard (aiBlocked before, ai_usage_add after, through its
// scopedDb), at most 9,000 characters of that text go to Claude Haiku 5.5 (runAiStructured kind site_facts) as data, and only what keptFacts
// keeps is used. A site that can't be read, or gives nothing, leaves the form for the owner to fill in, with the reason in words.
import "server-only";
import { z } from "zod";
import type { Supabase } from "@/lib/actions/common";
import { jobOffCode, jobOffWords } from "@/lib/ai/activity-words";
import { aiRun } from "@/lib/ai/run";
import { AiError, type AiFacts, aiBlocked, aiConfigured, FIXED_RULES, runAiStructured } from "@/lib/ai/step";
import { stripBidi } from "@/lib/bidi";
import { normaliseAuditUrl, parsePage, siteHost } from "@/lib/business-audit/parse";
import { isPlatformHost } from "@/lib/business-audit/reader";
import { siteReader } from "@/lib/business-audit/services";
import type { HoursRow } from "@/components/business-hours-form";
import { wordProblem } from "@/lib/receptionist/checks";
import { keptPage, readPage } from "@/lib/receptionist/knowledge";
import { KNOWLEDGE_MAX_CRAWL_DELAY_MS, readFailureWords } from "@/lib/receptionist/knowledge-words";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

const READ_BUDGET_MS = 45_000; // [A] the new page's Server Action runs up to 120 s (maxDuration); a request whose turn comes later is not made
const AI_TIMEOUT_MS = 30_000; // [A]
const DATA_MAX = 9_000; // §4.5
const LINKS_MAX = 2; // §4.5: 3 pages with the home page
const SERVICES_MAX = 8;
const SERVICE_CHARS = 60;
const AREA_CHARS = 160;
const RANGES_MAX = 14;
const DAY_RANGES_MAX = 3; // business_hours_set's [A]

/** What the model answers: loose, so one bad value is dropped (keptFacts) instead of failing the whole answer. */
export const RAW_FACTS = z.object({
  hours: z.array(z.object({ day: z.number(), opens: z.string(), closes: z.string() })),
  services: z.array(z.string()),
  area: z.string(),
});
export type RawFacts = z.output<typeof RAW_FACTS>;
export type SiteFacts = { hours: HoursRow[]; services: string[]; area: string | null };

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const plain = (text: string) => stripBidi(text).replace(/\s+/g, " ").trim();
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const clean = (text: string, max: number, business: string): string | null => {
  const value = plain(text);
  return value && value.length <= max && !CONTROL.test(text.replace(/[\t\n\r ]/g, " ")) && wordProblem(value, business, true, false) === null ? value : null; // C600 fix 2b: a demo prospect is never a funding client
};

/** The facts kept of the model's answer: each time, service and the area checked on its own, a bad one dropped. */
export function keptFacts(raw: RawFacts, business: string): SiteFacts {
  const hours: HoursRow[] = [];
  for (const { day, opens, closes } of raw.hours) {
    if (!Number.isInteger(day) || day < 0 || day > 6 || !CLOCK.test(opens) || !CLOCK.test(closes) || closes <= opens) continue;
    const same = hours.filter((h) => h.weekday === day);
    if (hours.length >= RANGES_MAX || same.length >= DAY_RANGES_MAX || same.some((h) => h.opens < closes && opens < h.closes)) continue;
    hours.push({ weekday: day, opens, closes });
  }
  const services: string[] = [];
  for (const name of raw.services) {
    const kept = clean(name, SERVICE_CHARS, business);
    if (kept && services.length < SERVICES_MAX && !services.some((s) => s.toLowerCase() === kept.toLowerCase())) services.push(kept);
  }
  return { hours, services, area: clean(raw.area, AREA_CHARS, business) };
}

const WANTED = /service|hours|contact|about|area/i;

/** The page's links worth reading next: the same site (www. or not), not the page itself, a path or words about services, hours, contact,
 *  about or the area; once each (no fragment or query), at most 2. */
export function siteLinks(home: string, links: { href: string; text: string }[]): string[] {
  const from = new URL(home);
  const out: string[] = [];
  for (const link of links) {
    if (out.length >= LINKS_MAX) break;
    if (!URL.canParse(link.href)) continue;
    const url = new URL(link.href);
    url.hash = "";
    url.search = "";
    if ((url.protocol !== "https:" && url.protocol !== "http:") || siteHost(url.href) !== siteHost(home) || url.pathname === from.pathname) continue;
    if (WANTED.test(`${url.pathname} ${link.text}`) && !out.includes(url.href)) out.push(url.href);
  }
  return out;
}

const SYSTEM = [
  "You read pages of one home-services business's own website and pick out three facts for its phone receptionist's setup form.",
  "Answer only from the pages. Leave out anything they do not say.",
  "hours: each opening time the pages give, as day (0 Sunday to 6 Saturday), opens and closes in 24-hour HH:MM. An empty list when they give none.",
  `services: the services it offers, up to ${SERVICES_MAX}, each a short name of a few words with no price.`,
  "area: the towns or the area it serves, in one short line, or an empty string.",
  "Rules you always follow:",
  ...FIXED_RULES.map((rule) => `- ${rule}`),
].join("\n");

export type Prefill = { facts: SiteFacts | null; pages: number; problem: string | null };
const failed = (problem: string, pages = 0): Prefill => ({ facts: null, pages, problem });

/**
 * Reads the website for a demo prospect's client and returns the pre-fill: the kept facts (null when none), the pages saved, and why there is
 * nothing to fill in (null when something was found). The caller has checked the member owns the prospect (D-c) before calling this; the
 * service role here only reads and adds the client's AI use. Never throws for a site or a model; a database failure throws.
 */
export async function prefillFromSite(p: { supabase: Supabase; clientId: number; agencyId: number; business: string; website: string }): Promise<Prefill> {
  const url = normaliseAuditUrl(p.website);
  if (!url) return failed(readFailureWords("READER_URL_REFUSED"));
  if (isPlatformHost(new URL(url).hostname)) return failed(readFailureWords("READER_PLATFORM_REFUSED"));
  const optouts = await p.supabase.from("business_audit_optouts").select("domain").eq("agency_id", p.agencyId);
  if (optouts.error) throw new Error(`could not read the sites that asked not to be read (${optouts.error.code})`);
  const host = siteHost(url);
  if ((optouts.data ?? []).some((o) => host === o.domain || host.endsWith(`.${o.domain}`))) return failed("The site asked not to be read.");

  const notAfter = Date.now() + READ_BUDGET_MS;
  const reader = siteReader({ maxCrawlDelayMs: KNOWLEDGE_MAX_CRAWL_DELAY_MS });
  const home = await reader.page(url, notAfter);
  if (home.html === null) return failed(readFailureWords(home.code ?? `READER_HTTP_${home.status}`));
  const first = keptPage(home.html, p.business, false); // C600 fix 2b: a demo prospect is never on funding; what readPage keeps; the home page's links are read from the same answer
  const reads = [first.body ? { url: home.final_url, ...first } : null];
  for (const link of siteLinks(home.final_url, parsePage(home.final_url, home.html).links)) {
    const read = await readPage(reader, link, p.business, notAfter, false);
    reads.push(read.ok ? read : null);
  }
  const pages = reads.filter((r) => r !== null);
  if (pages.length === 0) return failed(readFailureWords("KNOWLEDGE_EMPTY"));
  let saved = 0;
  for (const page of pages) {
    const { error } = await p.supabase.rpc("receptionist_knowledge_save", {
      p_client_id: p.clientId,
      p_id: null as unknown as number,
      p_kind: "page",
      p_title: page.title as string,
      p_question: null as unknown as string,
      p_body: page.body,
      p_source_url: page.url,
      p_refresh: "never",
      p_on: true,
    });
    if (error) console.error("demo pre-fill: a page was not saved", { code: error.code, clientId: p.clientId });
    else saved++;
  }

  // the model, under the demo client's own guard
  const db = scopedDb(createAdminSupabase(), p.clientId);
  const ai = await db.rpc("ai_step_facts", {});
  if (ai.error) throw new Error(`could not read the AI add-on (${ai.error.code})`);
  const blocked = aiBlocked(false, ai.data as AiFacts | null, "demo_line");
  if (blocked) {
    const words = blocked === "AI_CAP_REACHED" ? "This demo's monthly limit is reached." : blocked === "AI_OFF" ? "AI is off for this demo."
      : blocked === jobOffCode("demo_line") ? jobOffWords("demo_line") : "This demo can't pick out facts."; // item 12: the Demo line's job off
    return failed(words, saved);
  }
  if (!aiConfigured()) return failed("Picking out facts is not set up on this server.", saved);
  const spent = async (usage: { model: string; costMicrocents: number }) => {
    const added = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
    if (added.error) throw new Error(`could not count the AI use (${added.error.code})`);
  };
  let text = "";
  for (const page of pages) text += `${text ? "\n\n" : ""}Page${page.title ? ` "${page.title}"` : ""}:\n${page.body}`;
  try {
    // funding: false: a demo prospect's own website pages, before any client record exists
    const out = await runAiStructured({ kind: "site_facts", system: SYSTEM, input: JSON.stringify({ business: p.business, pages: text.slice(0, DATA_MAX) }), schema: RAW_FACTS, funding: false, timeoutMs: AI_TIMEOUT_MS, run: aiRun(db, "site_facts") });
    await spent(out);
    const facts = keptFacts(out.output, p.business);
    const empty = facts.hours.length === 0 && facts.services.length === 0 && facts.area === null;
    return empty ? failed("No hours, services or area were found on it.", saved) : { facts, pages: saved, problem: null };
  } catch (failure) {
    if (!(failure instanceof AiError)) throw failure;
    if (failure.usage) await spent(failure.usage);
    console.error("demo pre-fill: no facts", { code: failure.code, clientId: p.clientId });
    return failed("The pages couldn't be read for facts. Try again later, or fill in the form.", saved);
  }
}
