import "server-only";
import { appUrl } from "@/lib/app-url";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { emailsById } from "@/lib/team/users";
import type { AgentFileRaw, SendFileFields } from "./files";
import { sendNewAgentFile } from "./mail";
import { CONSENT_VERSION, consentSha, consentTicks } from "./referral-form";
import { tokenHash } from "@/lib/proposals/token";

// Broker P1 Task 5 (spec 6.2): the server side of "Send a file". Nothing here logs an address, a name or a token; failures by code.

export type SendResult =
  | { result: "ok"; referral_id: number; client_id: number; deal_id: number; partner: string; program: string; owner_emailed: boolean }
  | { result: "existing"; referral_id: number; client_id: number }
  | { result: "limited" }
  | { result: "refused"; reason: "agreement" | "w9" | "session" };

/** Sends the file as the session's agent (partner_file_submit). The consent ticks' words are the referral form's, hashed as shown. */
export async function submitAgentFile(code: string, sessionToken: string, program: string, file: SendFileFields, ip: string): Promise<SendResult> {
  const ticks = consentTicks(program, "form");
  const { data, error } = await createAdminSupabase().rpc("partner_file_submit", {
    p_code: code,
    p_session_hash: tokenHash(sessionToken),
    p_file: file,
    p_consent: { version: CONSENT_VERSION, sha256: consentSha(ticks.owner, ticks.consent) },
    p_ip: ip,
  });
  if (error?.code === "PD012") return { result: "refused", reason: "agreement" };
  if (error?.code === "PD015") return { result: "refused", reason: "w9" };
  if (error?.code === "22023") return { result: "refused", reason: "session" };
  if (error) throw Object.assign(new Error("Could not send the file"), { code: error.code });
  return data as SendResult;
}

/** Emails each owner and admin "New file from {partner}: {business}" with the deal's address (spec 6.3). Never throws. */
export async function sendNewAgentFileAlert(m: { clientId: number; dealId: number; partner: string; business: string; program: string }): Promise<void> {
  try {
    const db = createAdminSupabase();
    const client = await db.from("clients").select("agency_id").eq("id", m.clientId).single();
    if (client.error) throw client.error;
    const members = await db.from("agency_members").select("user_id").eq("agency_id", client.data.agency_id).in("role", ["owner", "admin"]);
    if (members.error) throw members.error;
    const emails = await emailsById(db, members.data.map((x) => x.user_id));
    const link = appUrl(`/clients/${m.clientId}/opportunities/${m.dealId}`);
    for (const to of emails.values()) await sendNewAgentFile({ clientId: m.clientId, to, program: m.program, partner: m.partner, business: m.business, link });
  } catch (error) {
    console.error("new agent file email failed", { code: String((error as { code?: unknown })?.code ?? "FAILED").slice(0, 64) });
  }
}

/** Whether the session's agent may send a file (final review, Important 6): "ok", or why not ("agreement", "w9", "session"). */
export async function agentCanSend(code: string, sessionToken: string): Promise<"ok" | "agreement" | "w9" | "session"> {
  const { data, error } = await createAdminSupabase().rpc("partner_can_send", { p_code: code, p_session_hash: tokenHash(sessionToken) });
  if (error) throw Object.assign(new Error("Could not check the agent"), { code: error.code });
  return data as "ok" | "agreement" | "w9" | "session";
}

/** The session's agent's own file (partner_file_read), or null: another agent's, a missing one, or no session read the same. */
export async function readAgentFile(code: string, sessionToken: string, referralId: number): Promise<AgentFileRaw | null> {
  const { data, error } = await createAdminSupabase().rpc("partner_file_read", { p_code: code, p_session_hash: tokenHash(sessionToken), p_referral_id: referralId });
  if (error) throw Object.assign(new Error("Could not read the file"), { code: error.code });
  return (data as AgentFileRaw | null) ?? null;
}
