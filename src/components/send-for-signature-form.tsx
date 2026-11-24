"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { StepUp } from "@/components/funding/step-up";
import type { PageSize } from "@/components/pdf-pages";
import { type Box, boxFields, FieldPlacer } from "@/components/signing-field-placer";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { guardLeaving } from "@/components/use-auto-save";
import { groupsOf, MAX_COPIES, MAX_SIGNERS } from "@/lib/signing/signers";
import { Button } from "@/components/ui/button";
import { sendForSignature, sendFromTemplate } from "@/lib/actions/signing";
import { uploadContract } from "@/lib/signing/upload";

// Send for signature (engine Task 84b), on a contact and on a deal: the contact is the page's (and the deal, on a deal), so one form and one
// click send it. The document is a saved contract, a PDF uploaded here (sealed in this browser and stored in the vault as a contract, as
// the vault's own upload), or text typed here (the server makes the PDF). The exclusions tick starts unticked and lists, in words, what
// may not be signed this way (`excluded`, src/lib/signing/disclosure.ts). Errors come back as the server words them; the outcome is said
// in a live region. Task 85a: "Add a signer" (up to 10): each with a role and who signs (this contact, a team member, or a name and an
// email); they sign in the list's order, changed with "Move up" and "Move down". Task 85b: "Template" sends a saved template (its document,
// signers, fields, link days and reminders) to this contact with one click. Task ES-2a (item 10): "Add someone for a copy" (up to 5):
// people who never sign and get the signed copy by email once everyone has signed, for a one-off send and a template alike. Task ES-2a
// (item 8): each signer's identity check before the document opens: none, a code emailed to them, or an access code the sender gives them
// (ES-2a fix round 1, item 17: a template's signers too, each their own); `identityDefault` is the emailed code for a funding client.
// Task ES-2b: a signer can sign at the same time as the one before them (item 3), and a one-off send of a PDF can carry fields placed on its
// pages as a template's are (item 2): an uploaded PDF is drawn from this browser's copy, a saved contract through the template editor's
// own route (owners and admins, with a fresh code); the server checks each box again as a template save does.

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
type Source = "saved" | "upload" | "text";
// who: "contact", "user:<id>" (a team member) or "other" (a name and an email)
type Check = "none" | "email_code" | "access_code";
type Signer = { key: number; role: string; who: string; name: string; email: string; check: Check; code: string; together: boolean };
type Copy = { key: number; email: string; name: string };
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// The first signer: the contact when they have an email; else a team member or someone else (fix round 1, M10)
const firstSigner = (contactEmail: string | null, team: { userId: string }[], check: Check): Signer =>
  contactEmail
    ? { key: 0, role: "Client", who: "contact", name: "", email: "", check, code: "", together: false }
    : { key: 0, role: "Signer", who: team[0] ? `user:${team[0].userId}` : "other", name: "", email: "", check, code: "", together: false };
// as the server checks it (src/lib/signing/identity.ts): 4 to 20 letters or numbers, spaces and dashes left out
const ACCESS_CODE = /^[A-Z0-9]{4,20}$/;
const PLACED_QUESTION = "Leave this page? The fields you placed on the pages are not sent yet, and they would be lost.";
const CHECKS: [Check, string][] = [
  ["none", "None: the emailed link alone"],
  ["email_code", "A code emailed to them"],
  ["access_code", "An access code you give them"],
];

