import "server-only";
// Phase 3 Task 13 (spec §4.1, §4.3, §5.1 to §5.3, §9.2, §15.5; F4; rulings T10-e, T10-g, T11-e, T12-e): one step of an Assistance Listing's
// award sync. Payload { listing, phase, n }, dedupe key sync_awards:<listing>:<phase>:<n> (each follow-on job has a new n, so the running
// job's key never swallows it); the later steps carry listed_at (the pass's start), capped and their cursor (after, an award id).
//  * list: page n + 1 of the listing's grants signed in the last AWARD_FISCAL_YEARS fiscal years, 100 a page, newest first. The page's
//    agencies are seeded as funders first (carry 8), then each record is upserted with USAspending's origin (a list upsert ignores the detail
//    keys, carry 4). The next page is queued until AWARD_LIST_MAX awards are read or there is no next page; then detail 0, capped when a
//    sixth page existed. listed_at is the first list job's start on the database's clock (its claim), before any upsert of the pass (carry 1).
//  * detail: 25 awards of the listing not yet read in full, after the cursor, one USAspending request a second (paced here; NIH and NSF pace
//    inside their clients), each upserted with its detail keys only and without a null total, so NSF's is never blanked (carry 5). While any
//    remain, detail n + 1; then enrich 0 when grant_award_enrich_due lists an award, otherwise the listing is done.
//  * enrich: up to 25 of those awards, each by its own source (NIH RePORTER by project number, NSF Award Search by id), added with that
//    source's own origin, so a record with no stored award of its origin is counted and dropped (carry 9). A number the client refuses
//    (RangeError, nothing sent) is skipped and counted (carry 10), as is the source's "no such award". In NSF's downtime nothing is sent to it:
//    enrich n + 1 waits for the window's end (carry 11). While any remain, enrich n + 1; then the listing is done.
//  * The last job calls grant_award_listing_done: detail_done_at, capped, and the links of every grant holding the listing.
// A source the platform owner has not approved is never called: USAspending's ends a list or detail job failed (source_not_approved, so
// grant_job_failed tells owners and admins); NIH's or NSF's leaves its awards without additions. Any other failure of a source shows it
// failing (sourceFailed) and the job retries with the backoff; its final failure tells the job's client's owners and admins once a day
// (grant_job_failed). NIH and NSF only add fields (spec §5.2, §5.3), so when their failure ends an enrich job the listing is still done first:
// the award records and their links never wait on an addition. NSF's error notice (a 200, NSF_AWARDS_SHAPE) is such a failure (carry 12).
// One client per source serves every job this handler runs, so each keeps its 1 request a second (carry 14). Safe to run twice: the same
// record upserted again changes nothing, and a queued step is deduped. Logs hold codes, ids and counts only.
import { ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { nihReporter } from "../awards/nih-reporter";
import type { NormalizedAward } from "../awards/normalized";
import { nsfAwards, nsfDown } from "../awards/nsf-awards";
import { type AwardDetail, usaspending } from "../awards/usaspending";
import { type Origin, originFor, setSourceState, sourceFailed } from "../sources";
import { JOB_MAX_ATTEMPTS } from "./backoff";
import { type Admin, enqueueGrantJob, type GrantJobHandler, JobError } from "./queue";

/** Spec §5.1 [A]: the newest 500 awards of the last five fiscal years per listing. */
export const AWARD_LIST_MAX = 500;
export const AWARD_FISCAL_YEARS = 5;
const PAGE_SIZE = 100; // usaspending.ts's page
const BATCH = 25; // details or additions a job
const GAP_MS = 1_000; // one USAspending request a second (spec §5.1)
const ROOM_MS = 5_000; // no request is started with less than this left before the run's deadline: the step goes on in the next job
const LISTING = /^\d{2}\.\d{3}$/;
const PHASES = ["list", "detail", "enrich"] as const;
type Step = { listing: string; phase: (typeof PHASES)[number]; n: number; listed_at?: string; capped?: boolean; after?: number };
type Addition = "nih_reporter" | "nsf_awards";

const dbError = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);
const refused = (code: string | undefined) => /^(2[23]|P0002)/.test(code ?? ""); // a record the database will not take: skipped, never retried
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

