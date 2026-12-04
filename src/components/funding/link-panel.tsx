"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useId, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { CLASS_LABELS } from "@/components/funding/vault-upload";
import { control, FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { createDocumentLink, reviewDocumentRequest, revokeAuthorization, turnOffDocumentLink } from "@/lib/actions/links";
import { AUTH_KIND_LABELS, AUTH_KINDS, type AuthKind, DATA_CLASS_WORDS, FUNDING_PRODUCTS, LENDER_CLASS_WORDS } from "@/lib/funding/authorizations";
import { NO_AGREEMENT } from "@/lib/actions/result";
import type { FeeAgreementTerms } from "@/lib/funding/fee-agreement";
import { staffTitle } from "@/lib/funding/items";
import { renderTemplate } from "@/lib/funding/templates";
import { LINK_EXPIRY_DAYS } from "@/lib/funding/thresholds";
import { dollarsText, toCents } from "@/lib/money";
import { cleanFigure } from "@/lib/proposals/figure";
import { checklistRequests, LINK_CLASSES, type VaultClass } from "@/lib/vault/files";

export type LinkRequestRow = { id: number; kind: string; title: string | null; status: string; reason: string | null };
// `who` (F2-J fix round 1, EN944, 5): the link's contact by name, so the applicant's and an owner's own link are told apart; null: unknown
export type LinkRow = { id: number; made: string; expires: string; state: "active" | "off" | "expired"; requests: LinkRequestRow[]; who?: string | null };
export type GrantRow = { id: number; kind: AuthKind; given: string; inForce: boolean };
type Figure = "monthly_revenue_stated" | "annual_income_stated" | "monthly_debt_stated";
type Lender = { id: number; name: string };

const STATUS: Record<string, string> = { needed: "Needed", received: "Received", accepted: "Accepted", replace: "Asked to replace", done: "Given" };
const FIGURES: [Figure, string][] = [
  ["monthly_revenue_stated", "Monthly revenue"],
  ["annual_income_stated", "Annual income"],
  ["monthly_debt_stated", "Monthly debt payments"],
];
const box = "size-4 shrink-0 accent-primary";
const choice = "inline-flex min-h-8 items-center gap-2 text-sm";

// The document link on a deal (Funding Task 13, spec §7): ask the client for documents and authorizations through one private link, see
// what came back, accept a file or ask for a new one, turn a link off, and record a client's revocation. The link is shown once, right
// after it is made; with it, the "Documents still missing" message to send from your own email or phone.
export function LinkPanel(props: {
  clientId: number;
  contactId: number | null;
  opportunityId: number;
  business: string;
  firstName: string;
  checklist: string[];
  publishedKinds: AuthKind[];
  targets: { id: number; name: string }[];
  figures: Partial<Record<Figure, number>>;
  product: string | null; // the deal's product field, to preset the application's product (FR29)
  canReview: boolean; // FR32: owners, admins and staff with the vault grant, who can open the files
  canSetFee?: boolean; // FX-0, FR59: owners, admins and staff with the money grant name the fee in the fee consent
  agreement?: boolean; // F2-B (EN901, M4): a business funding deal, the only one the fee agreement is offered on
  agreementTerms?: FeeAgreementTerms | null; // broker P0 Task 13: the published agreement's terms; null before the broker publishes one
  links: LinkRow[];
  grants: GrantRow[];
  lenders?: Lender[]; // the client's lenders a lender-sharing box may name (Task 24)
  authorizations?: boolean; // false: the grants show elsewhere (the funding deal page's Apply phase, F1-6a)
}) {
  const [made, setMade] = useState<{ path: string; documents: number } | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <h3 className="font-medium">Document links</h3>
      {made && <NewLink path={made.path} documents={made.documents} business={props.business} firstName={props.firstName} />}
      {props.links.length === 0 ? (
        <p className="meta">No document links yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {props.links.map((link) => (
            <LinkItem key={link.id} link={link} canReview={props.canReview} />
          ))}
        </ul>
      )}
      {props.contactId === null ? (
        <p className="meta">Add a contact to this deal to ask for documents by link.</p>
      ) : (
        <Collapsible flat title="Request documents">
          <RequestForm {...props} contactId={props.contactId} onMade={setMade} />
        </Collapsible>
      )}

      {props.authorizations !== false && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="font-medium">Authorizations given</h3>
          <AuthorizationsGiven grants={props.grants} />
        </div>
      )}
    </div>
  );
}

