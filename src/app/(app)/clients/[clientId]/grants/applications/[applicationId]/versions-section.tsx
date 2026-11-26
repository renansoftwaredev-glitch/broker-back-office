"use client";

import { FileCheck } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { EmptyState } from "@/components/empty-state";
import { Term } from "@/components/grants/term";
import { TestDataTag } from "@/components/grants/test-data-note";
import { StatusBadge } from "@/components/status-badge";
import { moveOutsideTrack } from "@/lib/actions/grant-ops";
import {
  approveVersionInside, checkVersionFile, recordClientApproval, recordSignedApproval, registerReleasedPackage, registerVersion, revokeClientApproval,
  sendApprovalForSignature, withdrawVersion,
} from "@/lib/actions/grant-versions";
import type { OpsSnapshot, OpsStepKey, VersionStatus } from "@/lib/grants/ops/contract";
import { SUBMISSION_LINE, USE_RELEASED, WITHDRAWN_WORDS } from "@/lib/grants/ops/words";
import { ActionButton, Disclose, idOf, instant, Noticed, type Option, OpsForm, text } from "./ops-form";

// Versions and client approval (spec §5.4, §5.5, §9.5 to §9.8, D5-3, D5-4; rulings T4-b, PF-2, PF-3): the outside track's start (owners and
// admins), the final file registered as a numbered version with its fingerprint, the agency's approval (owners and admins), and the client's
// written approval of that exact version, recorded from its evidence or from the CRM's e-signature. A version still being checked has
// Check again; a file that cannot be checked says to upload it again (the action's words). Bridge B4: a version written on the platform is the released
// client package (its files are on the Release page); one whose registration failed is used from here (owners and admins), and changes the client
// asks for on it are made in the writing and released again.

export type VersionView = {
  id: number; no: number; source: string; file: string; fingerprint: string | null; status: VersionStatus; registered: string; internal: string | null;
  withdrawn: string | null; testData: boolean; current: boolean;
};
export type ApprovalView = { id: number; words: string; note: string | null; inForce: boolean; testData: boolean };
export type SigningView = { requestId: number; words: string; signed: boolean };
/** Why the released package is changed in the writing and released again: the client asked for changes, its version was withdrawn (or, M-e, the file
 *  uploaded by hand after it), or its stored file is not checked. */
export type RewriteView = "changes" | "withdrawn" | "upload_withdrawn" | "unchecked";

const STATUS: Record<VersionStatus, string> = {
  fingerprinting: "Being checked", registered: "Waiting for the agency's approval", internal_approved: "Approved inside the agency",
  superseded: "Replaced by a newer version", withdrawn: "Withdrawn",
};
const METHODS: Option[] = [
  ["signed_document", "Signed form"], ["email", "Email saved as a PDF"], ["phone", "Phone call (can note changes, never an approval)"],
  ["in_person", "Meeting (can note changes, never an approval)"],
];

