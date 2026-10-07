// Shared plumbing for the CRM server actions. Not a "use server" file: a server-action file may only export
// async functions, and none of this is callable from the browser.
import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";
import type { Json } from "@/lib/database.types";
import { mergeCustom, validateCustom } from "@/lib/fields/validate";
import { createServerSupabase } from "@/lib/supabase/server";
import type { ActionResult } from "./result";

export type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
type DbError = { code?: string; message?: string };
type Failure = Extract<ActionResult<never>, { ok: false }>;

// ---------------------------------------------------------------- ending an action early

// Thrown to end an action with a failure result; `attempt` turns it back into the return value.
export class ActionError extends Error {
  constructor(readonly result: Failure) {
    super(result.error);
  }
}

export const fail = (error: string) => new ActionError({ ok: false, error });
export const invalid = (fieldErrors: Record<string, string>) =>
  new ActionError({ ok: false, error: "Check the highlighted fields.", fieldErrors });

export async function attempt<T>(run: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ActionError) return error.result;
    throw error;
  }
}

// Plain messages only: the database error text is never passed on to the user.
export function dbFailure(error: DbError, what: string): ActionError {
  if (error.code === "42501") return fail("You do not have access to this client. Sign in again with MFA and retry.");
  if (error.code === "23503") return fail("A linked record does not exist for this client.");
  if (error.code === "23505") return fail("That already exists.");
  // Code and message only: Postgres puts row values in `details`, never in `message`, and the details stay out of logs.
  console.error(`could not ${what}`, { code: error.code, message: error.message });
  return fail(`Could not ${what}. Please try again.`);
}

// The id of the first row a write returned. No row means the id is not the caller's to change (or does not exist).
export function writtenId(rows: { id: number }[] | null, error: DbError | null, what: string, notFound: string) {
  if (error) throw dbFailure(error, what);
  const row = rows?.[0];
  if (!row) throw fail(notFound);
  return { ok: true, data: { id: row.id } } as const;
}

// Drops fields the caller left out (undefined) so an update sends only what changed; null still clears a column.
export function changes<T extends Record<string, unknown>>(row: T): Partial<T> {
  const set = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as Partial<T>;
  if (Object.keys(set).length === 0) throw fail("Nothing to change.");
  return set;
}

// ---------------------------------------------------------------- input and session

// Validates the input, then resolves the signed-in user. Failures end the action through `attempt`.
export async function begin<S extends z.ZodType>(schema: S, input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    throw invalid(fieldErrors);
  }
  const supabase = await createServerSupabase();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw fail("Sign in to continue.");
  return { data: parsed.data as z.output<S>, supabase, userId: auth.user.id };
}

// ---------------------------------------------------------------- input fields

export const recordId = (message = "Invalid id") => z.int({ error: message }).positive(message);
export const idOnly = z.object({ id: recordId() });

export const requiredText = (message: string, max = 200) =>
  z.string().trim().min(1, message).max(max, `Use ${max} characters or fewer`);

// Blank becomes null, so a form can clear a column.
export const optionalText = (max = 200) =>
  z.string().trim().max(max, `Use ${max} characters or fewer`).transform((v) => v || null).nullish();

export const phone = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const e164 = value && normalizePhone(value);
    if (value && !e164) ctx.issues.push({ code: "custom", message: "Phone not valid", input: value });
    return e164 || null; // stored as E.164
  })
  .nullish();

export const email = z
  .string()
  .trim()
  .refine((v) => v === "" || (v.length <= 254 && z.email().safeParse(v).success), "Email not valid")
  .transform((v) => v || null)
  .nullish();

export const teamMember = z.guid({ error: "Not a team member" }).nullish();

export const customInput = z.record(z.string(), z.unknown()).optional();

// Trimmed, non-empty, no repeats.
export const tagList = (max: number) =>
  z
    .array(z.string().trim().min(1, "Enter a tag").max(50, "Use 50 characters or fewer"))
    .max(max, `Use ${max} tags or fewer`)
    .transform((tags) => [...new Set(tags)]);

