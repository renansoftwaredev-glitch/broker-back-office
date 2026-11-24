"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { DocumentWriter, type WriterApi } from "@/components/document-writer";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { StepUp } from "@/components/funding/step-up";
import type { PageSize } from "@/components/pdf-pages";
import { type Box, boxFields, COLOURS, FieldPlacer } from "@/components/signing-field-placer";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { guardLeaving, LEAVE_QUESTION } from "@/components/use-auto-save";
import { saveSigningTemplate } from "@/lib/actions/signing";
import { type FieldKind, MIN_TEXT_BOX, minTextWidth, tooNarrowToPrint, tooNarrowWords, tooSmallToPrint, tooSmallWords } from "@/lib/signing/fields";
import type { WrittenBlock } from "@/lib/signing/document";
import { photosToPdf } from "@/lib/signing/photos";
import { groupsOf, MAX_SIGNERS, placeToSign, type Roles, togetherOf } from "@/lib/signing/signers";
import { uploadContract } from "@/lib/signing/upload";

// The template editor (engine Task 85b): a saved or uploaded contract PDF, who signs it in order, and the fields each fills, placed on its
// pages (FieldPlacer). Errors come back in words; the outcome is said in a live region. Task 88: the document can also be photos or scans
// of its pages (made into one PDF in this browser, then uploaded as any PDF), or written here (DocumentWriter: its signing boxes are the
// fields, and the server renders the PDF when it is saved). Task ES-2b: signers can sign at the same time as the one before them (item 3),
// and a saved template saves as you go (item 2): a moment after each change, once the exclusions box is ticked in this visit, with the
// revision it started from; a save made since in another tab or by someone else is never overwritten: this one stops and says so. Fix round
// 1 (correctness 3): the writer says its button edits (onEdit), so they save as you go too; the line says "Not saved yet" from the change
// until its save lands; and while a change waits, leaving the page asks first.

type Signer = { key: number; role: string; who: string; name: string; email: string; together: boolean };
export type EditorTemplate = {
  id: number;
  name: string;
  title: string;
  document_id: number;
  roles: Roles;
  expires_in_days: number;
  remind_every_days: number;
  fields: { signer_position: number; kind: FieldKind; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; prefill: string | null; options?: string[] | null }[];
  // Task 88: a template written in the app, and its logo (a PNG in base64)
  content: { blocks: WrittenBlock[] } | null;
  logo: string | null;
  revision: number; // Task ES-2b: the save it was read at
};

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
const AUTOSAVE_MS = 2500; // [A] how long after the last change the editor saves
const WAITING = "Not saved yet: it saves a moment after your last change.";

