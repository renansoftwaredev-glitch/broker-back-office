// Grant writer Phase 4 Task 21 (spec §5.5, §14, §15.6): what an export is made from. The manifest names the rows (versions, budget, input,
// sign-offs), the renderer and the fixed time; ExportRows is those rows as plain data, loaded by the caller (Task 22) under the member's
// session. Same manifest and rows, same bytes: nothing here reads the clock. Pure.
import { canonicalJson } from "@/lib/grants/research/cache-key";
import { sha256Hex } from "@/lib/grants/research/split";
import type { BudgetLine } from "../budget/lines";
import type { WriterInputV1 } from "../contract/packet-v1";
import type { SectionBody } from "../draft/body";
import type { Flag } from "../draft/check";
import type { ComplianceState } from "../review/compliance";
import type { Limit } from "../plan/skeleton";

export const RENDERER_VERSION = "grants-export-1";
export type ExportPurpose = "internal_draft" | "client_package";
export type DataOrigin = "live" | "fixture" | "simulated";
export type Manifest = {
  purpose: ExportPurpose;
  format: "docx" | "pdf" | "zip"; // an internal draft is one DOCX or PDF, a client package one ZIP (spec §15.1)
  proposalId: number;
  inputId: number;
  versionIds: number[];
  budgetId: number | null;
  signoffIds: number[];
  dataOrigin: DataOrigin;
  createdAt: string; // ISO time: the files' own dates, never the clock
  rendererVersion: typeof RENDERER_VERSION;
};

export type ExportSection = { id: number; title: string; required: boolean; limit: Limit | null; currentVersionId: number | null };
export type ExportVersion = { id: number; sectionId: number; inputId: number; action: string; body: SectionBody; bodyHash: string; flags: Flag[] };
export type ExportBudgetLine = BudgetLine & { position: number; description: string; quantityUnit: string | null; justification: string | null };
export type ExportSignoff = {
  id: number;
  kind: "internal_review_passed" | "professional_reviewed" | "professional_waived" | "hand_checks_done" | "client_release_approved";
  personName: string;
  personRole: string;
  covers: string[]; // the points or hand-check keys it covers
  recordedAt: string;
};
export type ExportRows = {
  proposalId: number;
  dataOrigin: DataOrigin; // the proposal's
  inputId: number;
  input: WriterInputV1; // the manifest's input, parsed
  inputCurrent: boolean; // the research is current (spec §10.6) when the rows are loaded
  stage: string; // the application's stage when the rows are loaded (fix round 4, review-fix3.md m-3: how the research is taken then)
  sections: ExportSection[]; // the plan, in order
  versions: ExportVersion[]; // the versions the manifest names, as stored
  budget: { id: number; lines: ExportBudgetLine[] } | null; // the manifest's budget, its lines in order
  currentBudgetId: number | null; // the proposal's current budget (grant_budgets.current), whatever the manifest names
  signoffs: ExportSignoff[]; // the sign-offs the manifest names
  handChecks: { key: string; words: string }[]; // the proposal's "Check by hand" items; the export adds its own (exportHandChecks)
  documents: ComplianceState["documents"]; // the workspace's documents (documentsOf), for the attachments
  aiRule: { rule: string; disclosureText: string | null }; // Task 23 fix round 1 (T23-c): the funder's AI rule now and its disclosure wording
  today: string; // YYYY-MM-DD: the manifest's day in the client's time zone
};

export const manifestHash = (m: Manifest): string => sha256Hex(canonicalJson(m));

/** The applicant's confirmed legal name (contract §3), or null: every export needs it. */
export function legalNameOf(input: WriterInputV1): string | null {
  const value = input.packet.client.facts.find((f) => f.fieldKey === "legal_name")?.value;
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Test data when any of the manifest, the proposal, the input or its grant is not live (spec §6.3, fail closed). */
export const isTestData = (m: Manifest, rows: ExportRows) =>
  [m.dataOrigin, rows.dataOrigin, rows.input.dataOrigin, rows.input.opportunity.dataOrigin].some((origin) => origin !== "live");
