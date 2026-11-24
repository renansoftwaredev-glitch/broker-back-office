"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, blankText, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// The Access settings page's action (Funding Task 1, spec §3). The database enforces every rule (grant_set: CR007 for staff, 22023 for an
// owner or admin, who hold every power already, 23503 for someone not assigned to the client); this turns its refusals into plain words.
const grantSchema = z.object({
  client_id: recordId(),
  user_id: z.guid({ error: "Not a team member" }),
  grant: z.enum(["money", "vault"], { error: "Choose money or vault" }),
  on: z.boolean({ error: "Choose on or off" }),
});

// Gives (on) or takes away a staff member's money or vault grant on one client.
export async function setClientGrant(input: z.input<typeof grantSchema>): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(grantSchema, input);
    const { error } = await supabase.rpc("grant_set", { p_client_id: data.client_id, p_user_id: data.user_id, p_grant: data.grant, p_on: data.on });
    if (error?.code === "23503") throw fail("Assign this person to the client on the Team page first.");
    if (error?.code === "22023") throw fail("Owners and admins already have this access.");
    if (error) throw dbFailure(error, "change the access");
    return { ok: true, data: { client_id: data.client_id } };
  });
}

// ---------------------------------------------------------------- grant sources (grant intelligence Phase 3 Task 3, spec §5.4, §20)

// The platform owner's source registry, from the Sources page of a client with the grant desk. The database is the authority: both writers
// refuse anyone but the platform owner (public.is_platform_owner(), GR030) and check every value; these turn its refusals into words.
const SOURCE_NOT_FOUND = "This source was not found. Open Sources again.";
const TERMS_NEEDED = "Enter the address of the terms page you read";
const sourceKey = z.string({ error: SOURCE_NOT_FOUND }).regex(/^[a-z][a-z_]{1,39}$/, SOURCE_NOT_FOUND);
const httpsUrl = (needed: string) =>
  requiredText(needed, 2000).refine((url) => /^https:\/\/\S+$/.test(url), "Use a web address that starts with https://");

const approveSchema = z.object({
  client_id: recordId(),
  key: sourceKey,
  terms_url: httpsUrl(TERMS_NEEDED),
  license_note: blankText(2000),
});

// "Terms allow this use" (spec §20 item 7): records the terms page the platform owner read, what the terms or licence allow (optional), who
// and when. From then on the source may be fetched, shown and used (GR029 until then).
export async function approveSource(input: z.input<typeof approveSchema>): Promise<ActionResult<{ key: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(approveSchema, input);
    await requireModule(data.client_id, "grant_desk");
    const { error } = await supabase.rpc("grant_source_approve", {
      p_key: data.key,
      p_terms_url: data.terms_url,
      p_license_note: data.license_note as string, // null: no note (the generated types call it a string)
    });
    if (error?.code === "P0002") throw fail(SOURCE_NOT_FOUND);
    if (error?.code === "22023") throw invalid({ terms_url: TERMS_NEEDED });
    if (error) throw dbFailure(error, "record the approval");
    refresh();
    return { ok: true, data: { key: data.key } };
  });
}

// Every field grant_source_register takes, and no other (an approval is approve's alone); the database checks each value.
const registerSchema = z.strictObject({
  client_id: recordId(),
  key: z.string().regex(/^[a-z][a-z_]{1,39}$/, "Use 2 to 40 lower-case letters or underscores, starting with a letter"),
  name: requiredText("Name the source"),
  retrieval: z.string({ error: "Choose how the source is read" }),
  needs_key: z.boolean().optional(),
  coverage: z.string().nullish(),
  jurisdiction: z.string().nullish(),
  home_url: z.string().nullish(),
  allowed_hosts: z.array(z.string()).nullish(),
  terms_url: z.string().nullish(),
  automation: z.string().nullish(),
  check_interval_hours: z.int().nullish(),
});