export function SendForSignatureForm({
  clientId, contactId, contact, deals, dealId, contracts, excluded, team = [], templates = [], identityDefault = "none",
}: {
  clientId: number;
  contactId: number;
  contact: { name: string; email: string | null };
  deals: { id: number; name: string }[];
  dealId: number | null;
  contracts: { id: number; file_name: string }[];
  excluded: string[];
  team?: { userId: string; email: string }[];
  templates?: { id: number; name: string; signers?: { position: number; role: string }[] }[];
  identityDefault?: "none" | "email_code";
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const listId = useId();
  const [source, setSource] = useState<Source>(contracts.length > 0 ? "saved" : "upload");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [signers, setSigners] = useState<Signer[]>(() => [firstSigner(contact.email, team, identityDefault)]);
  const nextKey = useRef(1);
  const [templateId, setTemplateId] = useState("");
  const [copies, setCopies] = useState<Copy[]>([]);
  // ES-2a fix round 1 (item 17): each template signer's own check, by position (an access code too)
  const [templateChecks, setTemplateChecks] = useState<Record<number, { check: Check; code: string }>>({});
  const templateSigners = templates.find((t) => String(t.id) === templateId)?.signers ?? [{ position: 1, role: "Signer 1" }];
  const checkOf = (position: number) => templateChecks[position] ?? { check: identityDefault, code: "" };
  const nextCopy = useRef(0);
  // ES-2b (item 2): fields on the pages of a one-off send
  const [placing, setPlacing] = useState(false);
  const [savedDoc, setSavedDoc] = useState("");
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [selectedBox, setSelectedBox] = useState<number | null>(null);
  const [pages, setPages] = useState<PageSize[]>([]);
  const [retry, setRetry] = useState(0);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const pdfSrc = !placing ? null : source === "upload" ? pdfBytes : source === "saved" && savedDoc ? `/clients/${clientId}/documents/templates/new/pdf?document=${savedDoc}` : null;
  const savedShown = placing && source === "saved" && savedDoc ? Number(savedDoc) : null;
  const scans = useScanStatuses(savedShown ? [savedShown] : []); // as the template editor: a contract a grant workspace links shows its malware check
  // ES-2b fix round 1 (correctness 9): fields placed on the pages live only in this form until Send, so leaving asks first while there are any
  const placedAny = placing && source !== "text" && boxes.length > 0;
  useEffect(() => (placedAny ? guardLeaving(() => true, PLACED_QUESTION) : undefined), [placedAny]);


  function stop(message: string | null, fields: Record<string, string> = {}) {
    setError(message);
    setFieldErrors(fields);
    setStatus("");
    setBusy(false);
    const first = Object.keys(fields)[0];
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }

  // a PDF chosen here, into the vault as a contract of this contact (and deal); its id
  async function uploaded(file: File, opportunityId: number | null): Promise<number | null> {
    const result = await uploadContract(file, { clientId, contactId, opportunityId }, setStatus);
    if ("id" in result) return result.id;
    return (stop(result.file ? null : result.error, result.file ? { file: result.error } : {}), null);
  }

  const change = (key: number, values: Partial<Signer>) => setSigners((list) => list.map((s) => (s.key === key ? { ...s, ...values } : s)));
  // after a change of order, keyboard focus stays on the moved signer's button (or its other one at the end of the list)
  const focusSoon = (id: string, fallback: string) =>
    requestAnimationFrame(() => {
      const button = document.getElementById(id) as HTMLButtonElement | null;
      (button && !button.disabled ? button : document.getElementById(fallback))?.focus();
    });
  function move(index: number, by: -1 | 1) {
    const key = signers[index]!.key;
    setSigners((list) => {
      const next = [...list];
      [next[index], next[index + by]] = [next[index + by]!, next[index]!];
      return next;
    });
    focusSoon(`signer-${by < 0 ? "up" : "down"}-${key}`, `signer-${by < 0 ? "down" : "up"}-${key}`);
  }
  function add() {
    const key = nextKey.current++;
    setSigners((list) => [...list, { key, role: "", who: team[0] ? `user:${team[0].userId}` : "other", name: "", email: "", check: identityDefault, code: "", together: false }]);
    requestAnimationFrame(() => document.getElementById(`signer-role-${key}`)?.focus());
  }

  function addCopy() {
    const key = nextCopy.current++;
    setCopies((list) => [...list, { key, email: "", name: "" }]);
    requestAnimationFrame(() => document.getElementById(`copy-email-${key}`)?.focus());
  }
  const changeCopy = (key: number, values: Partial<Copy>) => setCopies((list) => list.map((c) => (c.key === key ? { ...c, ...values } : c)));
  // the copies as the actions take them; a problem with one is said on its own email box
  function copyList(fields: Record<string, string>) {
    const seen = new Set<string>();
    for (const c of copies) {
      const email = c.email.trim().toLowerCase();
      if (!EMAIL.test(email)) fields[`copy-email-${c.key}`] = "Type their email address";
      else if (seen.has(email)) fields[`copy-email-${c.key}`] = "Add each person once";
      seen.add(email);
    }
    return copies.map((c) => ({ email: c.email.trim(), ...(c.name.trim() && { name: c.name.trim() }) }));
  }
  // the outcome in words, with whether the copies were saved
  const sentWords = (emailed: boolean, copied: boolean) =>
    `${emailed ? "Sent for signature." : "Saved, but the email has not gone yet. Open the document to see why; it is tried again within the hour."}${copied ? "" : " The people for a copy were not saved, so no copy will go to them."}`;

  async function send(form: HTMLFormElement) {
    const data = new FormData(form);
    const deal = Number(data.get("opportunity_id") || 0) || null;
    if (templateId) return sendTemplate(form, deal);
    const days = Number(data.get("expires_in_days"));
    const every = Number(data.get("remind_every_days"));
    const fields: Record<string, string> = {};
    if (!String(data.get("title") ?? "").trim()) fields.title = "Give the document a title";
    if (!Number.isInteger(days) || days < 1 || days > 60) fields.expires_in_days = "Use 1 to 60 days";
    if (!Number.isInteger(every) || every < 0 || every > 14) fields.remind_every_days = "Use 0 to 14 days";
    const file = data.get("file");
    if (source === "upload" && !(file instanceof File && file.name !== "")) fields.file = "Choose a PDF file";
    if (source === "saved" && !data.get("document_id")) fields.document_id = "Choose a saved contract";
    if (source === "text" && !String(data.get("body") ?? "").trim()) fields.body = "Type the document's text";
    signers.forEach((s) => {
      if (!s.role.trim()) fields[`signer-role-${s.key}`] = "Give each signer a role, such as Client";
      if (s.who === "other" && !s.name.trim()) fields[`signer-name-${s.key}`] = "Type the signer's name";
      if (s.who === "other" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email.trim())) fields[`signer-email-${s.key}`] = "Type the signer's email address";
      if (s.check === "access_code" && !ACCESS_CODE.test(s.code.replace(/[\s-]/g, "").toUpperCase())) fields[`signer-code-${s.key}`] = "Use 4 to 20 letters or numbers";
    });
    const people = new Set<string>();
    for (const s of signers) {
      const who = s.who === "other" ? `email:${s.email.trim().toLowerCase()}` : s.who === "contact" ? `email:${(contact.email ?? "").trim().toLowerCase()}` : s.who;
      if (people.has(who)) fields[`signer-who-${s.key}`] = "Each person signs once. Remove the second one.";
      people.add(who);
    }
    if (signers.filter((s) => s.who === "contact").length > 1) fields[`signer-who-${signers.findLast((s) => s.who === "contact")!.key}`] = "Only one signer can be the contact";
    const copyEntries = copyList(fields);
    if (Object.keys(fields).length > 0) return stop(null, fields);
    // ES-2b: placed fields go with the send; then each signer needs a place to sign (the server checks every box again)
    const placed = placing && source !== "text" && boxes.length > 0 ? boxFields(boxes, signers) : null;
    const unsigned = placed ? signers.flatMap((s, i) => (boxes.some((b) => b.signer === s.key && b.kind === "signature") ? [] : [`signer ${i + 1} (${s.role.trim()})`])) : [];
    if (unsigned.length > 0) return stop(`Add a signature field for ${unsigned.join(" and ")}, or untick Place fields on the pages.`);
    const groups = groupsOf(signers.map((s) => s.together));
    const grouped = new Set(groups).size < groups.length;

    let documentId: number | undefined = source === "saved" ? Number(data.get("document_id")) : undefined;
    if (source === "upload") {
      const id = await uploaded(file as File, deal);
      if (id === null) return;
      documentId = id;
    }
    setStatus("Sending…");
    const result = await sendForSignature({
      client_id: clientId,
      contact_id: contactId,
      opportunity_id: deal,
      title: String(data.get("title") ?? ""),
      source: source === "text" ? "text" : "upload",
      ...(documentId !== undefined && { document_id: documentId }),
      ...(source === "text" && { body: String(data.get("body") ?? "") }),
      expires_in_days: days,
      remind_every_days: every,
      not_excluded: data.get("not_excluded") === "on",
      signers: signers.map((s, i) => ({
        position: i + 1,
        role: s.role.trim(),
        signer: s.who === "contact" ? ("contact" as const) : s.who.startsWith("user:") ? { user_id: s.who.slice(5) } : { name: s.name.trim(), email: s.email.trim() },
        ...(grouped && { group: groups[i] }),
      })),
      ...(placed && { fields: placed }),
      ...(copyEntries.length > 0 && { copies: copyEntries }),
      identity: signers.map((s, i) => ({ position: i + 1, check: s.check, ...(s.check === "access_code" && { code: s.code }) })),
    });
    // a problem with the signers as a whole (their order, a person twice) is said above the button
    const signersError = Object.entries(result.ok ? {} : (result.fieldErrors ?? {})).find(([key]) => /^(signers|identity)/.test(key))?.[1] ?? null;
    if (!result.ok) return stop(result.fieldErrors ? signersError : result.error, result.fieldErrors ?? {});
    form.reset();
    setSigners([firstSigner(contact.email, team, identityDefault)]);
    setCopies([]);
    setPlacing(false);
    setBoxes([]);
    setPdfBytes(null);
    setSavedDoc("");
    setSource(contracts.length > 0 ? "saved" : "upload");
    setError(null);
    setFieldErrors({});
    setBusy(false);
    setStatus(sentWords(result.data.emailed, result.data.copied));
    router.refresh();
  }

  // Task 85b: a saved template to this contact (and deal)
  async function sendTemplate(form: HTMLFormElement, deal: number | null) {
    const fields: Record<string, string> = {};
    const copyEntries = copyList(fields);
    for (const s of templateSigners) {
      const { check, code } = checkOf(s.position);
      if (check === "access_code" && !ACCESS_CODE.test(code.replace(/[\s-]/g, "").toUpperCase())) fields[`template-code-${s.position}`] = "Use 4 to 20 letters or numbers";
    }
    if (Object.keys(fields).length > 0) return stop(null, fields);
    setStatus("Sending…");
    const result = await sendFromTemplate({
      client_id: clientId,
      template_id: Number(templateId),
      contact_id: contactId,
      opportunity_id: deal,
      ...(copyEntries.length > 0 && { copies: copyEntries }),
      identity: templateSigners.map((s) => {
        const { check, code } = checkOf(s.position);
        return { position: s.position, check, ...(check === "access_code" && { code }) };
      }),
    });
    if (!result.ok) return stop(result.error, result.fieldErrors ?? {});
    form.reset();
    setTemplateId("");
    setTemplateChecks({});
    setCopies([]);
    setError(null);
    setBusy(false);
    setStatus(sentWords(result.data.emailed, result.data.copied));
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setStatus("");
    try {
      await send(event.currentTarget);
    } catch {
      stop(globalThis.crypto?.subtle ? UNREACHABLE : "Secure upload needs a secure (https) connection.");
    }
  }

  const choice = (value: Source, label: string) => (
    <label className="flex min-h-6 items-center gap-2 text-sm">
      <input type="radio" name="source" value={value} checked={source === value} onChange={() => setSource(value)} />
      {label}
    </label>
  );

  return (
    <form ref={formRef} method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <p className="text-sm [overflow-wrap:anywhere]">
        {contact.email ? `To ${contact.name} (${contact.email})` : `About ${contact.name}, who has no email address: others sign it.`}
      </p>
      {templates.length > 0 && (
        <SelectField
          label="Template"
          id="template_id"
          value={templateId}
          onChange={(event) => {
            setTemplateId(event.target.value);
            setTemplateChecks({});
          }}
          hint="A template sets the document, who signs, the fields, the link days and the reminders."
          error={fieldErrors.template_id}
        >
          <option value="">None: set up the document here</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </SelectField>
      )}
      {deals.length > 0 && (
        <SelectField label="Deal" id="opportunity_id" defaultValue={dealId ?? ""} error={fieldErrors.opportunity_id}>
          <option value="">No deal</option>
          {deals.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </SelectField>
      )}
      {!templateId && (
        <>
          <TextField label="Title" id="title" maxLength={200} autoComplete="off" error={fieldErrors.title} />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Document</legend>
            {choice("saved", "Choose a saved contract")}
            {choice("upload", "Upload a PDF")}
            {choice("text", "Write the text")}
          </fieldset>
          {source === "saved" &&
            (contracts.length > 0 ? (
              <SelectField label="Saved contract" id="document_id" value={savedDoc} onChange={(event) => setSavedDoc(event.target.value)} error={fieldErrors.document_id}>
                <option value="" disabled>Choose a contract</option>
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>{c.file_name}</option>
                ))}
              </SelectField>
            ) : (
              <p className="meta">No contract is saved for this client yet. Upload a PDF or write the text.</p>
            ))}
          {source === "upload" && (
            <TextField
              label="PDF file"
              id="file"
              type="file"
              accept=".pdf,application/pdf"
              hint="Up to 10 MB and 100 pages. The file is encrypted before it leaves this browser."
              error={fieldErrors.file}
              onChange={(event) => {
                const file = event.target.files?.[0];
                setPdfBytes(null);
                // ES-2b: this browser's own copy draws the pages for placing fields; nothing is sent until Send
                if (file && file.size <= 10 * 1024 * 1024) void file.arrayBuffer().then((buffer) => setPdfBytes(new Uint8Array(buffer)));
              }}
            />
          )}
          {source === "text" && <TextAreaField label="Text" id="body" maxLength={50_000} rows={8} error={fieldErrors.body} hint="We turn it into a PDF with the title on top." />}
          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className="mb-1 text-sm font-medium">Signers, in the order they sign</legend>
            <ol className="flex flex-col gap-3">
              {signers.map((s, i) => (
                <li key={s.key} className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
                  <p className="text-sm font-medium">{`Signer ${i + 1}`}</p>
                  <TextField
                    label={`Role, signer ${i + 1}`}
                    id={`signer-role-${s.key}`}
                    maxLength={60}
                    autoComplete="off"
                    value={s.role}
                    onChange={(event) => change(s.key, { role: event.target.value })}
                    error={fieldErrors[`signer-role-${s.key}`]}
                  />
                  <SelectField label={`Who signs, signer ${i + 1}`} id={`signer-who-${s.key}`} value={s.who} onChange={(event) => change(s.key, { who: event.target.value })} error={fieldErrors[`signer-who-${s.key}`]}>
                    <option value="contact" disabled={!contact.email}>{contact.email ? `This contact (${contact.name})` : `This contact (${contact.name}) has no email address`}</option>
                    {team.map((m) => (
                      <option key={m.userId} value={`user:${m.userId}`}>{`Team member: ${m.email}`}</option>
                    ))}
                    <option value="other">Someone else (name and email)</option>
                  </SelectField>
                  {s.who === "other" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <TextField label={`Name, signer ${i + 1}`} id={`signer-name-${s.key}`} maxLength={200} autoComplete="off" value={s.name} onChange={(event) => change(s.key, { name: event.target.value })} error={fieldErrors[`signer-name-${s.key}`]} />
                      <TextField label={`Email, signer ${i + 1}`} id={`signer-email-${s.key}`} type="email" maxLength={320} autoComplete="off" value={s.email} onChange={(event) => change(s.key, { email: event.target.value })} error={fieldErrors[`signer-email-${s.key}`]} />
                    </div>
                  )}
                  {s.who.startsWith("user:") && <p className="meta">A team member signs from their own email link, after the signers before them.</p>}
                  {/* ES-2b (item 3): signs at the same time as the signer before, for example two owners */}
                  {i > 0 && (
                    <label className="flex min-h-6 items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={s.together} onChange={(event) => change(s.key, { together: event.target.checked })} />
                      <span>{`Signs at the same time as signer ${i}`}</span>
                    </label>
                  )}
                  <SelectField
                    label={`Identity check, signer ${i + 1}`}
                    id={`signer-check-${s.key}`}
                    value={s.check}
                    onChange={(event) => change(s.key, { check: event.target.value as Check })}
                    hint="Asked before the document opens. A new link asks again."
                  >
                    {CHECKS.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </SelectField>
                  {s.check === "access_code" && (
                    <TextField
                      label={`Access code, signer ${i + 1}`}
                      id={`signer-code-${s.key}`}
                      maxLength={40}
                      autoComplete="off"
                      spellCheck={false}
                      value={s.code}
                      onChange={(event) => change(s.key, { code: event.target.value })}
                      hint="4 to 20 letters or numbers. Tell them yourself, for example by phone: we never email it. After 5 wrong tries the link locks until you send it again."
                      error={fieldErrors[`signer-code-${s.key}`]}
                    />
                  )}
                  {signers.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" id={`signer-up-${s.key}`} disabled={i === 0} onClick={() => move(i, -1)}>
                        Move up<span className="sr-only">{` signer ${i + 1}`}</span>
                      </Button>
                      <Button type="button" variant="outline" size="sm" id={`signer-down-${s.key}`} disabled={i === signers.length - 1} onClick={() => move(i, 1)}>
                        Move down<span className="sr-only">{` signer ${i + 1}`}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSigners((list) => list.filter((x) => x.key !== s.key));
                          setBoxes((list) => list.filter((b) => b.signer !== s.key));
                        }}
                      >
                        Remove<span className="sr-only">{` signer ${i + 1}`}</span>
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
            <div>
              <Button type="button" variant="secondary" disabled={signers.length >= MAX_SIGNERS} onClick={add}>
                Add a signer
              </Button>
            </div>
            {signers.length >= MAX_SIGNERS && <p className="meta">{`A document can have at most ${MAX_SIGNERS} signers.`}</p>}
          </fieldset>
          {source !== "text" && (
            // Enter in a box of the placer moves nothing and sends nothing
            <fieldset className="flex min-w-0 flex-col gap-3" onKeyDown={(event) => event.key === "Enter" && event.target instanceof HTMLInputElement && event.preventDefault()}>
              <legend className="mb-1 text-sm font-medium">Fields on the pages (optional)</legend>
              <label className="flex min-h-6 items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={placing} onChange={(event) => setPlacing(event.target.checked)} />
                <span>Place fields on the pages: where each signer signs, and what they fill in. Without fields, each signer signs on a page added at the end.</span>
              </label>
              {placing && (
                <>
                  {savedShown && <ScanChip scan={scans[savedShown]} />}
                  {refused && <FormError id="send-pages-error" message={refused} />}
                  {asking && (
                    <StepUp
                      onVerified={() => {
                        setAsking(false);
                        setRefused(null);
                        setRetry((n) => n + 1);
                      }}
                      onCancel={() => setAsking(false)}
                    />
                  )}
                  <FieldPlacer
                    src={pdfSrc}
                    emptyWords={source === "upload" ? "Choose the PDF file above to see its pages." : "Choose a saved contract above to see its pages."}
                    retry={retry}
                    onRefused={(code, text) => {
                      if (code === 401) setAsking(true);
                      setRefused(code === 403 ? "Only owners and admins can open a saved contract here. Upload the PDF instead to place fields on it." : text || "The document could not be opened. Try again.");
                    }}
                    signers={signers.map((s) => ({ key: s.key, role: s.role }))}
                    boxes={boxes}
                    setBoxes={setBoxes}
                    selected={selectedBox}
                    setSelected={setSelectedBox}
                    pages={pages}
                    setPages={(sizes) => {
                      setPages(sizes);
                      setRefused(null);
                    }}
                  />
                </>
              )}
            </fieldset>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="Link works for (days)" hint="Each next signer's link works this long from their turn." id="expires_in_days" type="number" inputMode="numeric" min={1} max={60} defaultValue={30} error={fieldErrors.expires_in_days} />
            <TextField
              label="Remind every (days)"
              id="remind_every_days"
              type="number"
              inputMode="numeric"
              min={0}
              max={14}
              defaultValue={3}
              hint="0 turns reminders off. At most 3 reminders are sent."
              error={fieldErrors.remind_every_days}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="not_excluded" className="mt-1" aria-describedby={listId} />
              <span>This document is none of the kinds listed below, which cannot be signed this way.</span>
            </label>
            <ul id={listId} className="meta ml-6 list-disc">
              {excluded.map((kind) => (
                <li key={kind}>{kind}</li>
              ))}
            </ul>
          </div>
        </>
      )}
      {templateId && (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 text-sm font-medium">Identity check</legend>
          <p className="meta">Asked before the document opens. A new link asks again.</p>
          {templateSigners.map((s) => {
            const { check, code } = checkOf(s.position);
            const set = (next: Partial<{ check: Check; code: string }>) => setTemplateChecks((all) => ({ ...all, [s.position]: { ...checkOf(s.position), ...next } }));
            return (
              <div key={s.position} className="flex min-w-0 flex-col gap-3">
                <SelectField label={`Identity check, ${s.role} (signer ${s.position})`} id={`template-check-${s.position}`} value={check} onChange={(event) => set({ check: event.target.value as Check })}>
                  {CHECKS.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </SelectField>
                {check === "access_code" && (
                  <TextField
                    label={`Access code, ${s.role} (signer ${s.position})`}
                    id={`template-code-${s.position}`}
                    maxLength={40}
                    autoComplete="off"
                    spellCheck={false}
                    value={code}
                    onChange={(event) => set({ code: event.target.value })}
                    hint="4 to 20 letters or numbers. Tell them yourself, for example by phone: we never email it. After 5 wrong tries the link locks until you send it again."
                    error={fieldErrors[`template-code-${s.position}`]}
                  />
                )}
              </div>
            );
          })}
        </fieldset>
      )}
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">Gets a copy (optional)</legend>
        <p className="meta">They do not sign. Each gets the signed copy by email when everyone has signed.</p>
        {copies.length > 0 && (
          <ol className="flex flex-col gap-3">
            {copies.map((c, i) => (
              <li key={c.key} className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto]">
                <TextField
                  label={`Email, copy ${i + 1}`}
                  id={`copy-email-${c.key}`}
                  type="email"
                  maxLength={320}
                  autoComplete="off"
                  value={c.email}
                  onChange={(event) => changeCopy(c.key, { email: event.target.value })}
                  error={fieldErrors[`copy-email-${c.key}`]}
                />
                <TextField label={`Name, copy ${i + 1} (optional)`} id={`copy-name-${c.key}`} maxLength={200} autoComplete="off" value={c.name} onChange={(event) => changeCopy(c.key, { name: event.target.value })} />
                <div>
                  <Button type="button" variant="outline" size="sm" onClick={() => setCopies((list) => list.filter((x) => x.key !== c.key))}>
                    Remove<span className="sr-only">{` copy ${i + 1}`}</span>
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}
        <div>
          <Button type="button" variant="secondary" disabled={copies.length >= MAX_COPIES} onClick={addCopy}>
            Add someone for a copy
          </Button>
        </div>
        {copies.length >= MAX_COPIES && <p className="meta">{`A document can have at most ${MAX_COPIES} people for a copy.`}</p>}
      </fieldset>
      <FormError id="send-for-signature-error" message={error} />
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Send for signature
        </Button>
      </div>
    </form>
  );
}