function stepOf(p: Record<string, unknown>): Step {
  const bad = new JobError("bad_payload", false);
  const { listing, phase, n } = p;
  if (typeof listing !== "string" || !LISTING.test(listing) || !PHASES.includes(phase as Step["phase"]) || !isCount(n)) throw bad;
  const step: Step = { listing, phase: phase as Step["phase"], n };
  if (phase === "list" && n === 0) return step;
  if (typeof p.listed_at !== "string" || Number.isNaN(Date.parse(p.listed_at))) throw bad;
  if (phase === "list") return { ...step, listed_at: p.listed_at };
  if (typeof p.capped !== "boolean" || !isCount(p.after)) throw bad;
  return { ...step, listed_at: p.listed_at, capped: p.capped, after: p.after };
}

// The federal fiscal year of `at` (October on is the next year's) and the four before it, oldest first.
function fiscalYears(at: Date): number[] {
  const year = at.getUTCFullYear() + (at.getUTCMonth() >= 9 ? 1 : 0);
  return Array.from({ length: AWARD_FISCAL_YEARS }, (_, i) => year - AWARD_FISCAL_YEARS + 1 + i);
}

// The first 10-minute step after `from` outside NSF's downtime (the window is at most 38 hours).
function nsfUp(from: Date): Date {
  let at = from.getTime();
  for (let i = 0; i < 300 && nsfDown(new Date(at)); i++) at += 600_000;
  return new Date(at);
}

const usable = async (admin: Admin, key: string): Promise<boolean> => {
  const { data, error } = await admin.rpc("grant_source_usable", { p_key: key });
  if (error) throw dbError("read a source's approval", error);
  return data === true;
};

/**
 * Carry 8 (spec §4.1): the funders a page's agencies and sub-agencies name, before its awards are upserted, so every award gets its funder
 * on the first pass. A name USAspending has a code for is known; else a funder of that exact name (a live one first: "Department of Health
 * and Human Services" is the seeded us:hhs) gets the code; else one is made (us:<slug>, a sub-agency under its agency) with the sync's origin.
 * shortcut: a name whose slug is over 60 characters gets no funder, as seedFunders; cut such slugs if a real agency needs one.
 */
async function seedAwardFunders(admin: Admin, records: readonly NormalizedAward[], origin: Origin): Promise<void> {
  const parentOf = new Map<string, string | null>(); // each name, with its agency's name for a sub-agency
  for (const r of records) if (r.awarding_agency && !parentOf.has(r.awarding_agency)) parentOf.set(r.awarding_agency, null);
  for (const r of records) {
    const sub = r.awarding_sub_agency;
    if (sub && !parentOf.has(sub)) parentOf.set(sub, r.awarding_agency && r.awarding_agency !== sub ? r.awarding_agency : null);
  }
  const names = [...parentOf.keys()].filter((name) => name.length <= 200); // grant_funder_codes.code
  if (names.length === 0) return;
  const { data: codes, error } = await admin.from("grant_funder_codes").select("code, funder_id").eq("source_key", "usaspending").in("code", names);
  if (error) throw dbError("read the funder codes", error);
  const known = new Map(codes.map((c) => [c.code, c.funder_id]));
  const missing = names.filter((name) => !known.has(name));
  if (missing.length === 0) return;
  const { data: named, error: namedError } = await admin.from("grant_funders").select("id, name, data_origin").in("name", missing).order("id");
  if (namedError) throw dbError("read the funders", namedError);
  const byName = new Map<string, number>();
  for (const f of [...named].sort((a, b) => Number(b.data_origin === "live") - Number(a.data_origin === "live"))) if (!byName.has(f.name)) byName.set(f.name, f.id);
  // agencies first, so a sub-agency made on this page finds its parent
  for (const name of missing.sort((a, b) => Number(parentOf.get(a) !== null) - Number(parentOf.get(b) !== null))) {
    let id = byName.get(name);
    if (id === undefined) {
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      if (slug.length < 2 || slug.length > 60) continue;
      const parent = parentOf.get(name) == null ? undefined : known.get(parentOf.get(name) as string);
      const { data, error: upsertError } = await admin.rpc("grant_funder_upsert", {
        p: { funder_key: `us:${slug}`, name: name.slice(0, 300), kind: parentOf.get(name) == null ? "federal_agency" : "federal_subagency",
             ...(parent === undefined ? {} : { parent_funder_id: parent }), ...origin },
      });
      if (upsertError) throw dbError("save a funder", upsertError);
      id = data;
    }
    const { error: setError } = await admin.rpc("grant_funder_code_set", { p_source_key: "usaspending", p_code: name, p_funder_id: id });
    if (setError) throw dbError("save a funder code", setError);
    known.set(name, id);
  }
}

