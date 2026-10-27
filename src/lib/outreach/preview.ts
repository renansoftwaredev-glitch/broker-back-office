// Task R6a-7 (spec "How a run moves": Draft's preview; Screen decision 5; Ruling EN458): the New run preview. It runs the pipeline's free
// steps on up to 50 [A] of the run's next candidates and writes nothing: no lead, company, light audit, seen key or count. Each business
// goes through what findDay's checkBusiness does, in its order (cleaned out, no site of its own, a word outreach never uses, the free
// pre-screen, its own site confirmed, its licence, its published address with MX, a published main line, the lead-generation look), then
// the tier is read from the same site rules the light audit runs (siteFindings), on the pages already read, instead of starting a light
// audit. Paid data is R6a-9's (carry C229): nothing paid exists to run.
// ponytail: the preview repeats checkBusiness's order without its writes and retries (a lookup that could not tell, or a read its time cut
// short, is "not checked yet"); the integration test holds the two to the same verdicts on the Tampa fixture day. Share one function if they
// ever drift.
import "server-only";
import { DbError } from "@/lib/automation/errors";
import { detect } from "@/lib/business-audit/fingerprints";
import { isSharedHost } from "@/lib/business-audit/hosts";
import { phoneKey } from "@/lib/business-audit/live";
import { normaliseAuditUrl, siteHost } from "@/lib/business-audit/parse";
import { isPlatformHost, type Reader } from "@/lib/business-audit/reader";
import type { ContractFindingV2 } from "@/lib/business-audit/server";
import { auditServices } from "@/lib/business-audit/services";
import { siteFindings } from "@/lib/business-audit/site-rules";
import { READER_TIMEOUT_MS } from "@/lib/business-audit/thresholds";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { dedupe, siteOf } from "./dedupe";
import type { DidntMakeItReason } from "./pipeline";
import { findAddresses } from "./site/addresses";
import { confirmOwnSite } from "./site/confirm";
import { type Dns, hasMx, systemDns } from "./site/mx";
import { prescreen } from "./site/prescreen";
import { readSitePages } from "./site/read";
import { type Hook, type Strength, tierOf } from "./tiers";
import { restrictedLead } from "./words";

export const PREVIEW_MAX = 50; // [A] Screen decision 5: candidates a preview looks at
const PREVIEW_MS = 45_000; // [A] what a preview may take, inside the request
const PARALLEL = 4; // as the pipeline: different sites, each with its own one-second gap

export type PreviewLead = { name: string; trade: string; city: string | null; strength: Strength; hook: Hook | null; licensed: boolean };
export type Preview = {
  candidates: number; // businesses looked at (records of one business count once)
  finish: PreviewLead[]; // would reach Ready to approve
  flagged: number; // would wait in Check these for a person
  didnt: Partial<Record<DidntMakeItReason, number>>;
  unchecked: number; // left when the preview's time ran out, or a lookup could not tell
  skipped: "OB017" | null; // the area is in Texas while Texas is off
};

type Licence = { number: string; by: "phone" | "name" };
type Candidate = {
  id: number; name: string; category: string; address: string | null; city: string | null; postal: string | null; phone_e164: string | null; website: string | null; domain: string | null;
  drop_reason: DidntMakeItReason | null; licences: Licence[] | null;
};
type Verdict = { finish: PreviewLead } | { didnt: DidntMakeItReason } | { flagged: true } | { unchecked: true };