// The words of the line saying how saving as you go stands, kept apart from the editor's state: a change of words re-renders the line only,
// never the editor and the writer in the middle of an edit.
function wordsStore() {
  let words = "";
  const listeners = new Set<() => void>();
  return {
    get: () => words,
    set: (next: string) => {
      words = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
function SaveLine({ line, idle }: { line: ReturnType<typeof wordsStore>; idle: string }) {
  const words = useSyncExternalStore(line.subscribe, line.get, () => "");
  return (
    <p role="status" aria-live="polite" className="meta">
      {words || idle}
    </p>
  );
}

const toSigners = (roles: Roles): Signer[] => {
  const together = togetherOf(roles);
  return [...roles]
    .sort((a, b) => a.position - b.position)
    .map((r, i) => ({
      key: i,
      role: r.role,
      who: r.signer === "contact" ? "contact" : "user_id" in r.signer ? `user:${r.signer.user_id}` : "other",
      name: typeof r.signer === "object" && "name" in r.signer ? r.signer.name : "",
      email: typeof r.signer === "object" && "email" in r.signer ? r.signer.email : "",
      together: together[i] ?? false,
    }));
};
const savedAt = () => new Intl.DateTimeFormat("en-US", { timeStyle: "short" }).format(new Date());

export function SigningFieldEditor({
  clientId,
  template,
  contracts,
  team,
  excluded,
}: {
  clientId: number;
  template: EditorTemplate | null;
  contracts: { id: number; file_name: string }[];
  team: { userId: string; email: string }[];
  excluded: string[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const listId = useId();
  const formId = useId();
  const [documentId, setDocumentId] = useState(template && !template.content ? String(template.document_id) : "");
  const [way, setWay] = useState<"pdf" | "write">(template?.content ? "write" : "pdf");
  const writer = useRef<WriterApi | null>(null);
  const [signers, setSigners] = useState<Signer[]>(() => (template ? toSigners(template.roles) : [{ key: 0, role: "Client", who: "contact", name: "", email: "", together: false }]));
  const nextSigner = useRef(signers.length);
  const [boxes, setBoxes] = useState<Box[]>(() =>
    (template?.fields ?? []).map((f, i) => ({ key: i, signer: f.signer_position - 1, kind: f.kind, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label ?? "", prefill: f.prefill ?? "", options: (f.options ?? []).join("\n") })),
  );
  const [selected, setSelected] = useState<number | null>(null);
  const [pages, setPages] = useState<PageSize[]>([]);
  const [retry, setRetry] = useState(0);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [announce, setAnnounce] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toBoxes, setToBoxes] = useState(false); // fix round 1 (M4): the error is a missing signing box: a button goes to Add a signing box
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // ES-2b (item 2): saving as you go
  const revision = useRef(template?.revision ?? 1);
  const [line] = useState(wordsStore);
  const setAutoWords = line.set;
  const edits = useRef(0); // the changes made in this visit
  const savedEdit = useRef(0); // the newest of them saved
  const [conflict, setConflict] = useState(false);
  const stopped = useRef(false); // the conflict, for the saves already waiting
  const chain = useRef<Promise<void>>(Promise.resolve()); // one save at a time, in the order asked
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const signerWords = (key: number) => {
    const at = signers.findIndex((s) => s.key === key) + 1;
    return at > 0 ? `signer ${at} (${signers[at - 1]!.role.trim() || "no role yet"})` : "a removed signer";
  };
  const pdfSrc = documentId ? `/clients/${clientId}/documents/templates/${template?.id ?? "new"}/pdf?document=${documentId}` : null;
  const scans = useScanStatuses(documentId ? [Number(documentId)] : []); // fix wave B: a contract a grant workspace links shows its malware check

  function stop(message: string | null, fields: Record<string, string> = {}) {
    setError(message);
    setFieldErrors(fields);
    setStatus("");
    setBusy(false);
    const first = Object.keys(fields)[0];
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }

  // ---------------------------------------------------------------- signers

  const changeSigner = (key: number, values: Partial<Signer>) => setSigners((list) => list.map((s) => (s.key === key ? { ...s, ...values } : s)));
  function moveSigner(index: number, by: -1 | 1) {
    const key = signers[index]!.key;
    setSigners((list) => {
      const next = [...list];
      [next[index], next[index + by]] = [next[index + by]!, next[index]!];
      return next;
    });
    requestAnimationFrame(() => {
      const button = document.getElementById(`tsigner-${by < 0 ? "up" : "down"}-${key}`) as HTMLButtonElement | null;
      (button && !button.disabled ? button : document.getElementById(`tsigner-${by < 0 ? "down" : "up"}-${key}`))?.focus();
    });
  }
  function addSignerRow() {
    const key = nextSigner.current++;
    setSigners((list) => [...list, { key, role: "", who: team[0] ? `user:${team[0].userId}` : "other", name: "", email: "", together: false }]);
    requestAnimationFrame(() => document.getElementById(`tsigner-role-${key}`)?.focus());
  }
  function removeSignerRow(key: number) {
    const gone = boxes.filter((b) => b.signer === key).length;
    setSigners((list) => list.filter((s) => s.key !== key));
    setBoxes((list) => list.filter((b) => b.signer !== key));
    setAnnounce(gone > 0 ? `Removed the signer and their ${gone} ${gone === 1 ? "field" : "fields"}.` : "Removed the signer.");
  }
  const focusBox = (key: number) => requestAnimationFrame(() => document.getElementById(`tfield-${key}`)?.focus());

  // ---------------------------------------------------------------- the document

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const result = await uploadContract(file, { clientId, contactId: null, opportunityId: null }, setStatus).catch(() => ({ error: UNREACHABLE }));
    if ("error" in result) return stop(null, { template_file: result.error });
    setStatus("Uploaded. The pages are loading.");
    setDocumentId(String(result.id));
  }

  // Task 88: photos or scans of the pages, made into one PDF here, then uploaded as any PDF
  async function onPhotos(files: FileList | null) {
    if (!files || files.length === 0) return;
    const chosen = Array.from(files);
    setError(null);
    setFieldErrors({});
    const made = await photosToPdf(chosen, setStatus).catch(() => ({ error: "The photos could not be read. Choose them again." }));
    if ("error" in made) return stop(null, { template_photos: made.error });
    const result = await uploadContract(made.pdf, { clientId, contactId: null, opportunityId: null }, setStatus).catch(() => ({ error: UNREACHABLE }));
    if ("error" in result) return stop(null, { template_photos: result.error });
    setStatus(`Made a ${chosen.length}-page PDF from your photos. Place the fields on its pages below.`);
    setDocumentId(String(result.id));
  }

  // ---------------------------------------------------------------- save

  // What the form holds as a save takes it, or the first problem: in words, with the field it is about (quiet: an autosave, which neither
  // marks nor moves to anything)
  type Collected =
    | { ok: true; input: Parameters<typeof saveSigningTemplate>[0]; written: boolean }
    | { ok: false; message: string | null; fields: Record<string, string>; box?: number; toBoxes?: boolean };
  function collect(form: HTMLFormElement): Collected {
    const data = new FormData(form);
    const fields: Record<string, string> = {};
    if (!String(data.get("template_name") ?? "").trim()) fields.template_name = "Give the template a name";
    if (!String(data.get("template_title") ?? "").trim()) fields.template_title = "Give the document a title";
    if (way === "pdf" && !documentId) fields.template_document = "Choose a saved contract or upload a PDF";
    const days = Number(data.get("template_days"));
    const every = Number(data.get("template_remind"));
    if (!Number.isInteger(days) || days < 1 || days > 60) fields.template_days = "Use 1 to 60 days";
    if (!Number.isInteger(every) || every < 0 || every > 14) fields.template_remind = "Use 0 to 14 days";
    signers.forEach((s) => {
      if (!s.role.trim()) fields[`tsigner-role-${s.key}`] = "Give each signer a role, such as Client";
      if (s.who === "other" && !s.name.trim()) fields[`tsigner-name-${s.key}`] = "Type the signer's name";
      if (s.who === "other" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email.trim())) fields[`tsigner-email-${s.key}`] = "Type the signer's email address";
    });
    if (Object.keys(fields).length > 0) return { ok: false, message: null, fields };
    const written = way === "write" ? (writer.current?.read() ?? { error: "Write the document first" }) : null;
    if (written && "error" in written) return { ok: false, message: written.error, fields: {} };
    const blocks = written?.content.blocks;
    const missing = signers.filter((s, i) =>
      blocks ? !blocks.some((b) => b.type === "field" && b.kind === "signature" && b.signer === i + 1) : !boxes.some((b) => b.signer === s.key && b.kind === "signature"),
    );
    const who = missing.map((s) => signerWords(s.key));
    if (missing.length > 0) return { ok: false, message: blocks ? placeToSign(who) : `Add a signature field for ${who.join(" and ")}.`, fields: {}, toBoxes: !!blocks };
    // ES-2a fix round 1 (item 6, review R2): a box that prints text holds one line at 6 pt (the save checks again); the box is chosen
    const small = blocks ? undefined : boxes.find((b) => pages[b.page - 1] && tooSmallToPrint(b.kind, b.h * pages[b.page - 1]!.height));
    if (small) {
      const share = Math.ceil((MIN_TEXT_BOX / pages[small.page - 1]!.height) * 1000) / 10;
      return { ok: false, message: `${tooSmallWords(small)} On this page that is ${share} % of its height or more.`, fields: {}, box: small.key };
    }
    // ES-2a fix round 1b: and one character across (the save checks again)
    const narrow = blocks ? undefined : boxes.find((b) => pages[b.page - 1] && tooNarrowToPrint(b.kind, b.w * pages[b.page - 1]!.width));
    if (narrow) {
      const share = Math.ceil((minTextWidth(narrow.kind) / pages[narrow.page - 1]!.width) * 1000) / 10;
      return { ok: false, message: `${tooNarrowWords(narrow)} On this page that is ${share} % of its width or more.`, fields: {}, box: narrow.key };
    }
    if (data.get("template_not_excluded") !== "on") return { ok: false, message: "Confirm the document is not one that cannot be signed electronically.", fields: {} };
    const groups = groupsOf(signers.map((s) => s.together));
    const grouped = new Set(groups).size < groups.length;
    return {
      ok: true,
      written: !!written,
      input: {
        client_id: clientId,
        template_id: template?.id ?? null,
        name: String(data.get("template_name") ?? ""),
        title: String(data.get("template_title") ?? ""),
        ...(written ? { content: written.content, logo: written.logo } : { document_id: Number(documentId), fields: boxFields(boxes, signers) }),
        roles: signers.map((s, i) => ({
          position: i + 1,
          role: s.role.trim(),
          signer: s.who === "contact" ? ("contact" as const) : s.who.startsWith("user:") ? { user_id: s.who.slice(5) } : { name: s.name.trim(), email: s.email.trim() },
          ...(grouped && { group: groups[i] }),
        })),
        expires_in_days: days,
        remind_every_days: every,
        not_excluded: true,
        ...(template && { revision: revision.current }),
      },
    };
  }

  // A save (quiet: one made as you go, which says its outcome in its own line and neither marks nor moves to anything); one at a time, in
  // the order asked, each reading the form as it is when its turn comes
  const save = (form: HTMLFormElement, quiet: boolean) => (chain.current = chain.current.then(() => saveNow(form, quiet)));
  async function saveNow(form: HTMLFormElement, quiet: boolean) {
    if (stopped.current) return;
    const edit = edits.current; // the change this save carries (a newer one waits for its own)
    const collected = collect(form);
    if (!collected.ok) {
      const why = collected.message ?? Object.values(collected.fields)[0] ?? "check the fields above";
      if (quiet) return setAutoWords(`Not saved yet: ${why.replace(/\.$/, "")}.`);
      setToBoxes(!!collected.toBoxes);
      if (collected.box !== undefined) {
        setSelected(collected.box);
        focusBox(collected.box);
      }
      return stop(collected.message, collected.fields);
    }
    if (quiet) setAutoWords("Saving…");
    else setStatus(collected.written ? "Making the PDF and saving…" : "Saving…");
    try {
      const result = await saveSigningTemplate(collected.input);
      if (!result.ok) {
        if (result.fieldErrors?.revision) {
          stopped.current = true;
          clearTimeout(timer.current);
          setConflict(true);
          setAutoWords("");
          return stop(result.fieldErrors.revision);
        }
        if (quiet) return setAutoWords(`Not saved: ${result.error}`);
        const firstField = Object.values(result.fieldErrors ?? {})[0];
        return stop(firstField ?? result.error);
      }
      if (result.data.revision !== null) revision.current = result.data.revision;
      if (!template) return router.push(`/clients/${clientId}/documents/templates/${result.data.template_id}?saved=1`);
      savedEdit.current = Math.max(savedEdit.current, edit);
      setAutoWords(edit === edits.current ? `All changes saved at ${savedAt()}.` : WAITING);
      if (!quiet) {
        setBusy(false);
        setError(null);
        setStatus("Saved the template.");
      }
    } catch {
      if (quiet) setAutoWords(`Not saved: ${UNREACHABLE}`);
      else stop(UNREACHABLE);
    }
  }

  // a change: a saved template saves a moment after the last one (a timer, never a render: the writer's own editing is left alone)
  const touched = () => {
    if (!template || stopped.current) return;
    edits.current += 1;
    setAutoWords(WAITING);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => formRef.current && void save(formRef.current, true), AUTOSAVE_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // a change not saved yet: leaving asks first (after a conflict nothing more saves, and the page says so)
  useEffect(() => guardLeaving(() => !stopped.current && savedEdit.current !== edits.current, LEAVE_QUESTION), []);
  // a change to the fields, the signers or the document (not a render that changed nothing)
  const shown = JSON.stringify([boxes, signers, documentId, way]);
  const last = useRef(shown);
  useEffect(() => {
    if (shown === last.current) return;
    last.current = shown;
    touched();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a change to what is shown is what starts it
  }, [shown]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conflict) return;
    setBusy(true);
    setError(null);
    setToBoxes(false);
    setFieldErrors({});
    void save(event.currentTarget, false);
  }

  const footer = (
    <>
      <FormError id="template-error" message={error} />
      {conflict && (
        <div>
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>
            Reload to see the saved version
          </Button>
        </div>
      )}
      {error && toBoxes && way === "write" && (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => writer.current?.goToBoxes()}>
            Go to Add a signing box
          </Button>
        </div>
      )}
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      {template && <SaveLine line={line} idle={conflict ? "Saving as you go stopped." : "Changes save as you go once the box about the kinds of documents is ticked."} />}
      <div>
        <Button type="submit" form={formId} disabled={busy || conflict}>
          Save template
        </Button>
      </div>
    </>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <form ref={formRef} id={formId} method="post" noValidate onSubmit={onSubmit} onChange={touched} className="card flex min-w-0 flex-col gap-4 p-4">
        <h2 className="section-title">Template</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Template name" id="template_name" maxLength={120} autoComplete="off" defaultValue={template?.name ?? ""} error={fieldErrors.template_name} hint="Only your team sees it." />
          <TextField label="Document title" id="template_title" maxLength={200} autoComplete="off" defaultValue={template?.title ?? ""} error={fieldErrors.template_title} hint="The signers see it." />
        </div>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">The document</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                ["pdf", "Upload a PDF or photos", "A contract you already have, or photos or scans of its pages."],
                ["write", "Write it here", "Headings, text, lists, your logo, values from the record and signing boxes."],
              ] as const
            ).map(([value, words, more]) => (
              <label key={value} className="flex min-h-11 items-start gap-3 rounded-lg border bg-card p-3 has-checked:border-primary has-checked:ring-1 has-checked:ring-primary">
                <input type="radio" name="template_way" value={value} checked={way === value} onChange={() => setWay(value)} className="mt-0.5 size-4 shrink-0" />
                <span className="flex flex-col">
                  <span className="text-sm font-medium">{words}</span>
                  <span className="text-sm text-muted-foreground">{more}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {way === "pdf" && (
          <>
            <SelectField
              label="Document"
              id="template_document"
              value={contracts.some((c) => String(c.id) === documentId) ? documentId : documentId ? "uploaded" : ""}
              onChange={(event) => event.target.value !== "uploaded" && setDocumentId(event.target.value)}
              error={fieldErrors.template_document}
            >
              <option value="">Choose a saved contract</option>
              {documentId && !contracts.some((c) => String(c.id) === documentId) && <option value="uploaded">The PDF uploaded here</option>}
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>{c.file_name}</option>
              ))}
            </SelectField>
            <TextField
              label="Or upload a PDF"
              id="template_file"
              type="file"
              accept=".pdf,application/pdf"
              hint="Up to 10 MB and 100 pages. It is encrypted before it leaves this browser and saved as a contract. A Word or Google Docs file? Save it as PDF first."
              error={fieldErrors.template_file}
              onChange={(event) => void onFile(event.target.files?.[0])}
            />
            <TextField
              label="Or photos or scans of the pages"
              id="template_photos"
              type="file"
              multiple
              accept="image/jpeg,image/png"
              hint="JPG or PNG, 1 to 20 pages, in the order you choose them. Each photo is turned upright, fitted to a Letter page and compressed, and its camera and location details are removed in this browser before it is encrypted and uploaded."
              error={fieldErrors.template_photos}
              onChange={(event) => void onPhotos(event.target.files)}
            />
          </>
        )}

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 text-sm font-medium">Signers, in the order they sign</legend>
          <p role="status" aria-live="polite" className="sr-only">
            {announce}
          </p>
          <ol className="flex flex-col gap-3">
            {signers.map((s, i) => (
              <li key={s.key} className="flex min-w-0 flex-col gap-3 rounded-md border p-3" style={{ borderLeft: `6px solid ${COLOURS[i % COLOURS.length]}` }}>
                <p className="text-sm font-medium">{`Signer ${i + 1}`}</p>
                <TextField label={`Role, signer ${i + 1}`} id={`tsigner-role-${s.key}`} maxLength={60} autoComplete="off" value={s.role} onChange={(event) => changeSigner(s.key, { role: event.target.value })} error={fieldErrors[`tsigner-role-${s.key}`]} />
                <SelectField label={`Who signs, signer ${i + 1}`} id={`tsigner-who-${s.key}`} value={s.who} onChange={(event) => changeSigner(s.key, { who: event.target.value })}>
                  <option value="contact">The contact it is sent to</option>
                  {team.map((m) => (
                    <option key={m.userId} value={`user:${m.userId}`}>{`Team member: ${m.email}`}</option>
                  ))}
                  <option value="other">Someone else (name and email)</option>
                </SelectField>
                {s.who === "other" && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <TextField label={`Name, signer ${i + 1}`} id={`tsigner-name-${s.key}`} maxLength={200} autoComplete="off" value={s.name} onChange={(event) => changeSigner(s.key, { name: event.target.value })} error={fieldErrors[`tsigner-name-${s.key}`]} />
                    <TextField label={`Email, signer ${i + 1}`} id={`tsigner-email-${s.key}`} type="email" maxLength={320} autoComplete="off" value={s.email} onChange={(event) => changeSigner(s.key, { email: event.target.value })} error={fieldErrors[`tsigner-email-${s.key}`]} />
                  </div>
                )}
                {/* ES-2b (item 3): signs at the same time as the signer before, for example two owners */}
                {i > 0 && (
                  <label className="flex min-h-6 items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={s.together} onChange={(event) => changeSigner(s.key, { together: event.target.checked })} />
                    <span>{`Signs at the same time as signer ${i}`}</span>
                  </label>
                )}
                {signers.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" id={`tsigner-up-${s.key}`} disabled={i === 0} onClick={() => moveSigner(i, -1)}>
                      Move up<span className="sr-only">{` signer ${i + 1}`}</span>
                    </Button>
                    <Button type="button" variant="outline" size="sm" id={`tsigner-down-${s.key}`} disabled={i === signers.length - 1} onClick={() => moveSigner(i, 1)}>
                      Move down<span className="sr-only">{` signer ${i + 1}`}</span>
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => removeSignerRow(s.key)}>
                      Remove<span className="sr-only">{` signer ${i + 1} and their fields`}</span>
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div>
            <Button type="button" variant="secondary" disabled={signers.length >= MAX_SIGNERS} onClick={addSignerRow}>
              Add a signer
            </Button>
          </div>
        </fieldset>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Link works for (days)" id="template_days" type="number" inputMode="numeric" min={1} max={60} defaultValue={template?.expires_in_days ?? 30} error={fieldErrors.template_days} />
          <TextField
            label="Remind every (days)"
            id="template_remind"
            type="number"
            inputMode="numeric"
            min={0}
            max={14}
            defaultValue={template?.remind_every_days ?? 3}
            hint="0 turns reminders off. At most 3 reminders are sent."
            error={fieldErrors.template_remind}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="template_not_excluded" className="mt-1 size-5 shrink-0" aria-describedby={listId} /> {/* never ticked for them (fix round 1, M7) */}
            <span>This document is none of the kinds listed below, which cannot be signed this way.</span>
          </label>
          <ul id={listId} className="meta ml-6 list-disc">
            {excluded.map((kind) => (
              <li key={kind}>{kind}</li>
            ))}
          </ul>
        </div>
        {way === "pdf" && footer}
      </form>

      {/* fix round 1 (I1): always mounted, hidden while a PDF is chosen, so switching back never loses what was written */}
      <div onChange={touched} onInput={touched}>
        <DocumentWriter
          hidden={way !== "write"}
          clientId={clientId}
          initial={template?.content ?? null}
          initialLogo={template?.logo ?? null}
          signers={signers.map((s) => ({ key: s.key, role: s.role }))}
          title={() => (formRef.current?.elements.namedItem("template_title") as HTMLInputElement | null)?.value ?? ""}
          api={writer}
          onEdit={touched}
        />
      </div>
      {/* Task 88: a written document's Save comes after it, where the writing ends (the button submits the form above) */}
      {way === "write" && <div className="card flex flex-col gap-2 p-4">{footer}</div>}
      <section aria-labelledby="template-fields" hidden={way !== "pdf"} className="card flex min-w-0 flex-col gap-4 p-4">
        <h2 id="template-fields" className="section-title">
          Fields
        </h2>
        {documentId && <ScanChip scan={scans[Number(documentId)]} />}
        {refused && <FormError id="template-pages-error" message={refused} />}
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
          emptyWords="Choose a saved contract or upload a PDF to see its pages."
          retry={retry}
          onRefused={(code, text) => {
            if (code === 401) setAsking(true);
            setRefused(text || "The document could not be opened. Try again.");
          }}
          signers={signers.map((s) => ({ key: s.key, role: s.role }))}
          boxes={boxes}
          setBoxes={setBoxes}
          selected={selected}
          setSelected={setSelected}
          pages={pages}
          setPages={(sizes) => {
            setPages(sizes);
            setRefused(null);
          }}
        />
      </section>
    </div>
  );
}