// The authorizations a client gave, newest first, each in force or not; Revoke only while in force (FR25). On a deal, its own and those
// given on no deal; on the contact page, all of them, so every grant can be revoked somewhere.
export function AuthorizationsGiven({ grants }: { grants: GrantRow[] }) {
  if (grants.length === 0) return <p className="meta">None yet.</p>;
  return (
    <ul className="flex flex-col gap-2" aria-label="Authorizations given">
      {grants.map((grant) => (
        <GrantItem key={grant.id} grant={grant} />
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- the new link, shown once

function NewLink({ path, documents, business, firstName }: { path: string; documents: number; business: string; firstName: string }) {
  const message = (url: string) =>
    renderTemplate("documents_missing", { first_name: firstName || "there", business, missing: String(documents), total: String(documents), link: url }).body;
  return <LinkShownOnce path={path} message={documents > 0 ? message : null} />;
}

// A new link's path, shown this once with Copy (only its hash is kept), and the message to send with it, built from its full URL. Also
// shown when asking for a stip or publishing an offer makes the deal's link (Task 25).
export function LinkShownOnce({ path, message: compose }: { path: string; message: ((url: string) => string) | null }) {
  const id = useId();
  const [copied, setCopied] = useState("");
  const url = `${window.location.origin}${path}`; // rendered only after the action returned the path, so always in the browser
  const message = compose?.(url) ?? null;

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`${what} copied.`);
    } catch {
      setCopied(`Could not copy. Select the ${what.toLowerCase()} and copy it.`);
    }
  }

  return (
    <div className="card flex flex-col gap-2 p-4">
      <p className="text-sm">
        Copy this link now: it is shown only once, because we keep only a fingerprint of it. It works for {LINK_EXPIRY_DAYS} days. If it is lost, turn
        it off and make a new one.
      </p>
      <label htmlFor={`${id}-link`} className="text-sm font-medium">
        Document link
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <input id={`${id}-link`} readOnly value={url} onFocus={(event) => event.currentTarget.select()} className={`h-9 min-w-0 flex-1 basis-80 ${control}`} />
        <Button type="button" variant="outline" onClick={() => copy(url, "Link")}>
          Copy link
        </Button>
      </div>
      {message && (
        <>
          <label htmlFor={`${id}-message`} className="text-sm font-medium">
            Message to send from your own email or phone
          </label>
          <textarea id={`${id}-message`} readOnly value={message} rows={4} className={`py-2 ${control}`} />
          <div>
            <Button type="button" variant="outline" onClick={() => copy(message, "Message")}>
              Copy message
            </Button>
          </div>
        </>
      )}
      <p role="status" className="min-h-5 text-sm">
        {copied}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- asking for documents and authorizations

type DocRow = { key: number; title: string; class: VaultClass; checked: boolean };
// A dollars field to whole cents: blank is no figure; text that is not an amount is sent as null, which the action names.
const centsOf = (text: string) => (text.trim() === "" ? undefined : toCents(text));

function RequestForm({
  clientId,
  contactId,
  opportunityId,
  checklist,
  publishedKinds,
  targets,
  figures,
  product,
  lenders = [],
  canSetFee = false,
  agreement = false,
  agreementTerms = null,
  onMade,
}: {
  clientId: number;
  contactId: number;
  opportunityId: number;
  checklist: string[];
  publishedKinds: AuthKind[];
  targets: { id: number; name: string }[];
  figures: Partial<Record<Figure, number>>;
  product: string | null;
  lenders?: Lender[];
  canSetFee?: boolean;
  agreement?: boolean;
  agreementTerms?: FeeAgreementTerms | null;
  onMade: (made: { path: string; documents: number }) => void;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [docs, setDocs] = useState<DocRow[]>(() => checklistRequests(checklist).map((row, key) => ({ key, ...row })));
  const nextKey = useRef(docs.length);
  const [kinds, setKinds] = useState<AuthKind[]>([]);
  const [sent, setSent] = useState<{ docs: number[]; kinds: AuthKind[] }>({ docs: [], kinds: [] });
  const [status, setStatus] = useState("");

  // The first error at this path or under it (zod paths: documents.0.title, authorizations.1.scope.lender_classes.0).
  const errorAt = (path: string) => Object.entries(fieldErrors).find(([key]) => key === path || key.startsWith(`${path}.`))?.[1] ?? null;
  const docError = (key: number, field: string) => (sent.docs.includes(key) ? errorAt(`documents.${sent.docs.indexOf(key)}.${field}`) : null);
  const kindPath = (kind: AuthKind) => `authorizations.${sent.kinds.indexOf(kind)}`;
  const kindError = (kind: AuthKind, field: string) => (sent.kinds.includes(kind) ? errorAt(`${kindPath(kind)}.scope.${field}`) : null);
  const kindLevelError = (kind: AuthKind) =>
    sent.kinds.includes(kind)
      ? (fieldErrors[`${kindPath(kind)}.kind`] ?? fieldErrors[`${kindPath(kind)}.scope`] ?? fieldErrors[`${kindPath(kind)}.scope.attested`] ?? null)
      : null;

  function scopeOf(kind: AuthKind, data: FormData): Record<string, unknown> {
    const text = (name: string) => String(data.get(name) ?? "");
    // the chosen lenders, by id and by the name the client reads, in one order
    const named = () => {
      const ids = data.getAll(`link_named_${kind}`).map(Number);
      const chosen = lenders.filter((l) => ids.includes(l.id));
      return chosen.length > 0 ? { lender_ids: chosen.map((l) => l.id), lender_names: chosen.map((l) => l.name) } : {};
    };
    switch (kind) {
      case "data_sharing": {
        const shared = data.getAll("link_shared").map(String);
        const classes = data.getAll("link_lenders").map(String);
        return { ...named(), ...(classes.length > 0 ? { lender_classes: classes } : {}), ...(shared.length > 0 ? { data_classes: shared } : {}) };
      }
      case "credit_pull":
        return { pull_type: text("link_pull"), ...named() };
      case "application": {
        const attested = Object.fromEntries(
          FIGURES.flatMap(([key]) => {
            const cents = centsOf(text(`link_${key}`));
            return cents === undefined ? [] : [[key, cents]];
          }),
        );
        const issuer = text("link_issuer").trim();
        return { ...named(), ...(issuer ? { issuer } : {}), product: text("link_product"), ...(Object.keys(attested).length > 0 ? { attested } : {}) };
      }
      case "fee_terms": {
        // F2-B (§5.2 (b)): the fee agreement by default, its exact terms (the database gives it the agreement's own text)
        if (agreement && agreementTerms && text("link_fee_choice") !== "other") return { ...agreementTerms };
        // FX-0: an amount in dollars as typed ("$1,500"), or a percent ("2.5" or "2.5%", to basis points) and what it is of; blank is
        // no figure, and a typed value that is not a figure goes as null, which the action names
        const typed = (name: string, kind: "money" | "share") => (text(name).trim() === "" ? undefined : toCents(cleanFigure(text(name), kind)));
        if (text("link_fee_kind") === "amount") return { fee_cents: typed("link_fee_amount", "money") };
        return { fee_bp: typed("link_fee_percent", "share"), fee_basis: text("link_fee_basis") || undefined };
      }
      case "share_summary": {
        const target = targets.find((t) => String(t.id) === text("link_target"));
        return { target_client_id: target?.id ?? 0, target_name: target?.name ?? "", reports: data.get("link_reports") === "on" };
      }
      default:
        return {};
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const chosen = docs.filter((row) => data.get(`link_doc_${row.key}`) === "on");
    setSent({ docs: chosen.map((row) => row.key), kinds });
    setStatus("");
    const result = await submit(() =>
      createDocumentLink({
        client_id: clientId,
        contact_id: contactId,
        opportunity_id: opportunityId,
        documents: chosen.map((row) => ({ title: String(data.get(`link_doc_title_${row.key}`) ?? ""), class: String(data.get(`link_doc_class_${row.key}`) ?? "") as VaultClass })),
        authorizations: kinds.map((kind) => ({ kind, scope: scopeOf(kind, data) })),
      }),
    );
    if (!result) return;
    onMade({ path: result.link, documents: chosen.length });
    setStatus("Link made. Copy it from the box above: it is shown only once.");
    router.refresh();
  }

  const toggleKind = (kind: AuthKind, on: boolean) => setKinds((list) => (on ? AUTH_KINDS.filter((k) => k === kind || list.includes(k)) : list.filter((k) => k !== kind)));
  // FX-0 (FR59): the fee in a fee consent is set by someone who may set the client's fee; the box is offered to them only
  // F2-B: the fee agreement needs no published fee text, so the fee box is theirs whatever is published
  const offered = AUTH_KINDS.filter((kind) => (kind === "fee_terms" ? canSetFee : publishedKinds.includes(kind)));

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-medium">Documents</legend>
        {docs.length === 0 && <p className="meta">This stage lists no documents to collect. Add one below.</p>}
        {docs.map((row, i) => (
          <div key={row.key} className="flex flex-col gap-2 rounded-md border p-3">
            <label className={choice}>
              <input type="checkbox" name={`link_doc_${row.key}`} defaultChecked={row.checked} className={box} />
              Ask for document {i + 1}
            </label>
            <TextField label="What the client uploads" id={`link_doc_title_${row.key}`} defaultValue={row.title} maxLength={200} error={docError(row.key, "title")} />
            <SelectField label="Type" id={`link_doc_class_${row.key}`} defaultValue={row.class} error={docError(row.key, "class")}>
              {LINK_CLASSES.map((cls) => (
                <option key={cls} value={cls}>
                  {CLASS_LABELS[cls]}
                </option>
              ))}
            </SelectField>
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setDocs((rows) => [...rows, { key: nextKey.current++, title: "", class: "business_document", checked: true }])}
          >
            Add a document
          </Button>
        </div>
        <FormError id="link-documents-error" message={fieldErrors.documents ?? null} />
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-medium">Authorizations</legend>
        {offered.length === 0 ? (
          <p className="meta">No authorization text is published for this client yet. An owner publishes them under Settings, Authorizations.</p>
        ) : (
          <p className="meta">The client reads the published text of each one you tick, with the details below, and agrees on the link&apos;s page.</p>
        )}
        {!canSetFee && <p className="meta">Fee terms are set by owners, admins and staff with money access. Anyone can ask for the fee agreement from the Missing items.</p>}
        {offered.map((kind) => (
          <div key={kind} className="flex flex-col gap-2">
            <label className={choice}>
              <input type="checkbox" checked={kinds.includes(kind)} onChange={(event) => toggleKind(kind, event.currentTarget.checked)} className={box} />
              {AUTH_KIND_LABELS[kind]}
            </label>
            {kinds.includes(kind) && (
              <div className="ml-6 flex flex-col gap-3">
                <ScopeFields kind={kind} targets={targets} figures={figures} product={product} lenders={lenders} agreement={agreement} agreementTerms={agreementTerms} errorFor={(field) => kindError(kind, field)} />
                <FormError id={`link-${kind}-error`} message={kindLevelError(kind)} />
              </div>
            )}
          </div>
        ))}
      </fieldset>

      <FormError id="link-error" message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Make the link
        </Button>
      </div>
    </form>
  );
}

// FX-0 (C397, C398): the fee this client agrees to, set here before the consent is sent: an amount, or a percent of the amount funded or
// of the net disbursed. The client reads it on the link as its fee for each deal, billed only after that deal is funded; the fee line made
// at Mark funded is it.
// F2-B (§5.2 (b), §5.4): first the choice, the fee agreement (the broker's published one, signed with the client's initials) by default,
// or another fee with today's fields, on a fee text other than the agreement's. Before the broker publishes one, another fee only, and why.
function FeeFields({ errorFor, agreement, terms }: { errorFor: (field: string) => string | null; agreement: boolean; terms: FeeAgreementTerms | null }) {
  const [pick, setPick] = useState<"agreement" | "other">("agreement");
  if (!agreement) return <OtherFee errorFor={errorFor} />; // EN901 (M4): off business funding, another fee only
  if (!terms) {
    return (
      <>
        <p className="meta">{NO_AGREEMENT}</p>
        <OtherFee errorFor={errorFor} />
      </>
    );
  }
  return (
    <>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">Which fee</legend>
        <label className={choice}>
          <input type="radio" name="link_fee_choice" value="agreement" checked={pick === "agreement"} onChange={() => setPick("agreement")} className={box} />
          {`The fee agreement (${terms.fee_bp / 100}% of the funded amount)`}
        </label>
        <label className={choice}>
          <input type="radio" name="link_fee_choice" value="other" checked={pick === "other"} onChange={() => setPick("other")} className={box} />
          Another fee
        </label>
      </fieldset>
      {pick === "agreement" ? (
        <p className="meta">{`The client reads the fee agreement word for word, types their initials next to each of its points and signs it. Due ${terms.due_business_days} business days after funding.`}</p>
      ) : (
        <OtherFee errorFor={errorFor} />
      )}
    </>
  );
}

// FX-0's fields for a fee other than the agreement: an amount, or a percent and what it is of.
function OtherFee({ errorFor }: { errorFor: (field: string) => string | null }) {
  const [kind, setKind] = useState<"amount" | "percent">("percent");
  return (
    <>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">Our fee for this client</legend>
        {(["percent", "amount"] as const).map((k) => (
          <label key={k} className={choice}>
            <input type="radio" name="link_fee_kind" value={k} checked={kind === k} onChange={() => setKind(k)} className={box} />
            {k === "percent" ? "A percent" : "An amount"}
          </label>
        ))}
      </fieldset>
      {kind === "amount" ? (
        <TextField label="Fee (dollars)" id="link_fee_amount" inputMode="decimal" autoComplete="off" error={errorFor("fee_cents")} />
      ) : (
        <>
          <TextField label="Fee (%)" id="link_fee_percent" inputMode="decimal" autoComplete="off" hint="From 0 to 50, like 3 or 2.5" error={errorFor("fee_bp") ?? errorFor("fee_cents")} />
          <SelectField label="A percent of" id="link_fee_basis" defaultValue="" error={errorFor("fee_basis")}>
            <option value="" disabled>
              Choose what it is of
            </option>
            <option value="funded_amount">The amount funded</option>
            <option value="net_disbursed">The net disbursed (what reaches the client)</option>
          </SelectField>
        </>
      )}
      <p className="meta">The client agrees to this fee for each deal, billed only after that deal is funded. The fee line at Mark funded is this fee, and nothing else.</p>
    </>
  );
}

// What one ticked authorization covers: the recipient it must name, and what the client is shown before agreeing (FR27, FR28).
function ScopeFields({
  kind,
  targets,
  figures,
  product,
  lenders,
  agreement,
  agreementTerms,
  errorFor,
}: {
  kind: AuthKind;
  targets: { id: number; name: string }[];
  figures: Partial<Record<Figure, number>>;
  product: string | null;
  lenders: Lender[];
  agreement: boolean;
  agreementTerms: FeeAgreementTerms | null;
  errorFor: (field: string) => string | null;
}) {
  // the client reads each chosen lender's name before ticking (Task 24); none to offer on a client without lenders
  const named = (legend: string) =>
    lenders.length > 0 && <LenderChoices legend={legend} name={`link_named_${kind}`} lenders={lenders} error={errorFor("lender_ids") ?? errorFor("lender_names")} />;
  switch (kind) {
    case "data_sharing":
      return (
        <>
          {named("Lenders it may go to")}
          <Choices legend="Kinds of lender it may go to" name="link_lenders" words={LENDER_CLASS_WORDS} error={errorFor("lender_classes")} />
          <Choices legend="What is shared (optional)" name="link_shared" words={DATA_CLASS_WORDS} error={errorFor("data_classes")} />
        </>
      );
    case "credit_pull":
      return (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium">Kind of credit check</legend>
            {(["soft", "hard"] as const).map((pull) => (
              <label key={pull} className={choice}>
                <input type="radio" name="link_pull" value={pull} defaultChecked={pull === "soft"} className={box} />
                {pull === "soft" ? "Soft pull" : "Hard pull"}
              </label>
            ))}
            <FormError id="link_pull-error" message={errorFor("pull_type")} />
          </fieldset>
          {named("Lenders that may check (optional)")}
        </>
      );
    case "application":
      return (
        <>
          {named("Lenders that receive the application")}
          <TextField
            label="Who receives the application"
            id="link_issuer"
            maxLength={120}
            hint="The card issuer, or a lender not listed above, as the client knows it."
            error={errorFor("issuer")}
          />
          <SelectField
            label="Product"
            id="link_product"
            defaultValue={FUNDING_PRODUCTS.some((p) => p === product) ? (product ?? "") : ""}
            error={errorFor("product")}
          >
            <option value="" disabled>
              Choose a product
            </option>
            {FUNDING_PRODUCTS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </SelectField>
          <p className="meta">Figures the client confirms (optional, in dollars). They come from the deal; once agreed, they are locked.</p>
          {FIGURES.map(([key, label]) => (
            <TextField key={key} label={label} id={`link_${key}`} inputMode="decimal" defaultValue={dollarsText(figures[key])} error={errorFor(`attested.${key}`)} />
          ))}
        </>
      );
    case "fee_terms":
      return <FeeFields errorFor={errorFor} agreement={agreement} terms={agreementTerms} />;
    case "share_summary":
      return (
        <>
          <SelectField label="Business that receives the summary" id="link_target" defaultValue="" error={errorFor("target_client_id") ?? errorFor("target_name")}>
            <option value="" disabled>
              Choose a business
            </option>
            {targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.name}
              </option>
            ))}
          </SelectField>
          <label className={choice}>
            <input type="checkbox" name="link_reports" className={box} />
            Credit reports go with the summary
          </label>
        </>
      );
    default:
      return <p className="meta">The client reads the published text and agrees to it as written.</p>;
  }
}

function Choices({ legend, name, words, error }: { legend: string; name: string; words: readonly string[]; error: string | null }) {
  const errorId = `${name}-error`;
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-sm font-medium">{legend}</legend>
      {words.map((word) => (
        <label key={word} className={choice}>
          <input type="checkbox" name={name} value={word} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} className={box} />
          {word}
        </label>
      ))}
      <FormError id={errorId} message={error} />
    </fieldset>
  );
}

// The client's lenders by name; the ids go with the names, in the same order.
function LenderChoices({ legend, name, lenders, error }: { legend: string; name: string; lenders: Lender[]; error: string | null }) {
  const errorId = `${name}-error`;
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-sm font-medium">{legend}</legend>
      {lenders.map((lender) => (
        <label key={lender.id} className={choice}>
          <input type="checkbox" name={name} value={lender.id} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} className={box} />
          {lender.name}
        </label>
      ))}
      <FormError id={errorId} message={error} />
    </fieldset>
  );
}

// ---------------------------------------------------------------- a link and what came back

function LinkItem({ link, canReview }: { link: LinkRow; canReview: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onTurnOff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => turnOffDocumentLink({ id: link.id })))) return;
    setStatus("Link turned off.");
    router.refresh();
  }

  const documents = link.requests.filter((r) => r.kind === "document" || r.kind === "stip"); // an offer is under the deal's Lenders (Task 25)
  const authorizations = link.requests.filter((r) => r.kind === "authorization");
  return (
    <li className="flex flex-col gap-3 rounded-md border p-3">
      <div>
        <h4 className="text-sm font-medium">{link.who ? `Link for ${link.who}, made ${link.made}` : `Link made ${link.made}`}</h4>
        <p className="meta">{link.state === "active" ? `Works until ${link.expires}` : link.state === "off" ? "Turned off" : `Expired ${link.expires}`}</p>
      </div>
      {documents.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Documents asked for">
          {documents.map((request) => (
            <RequestItem key={request.id} request={request} canReview={canReview} />
          ))}
        </ul>
      )}
      {authorizations.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="Authorizations asked for">
          {authorizations.map((request) => (
            <li key={request.id} className="flex flex-wrap justify-between gap-x-3 text-sm">
              <span className="min-w-0 break-words">{request.title}</span>
              <span>{request.status === "done" ? "Given" : "Waiting"}</span>
            </li>
          ))}
        </ul>
      )}
      {link.state === "active" && (
        <Collapsible flat title="Turn off link">
          <form method="post" onSubmit={onTurnOff} className="flex flex-col gap-2">
            <p className="text-sm">The client can no longer open this link. This cannot be undone: make a new link if they need one.</p>
            <div>
              <Button type="submit" variant="outline" disabled={busy}>
                Turn off for good
              </Button>
            </div>
          </form>
        </Collapsible>
      )}
      <FormError id={`link-${link.id}-error`} message={error} />
      <p role="status" className="text-sm">
        {status}
      </p>
    </li>
  );
}