// A business's verdict on the free steps (checkBusiness's order, nothing written).
async function examine(group: Candidate[], minStrength: number, reader: Reader, dns: Dns, deadline: number): Promise<Verdict> {
  if (Date.now() >= deadline) return { unchecked: true };
  const rec = group[0]!;
  const cleaned = group.map((r) => r.drop_reason).find((r) => r !== null);
  if (cleaned) return { didnt: cleaned };
  const website = siteOf(group);
  const start = website ? normaliseAuditUrl(website) : null;
  if (!start || isSharedHost(new URL(start).hostname) || isPlatformHost(new URL(start).hostname)) return { didnt: "no_site" };
  const host = siteHost(start);
  if (restrictedLead({ name: rec.name, domain: host })) return { didnt: "restricted_word" };

  let cut = false;
  const until = deadline - READER_TIMEOUT_MS;
  const mark = <T extends { code: string | null }>(r: T): T => {
    if (r.code === "READER_DEFERRED") cut = true;
    return r;
  };
  const read: Reader = { robots: async (origin) => mark(await reader.robots(origin, until)), page: async (url) => mark(await reader.page(url, until)) };
  const screened = await prescreen(start, read, dns);
  if (cut) return { unchecked: true };
  if (!screened.ok) {
    if (screened.reason === "national_brand") return { didnt: "national_brand" };
    if (screened.reason === "dns_unknown") return { unchecked: true };
    return { didnt: screened.phoneOnly ? "refused_reader" : "dead_site" };
  }
  const pages = await readSitePages(start, read);
  if (cut) return { unchecked: true };
  if (pages.length === 0) return { didnt: "dead_site" };
  const phones = [...new Set(group.map((r) => r.phone_e164 && phoneKey(r.phone_e164)).filter((p): p is string => !!p))];
  const licences = group.flatMap((r) => r.licences ?? []);
  if (!(phones.length ? phones : [undefined]).some((phone10) => confirmOwnSite(pages, { phone10, licenceNumbers: licences.map((l) => l.number), host }))) return { didnt: "wrong_site" };
  const licence = licences.find((l) => confirmOwnSite(pages, { licenceNumbers: [l.number], host })) ?? licences.find((l) => l.by === "phone") ?? null;

  const found = findAddresses(pages);
  let address: DidntMakeItReason | null = found.notice === "email" ? "notice" : found.addresses.length === 0 ? "no_address" : "no_mx";
  if (address === "no_mx") {
    const answers = await Promise.all([...new Set(found.addresses.map((a) => a.domain))].map((d) => hasMx(d, dns)));
    if (answers.includes(true)) address = null;
    else if (answers.includes(null)) return { unchecked: true };
  }
  const recordPhone = group.map((r) => r.phone_e164).find((p) => p);
  if (!recordPhone && !pages.flatMap((p) => p.tel).map(phoneKey).some((k) => k !== null)) return { didnt: "no_phone" };
  if (screened.flagged === "leadgen" && licence === null) return address ? { didnt: "lead_gen" } : { flagged: true };

  // the tier the light audit would give, from the same site rules on the pages read
  const at = new Date().toISOString();
  const findings = siteFindings({
    pages, partial: [], capturedAt: at, detections: detect(pages, []), pack: null, googlebotBlocked: false,
    https: { used: pages[0]!.url.startsWith("https:"), certificate_ok: true, redirects_to_https: null, hsts: false },
  }).filter((f) => f.kind === "lack").map((f, i) => ({ id: i, key: f.key, origin: "automatic", mode: "light", stale: false }) as unknown as ContractFindingV2);
  const tier = tierOf(findings, []);
  if (tier.strength < minStrength) return { didnt: "below_tier" };
  if (address) return { didnt: address };
  return { finish: { name: rec.name, trade: rec.category, city: rec.city, strength: tier.strength, hook: tier.hook, licensed: licence !== null } };
}

/** The run's preview: its next candidates of its current area (at most 50), through the free steps, with nothing written. */
export async function previewRun(db: ScopedDb, runId: number, opts: { reader?: Reader; dns?: Dns; deadline?: number } = {}): Promise<Preview> {
  const preview: Preview = { candidates: 0, finish: [], flagged: 0, didnt: {}, unchecked: 0, skipped: null };
  const run = await db.select("outbound_runs", "min_strength").eq("id", runId).maybeSingle();
  if (run.error) throw new DbError("read the run", run.error.code);
  if (!run.data) throw new DbError("read the run", "42501");
  const { data, error } = await db.rpc("outbound_candidates", { p_run_id: runId, p_limit: PREVIEW_MAX });
  if (error?.code === "OB017") return { ...preview, skipped: "OB017" };
  if (error) throw new DbError("read the candidates", error.code);
  const groups = dedupe((data ?? []) as unknown as Candidate[]);
  preview.candidates = groups.length;
  const reader = opts.reader ?? auditServices().reader;
  const dns = opts.dns ?? systemDns();
  const deadline = opts.deadline ?? Date.now() + PREVIEW_MS;
  const minStrength = (run.data as { min_strength: number }).min_strength;
  for (let i = 0; i < groups.length; i += PARALLEL) {
    for (const verdict of await Promise.all(groups.slice(i, i + PARALLEL).map((g) => examine(g, minStrength, reader, dns, deadline)))) {
      if ("finish" in verdict) preview.finish.push(verdict.finish);
      else if ("didnt" in verdict) preview.didnt[verdict.didnt] = (preview.didnt[verdict.didnt] ?? 0) + 1;
      else if ("flagged" in verdict) preview.flagged += 1;
      else preview.unchecked += 1;
    }
  }
  return preview;
}
