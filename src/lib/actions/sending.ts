"use server";

// Settings → Sending (Task R6c-2; lead engine spec rev 8 "Sending setup", the tenancy decision; EN426): the outreach domains and mailboxes of
// Trifecta's own account, for owners and admins. Their own session checks the role first (requireClientAdmin: row-level security, aal2) and
// the sender_* functions check it again with Trifecta's own account (OB001); only then is the client reached through scopedDb, to save a
// domain's live record check (the service role's save: no member writes it). "Connect a mailbox" checks the person's name for the words
// prospecting email never uses before anything is made, then sends the browser to the outreach workspace's own sign-in page; its callback is
// GET /api/oauth/google/callback (state provider "outreach"). Refusals come back in words.
// Task R6c-3: Stop all, the account's prospecting email mode and the footer's postal address (owners and admins; their own definers), the
// link address u.<domain> checked with the records, and Send on an approved email waiting for it (owners, admins and the run's reviewers).
import { redirect } from "next/navigation";
import { z } from "zod";
import { ProviderError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { googleConfigured, googleRedirectUri, stateParam } from "@/lib/connectors/google/oauth";
import { checkDomainRecords, checkLinkAlias } from "@/lib/outreach/dns-check";
import { isFreeMail } from "@/lib/outreach/free-mail";
import { mailboxAuthUrl, mailboxStateKey, OUTREACH_PROVIDER, senderNameRefusal, senderNameWord } from "@/lib/outreach/mailboxes";
import { bannedWordIn } from "@/lib/outreach/words";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, fail, invalid, recordId, requireClientAdmin, type Supabase } from "./common";
import type { ActionResult } from "./result";

const clientId = recordId("Choose a client");
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const domainText = z
  .string("Enter a domain, like example.com.")
  .transform((text) => text.trim().toLowerCase().replace(/\.+$/, "").replace(/^www\./, ""))
  .refine((text) => text.length <= 253 && DOMAIN.test(text), "Enter a domain, like example.com.")
  .refine((text) => !isFreeMail(text), "A free email domain cannot send prospecting email. Use one of the outreach workspace's domains.");
// fix round 1 (EN456 M7): no control or format character (a right-to-left override, a zero-width space), as the database refuses too
const name = (what: string) =>
  z.string(`Enter the ${what}`).trim().min(1, `Enter the ${what}`).max(40, "Use 40 characters or fewer").refine((text) => !/[\p{Cc}\p{Cf}]/u.test(text), "Use one line, with no hidden characters");

const NOT_SET_UP = "Mailboxes cannot be connected yet: the outreach workspace is not connected to this app. Ask whoever runs the app.";
const NO_APP_URL = "This app's web address is not set up yet, so a mailbox cannot be connected. Ask whoever runs the app.";
const NO_LOOKUP = "The records could not be looked up just now. Try again in a minute.";

// The domain's four records, looked up live and saved by the service role for this client only, and (Task R6c-3) whether its link address
// u.<domain> answers this app's unsubscribe page; the domain's status after it, or null when the lookup failed (nothing saved).
async function checkAndSave(client: number, domainId: number, domain: string): Promise<string | null> {
  let records: Awaited<ReturnType<typeof checkDomainRecords>>;
  try {
    records = await checkDomainRecords(domain);
  } catch (error) {
    if (error instanceof ProviderError) return null;
    throw error;
  }
  const db = scopedDb(createAdminSupabase(), client);
  const { data, error } = await db.rpc("sender_domain_checked", { p_domain_id: domainId, p_records: records });
  if (error) throw dbFailure(error, "save the record check");
  const links = await db.rpc("sender_domain_links_checked", { p_domain_id: domainId, p_aligned: await checkLinkAlias(domain) });
  if (links.error) throw dbFailure(links.error, "save the link address check");
  return data ?? "waiting";
}

const addDomainSchema = z.object({ client_id: clientId, domain: domainText });

/** "Add a domain": the outreach domain, then its records checked at once. Answers the domain's id and its status (passing or failing); when
 *  the lookup failed, "waiting" and the words to check again (fix round 1, EN456 M8: the domain is there, "Not checked yet"). */
export async function addSenderDomain(input: { client_id: number; domain: string }): Promise<ActionResult<{ id: number; status: string; note?: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(addDomainSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: id, error } = await supabase.rpc("sender_domain_add", { p_client_id: data.client_id, p_domain: data.domain });
    if (error?.code === "23505") throw invalid({ domain: "This domain is already here." });
    if (error || id === null) throw dbFailure(error ?? {}, "add the domain");
    const status = await checkAndSave(data.client_id, id, data.domain);
    return { ok: true, data: status === null ? { id, status: "waiting", note: NO_LOOKUP } : { id, status } };
  });
}