function RequestItem({ request, canReview }: { request: LinkRequestRow; canReview: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const title = staffTitle(request.title ?? ""); // F2-K (C586): staff words; the client's own link keeps "your"
  const reviewed = (done: string) => {
    setStatus(done);
    router.refresh();
  };

  async function onAccept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await submit(() => reviewDocumentRequest({ id: request.id, status: "accepted", reason: "" }))) reviewed("Accepted.");
  }

  return (
    <li className="flex flex-col gap-2 border-t pt-2 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap justify-between gap-x-3 text-sm">
        <span className="min-w-0 font-medium break-words">{title}</span>
        <span>{STATUS[request.status] ?? request.status}</span>
      </div>
      {request.status === "replace" && request.reason && <p className="meta break-words">Reason given: {request.reason}</p>}
      {/* M2: only a received file is accepted; FR32: only by those who can open it */}
      {canReview && request.status === "received" && (
        <form method="post" onSubmit={onAccept}>
          <Button type="submit" variant="outline" size="sm" disabled={busy} aria-label={`Accept ${title}`}>
            Accept
          </Button>
        </form>
      )}
      {!canReview && ["received", "accepted", "replace"].includes(request.status) && (
        <p className="meta">Ask someone with vault access to review it.</p>
      )}
      {canReview && (request.status === "received" || request.status === "accepted") && (
        <Collapsible flat title="Please replace">
          <ReplaceForm id={request.id} title={title} formRef={formRef} busy={busy} fieldError={fieldErrors.reason ?? null} submit={submit} onDone={() => reviewed("Sent back with your reason.")} />
        </Collapsible>
      )}
      <FormError id={`request-${request.id}-error`} message={error && !fieldErrors.reason ? error : null} />
      <p role="status" className="text-sm">
        {status}
      </p>
    </li>
  );
}

