// NSF Award Search (spec §5.3, Phase 3 Task 12): adds the program element (progEleCode) and the expected total (estimatedTotalAmt) to an
// award already stored, by one call by award id (USAspending's Award ID of an NSF award is the NSF award number). Keyless. Field names and
// value forms are the live API's, recorded 2026-11-16 (tests/fixtures/grants/nsf, LIVE CHECK 3 in the Task 12 report). The API ignores
// printFields, so every answer carries the abstract and PI and program-officer contacts: nothing but the two fields is read or returned. The
// answer is parsed with zod before mapping, and one that does not parse throws. One client sends at most 1 request a second and none in
// NSF's scheduled downtime (a call then fails NSF_AWARDS_DOWN); 429, 5xx and network failures are retried through callSource.
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { testBase } from "@/lib/connectors/test-override";
import { callSource, type Pace } from "./source-call";

const ORIGIN = "https://api.nsf.gov";
const TIMEOUT_MS = 15_000;
const HEADERS = { "User-Agent": "TrifectaCRM-grants/1.0" };
const AWARD_NUMBER = /^\d{7}$/; // every NSF award id seen live: 2550729 and all those of the LIVE CHECK 3 searches, from 1967's 5900050 on
const DOLLARS = /^\d+(\.\d{1,2})?$/; // estimatedTotalAmt is a string of whole dollars ("1244469", live)
const PROGRAM_ELEMENT_MAX = 200; // grant_awards.program_element

const Award = z.object({ id: z.string(), progEleCode: z.string().nullish(), estimatedTotalAmt: z.string().nullish() });
// An unknown id is a 200 with an empty list; an error is a 200 with serviceNotification instead of award (both live)
const Answer = z.object({ response: z.object({ award: z.array(Award) }) });

export type NsfFields = { program_element: string | null; amount_total_cents: number | null };

/** What NSF's answer adds to the award `awardNumber`; null when the answer holds no award with that id. Throws a shape change when it does not parse. */
export function mapAward(data: unknown, awardNumber: string): NsfFields | null {
  const parsed = Answer.safeParse(data);
  if (!parsed.success) throw new ProviderError("NSF_AWARDS_SHAPE", 200, true, null);
  const award = parsed.data.response.award.find((a) => a.id === awardNumber);
  if (!award) return null;
  const element = award.progEleCode?.trim() ?? ""; // kept as NSF writes it, several codes included ("199800, 252Y00", live)
  const total = award.estimatedTotalAmt?.trim() ?? "";
  const cents = DOLLARS.test(total) ? Math.round(Number(total) * 100) : null;
  return {
    program_element: element !== "" && element.length <= PROGRAM_ELEMENT_MAX ? element : null,
    amount_total_cents: cents !== null && Number.isSafeInteger(cents) ? cents : null,
  };
}

const NEW_YORK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });

/** True from Friday 22:00 to Sunday 12:00 New York time: NSF's scheduled downtime ("10PM Friday through 12PM Sunday", its API page, 2026-11-16). */
export function nsfDown(now: Date): boolean {
  const parts = Object.fromEntries(NEW_YORK.formatToParts(now).map((p) => [p.type, p.value]));
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return parts.weekday === "Sat" || (parts.weekday === "Fri" && minute >= 22 * 60) || (parts.weekday === "Sun" && minute < 12 * 60);
}

export function nsfAwards(opts: { fetchImpl?: typeof fetch; now?: () => Date } = {}) {
  const now = opts.now ?? (() => new Date());
  const pace: Pace = { next: 0 }; // shortcut: each client keeps its own second; one sync job holds one client, so share one if jobs ever run side by side
  return {
    /**
     * The fields NSF adds to the award with this number, or null only when NSF has no such award. While nsfDown is true it fails
     * NSF_AWARDS_DOWN (not reached: nothing is sent) without a request (ruling T12-e). `deadline` (epoch ms): no call or wait runs past it.
     */
    async byId(awardNumber: string, deadline?: number): Promise<NsfFields | null> {
      if (!AWARD_NUMBER.test(awardNumber)) throw new RangeError("An NSF award number is seven digits.");
      if (nsfDown(now())) throw new ProviderError("NSF_AWARDS_DOWN", null, false, null);
      // the override is refused in production when set (Task 89)
      const data = await callSource("nsf_awards", `${testBase("NSF_AWARDS_BASE_URL") ?? ORIGIN}/services/v1/awards.json?id=${awardNumber}`,
        { method: "GET", headers: HEADERS }, { timeoutMs: TIMEOUT_MS, deadline, fetchImpl: opts.fetchImpl, pace });
      return mapAward(data, awardNumber);
    },
  };
}
