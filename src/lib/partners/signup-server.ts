import "server-only";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { emailsById } from "@/lib/team/users";
import { isProgramCode } from "./auth";
import { sendPartnerRequest } from "./mail";

// Broker P1 Task 2 (spec 6.1): the server side of "Become a partner". Nothing here logs an address, a name or a token.

/** Whether /partners/<code>/join takes requests: the program exists, its client is not deleted, and the broker turned signup on. */
export async function signupOpen(code: string): Promise<boolean> {
  if (!isProgramCode(code)) return false;
  const { data, error } = await createAdminSupabase()
    .from("partner_programs")
    .select("self_signup, clients!inner(deleted_at)")
    .eq("code", code)
    .is("clients.deleted_at", null)
    .maybeSingle();
  if (error) throw Object.assign(new Error("Could not read the partner program"), { code: error.code });
  return data?.self_signup === true;
}

export type ConfirmedRequest = { client_id: number; name: string; company: string; email: string; phone: string; program: string };

/** Emails each owner and admin of the program's agency that a request is waiting (the task and in-app alert come from the database). */
export async function sendPartnerRequestAlert(request: ConfirmedRequest): Promise<void> {
  const db = createAdminSupabase();
  const client = await db.from("clients").select("agency_id").eq("id", request.client_id).single();
  const members = client.error ? client : await db.from("agency_members").select("user_id").eq("agency_id", client.data.agency_id).in("role", ["owner", "admin"]);
  if (members.error) {
    console.error("partner request alert failed", { code: members.error.code });
    return;
  }
  const emails = await emailsById(db, (members.data as { user_id: string }[]).map((m) => m.user_id));
  for (const to of emails.values()) {
    await sendPartnerRequest({ clientId: request.client_id, to, program: request.program, name: request.name, company: request.company, email: request.email, phone: request.phone });
  }
}