const domainSchema = z.object({ client_id: clientId, id: recordId("Choose a domain") });

// The domain as the member reads it (row-level security): its name, or the refusal when it is not this client's.
async function readDomain(supabase: Supabase, client: number, id: number): Promise<string> {
  const { data, error } = await supabase.from("sender_domains").select("domain").eq("client_id", client).eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the domain");
  if (!data) throw fail("Domain not found.");
  return data.domain;
}

/** "Check again": the domain's records looked up live once more. */
export async function checkSenderDomain(input: { client_id: number; id: number }): Promise<ActionResult<{ status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(domainSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const domain = await readDomain(supabase, data.client_id, data.id);
    const status = await checkAndSave(data.client_id, data.id, domain);
    if (status === null) throw fail(NO_LOOKUP);
    return { ok: true, data: { status } };
  });
}

/** Removes a domain that has no mailboxes (one with mailboxes stays: OB028). */
export async function removeSenderDomain(input: { client_id: number; id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(domainSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("sender_domain_remove", { p_client_id: data.client_id, p_domain_id: data.id });
    if (error) throw dbFailure(error, "remove the domain");
    return { ok: true, data: { id: data.id } }; // data, so the list refreshes (useSubmit reads null as a refusal)
  });
}

// The first of the two clicks of a mailbox connect: a single-use state bound to this owner or admin and the client (oauth_state_create: 10
// minutes, MFA, never a demo client), naming the mailbox; then the outreach workspace's sign-in page.
async function startConnect(supabase: Supabase, client: number, mailboxId: number): Promise<string> {
  const { data: state, error } = await supabase.rpc("oauth_state_create", { p_client_id: client, p_provider: OUTREACH_PROVIDER, p_scopes: [mailboxStateKey(mailboxId)] });
  if (error) throw dbFailure(error, "start connecting the mailbox");
  if (!state) throw fail("Could not start connecting the mailbox. Please try again.");
  return mailboxAuthUrl(stateParam(client, state));
}

function requireOutreachApp() {
  if (!googleConfigured("outreach")) throw fail(NOT_SET_UP);
  try {
    googleRedirectUri();
  } catch {
    throw fail(NO_APP_URL);
  }
}

const addMailboxSchema = z
  .object({
    client_id: clientId,
    domain_id: recordId("Choose a domain"),
    person_id: z.guid("Choose who writes from it"),
    first_name: name("first name"),
    last_name: name("last name"),
  })
  // fix round 1 (EN456 M2): the From name is "first last", 60 characters at most (gmail.ts FROM_NAME); the database refuses the same
  .refine((input) => input.first_name.length + input.last_name.length <= 59, { path: ["last_name"], message: "The first and last name together take 59 characters or fewer." });

/**
 * "Connect a mailbox": a mailbox for a person on the team, on a domain whose records pass (OB026), named as the email is sent. A name with a
 * word prospecting email never uses (OB_WORDS_FL, EN424: it is in every email's intro and footer) is refused before anything is made. Then
 * the browser goes to the outreach workspace's sign-in page; answers only when it refuses.
 */
export async function addMailbox(input: { client_id: number; domain_id: number; person_id: string; first_name: string; last_name: string }): Promise<ActionResult<never>> {
  const started = await attempt<{ url: string }>(async () => {
    const { data, supabase, userId } = await begin(addMailboxSchema, input);
    const restricted = Object.fromEntries(
      (["first_name", "last_name"] as const).flatMap((field) => {
        const word = senderNameWord(data[field]);
        return word ? [[field, senderNameRefusal(word)]] : [];
      }),
    );
    if (Object.keys(restricted).length > 0) throw invalid(restricted);
    await requireClientAdmin(supabase, userId, data.client_id);
    requireOutreachApp();
    const { data: id, error } = await supabase.rpc("sender_mailbox_add", {
      p_client_id: data.client_id, p_domain_id: data.domain_id, p_person_id: data.person_id, p_first_name: data.first_name, p_last_name: data.last_name,
    });
    if (error || id === null) throw dbFailure(error ?? {}, "add the mailbox");
    return { ok: true, data: { url: await startConnect(supabase, data.client_id, id) } };
  });
  if (!started.ok) return started;
  redirect(started.data.url); // outside the try (Next's redirect throws): the browser leaves for the sign-in page
}

const mailboxSchema = z.object({ client_id: clientId, mailbox_id: recordId("Choose a mailbox") });

