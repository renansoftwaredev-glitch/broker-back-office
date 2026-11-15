// Grant intelligence Task 22 (Review Focus 4; R1): is a grant staff enter by hand already in the Grant Finder? It is when a record the agency
// reads (a public one, or the agency's own: never another agency's) has the same official page, host and path, or the same opportunity
// number from the same funder or the same host (fix wave B, Minor 2: two funders can use one number; the form offers "Add anyway" for such
// a match). The agency's own rejected records do not count, so a grant rejected in review can be added again, corrected (fix round 1, I-2).
// The exact addresses are read first, then the database narrows the wider candidates (ILIKE, wildcards escaped, at most 200), and the key
// decides each one exactly.
import { dbFailure, type Supabase } from "@/lib/actions/common";
import { plainText } from "./search";

/** The host lower-cased without "www." and the path without its trailing slash, with no query or fragment; "" for no address. */
export function duplicateKey(url: string): string {
  if (!URL.canParse(url)) return "";
  const u = new URL(url);
  return `${u.host.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
}

const literal = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const host = (url: string) => duplicateKey(url).split("/")[0]!;
const funder = (name: string | null | undefined) => plainText(name).toLowerCase();

export type Duplicate = { id: number; title: string; by: "page" | "number" };

/** The records the agency reads that match the official address, or the opportunity number with the same funder or host; first found first, each once. */
export async function findDuplicates(
  supabase: Supabase,
  input: { official_url: string; opportunity_number?: string | null; funder_name?: string | null; agency_id: number },
): Promise<Duplicate[]> {
  const mine = `owner_agency_id.is.null,and(owner_agency_id.eq.${input.agency_id},review_state.neq.rejected)`;
  const key = duplicateKey(input.official_url);
  const number = input.opportunity_number?.trim() ?? "";
  const read = () => supabase.from("grant_opportunities").select("id, title, funder_name, official_url").or(mine);
  const none = { data: [], error: null };
  // the page's own addresses, with and without www. and a trailing slash: found whatever the wider read's cap leaves out (fix round 1, Minor 10)
  const exact = key ? ["", "www."].flatMap((www) => [`https://${www}${key}`, `https://${www}${key}/`]) : [];
  const [byExact, byUrl, byNumber] = await Promise.all([
    key ? read().in("official_url", exact).order("id").limit(20) : none,
    key ? read().ilike("official_url", `%${literal(key)}%`).order("id").limit(200) : none,
    number ? read().ilike("opportunity_number", literal(number)).order("id").limit(20) : none,
  ]);
  for (const r of [byExact, byUrl, byNumber]) if (r.error) throw dbFailure(r.error, "check the Grant Finder for this grant");
  const found = new Map<number, Duplicate>();
  for (const r of [...(byExact.data ?? []), ...(byUrl.data ?? [])]) if (duplicateKey(r.official_url) === key) found.set(r.id, { id: r.id, title: plainText(r.title), by: "page" });
  const same = (r: { funder_name: string | null; official_url: string }) =>
    (funder(input.funder_name) !== "" && funder(r.funder_name) === funder(input.funder_name)) || (key !== "" && host(r.official_url) === host(input.official_url));
  for (const r of byNumber.data ?? []) if (!found.has(r.id) && same(r)) found.set(r.id, { id: r.id, title: plainText(r.title), by: "number" });
  return [...found.values()];
}
