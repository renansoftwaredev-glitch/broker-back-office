"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { stripBidi } from "@/lib/bidi";
import { findSensitive } from "@/lib/funding/sensitive";
import { APPLICATION_NOT_FOUND, moveRefusal, NO_PROPOSAL, NOTE_WORDS, OUTSIDE_PLATFORM } from "@/lib/grants/writer/approve/refusals";
import { type ReleasedVersion, versionFromRelease } from "@/lib/grants/ops/version-file";
import { inputCurrent } from "@/lib/grants/writer/contract/currency";
import { parseWriterInput } from "@/lib/grants/writer/contract/packet-v1";
import { countsNow, loadComplianceState, loadExportRows, PACKAGE_SIGNOFF_KINDS, versionsHashOf } from "@/lib/grants/writer/data";
import { failureWords } from "@/lib/grants/writer/export/integrity";
import { type Manifest, RENDERER_VERSION } from "@/lib/grants/writer/export/manifest";
import { buildExport } from "@/lib/grants/writer/export/package";
import { storeClientPackage } from "@/lib/grants/writer/export/store";
import { compliance, unrejectedCritical } from "@/lib/grants/writer/review/compliance";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  ActionError, ADMIN_ONLY, attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requireClientAdmin, requiredText, type Supabase,
} from "./common";
import type { ActionResult } from "./result";

// Grant writer Phase 4 Task 23 (spec §5.5, §16; fix round 1, M5: out of grant-writing.ts, so the service role's allowance names this file
// only): sign-offs, and "Release to the client". Each refusal is read by its code and hint (approve/refusals.ts), never by the message text.

// The application through row-level security, in the client the page names, with the grant desk on that client's plan (as grant-writing.ts).
async function reachable(supabase: Supabase, clientId: number, applicationId: number): Promise<void> {
  const { data, error } = await supabase.from("grant_applications").select("client_id").eq("id", applicationId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(APPLICATION_NOT_FOUND);
  await requireModule(clientId, "grant_desk");
}

const SIGNOFF_STAGE = "Sign-offs are recorded while the application is at drafting or internal review, on the platform.";
const SIGNOFF_CHANGED = "The points or the items to check changed since the page was opened. Open it again.";
const SIGNOFF_KINDS = ["professional_reviewed", "professional_waived", "hand_checks_done"] as const;
const signoffSchema = z.object({
  client_id: recordId(),
  application_id: recordId(),
  kind: z.enum(SIGNOFF_KINDS, { error: "Choose a review, a waiver or the hand checks" }),
  person_name: requiredText("Name the person", 200),
  person_role: requiredText("Give their role or credential", 200),
  covers: z.array(z.string().min(1).max(200)).min(1, "Choose what this covers").max(200),
  note: requiredText("Say what was checked", 1000).refine((n) => n.length >= 10, "Use 10 characters or more"),
});
export type Signoff = { kind: (typeof SIGNOFF_KINDS)[number]; personName: string; personRole: string; covers: string[]; note: string };

// Records a sign-off of the application's current text and budget (spec §5.5): a grant professional's review of the points it covers,
// an owner's or admin's waiver acknowledging every point (GR113 for staff, GR112 for a waiver of fewer), or the "Check by hand" items
// ticked. It counts until the text or the budget changes (grant_writer_signoff_add binds it; ruling T14-c), or (fix wave FW-e M3) the plan.
// Fix wave FW-c: a grant professional's review is recorded by an owner or admin, as a waiver is (GR113 for staff). Fix wave FW-e M4
// (contract §8.2): refused while the research is not current (GR101), as every approval is.
export async function recordSignoff(clientId: number, applicationId: number, signoff: Signoff): Promise<ActionResult<{ signoff_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(signoffSchema, {
      client_id: clientId, application_id: applicationId, kind: signoff.kind, person_name: signoff.personName, person_role: signoff.personRole,
      covers: signoff.covers, note: signoff.note,
    });
    await reachable(supabase, data.client_id, data.application_id);
    const { data: proposal, error: proposalError } = await supabase.from("grant_proposals").select("id, input_id").eq("application_id", data.application_id)
      .eq("client_id", data.client_id).maybeSingle();
    if (proposalError) throw dbFailure(proposalError, "read the proposal");
    if (!proposal) throw fail(NO_PROPOSAL);
    const { data: research, error: researchError } = await supabase.from("grant_writer_inputs").select("id, application_id, packet, origin, superseded_at").eq("id", proposal.input_id).single();
    if (researchError) throw dbFailure(researchError, "read the research");
    if (!(await inputCurrent(supabase, research))) throw fail(CODE_MESSAGES.GR101!);
    const { data: id, error } = await supabase.rpc("grant_writer_signoff_add", {
      p_proposal_id: proposal.id,
      p: { kind: data.kind, personName: data.person_name, personRole: data.person_role, covers: data.covers, note: data.note },
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "22023" && error.hint === "person") throw invalid({ person_name: "Name the person and their role, in 200 characters or fewer each" });
    if (error?.code === "22023" && error.hint === "note") throw invalid({ note: "Use 10 to 1,000 characters" });
    if (error?.code === "22023" && error.hint === "covers") throw fail(SIGNOFF_CHANGED);
    if (error?.code === "22023" && error.hint === "outside") throw fail(OUTSIDE_PLATFORM);
    if (error?.code === "22023") throw fail(SIGNOFF_STAGE);
    if (error) throw dbFailure(error, "record the sign-off");
    refresh();
    return { ok: true, data: { signoff_id: id } };
  });
}