// Intl lists canonical zones only, and "UTC" (the clients.timezone default) is not one of them.
const timeZones = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
export const timeZone = z.string().refine((tz) => timeZones.has(tz), "Choose a valid time zone");

// ---------------------------------------------------------------- checks that need the database

// Owners and assignees must belong to the agency that owns the client (a client's team is its agency's members).
async function teamErrors(supabase: Supabase, userId: string, clientId: number, people: Record<string, string | null | undefined>) {
  // The caller needs no lookup: a write by someone outside the agency is refused by row-level security anyway.
  const others = Object.entries(people).filter((entry): entry is [string, string] => !!entry[1] && entry[1] !== userId);
  if (others.length === 0) return {};
  const { data: client, error } = await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check the agency team");
  if (!client) throw fail("Client not found.");
  const { data: members, error: membersError } = await supabase
    .from("agency_members")
    .select("user_id")
    .eq("agency_id", client.agency_id)
    .in("user_id", others.map(([, user]) => user));
  if (membersError) throw dbFailure(membersError, "check the agency team");
  const onTeam = new Set((members ?? []).map((m) => m.user_id));
  return Object.fromEntries(others.filter(([, user]) => !onTeam.has(user)).map(([field]) => [field, "Not a team member"]));
}

// Throws a field-error response for every person in `people` who is not a team member.
export async function checkTeam(supabase: Supabase, userId: string, clientId: number, people: Record<string, string | null | undefined>) {
  const errors = await teamErrors(supabase, userId, clientId, people);
  if (Object.keys(errors).length > 0) throw invalid(errors);
}

const RECORDS = {
  contact: { table: "contacts", label: "Contact" },
  company: { table: "companies", label: "Company" },
  opportunity: { table: "opportunities", label: "Opportunity" },
} as const;

type References = {
  clientId: number;
  object: keyof typeof RECORDS;
  /** The custom values from the input; undefined leaves the stored values alone. */
  custom?: Record<string, unknown>;
  /** Users that must belong to the client's agency team, keyed by the input field they came from. */
  people?: Record<string, string | null | undefined>;
  /** The id of the record being updated. Its `custom` is then merged over the stored values (ruling 22). */
  updating?: number;
};

// Validates `custom` against the client's field definitions for `object` (spec section 5) and checks that every
// user in `people` is a team member. Throws one field-error response covering all problems; otherwise returns the
// custom value to store (undefined when `custom` was not given).
export async function checkReferences(
  supabase: Supabase,
  userId: string,
  { clientId, object, custom, people = {}, updating }: References,
): Promise<Record<string, Json> | undefined> {
  const fieldErrors: Record<string, string> = {};
  let value: Record<string, Json> | undefined;
  if (custom) {
    let stored: Record<string, unknown> = {};
    if (updating !== undefined) {
      const { table, label } = RECORDS[object];
      const { data: row, error } = await supabase.from(table).select("custom").eq("client_id", clientId).eq("id", updating).maybeSingle();
      if (error) throw dbFailure(error, `check the ${object}`);
      if (!row) throw fail(`${label} not found.`);
      stored = typeof row.custom === "object" && row.custom !== null && !Array.isArray(row.custom) ? row.custom : {};
    }
    const { data: defs, error } = await supabase
      .from("field_definitions")
      .select("key, type, options, required")
      .eq("client_id", clientId)
      .eq("object", object);
    if (error) throw dbFailure(error, "check the custom fields");
    const result = updating === undefined ? validateCustom(defs ?? [], custom) : mergeCustom(defs ?? [], stored, custom);
    if (result.ok) value = result.value as Record<string, Json>; // validation only produces JSON values
    else for (const [key, message] of Object.entries(result.errors)) fieldErrors[`custom.${key}`] = message;
  }
  Object.assign(fieldErrors, await teamErrors(supabase, userId, clientId, people));
  if (Object.keys(fieldErrors).length > 0) throw invalid(fieldErrors);
  return value;
}