/** The handler, with its clock and USAspending's gap as test seams; production registers syncAwards (the real clock, 1 s). */
export function syncAwardsWith(deps: { now?: () => Date; gapMs?: number } = {}): GrantJobHandler {
  const now = deps.now ?? (() => new Date());
  const gap = deps.gapMs ?? GAP_MS;
  const usa = usaspending();
  const nih = nihReporter();
  const nsf = nsfAwards({ now });
  let usaNext = 0; // the earliest time the next USAspending request may start
  const paced = async <T>(call: () => Promise<T>): Promise<T> => {
    if (usaNext > Date.now()) await sleep(usaNext - Date.now());
    try {
      return await call();
    } finally {
      usaNext = Date.now() + gap; // from the call's end, so a retry inside callSource counts too
    }
  };

  return async (job, { admin, deadline }) => {
    const step = stepOf(job.payload);
    const { listing } = step;
    const usaOrigin = originFor("USASPENDING_BASE_URL");
    const queue = (next: Step, runAfter?: Date) =>
      enqueueGrantJob(admin, { kind: "sync_awards", payload: next, clientId: job.client_id, dedupeKey: `sync_awards:${listing}:${next.phase}:${next.n}`, runAfter });
    const done = async () => {
      const { error } = await admin.rpc("grant_award_listing_done", {
        p: { listing, capped: step.capped ?? false, listed_at: step.listed_at ?? null, ...usaOrigin } as Json,
      });
      if (error) throw dbError("finish an award listing", error);
      await setSourceState(admin, "usaspending", { status: "available", success: true });
    };

    if (step.phase === "enrich") {
      const { data: due, error } = await admin.rpc("grant_award_enrich_due", { p_listing: listing, p_after: step.after!, p_limit: BATCH + 1 });
      if (error) throw dbError("list the awards to add to", error);
      const approved = new Map<Addition, boolean>();
      const counts = new Map<Addition, { unmatched: number; notFound: number; skipped: number; unapproved: number; refused: number }>();
      const count = (source: Addition, what: "unmatched" | "notFound" | "skipped" | "unapproved" | "refused") => {
        const c = counts.get(source) ?? { unmatched: 0, notFound: 0, skipped: 0, unapproved: 0, refused: 0 };
        c[what]++;
        counts.set(source, c);
      };
      const read = new Set<Addition>(); // the sources that answered a call in this job
      let after = step.after!;
      let more = due.length > BATCH;
      // the counts logged and each source that answered shown available, before any way this job ends but a failure (review M-3)
      const report = async () => {
        for (const [source, c] of counts) console.warn("grants awards: additions not stored", { listing, source, ...c });
        for (const source of read) await setSourceState(admin, source, { status: "available", success: true });
      };
      const waitForNsf = async () => {
        await report();
        await queue({ ...step, n: step.n + 1, after }, nsfUp(now()));
      };
      for (const award of due.slice(0, BATCH)) {
        const source = award.source as Addition;
        if (Date.now() + GAP_MS + ROOM_MS > deadline) {
          more = true;
          break;
        }
        if (!approved.has(source)) approved.set(source, await usable(admin, source));
        if (!approved.get(source)) {
          count(source, "unapproved");
          after = award.id;
          continue;
        }
        if (source === "nsf_awards" && nsfDown(now())) return waitForNsf();
        let fields: Record<string, unknown> | null;
        try {
          fields = source === "nih_reporter" ? await nih.byProjectNumber(award.award_number, deadline) : await nsf.byId(award.award_number, deadline);
        } catch (error) {
          if (error instanceof RangeError) {
            count(source, "skipped");
            after = award.id;
            continue;
          }
          // NSF's downtime as the client's backstop, then a wait for the client's second that the deadline cut short: nothing was sent
          if (error instanceof ProviderError && error.code === "NSF_AWARDS_DOWN") return waitForNsf();
          if (error instanceof ProviderError && !error.reached && error.code.endsWith("_TIMEOUT")) {
            more = true;
            break;
          }
          const failure = await sourceFailed(admin, source, error);
          if (!failure.retryable || job.attempts > JOB_MAX_ATTEMPTS) await done(); // the job's last try: the listing does not wait on it
          throw failure;
        }
        read.add(source); // it answered, "no such award" included
        if (fields === null) count(source, "notFound");
        else {
          const origin = originFor(source === "nih_reporter" ? "NIH_REPORTER_BASE_URL" : "NSF_AWARDS_BASE_URL");
          const { data: added, error: addError } = await admin.rpc("grant_award_enrich", {
            p: { award_number: award.award_number, source, data_origin: origin.data_origin, ...fields } as Json,
          });
          if (addError && !refused(addError.code)) throw dbError("add to an award", addError);
          if (addError) count(source, "refused");
          else if (!added) count(source, "unmatched");
        }
        after = award.id;
      }
      await report();
      if (more) return void (await queue({ ...step, n: step.n + 1, after }));
      return done();
    }

    // GR029's gate: no request before the platform owner approves the source (owners and admins are told, as for official documents)
    if (!(await usable(admin, "usaspending"))) throw new JobError("source_not_approved", false);

    if (step.phase === "list") {
      let listedAt = step.listed_at;
      if (listedAt === undefined) {
        const { data, error } = await admin.from("grant_jobs").select("started_at").eq("id", job.id).single();
        if (error) throw dbError("read the job's start", error);
        if (!data.started_at) throw new JobError("bad_payload", false);
        listedAt = data.started_at;
      }
      let page: Awaited<ReturnType<typeof usa.list>>;
      try {
        page = await paced(() => usa.list(listing, step.n + 1, fiscalYears(now()), deadline));
      } catch (error) {
        throw await sourceFailed(admin, "usaspending", error);
      }
      if (page.skipped > 0) console.error("grants awards: rows skipped", { listing, page: step.n + 1, skipped: page.skipped });
      try {
        await seedAwardFunders(admin, page.records, usaOrigin);
      } catch {
        // a funder problem never stalls the sync: those awards get no funder until a later pass seeds it
        console.error("grants awards: funders not seeded", { listing, page: step.n + 1, code: "funder_seed_failed" });
      }
      let saved = 0;
      for (const record of page.records) {
        const { error } = await admin.rpc("grant_award_upsert", { p: { ...record, ...usaOrigin } as Json });
        if (error && !refused(error.code)) throw dbError("save an award", error);
        if (error) console.error("grants awards: a record was refused", { listing, sourceId: record.source_id, code: error.code });
        else saved++;
      }
      // every record of a page refused is a change in our mapping or their shape: the source shows failing
      if (page.records.length > 0 && saved === 0) throw await sourceFailed(admin, "usaspending", new JobError("shape", true));
      const pages = step.n + 1;
      if (page.hasNext && pages < AWARD_LIST_MAX / PAGE_SIZE) return void (await queue({ listing, phase: "list", n: pages, listed_at: listedAt }));
      return void (await queue({ listing, phase: "detail", n: 0, listed_at: listedAt, capped: page.hasNext, after: 0 }));
    }

    const { data: rows, error } = await admin
      .from("grant_awards")
      .select("id, source_id")
      .contains("assistance_listings", [listing])
      .is("detail_retrieved_at", null)
      .gt("id", step.after!)
      .order("id")
      .limit(BATCH + 1);
    if (error) throw dbError("list the awards to read in full", error);
    let after = step.after!;
    let more = rows.length > BATCH;
    let missing = 0;
    for (const row of rows.slice(0, BATCH)) {
      if (Math.max(Date.now(), usaNext) + ROOM_MS > deadline) {
        more = true;
        break;
      }
      let detail: AwardDetail | null;
      try {
        detail = await paced(() => usa.detail(row.source_id, deadline));
      } catch (failure) {
        if (!(failure instanceof RangeError)) throw await sourceFailed(admin, "usaspending", failure);
        detail = null; // an id USAspending could not have given: never asked for
      }
      if (detail === null) missing++;
      else {
        const { amount_total_cents: total, ...fields } = detail;
        const { error: saveError } = await admin.rpc("grant_award_upsert", {
          p: { source_id: row.source_id, detail: true, ...fields, ...(total === null ? {} : { amount_total_cents: total }) } as Json,
        });
        if (saveError && !refused(saveError.code)) throw dbError("save an award's detail", saveError);
        if (saveError) console.error("grants awards: a detail was refused", { listing, awardId: row.id, code: saveError.code });
      }
      after = row.id;
    }
    if (missing > 0) console.warn("grants awards: details not found", { listing, missing });
    if (more) return void (await queue({ ...step, n: step.n + 1, after }));
    const { data: due, error: dueError } = await admin.rpc("grant_award_enrich_due", { p_listing: listing, p_after: 0, p_limit: 1 });
    if (dueError) throw dbError("list the awards to add to", dueError);
    if (due.length > 0) return void (await queue({ ...step, phase: "enrich", n: 0, after: 0 }));
    return done();
  };
}

export const syncAwards = syncAwardsWith();