function ReplaceForm({
  id,
  title,
  formRef,
  busy,
  fieldError,
  submit,
  onDone,
}: {
  id: number;
  title: string;
  formRef: RefObject<HTMLFormElement | null>;
  busy: boolean;
  fieldError: string | null;
  submit: ReturnType<typeof useSubmit>["submit"];
  onDone: () => void;
}) {
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get(`replace_reason_${id}`) ?? "");
    if (!(await submit(() => reviewDocumentRequest({ id, status: "replace", reason })))) return;
    close();
    onDone();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} noValidate className="flex flex-col gap-2">
      <TextField label={`Why replace ${title}`} id={`replace_reason_${id}`} maxLength={300} hint="The client reads this on the link's page." error={fieldError} />
      <div>
        <Button type="submit" variant="outline" disabled={busy}>
          Send back to the client
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- a grant, and its revocation (FR25)

function GrantItem({ grant }: { grant: GrantRow }) {
  const label = AUTH_KIND_LABELS[grant.kind];
  return (
    <li className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap justify-between gap-x-3">
        <span className="font-medium">{label}</span>
        <span>
          Given {grant.given} · {grant.inForce ? "In force" : "No longer in force"}
        </span>
      </div>
      <RevokeGrant id={grant.id} label={label} inForce={grant.inForce} />
    </li>
  );
}