// A new source, not yet approved (spec §6): its terms are approved afterwards with approveSource.
export async function registerSource(input: z.input<typeof registerSchema>): Promise<ActionResult<{ key: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(registerSchema, input);
    const { client_id, ...source } = data;
    await requireModule(client_id, "grant_desk");
    const { data: key, error } = await supabase.rpc("grant_source_register", { p: source });
    if (error?.code === "23505") throw invalid({ key: "A source with this key already exists" });
    if (error?.code === "23514" || error?.code === "22023" || error?.code === "22P02") throw fail("Check the source's settings: one of them is not allowed.");
    if (error) throw dbFailure(error, "add the source");
    refresh();
    return { ok: true, data: { key } };
  });
}

// ---------------------------------------------------------------- watched pages (Phase 3 Task 48a, gate-3d-review.md I-1)

// The platform owner's Watched pages form and its Stop watching and Watch again buttons. Both writers refuse anyone but the platform owner
// (GR030); grant_watched_page_add also refuses a source whose terms do not allow automatic checks or a page off its site (GR042), and a public
// grant (GR057, M-2). Fix round 1 (m-2): both refuse a retired program's page (22023), and each refusal is read by its code, never its text.
const RETIRED = "This program is retired, so its page is no longer watched.";
const PAGE_NEEDED = "Enter the page's address, starting with https://";
const PAGE_NOT_FOUND = "This page was not found. Open Sources again.";

const watchSchema = z.object({
  client_id: recordId(),
  source_key: sourceKey,
  url: httpsUrl(PAGE_NEEDED),
  opportunity_id: recordId("Choose the program").nullable(), // null: a list of programs
});

// "Watch this page": a program's official page, or a list of programs, checked automatically from now on.
export async function addWatchedPage(input: z.input<typeof watchSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(watchSchema, input);
    await requireModule(data.client_id, "grant_desk");
    const { data: id, error } = await supabase.rpc("grant_watched_page_add", {
      p: { source_key: data.source_key, url: data.url, ...(data.opportunity_id === null ? {} : { opportunity_id: data.opportunity_id }) },
    });
    if (error?.code === "GR057") throw invalid({ opportunity_id: CODE_MESSAGES.GR057! });
    if (error?.code === "22023") throw (data.opportunity_id !== null && (await retired(supabase, data.opportunity_id))) ? invalid({ opportunity_id: RETIRED }) : invalid({ url: PAGE_NEEDED });
    if (error?.code === "23514") throw invalid({ url: PAGE_NEEDED });
    if (error?.code === "23505") throw invalid({ url: "This page is watched already." });
    if (error?.code === "P0002") throw invalid({ opportunity_id: "This program was not found. Choose another." });
    if (error) throw dbFailure(error, "add the page"); // GR030 and GR042 in their own words
    refresh();
    return { ok: true, data: { id } };
  });
}

// A 22023 for a program is its retirement when its details say so (read back as the platform owner reads them), else the address
async function retired(supabase: Supabase, opportunityId: number) {
  const { data, error } = await supabase.from("grant_program_details").select("retired_at").eq("opportunity_id", opportunityId).maybeSingle();
  if (error) throw dbFailure(error, "add the page");
  return Boolean(data?.retired_at);
}

const watchSetSchema = z.object({ client_id: recordId(), id: recordId(PAGE_NOT_FOUND), active: z.boolean({ error: PAGE_NOT_FOUND }) });

// "Stop watching" (active false) and "Watch again" (active true).
export async function setWatchedPage(input: z.input<typeof watchSetSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(watchSetSchema, input);
    await requireModule(data.client_id, "grant_desk");
    const { error } = await supabase.rpc("grant_watched_page_set", { p_id: data.id, p: { active: data.active } });
    if (error?.code === "P0002") throw fail(PAGE_NOT_FOUND);
    if (error?.code === "22023") throw fail(RETIRED); // the only 22023 for a valid change: Watch again on a retired program's page
    if (error) throw dbFailure(error, data.active ? "watch the page again" : "stop watching the page"); // GR030 in its own words
    refresh();
    return { ok: true, data: { id: data.id } };
  });
}
