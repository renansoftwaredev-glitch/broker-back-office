"use server";

// Audit Tasks 3 and 8 (audit spec §4, §13): start an audit, dismiss a finding, delete an audit, and the agency's site opt-out list. Thin: zod
// first, then the member's own session calls the definer functions, which check the member again and answer with a code (BA001-BA007,
// CR007), shown in words (CODE_MESSAGES). The person checks' forms (Task 10) add theirs here.
import { refresh } from "next/cache";
import { z } from "zod";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import { normaliseAuditUrl } from "@/lib/business-audit/parse";
import { kickAuditWorker } from "@/lib/business-audit/server";
import { attempt, begin, blankText, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

const done = <T>(data: T): ActionResult<T> => {
  refresh();
  return { ok: true, data };
};

// The generated types call every argument non-null; null is "none" to these functions.
const orNull = <T>(value: T | null | undefined) => (value ?? null) as T;

const ADDRESS = "Enter the website address, like https://example.com";
// A public site's address as the reader can read it: http or https on its own port, a host with a dot, no credentials.
const siteAddress = z.string().transform((text, ctx) => {
  const url = normaliseAuditUrl(text);
  const parsed = url ? new URL(url) : null;
  if (!url || !parsed || parsed.port !== "" || !parsed.hostname.includes(".") || url.length > 2048) {
    ctx.issues.push({ code: "custom", message: ADDRESS, input: text });
    return "";
  }
  return url;
});

const startSchema = z
  .object({
    clientId: recordId(),
    url: siteAddress,
    companyId: recordId().nullish(),
    companyName: blankText(200),
    opportunityId: recordId().nullish(),
    // an industry with audit content (src/lib/business-audit/industries.ts), or null: "Other", the generic checks only
    packKey: z.string().refine((key) => Object.hasOwn(INDUSTRY_AUDITS, key), "Choose an industry").nullish(),
    placeId: blankText(300).nullish(),
  })
  .refine((s) => s.companyId || s.companyName, { error: "Enter the business name", path: ["companyName"] });

/** Starts an audit of a business's website in Trifecta's own account. Returns its id. */
export async function startBusinessAudit(input: z.input<typeof startSchema>): Promise<ActionResult<{ auditId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(startSchema, input);
    const { data: id, error } = await supabase.rpc("business_audit_start", {
      p_client_id: data.clientId,
      p_url: data.url,
      p_company_id: orNull(data.companyId),
      p_company_name: orNull(data.companyName),
      p_opportunity_id: orNull(data.opportunityId),
      p_pack_key: orNull(data.packKey),
      p_place_id: orNull(data.placeId),
    });
    if (error) throw dbFailure(error, "start the audit");
    kickAuditWorker(); // the site checks start within seconds; the cron run (every minute) does the rest
    return done({ auditId: id as number });
  });
}

const dismissSchema = z
  .object({ clientId: recordId(), findingId: recordId(), reason: blankText(300), dismiss: z.boolean() })
  .refine((d) => !d.dismiss || (d.reason?.length ?? 0) >= 3, { error: "Say why, in 3 to 300 characters", path: ["reason"] });

/** Dismisses a finding with the reason it is wrong, or opens it again. */
export async function dismissAuditFinding(input: z.input<typeof dismissSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dismissSchema, input);
    const { error } = await supabase.rpc("business_audit_finding_dismiss", {
      p_client_id: data.clientId, p_finding_id: data.findingId, p_reason: orNull(data.dismiss ? data.reason : null), p_dismiss: data.dismiss,
    });
    if (error) throw dbFailure(error, "save the finding");
    return done(true as const);
  });
}

const deleteSchema = z.object({ clientId: recordId(), auditId: recordId() });

/** Deletes an audit and everything in it (owners and admins). */
export async function deleteBusinessAudit(input: z.input<typeof deleteSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(deleteSchema, input);
    const { error } = await supabase.rpc("business_audit_delete", { p_client_id: data.clientId, p_audit_id: data.auditId });
    if (error) throw dbFailure(error, "delete the audit");
    return done(true as const);
  });
}

const SITE = "Enter a site address, like example.com";
// A pasted address is read for its host; kept in lower case without www., as the database keeps it.
const siteDomain = z.string().transform((text, ctx) => {
  const trimmed = text.trim().toLowerCase();
  const host = URL.canParse(trimmed) && /^https?:/.test(trimmed) ? new URL(trimmed).hostname : trimmed;
  const domain = host.replace(/\.$/, "").replace(/^www\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || domain.length > 253) {
    ctx.issues.push({ code: "custom", message: SITE, input: text });
    return "";
  }
  return domain;
});
const optOutSchema = z.object({ agencyId: recordId(), domain: siteDomain, on: z.boolean(), reason: blankText(300) });

/** Adds a site to the agency's opt-out list (no audit reads it again), or removes it (owners and admins). */
export async function setSiteOptOut(input: z.input<typeof optOutSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(optOutSchema, input);
    const { error } = await supabase.rpc("business_audit_optout_set", {
      p_agency_id: data.agencyId, p_domain: data.domain, p_on: data.on, p_reason: orNull(data.reason),
    });
    if (error) throw dbFailure(error, "save the opt-out list");
    return done(true as const);
  });
}
