"use server";

// Settings → My calendar (Task R5c-3): each person's own Google Calendar on a client. The connect's state is made with the member's own
// session (my_google_state_create: membership, aal2, never a demo client); only the OAuth callback stores the token, with the service role.
// Disconnect reads the member's own row with their own session first (row-level security keeps each to their own); only then is their token
// read, through scopedDb, to revoke it at Google, and my_google_disconnect (their own session) removes the row and its secret. Logs are codes.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { googleConfigured, googleRedirectUri, stateParam } from "@/lib/connectors/google/oauth";
import { personAuthUrl, revokePerson } from "@/lib/connectors/google/person";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

const schema = z.object({ client_id: recordId() });
const NOT_SET_UP = "Google is not set up yet, so it cannot be connected. Ask whoever runs the app.";
const NO_APP_URL = "This app's web address is not set up yet, so Google cannot be connected. Ask whoever runs the app.";

/** The first of the two clicks: the member's own state, then Google's sign-in page (Google's Allow is the second). Answers only to refuse. */
export async function startMyGoogleConnect(input: z.input<typeof schema>): Promise<ActionResult<never>> {
  const started = await attempt<{ url: string }>(async () => {
    const { data, supabase } = await begin(schema, input);
    if (!googleConfigured()) throw fail(NOT_SET_UP);
    try {
      googleRedirectUri();
    } catch {
      throw fail(NO_APP_URL);
    }
    const { data: state, error } = await supabase.rpc("my_google_state_create", { p_client_id: data.client_id });
    if (error) throw dbFailure(error, "start the Google connection");
    if (!state) throw fail("Could not start the Google connection. Please try again.");
    return { ok: true, data: { url: personAuthUrl(stateParam(data.client_id, state)) } };
  });
  if (!started.ok) return started;
  // outside the try (Next's redirect throws): the browser leaves for Google's page
  redirect(started.data.url);
}

/** Disconnect the member's own Google on the client: revoked at Google (best effort), then the row, its token and its busy times removed. */
export async function disconnectMyGoogle(input: z.input<typeof schema>): Promise<ActionResult<boolean>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(schema, input);
    const { data: mine, error } = await supabase.from("person_google").select("user_id").eq("client_id", data.client_id).eq("user_id", userId).maybeSingle();
    if (error) throw dbFailure(error, "read your Google connection");
    if (mine) {
      try {
        await revokePerson(scopedDb(createAdminSupabase(), data.client_id), userId);
      } catch (failure) {
        console.error("my google: not revoked at Google", { code: failure instanceof ProviderError ? failure.code : failure instanceof DbError ? `DB_${failure.code ?? "unknown"}` : "UNEXPECTED", clientId: data.client_id });
      }
    }
    const { data: removed, error: removeError } = await supabase.rpc("my_google_disconnect", { p_client_id: data.client_id });
    if (removeError) throw dbFailure(removeError, "disconnect your Google");
    refresh();
    return { ok: true, data: removed === true };
  });
}
