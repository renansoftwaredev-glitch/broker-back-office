"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

// Grant platform Phase 5 (spec §5.1, §5.9, §8): the application's lead. Owners and admins choose anyone who works on the customer's
// grants; staff take an application with no lead for themselves (grant_application_lead_set decides, and tells the new lead). Each
// refusal is said in the house words, read by its code, never by the message text.

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";

const leadSchema = z.object({ applicationId: recordId(), userId: z.guid({ error: "Choose a person" }) });

// Makes a person the lead of an application. GR501: not someone who works on this customer's grants; GR004: staff replacing a lead.
export async function setApplicationLead(input: z.input<typeof leadSchema>): Promise<ActionResult<{ application_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(leadSchema, input);
    const { data: app, error: readError } = await supabase.from("grant_applications").select("client_id").eq("id", data.applicationId).maybeSingle();
    if (readError) throw dbFailure(readError, "read the grant application");
    if (!app) throw fail(APPLICATION_NOT_FOUND);
    await requireModule(app.client_id, "grant_desk");
    const { error } = await supabase.rpc("grant_application_lead_set", { p_application_id: data.applicationId, p_user_id: data.userId });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error) throw dbFailure(error, "choose the lead");
    refresh();
    return { ok: true, data: { application_id: data.applicationId } };
  });
}
