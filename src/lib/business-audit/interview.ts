// Task AR-2 (ai-readiness-spec.md revision 2.1, §10.2, §12, §16): what the audit page's Owner interview card and the deal's Audit section read,
// with the member's own session (row-level security). Decides what to show only: the save definer refuses the same cases itself (BA012,
// BA009). The stored answers are read through AR-3a's read schema, never trusting the row (§14.1).
import "server-only";
import { getOwnAccount } from "@/lib/data/load";
import { answersReadSchema, type BusinessType, HOW, type InterviewAnswers } from "@/lib/business-audit/readiness-registry";
import { dayIn } from "@/lib/format";
import { isRecord } from "@/lib/record";
import type { Supabase } from "@/lib/actions/common";

/** §12 (M3): Trifecta's own account (private.is_trifecta_account) or a demo agency's; anywhere else the interview is hidden (BA012). */
export async function interviewOffered(supabase: Supabase, client: { id: number; pack_key: string | null }): Promise<boolean> {
  if (await getOwnAccount(client.id, client.pack_key)) return true;
  const { data, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", client.id).maybeSingle();
  if (error) throw new Error(`could not load the account (database error ${error.code})`);
  const agency = (data as { agencies: { is_demo: boolean } | { is_demo: boolean }[] | null } | null)?.agencies;
  return [agency ?? []].flat().some((a) => a.is_demo);
}

/** BA009: any version of the audit's pack holds hipaa (as private.refuse_healthcare_pack reads it); an audit with no industry has none. */
export async function healthPack(supabase: Supabase, packKey: string | null): Promise<boolean> {
  if (!packKey) return false;
  const { data, error } = await supabase.from("packs").select("compliance_flags:definition->compliance_flags").eq("key", packKey);
  if (error) throw new Error(`could not load the audit's pack (database error ${error.code})`);
  return ((data ?? []) as { compliance_flags: unknown }[]).some((p) => Array.isArray(p.compliance_flags) && p.compliance_flags.includes("hipaa"));
}

export type SavedInterview = {
  status: "draft" | "done";
  businessType: BusinessType | null;
  how: (typeof HOW)[number] | null;
  ownerAgreed: boolean;
  notHealth: boolean;
  answers: InterviewAnswers;
  savedAt: string;
  finishedAt: string | null;
};

/** The audit's interview, or null when none is taken. */
export async function getInterview(supabase: Supabase, clientId: number, auditId: number): Promise<SavedInterview | null> {
  const { data, error } = await supabase
    .from("business_audit_interviews")
    .select("status, business_type, answers, how, owner_agreed_at, not_health_at, finished_at, updated_at")
    .eq("client_id", clientId)
    .eq("audit_id", auditId)
    .maybeSingle();
  if (error) throw new Error(`could not load the owner interview (database error ${error.code})`);
  if (!data) return null;
  return {
    status: data.status === "done" ? "done" : "draft",
    businessType: data.business_type as BusinessType | null,
    how: data.how as SavedInterview["how"],
    ownerAgreed: data.owner_agreed_at !== null,
    notHealth: data.not_health_at !== null,
    answers: readAnswers(data.answers),
    savedAt: data.updated_at,
    finishedAt: data.finished_at,
  };
}

/**
 * The stored answers through AR-3a's read schema, key by key (fix round 1, M2). The definer keeps any number from 0 to 500 in halves and any
 * short token for a listed key, while the read schema also holds each question's own bound and choices (office hours 1 to 400, the wage
 * 1 to 500, a choice's own tokens). So a value can be stored that the read refuses: a member calling the definer directly, or a bound or
 * choice tightened in the registry later. Each such value drops only itself; every valid answer is kept for the summary and the form, so a
 * later Save draft keeps them too.
 */
export function readAnswers(stored: unknown): InterviewAnswers {
  if (!isRecord(stored)) return {};
  return Object.assign({}, ...Object.entries(stored).map(([key, value]) => {
    const one = answersReadSchema.safeParse({ [key]: value });
    return one.success ? one.data : {};
  })) as InterviewAnswers;
}

/** §10.2: the deal's line, the date only (fix round 1, N2), with a full stop as the section's other lines. */
export const interviewLine = (row: { status: string; finished_at: string | null } | null, zone: string) =>
  `Owner interview: ${row === null ? "not taken" : row.status === "done" && row.finished_at ? `finished ${dayIn(row.finished_at, zone)}` : "in progress"}.`;
