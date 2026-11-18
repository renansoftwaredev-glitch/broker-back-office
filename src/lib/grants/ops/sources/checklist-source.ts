import { readFileSync } from "node:fs";
import type { Supabase } from "@/lib/actions/common";
import { PACKAGE_KINDS } from "../checklist";
import type { PackageKind } from "../contract";

// Contract C-4 (v1.0): where an application's checklist items come from. Phase 3's funder_research source (the approved profile's submission
// rules, with their quote) and the tests' FixtureChecklistSource come in later tasks; until then staff add items by hand with the funder's
// words and link.
export interface ChecklistSource {
  readonly kind: "staff" | "funder_research" | "fixture";
  items(db: Supabase, applicationId: number): Promise<{ title: string; kind: PackageKind; required: boolean;
                                                       citationUrl: string | null; citationQuote: string | null }[]>;
}

// The items staff added by hand, read with the member's own session (row-level security), oldest first.
export class StaffChecklistSource implements ChecklistSource {
  readonly kind = "staff";

  async items(db: Supabase, applicationId: number) {
    const { data, error } = await db
      .from("grant_package_items")
      .select("title, kind, required, citation_url, citation_quote")
      .eq("application_id", applicationId)
      .eq("source", "staff")
      .order("id");
    if (error) throw Object.assign(new Error("Could not read the checklist"), { code: error.code });
    return (data ?? []).map((r) => ({
      title: r.title,
      kind: r.kind as PackageKind, // the table's check is the PackageKind list
      required: r.required,
      citationUrl: r.citation_url,
      citationQuote: r.citation_quote,
    }));
  }
}

// The tests' stand-in for Phase 3 (C-4): the items of tests/fixtures/grants/phase3/submission-rules.json, the same for every application. It only
// produces items; inserting them as source = 'fixture' needs the seed flag (GR008), so only seed scripts and tests that set it can.
export class FixtureChecklistSource implements ChecklistSource {
  readonly kind = "fixture";

  constructor(private readonly file = "tests/fixtures/grants/phase3/submission-rules.json") {}

  async items() {
    const raw = JSON.parse(readFileSync(this.file, "utf8")) as { _note?: string; items?: unknown };
    if (!raw._note?.startsWith("TEST DATA:") || !Array.isArray(raw.items)) throw new Error(`${this.file} is not the Phase 3 fixture`);
    return raw.items.map((i: { title: string; kind: PackageKind; required: boolean; citationUrl: string | null; citationQuote: string | null }) => {
      if (!PACKAGE_KINDS.includes(i.kind)) throw new Error(`${this.file}: "${i.title}" has a kind outside the PackageKind list`);
      return { title: i.title, kind: i.kind, required: i.required, citationUrl: i.citationUrl, citationQuote: i.citationQuote };
    });
  }
}