export function VersionsSection(p: {
  applicationId: number; primary: OpsStepKey | null; canWrite: boolean; archived: boolean; admin: boolean; canWithdraw: boolean; outsideStart: boolean; canRegister: boolean; files: Option[];
  documentsHref: string; versions: VersionView[]; checklistIncomplete: boolean; statement: string | null; statementNote: string | null;
  released: OpsSnapshot["releasedPackage"]; rewrite: RewriteView | null; rewriteHref: string; packageHref: string | null; atReview: boolean; ineligible: boolean;
  canDecide: boolean; canRevoke: boolean; approvals: ApprovalView[]; contacts: Option[]; evidence: Option[]; signing: SigningView[];
  zones: readonly Option[]; zone: string;
}) {
  const current = p.versions.find((v) => v.current) ?? null;
  const inForce = p.approvals.find((a) => a.inForce) ?? null;
  const register = p.primary === "register_version" && !p.released?.next && !p.rewrite;
  const writtenNext = p.primary === "get_client_approval" && !p.signing.some((s) => s.signed); // a signed request comes first (T11 M7)
  return (
    <Noticed>
      <p className="text-sm">{SUBMISSION_LINE}</p>
      {p.canWrite && p.admin && p.outsideStart && (
        <Disclose open={register} title="Prepare it outside the platform">
          <p className="meta max-w-[70ch]">
            <Term term="outside">Prepared outside the platform</Term>: writing starts now, and the final file is uploaded here when it is done.
          </p>
          <OpsForm
            label="Prepare it outside the platform"
            fields={[{ name: "note", label: "Why it is prepared outside the platform (required)", kind: "textarea", max: 1000 }]}
            submit="Start preparing it"
            primary={register}
            done="Started: the application is in drafting, prepared outside the platform. The lead is told."
            run={(v) => moveOutsideTrack({ applicationId: p.applicationId, toStage: "drafting", note: text(v.note) })}
          />
        </Disclose>
      )}

      {p.released && (
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border px-4 py-3">
          <p className="max-w-[70ch] text-sm">
            A client package was released and is not a version yet. Using it makes it the next version, approved inside the agency in the name of the
            person who uses it. If someone else released it and a required document is not ready, the version then asks that person why it can go
            ahead. The client then approves that exact package.
          </p>
          {p.canWrite && p.admin ? (
            <ActionButton
              label={USE_RELEASED}
              primary={p.primary === "register_version" && p.released.next}
              run={() => registerReleasedPackage({ applicationId: p.applicationId, exportId: p.released!.exportId })}
              done={(r) => r.words}
            />
          ) : (
            <p className="text-sm font-medium">
              {p.archived ? "This grant workspace is archived, so the package cannot be used now. An owner or admin can restore the workspace." : "An owner or admin needs to use the released package."}
            </p>
          )}
        </div>
      )}
      {p.rewrite && (
        <p role="note" className="max-w-[70ch] rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          {p.rewrite === "unchecked" ? (
            <>
              The released package is stored but is not checked yet. Press Check again on its version first. If its file is gone,{" "}
              <AppLink href={p.rewriteHref}>send the writing back to drafting</AppLink> and release it again: the new package becomes the next version.
            </>
          ) : (
            <>
              {p.rewrite === "changes" ? "The client asked for changes." : WITHDRAWN_WORDS[p.rewrite === "upload_withdrawn" ? "outside_upload" : "platform_export"]}{" "}
              <AppLink href={p.rewriteHref}>Send the writing back to drafting</AppLink>, change it and release it again: the new package becomes the next
              version and needs its own approvals.
            </>
          )}
        </p>
      )}

      {p.versions.length === 0 ? (
        <EmptyState icon={FileCheck} title="No final file yet">
          The final application file becomes version 1: the released client package, or a file uploaded here.
        </EmptyState>
      ) : (
        <ul aria-label="Versions" className="flex flex-col">
          {p.versions.map((v) => (
            <li key={v.id} aria-label={`Version ${v.no}`} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  <Term term="version">Version {v.no}</Term>
                </span>
                <StatusBadge status={STATUS[v.status]} />
                {v.testData && <TestDataTag />}
              </div>
              <p className="meta [overflow-wrap:anywhere]">
                {v.source} · {v.file} · {v.registered}
              </p>
              <p className="text-sm">
                <Term term="fingerprint">Fingerprint</Term>: {v.fingerprint ? <code className="font-mono">{v.fingerprint}</code> : "not recorded yet"}
              </p>
              {v.internal && <p className="text-sm [overflow-wrap:anywhere]">{v.internal}</p>}
              {v.current && p.packageHref && (
                <p className="text-sm">
                  Download the package under <AppLink href={p.packageHref}>Files on the Release page</AppLink> and share it with the client. Nothing is sent from here.
                </p>
              )}
              {v.withdrawn && <p className="text-sm [overflow-wrap:anywhere]">{v.withdrawn}</p>}
              {p.canWrite && v.current && v.status === "fingerprinting" && (
                <ActionButton
                  label="Check again"
                  name={`Check again: version ${v.no}`}
                  primary={p.primary === "approve_inside"}
                  run={() => checkVersionFile({ versionId: v.id })}
                  done={(r) => (r.status === "fingerprinting" ? "Still being checked. Try again in a minute." : `Version ${v.no} is checked. Its fingerprint is recorded.`)}
                />
              )}
              {p.canWrite && p.admin && v.current && v.status === "registered" && (
                <Disclose open={p.primary === "approve_inside"} title="Approve for the client">
                  <OpsForm
                    label={`Approve version ${v.no} for the client`}
                    fields={[{
                      name: "note", label: p.checklistIncomplete ? "Why it can go ahead (required)" : "Note (optional)", kind: "textarea", max: 1000,
                      hint: p.checklistIncomplete ? "Some required documents are not ready, so say why it can go ahead anyway." : undefined,
                    }]}
                    submit="Approve for the client"
                    primary={p.primary === "approve_inside"}
                    done={`Version ${v.no} is approved inside the agency. The lead is told; next, the client's written approval.`}
                    run={(f) => approveVersionInside({ versionId: v.id, note: text(f.note) })}
                  />
                </Disclose>
              )}
              {p.canWrite && p.canWithdraw && v.current && (
                <Collapsible title="Withdraw this version" label={`Withdraw version ${v.no}`} flat>
                  <OpsForm
                    label={`Withdraw version ${v.no}`}
                    fields={[{ name: "note", label: "Why it is withdrawn (required)", kind: "textarea", max: 1000 }]}
                    submit="Withdraw the version"
                    done={`Version ${v.no} is withdrawn.`}
                    run={(f) => withdrawVersion({ versionId: v.id, note: text(f.note) })}
                  />
                </Collapsible>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.canWrite && p.canRegister && (
        <Disclose open={register && !p.outsideStart} title={current ? "Upload a new version" : "Upload the final file"}>
          <p className="meta max-w-[70ch]">
            Upload the file on the customer&apos;s <AppLink href={p.documentsHref}>Documents tab</AppLink> first, then choose it here. A new version
            replaces the one before, and needs its own approvals.
          </p>
          {p.files.length > 0 ? (
            <OpsForm
              label="Register the final file"
              fields={[{ name: "grantDocumentId", label: "Final application file", kind: "select", options: p.files, choose: "Choose the file" }]}
              submit="Register the final file"
              primary={register && !p.outsideStart}
              done={(r: { versionNo: number }) => `Version ${r.versionNo} is registered and its file is checked. An owner or admin approves it next.`}
              run={(v) => registerVersion({ applicationId: p.applicationId, grantDocumentId: idOf(v.grantDocumentId) ?? 0, source: "outside_upload" })}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No customer document can be chosen yet.</p>
          )}
        </Disclose>
      )}

      <h3 className="font-medium">
        <Term term="written">Client approval</Term>
      </h3>
      {current?.status === "internal_approved" && (p.statement ? (
        <figure className="flex flex-col gap-1">
          <figcaption className="meta">The approval wording the client signs (version {current.no})</figcaption>
          <blockquote className="border-l-2 pl-3 text-sm [overflow-wrap:anywhere]">{p.statement}</blockquote>
        </figure>
      ) : (
        p.statementNote && <p className="meta max-w-[70ch]">{p.statementNote}</p>
      ))}
      {p.approvals.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {p.ineligible ? "This customer no longer meets a hard rule of this grant, so no approval is asked for. The step at the top of the page says what to do."
            : current?.status !== "internal_approved" ? "The client approves once the agency has approved the file."
            : p.atReview ? "Waiting for the client's written approval of this version." : "The client's approval is recorded while the application is at client review."}
        </p>
      ) : (
        <ul aria-label="Client decisions" className="flex flex-col">
          {p.approvals.map((a) => (
            <li key={a.id} className="flex min-w-0 flex-col gap-1 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm [overflow-wrap:anywhere]">{a.words}</p>
                {a.testData && <TestDataTag />}
              </div>
              {a.note && <p className="meta [overflow-wrap:anywhere]">{a.note}</p>}
              {p.canWrite && p.canRevoke && a.inForce && (
                <Collapsible title="Revoke the approval" flat>
                  <OpsForm
                    label="Revoke the approval"
                    fields={[{ name: "note", label: "Why it is revoked (required)", kind: "textarea", max: 1000 }]}
                    submit="Revoke the approval"
                    done="Revoked. The application is back in client review."
                    run={(f) => revokeClientApproval({ approvalId: a.id, note: text(f.note) })}
                  />
                </Collapsible>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.signing.length > 0 && (
        <ul aria-label="E-signature requests" className="flex flex-col gap-2">
          {p.signing.map((s) => (
            <li key={s.requestId} className="flex min-w-0 flex-wrap items-center gap-3">
              <p className="text-sm [overflow-wrap:anywhere]">{s.words}</p>
              {p.canWrite && p.canDecide && s.signed && current && (
                <ActionButton
                  label="Record the signed approval"
                  primary={p.primary === "get_client_approval"}
                  run={() => recordSignedApproval({ versionId: current.id, signingRequestId: s.requestId })}
                  done="Recorded: the client approved this version by e-signature. It is ready to submit."
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {p.canWrite && p.canDecide && current && !inForce && (
        <>
          <Disclose open={writtenNext} title="Record a written approval">
            <OpsForm
              label="Record the client's decision"
              primary={writtenNext}
              fields={[
                { name: "decision", label: "The client's decision", kind: "select", options: [["approved", "Approved this version"], ["changes_requested", "Asked for changes"]] },
                { name: "approverContactId", label: "Who decided", kind: "select", options: p.contacts, choose: "Choose a contact" },
                { name: "approverName", label: "Their name, as they gave it", kind: "text", max: 200 },
                { name: "approverTitle", label: "Their title (optional)", kind: "text", max: 200 },
                { name: "authorityConfirmed", label: "They confirmed they can approve for the company", kind: "check" },
                { name: "method", label: "How they decided", kind: "select", options: METHODS },
                { name: "evidenceDocumentId", label: "The signed form or saved email", kind: "select", options: p.evidence, choose: "No file", optional: true, hint: "Upload it on the Documents tab first. An approval needs it." },
                { name: "clientDecidedAt", label: "When they decided", kind: "datetime" },
                { name: "clientDecidedTz", label: "Time zone", kind: "select", options: p.zones, value: p.zone },
                { name: "note", label: "Note (optional)", kind: "textarea", max: 1000 },
              ]}
              submit="Record the decision"
              done="Recorded. The lead is told."
              run={(v) =>
                recordClientApproval({
                  versionId: current.id, decision: text(v.decision) as "approved", approverContactId: idOf(v.approverContactId) ?? 0, approverName: text(v.approverName),
                  approverTitle: text(v.approverTitle), authorityConfirmed: v.authorityConfirmed === true, method: text(v.method) as "email",
                  evidenceDocumentId: idOf(v.evidenceDocumentId) ?? null, clientDecidedAt: instant(v.clientDecidedAt, v.clientDecidedTz), clientDecidedTz: text(v.clientDecidedTz), note: text(v.note),
                })
              }
            />
          </Disclose>
          <Collapsible title="Send for e-signature" flat>
            <OpsForm
              label="Send the approval for e-signature"
              fields={[
                { name: "approverContactId", label: "Who signs", kind: "select", options: p.contacts, choose: "Choose a contact" },
                { name: "expiresDays", label: "Days before the link expires", kind: "text", value: "14" },
              ]}
              submit="Send for e-signature"
              done="Sent for e-signature. Once it is signed, record it here."
              run={(v) => sendApprovalForSignature({ versionId: current.id, approverContactId: idOf(v.approverContactId) ?? 0, expiresDays: Number(text(v.expiresDays)) })}
            />
          </Collapsible>
        </>
      )}
    </Noticed>
  );
}
