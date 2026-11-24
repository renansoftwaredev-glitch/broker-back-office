import { readFileSync } from "node:fs";
import type { Supabase } from "@/lib/actions/common";
import { PACKAGE_KINDS } from "../checklist";
import type { PackageKind } from "../contract";

// Contract C-4 (v1.1): where an application's checklist items come from: staff by hand, Phase 3's approved research (FunderResearchChecklistSource,
// bridge B1) and the tests' stand-in. v1.1 adds ref, the Phase 3 rule an item comes from (null for staff and fixture items).
export type ChecklistSourceItem = {
  title: string; kind: PackageKind; required: boolean; citationUrl: string | null; citationQuote: string | null; ref: number | null;
};
export interface ChecklistSource {
  readonly kind: "staff" | "funder_research" | "fixture";
  items(db: Supabase, applicationId: number): Promise<ChecklistSourceItem[]>;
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
      ref: null,
    }));
  }
}

// Bridge B1: the attachment and registration rules of the grant's current research, approved by the application's agency, built by the
// database (grant_package_research_items) with the funder's quote and page. added: already on this application's checklist. GR520 (no
// approved research) and GR521 (test research for a live application) come back as the error's code.
export class FunderResearchChecklistSource implements ChecklistSource {
  readonly kind = "funder_research";

  async items(db: Supabase, applicationId: number) {
    const { data, error } = await db.rpc("grant_package_research_items", { p_application_id: applicationId });
    if (error) throw Object.assign(new Error("Could not read the funder research"), { code: error.code });
    return (data ?? []).map((r) => ({
      title: r.title,
      kind: r.kind as PackageKind, // the database maps each rule to a PackageKind
      required: true, // an official requirement (B1-a)
      citationUrl: r.citation_url,
      citationQuote: r.citation_quote,
      ref: r.profile_item_id,
      added: r.added,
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
      return { title: i.title, kind: i.kind, required: i.required, citationUrl: i.citationUrl, citationQuote: i.citationQuote, ref: null };
    });
  }
}