/** Record the client's revocation of one grant: in this list, and on a funding contact's consent card (Task F1-7b). */
export function RevokeGrant({ id, label, inForce }: { id: number; label: string; inForce: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onRevoke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get(`revoke_note_${id}`) ?? "");
    if (!(await submit(() => revokeAuthorization({ id, note })))) return;
    setStatus("Revocation recorded.");
    router.refresh();
  }

  return (
    <>
      {/* FR25: only a grant in force is revoked; revoking a withdrawn one would also withdraw any grant given since */}
      {inForce && (
        <Collapsible flat title="Revoke">
          <form ref={formRef} method="post" onSubmit={onRevoke} onKeyDown={stopEnterSubmit} noValidate className="flex flex-col gap-2">
            <p>Record this when the client withdraws it. To agree again, the client uses a new link.</p>
            <TextField label={`Note on revoking ${label} (optional)`} id={`revoke_note_${id}`} maxLength={300} error={fieldErrors.note} />
            <div>
              <Button type="submit" variant="outline" disabled={busy}>
                Record the revocation
              </Button>
            </div>
          </form>
        </Collapsible>
      )}
      <FormError id={`grant-${id}-error`} message={error && !fieldErrors.note ? error : null} />
      <p role="status">
        {status}
      </p>
    </>
  );
}