/** "Connect" on a mailbox that is not connected yet, or "Reconnect" on one the app can no longer read. */
export async function connectMailbox(input: { client_id: number; mailbox_id: number }): Promise<ActionResult<never>> {
  const started = await attempt<{ url: string }>(async () => {
    const { data, supabase, userId } = await begin(mailboxSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    requireOutreachApp();
    const { data: box, error } = await supabase.from("sender_mailboxes").select("id").eq("client_id", data.client_id).eq("id", data.mailbox_id).maybeSingle();
    if (error) throw dbFailure(error, "read the mailbox");
    if (!box) throw fail("Mailbox not found.");
    return { ok: true, data: { url: await startConnect(supabase, data.client_id, box.id) } };
  });
  if (!started.ok) return started;
  redirect(started.data.url);
}

/** Removes a mailbox that never connected (a connected one stays: its sends point at it). */
export async function removeMailbox(input: { client_id: number; mailbox_id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(mailboxSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: removed, error } = await supabase.rpc("sender_mailbox_remove", { p_client_id: data.client_id, p_mailbox_id: data.mailbox_id });
    if (error) throw dbFailure(error, "remove the mailbox");
    if (!removed) throw fail("A connected mailbox stays: its emails point at it.");
    return { ok: true, data: null };
  });
}

// ---------------------------------------------------------------- Task R6c-3: Stop all, the mode, the postal address, Send

const stopSchema = z.object({ client_id: clientId, stopped: z.boolean("Choose on or off") });

/** "Stop all prospecting email" (H7, EN428 C7): every outreach email in every run holds at once while it is on; finding, drafting and
 *  replies go on. Owners and admins of Trifecta's own account. */
export async function setOutreachStopped(input: { client_id: number; stopped: boolean }): Promise<ActionResult<{ stopped: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(stopSchema, input);
    const { error } = await supabase.rpc("outreach_stop_set", { p_client_id: data.client_id, p_stopped: data.stopped });
    if (error) throw dbFailure(error, "change Stop all");
    return { ok: true, data: { stopped: data.stopped } };
  });
}

const EMAIL_MODES = ["off", "by_hand", "automatic"] as const;
const modeSchema = z.object({ client_id: clientId, mode: z.enum(EMAIL_MODES, "Choose off, by hand or automatic") });

/** The account's prospecting email mode (Screen decision 6): a ceiling over every run's; lowering it lowers every run at once. */
export async function setOutreachMode(input: { client_id: number; mode: string }): Promise<ActionResult<{ mode: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(modeSchema, input);
    const { error } = await supabase.rpc("outreach_mode_set", { p_client_id: data.client_id, p_mode: data.mode });
    if (error) throw dbFailure(error, "change the prospecting email mode");
    return { ok: true, data: { mode: data.mode } };
  });
}

const postalSchema = z.object({
  client_id: clientId,
  postal_address: z
    .string("Enter the postal address")
    .trim()
    .min(1, "Enter the postal address")
    .max(200, "Use 200 characters or fewer")
    .refine((text) => !/[\p{Cc}\p{Cf}]/u.test(text), "Use one line, with no hidden characters"),
});

/** The footer's postal address (spec "Footer"): one line, and none of the words prospecting email never uses (it is in every email). */
export async function savePostalAddress(input: { client_id: number; postal_address: string }): Promise<ActionResult<{ postal_address: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(postalSchema, input);
    const word = bannedWordIn(data.postal_address)?.replace(/\*$/, "");
    if (word) throw invalid({ postal_address: `Prospecting email never uses the word "${word}", so it cannot be in the postal address.` });
    const { error } = await supabase.rpc("outreach_postal_set", { p_client_id: data.client_id, p_address: data.postal_address });
    if (error) throw dbFailure(error, "save the postal address");
    return { ok: true, data: { postal_address: data.postal_address } };
  });
}

const sendSchema = z.object({ client_id: clientId, check_id: recordId("Choose an email") });

// Why Send refused an email that has a send already: its newest send's state, in words.
async function sentState(supabase: Supabase, checkId: number): Promise<string> {
  const { data } = await supabase.from("messages").select("status").eq("check_id", checkId).order("id", { ascending: false }).limit(1).maybeSingle();
  if (data?.status === "sending") return "This email is being sent now.";
  if (data?.status === "unknown") return "This email may have gone already, so it is not sent again.";
  return "This email went already.";
}

/** Send on an approved email that waits for a person (Screen decision 3): who pressed it is recorded and the lead's run wakes; the engine
 *  sends it through the gate at once, or the list says why it waits (the window, the caps, a hold). */
export async function sendOutreachNow(input: { client_id: number; check_id: number }): Promise<ActionResult<{ check_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(sendSchema, input);
    const { error } = await supabase.rpc("outbound_send_now", { p_client: data.client_id, p_message: data.check_id });
    // fix round 1 (EN457 M4): the email's true state (a failed send may be sent again, so this is one that went, may have, or is going)
    if (error?.code === "55000") throw fail(await sentState(supabase, data.check_id));
    if (error) throw dbFailure(error, "send the email");
    kickEngine();
    return { ok: true, data: { check_id: data.check_id } };
  });
}