const NOT_RELEASABLE = "Only an application at internal review is released to the client. Open the Writing page again.";
const UNREADABLE = "The client package cannot be made: the research or a section's stored text cannot be read.";
const PACKAGE_CHANGED = "The text changed while the client package was made. Release it again.";
const NAME_SENSITIVE = "The release records your name, and the name on your account holds a number that looks like an ID, card or tax number. Change your name in your account settings, then release it again.";
// fix round 1 (T23-a): the move's own refusal of the note (private.grant_sensitive_kind: private.sensitive_kind, whose twin is findSensitive,
// or an EIN), said before anything is built or stored
const sensitive = (n: string) => findSensitive(n) !== null || /\b\d{2}[- ]\d{7}\b/.test(n);
// Task 24 (carried): lengths as SQL's char_length counts them, in characters (code points), never in UTF-16 units, so a note this action
// takes is never refused by the move after the package is stored
const chars = (n: string) => [...n].length;
const releaseSchema = z.object({
  client_id: recordId(),
  application_id: recordId(),
  note: z.string().overwrite(stripBidi).trim().min(1, "Say what was checked before the release")
    .refine((n) => chars(n) >= 10, "Use 10 characters or more").refine((n) => chars(n) <= 500, "Use 500 characters or fewer")
    .refine((n) => !sensitive(n), NOTE_WORDS.note_sensitive!),
});
const sameList = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
// Task 24 (carried): the name the move records on the two release sign-offs, as it works it out (the account's full name with its spaces
// trimmed, else its email, each cut to its first 200 characters), so the sign-offs' guard on it (CR020) is asked before anything is built
const btrim = (s: string) => s.replace(/^ +| +$/g, "");
const first200 = (s: string) => [...s].slice(0, 200).join("");
function releaseName(user: { email?: string | null; user_metadata?: Record<string, unknown> } | null): string {
  const raw = user?.user_metadata?.full_name;
  // fix wave FW-e S-Low L6: the bidi controls out first, as the move takes them out before it records the name
  const full = btrim(stripBidi(typeof raw === "string" ? raw : raw == null ? "" : JSON.stringify(raw)));
  return full !== "" ? first200(full) : user?.email ? first200(user.email) : "An owner or admin";
}

