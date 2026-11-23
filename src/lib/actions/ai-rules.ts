"use server";

// Task AIO-1 Part B (B2): a client's standing rules for its AI. Any member who reaches the client saves one (from Settings, AI, or from an
// edit of a suggested reply in Conversations): an owner's or admin's is used at once, anyone else's waits for an owner or admin to confirm
// it (ai_rule_add decides, with the member's own session). Owners and admins edit, confirm, turn off and on, and delete them on Settings, AI
// (ai_rule_change). Each rule passes the claim-word and tool-word checks first (ruleProblem); both functions check the member again and
// audit every change.
import { refresh } from "next/cache";
import { z } from "zod";
import { ruleProblem } from "@/lib/ai/rule-words";
import { attempt, begin, dbFailure, invalid, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

// the client's own name, which no rule check reads as a tool word ("Gemini Hair Studio"); read as the member
async function businessName(supabase: Supabase, clientId: number): Promise<string> {
  const { data, error } = await supabase.from("clients").select("name").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  return data?.name ?? "";
}

const addSchema = z.object({ clientId: recordId(), body: z.string().max(1_000, "Use 200 characters or fewer."), fromEdit: z.boolean().default(false) });

/** Saves a new rule: in use at once for an owner or admin, waiting for them for anyone else. */
export async function addAiRule(input: z.input<typeof addSchema>): Promise<ActionResult<{ status: "confirmed" | "proposed" }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(addSchema, input);
    const problem = ruleProblem(data.body, await businessName(supabase, data.clientId));
    if (problem) throw invalid({ body: problem });
    const { data: added, error } = await supabase.rpc("ai_rule_add", { p_client_id: data.clientId, p_body: data.body.trim(), p_from_edit: data.fromEdit });
    if (error) throw dbFailure(error, "save the rule");
    refresh();
    return { ok: true, data: { status: (added as { status: "confirmed" | "proposed" }).status } };
  });
}

const changeSchema = z.object({
  clientId: recordId(),
  id: recordId(),
  action: z.enum(["edit", "confirm", "off", "on", "delete"]),
  body: z.string().max(1_000, "Use 200 characters or fewer.").optional(),
});

/** One change to a rule, by an owner or admin: its words, a confirmation, off or on, or deleting it. */
export async function changeAiRule(input: z.input<typeof changeSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(changeSchema, input);
    if (data.action === "edit") {
      const problem = ruleProblem(data.body ?? "", await businessName(supabase, data.clientId));
      if (problem) throw invalid({ body: problem });
    }
    const { error } = await supabase.rpc("ai_rule_change", {
      p_client_id: data.clientId,
      p_id: data.id,
      p_action: data.action,
      p_body: (data.action === "edit" ? data.body!.trim() : null) as string,
    });
    if (error) throw dbFailure(error, "change the rule");
    refresh();
    return { ok: true, data: true };
  });
}
