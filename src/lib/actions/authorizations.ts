"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { AUTH_KINDS, isFundingPack } from "@/lib/funding/authorizations";
import { claimProblems } from "@/lib/funding/claims";
import { attempt, begin, dbFailure, fail, recordId, requiredText } from "./common";
import type { ActionResult } from "./result";

// The Authorizations settings page's action (Funding Task 10). The database enforces who publishes (owners of the client's agency, after
// MFA, in their own name), the hash and the version number; this checks the words first: a client agrees to this text word for word, so
// it makes no promise and names no tool (claims check, Task 3).
const publishSchema = z
  .object({
    client_id: recordId(),
    kind: z.enum(AUTH_KINDS, { error: "Choose an authorization" }),
    title: requiredText("Enter a title"),
    body: z.string().trim().min(1, "Enter the text").max(20000, "Use 20000 characters or fewer"),
    // a real calendar day (the date column has no year 0); blank is null: not reviewed
    counsel_reviewed_on: z
      .string()
      .trim()
      .refine((text) => text === "" || (text >= "0001-01-01" && z.iso.date().safeParse(text).success), "Use a date")
      .transform((text) => text || null),
  })
  .superRefine((input, ctx) => {
    // FC52: a line break between them, so the title's last word and the text's first are never read as one
    const problem = claimProblems(`${input.title}\n${input.body}`)[0];
    if (problem) ctx.addIssue({ code: "custom", path: ["body"], message: problem });
  });

// Publishes the next version of one kind of authorization text for a client; returns its version number. Funding and credit-repair
// clients only (ruling FR7; the database refuses the rest too). A client the caller cannot see goes on to the insert, which refuses it.
export async function publishAuthorizationText(input: z.input<typeof publishSchema>): Promise<ActionResult<{ version: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(publishSchema, input);
    const { data: client, error: clientError } = await supabase.from("clients").select("pack_key").eq("id", data.client_id).maybeSingle();
    if (clientError) throw dbFailure(clientError, "check the client");
    if (client && !isFundingPack(client.pack_key)) throw fail("Authorization texts are for clients on the funding or credit-repair packs.");
    const { data: text, error } = await supabase
      .from("authorization_texts")
      .insert({
        ...data,
        body_sha256: `\\x${createHash("sha256").update(data.body, "utf8").digest("hex")}`,
        published_by: userId,
      })
      .select("version")
      .single();
    if (error?.code === "42501") throw fail("Only owners publish authorization texts.");
    if (error) throw dbFailure(error, "publish the text");
    return { ok: true, data: { version: text.version } };
  });
}