// "Release to the client" (spec §16.1, §15.1), owners and admins only (GR113's words, fix round 1 M3). The client package is built here from
// the current versions, budget and the sign-offs that count, after the checks of our own: a finished review round over the current text
// (GR109, fix round 1 M1); the compliance pass again on the current text and documents, so a critical code finding passes only when the
// newest round holds it rejected under the same rule and subject (ruling T17-a; rejecting a critical finding is an owner's or admin's,
// GR113), and on the same versions the package names (fix round 1 M2); and integrityReport (in buildExport) on every current version,
// review_suggestion ones too, with the current budget's lines (T17-b), refusing on any failure. Then the export (grant_export_create runs
// every release check again, T22-a), stored once (storeClientPackage, the vault's sealed store), and the move, named that export (T23-a:
// it takes only this one, once), which records internal_review_passed and client_release_approved and tells the workspace's staff. Phase 5
// bridge B4: then the package becomes the version the client approves (versionFromRelease: registered, fingerprinted, approved inside the agency by
// this person with this note); a failure there never undoes the release, and `words` says what is left to do. The client approves and
// submits it; we never submit for them.
export async function releaseToClient(clientId: number, applicationId: number, note: string): Promise<ActionResult<{ export_id: number } & ReleasedVersion>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(releaseSchema, { client_id: clientId, application_id: applicationId, note });
    await reachable(supabase, data.client_id, data.application_id);
    await requireClientAdmin(supabase, userId, data.client_id).catch((e: unknown) => {
      throw e instanceof ActionError && (e.result as { error?: string }).error === ADMIN_ONLY ? fail(CODE_MESSAGES.GR113!) : e;
    });
    // fix round 1 (M4): an account that does not read is refused as begin refuses it, never taken as "no name"
    const { data: me, error: meError } = await supabase.auth.getUser();
    if (meError || !me.user) throw fail("Sign in to continue.");
    if (sensitive(releaseName(me.user))) throw fail(NAME_SENSITIVE);
    const { data: app, error: appError } = await supabase.from("grant_applications").select("*").eq("id", data.application_id).single();
    if (appError) throw dbFailure(appError, "read the grant application");
    if ((app as Record<string, unknown>).prep_track === "outside") throw fail(OUTSIDE_PLATFORM); // Phase 5's column, read only when there (R-b)
    if (app.stage !== "internal_review") throw fail(NOT_RELEASABLE);
    const { data: proposal, error: proposalError } = await supabase.from("grant_proposals").select("id, input_id, data_origin, workspace_id, plan_hash")
      .eq("application_id", app.id).eq("client_id", data.client_id).maybeSingle();
    if (proposalError) throw dbFailure(proposalError, "read the proposal");
    if (!proposal) throw fail(NO_PROPOSAL);
    if (proposal.data_origin !== "live") throw fail(CODE_MESSAGES.GR102!); // before anything is built (spec §6.3)

    const [client, sections, budget, signoffs, round, research] = await Promise.all([
      supabase.from("clients").select("timezone").eq("id", data.client_id).single(),
      supabase.from("grant_proposal_sections").select("current_version_id").eq("proposal_id", proposal.id),
      supabase.from("grant_budgets").select("id, confirmed_at").eq("proposal_id", proposal.id).eq("current", true).maybeSingle(),
      supabase.from("grant_writer_signoffs").select("id, kind, versions_hash, budget_id, budget_confirmed_at, plan_hash").eq("proposal_id", proposal.id),
      supabase.from("grant_reviews").select("id, status, versions_hash, plan_hash").eq("proposal_id", proposal.id).order("round_no", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("grant_writer_inputs").select("packet").eq("id", proposal.input_id).single(),
    ]);
    for (const [result, what] of [[client, "read the client"], [sections, "read the sections"], [budget, "read the budget"], [signoffs, "read the sign-offs"],
      [round, "read the review round"], [research, "read the research"]] as const)
      if (result.error) throw dbFailure(result.error, what);
    const versionIds = sections.data!.flatMap((s) => s.current_version_id ?? []).sort((a, b) => a - b);
    const hash = versionsHashOf(versionIds); // private.grant_versions_hash's twin
    // M1: the round comes first, as SQL asks it (GR109) before the findings (GR110); fix wave FW-e M3: on the plan as confirmed now too
    if (round.data?.status !== "done" || round.data.versions_hash !== hash || round.data.plan_hash !== proposal.plan_hash) throw fail(CODE_MESSAGES.GR109!);
    // T14-c: a sign-off counts on the current versions and the current budget's current confirmation (Task 24: the Release page's rule too),
    // and (FW-e M3) the plan as confirmed now
    const counting = signoffs.data!.filter((s) => PACKAGE_SIGNOFF_KINDS.includes(s.kind) && countsNow(s, hash, budget.data, proposal.plan_hash))
      .map((s) => s.id).sort((a, b) => a - b);

    // T17-a: the compliance pass again, on the versions the package names (M2)
    const parsed = parseWriterInput(research.data!.packet);
    if (!parsed.ok) throw fail(CODE_MESSAGES.GR100!);
    const pass = await loadComplianceState(supabase, proposal, client.data!.timezone);
    if (!sameList(pass.versionIds, versionIds)) throw fail(PACKAGE_CHANGED);
    const critical = compliance(parsed.input, pass.state).filter((f) => f.severity === "critical");
    if (critical.length > 0) {
      const { data: held, error: heldError } = await supabase.from("grant_review_findings").select("code_rule, kind, section_id, sentence_ids, evidence_ref_keys, text")
        .eq("review_id", round.data.id).eq("origin", "code").eq("severity", "critical").eq("status", "rejected");
      if (heldError) throw dbFailure(heldError, "read the review's findings");
      if (unrejectedCritical(critical, held).length > 0) throw fail(CODE_MESSAGES.GR110!); // fix wave round 1 (I1): the writing guide's rule too
    }

    const m: Manifest = {
      purpose: "client_package", format: "zip", proposalId: proposal.id, inputId: proposal.input_id, versionIds, budgetId: budget.data?.id ?? null,
      signoffIds: counting, dataOrigin: proposal.data_origin as Manifest["dataOrigin"], createdAt: new Date().toISOString(), rendererVersion: RENDERER_VERSION,
    };
    const rows = await loadExportRows(supabase, m, client.data!.timezone);
    if (!rows) throw fail(UNREADABLE);
    const built = await buildExport(m, rows);
    if (!built.ok) {
      const titles = new Map(rows.sections.map((s) => [s.id, s.title]));
      throw fail(`${CODE_MESSAGES[built.code] ?? CODE_MESSAGES.GR111} ${[...new Set(built.failures.map((f) => failureWords(titles, f)))].join(" ")}`.trim());
    }

    const { data: exportId, error: createError } = await supabase.rpc("grant_export_create", {
      p_proposal_id: proposal.id, p_manifest: m as unknown as Json, p_content_hash: built.contentHash,
    });
    if (createError?.code === "22023" && createError.hint === "stage") throw fail(NOT_RELEASABLE);
    if (createError?.code === "22023" || (createError?.code === "GR111" && createError.hint !== null)) throw fail(PACKAGE_CHANGED);
    if (createError) throw await moveRefusal(supabase, proposal.id, createError);
    try {
      await storeClientPackage(createAdminSupabase(), exportId, built.bytes);
    } catch (error) {
      throw dbFailure({ code: (error as { code?: string }).code, message: "client package store" }, "store the client package");
    }
    const { error: moveError } = await supabase.rpc("grant_writing_stage_move", {
      p_application_id: app.id, p_to_stage: "client_review", p_note: data.note, p_export_id: exportId,
    });
    if (moveError) throw await moveRefusal(supabase, proposal.id, moveError);
    const { version, words } = await versionFromRelease(supabase, app.id, exportId, data.note);
    refresh();
    return { ok: true, data: { export_id: exportId, version, words } };
  });
}
