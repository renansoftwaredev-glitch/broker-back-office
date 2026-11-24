"use client";

import { useRouter } from "next/navigation";
import { type DragEvent, type FormEvent, type KeyboardEvent, type PointerEvent, useId, useRef, useState } from "react";
import { DocumentWriter, type WriterApi } from "@/components/document-writer";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { StepUp } from "@/components/funding/step-up";
import { PdfPages, type PageSize } from "@/components/pdf-pages";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { saveSigningTemplate } from "@/lib/actions/signing";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";
import {
  CHOICE_KINDS, FIELD_KINDS, FIELD_WORDS, type FieldKind, FILLED_KINDS, MAX_FIELDS, MAX_OPTIONS, MIN_TEXT_BOX, minTextWidth, PREFILL_KEYS, tooNarrowToPrint, tooNarrowWords,
  tooSmallToPrint, tooSmallWords,
} from "@/lib/signing/fields";
import type { WrittenBlock } from "@/lib/signing/document";
import { photosToPdf } from "@/lib/signing/photos";
import { MAX_SIGNERS, placeToSign, type Roles } from "@/lib/signing/signers";
import { uploadContract } from "@/lib/signing/upload";

// The template editor (engine Task 85b): a saved or uploaded contract PDF, who signs it in order, and the fields each fills, placed on its
// pages. The pages are drawn by pdf.js in this browser (PdfPages); a field is a box over a page, as fractions of the page as displayed. Two
// ways to place one (WCAG 2.5.7): drag a kind from the list onto a page, or "Add field" (the chosen kind, signer and page, at the page's
// centre). A field is a button: arrows move it 1 %, Shift+arrows 10 %, Delete removes it, and its page, place and size have number boxes.
// Every field says its kind, its signer and its page in words; colour only repeats the signer. Errors come back in words; the outcome is
// said in a live region. Task 88: the document can also be photos or scans of its pages (made into one PDF in this browser, then uploaded
// as any PDF), or written here (DocumentWriter: its signing boxes are the fields, and the server renders the PDF when it is saved).

type Signer = { key: number; role: string; who: string; name: string; email: string };
// options: a dropdown's or a radio group's, as typed (one on each line; Task ES-2a, item 10)
type Box = { key: number; signer: number; kind: FieldKind; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string; prefill: string; options: string };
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
};

// a new field's size, as fractions of the page as displayed [A]
const SIZES: Record<FieldKind, [number, number]> = {
  signature: [0.3, 0.06],
  initials: [0.1, 0.05],
  name: [0.3, 0.04],
  date_signed: [0.2, 0.04],
  text: [0.3, 0.04],
  checkbox: [0.04, 0.03],
  number: [0.15, 0.04],
  dropdown: [0.25, 0.04],
  radio: [0.25, 0.04],
};
const COLOURS = ["#2563eb", "#b45309", "#047857", "#7c3aed", "#be123c", "#0e7490", "#4d7c0f", "#a21caf", "#c2410c", "#334155"]; // one per signer, AA on white
const round = (n: number) => Math.round(n * 100_000) / 100_000;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const UNREACHABLE = "Could not reach the server. Check your connection and try again.";

// the options as typed, one on each line, blank lines left out
const optionList = (text: string) => text.split("\n").map((o) => o.trim()).filter(Boolean);

const toSigners = (roles: Roles): Signer[] =>
  [...roles]
    .sort((a, b) => a.position - b.position)
    .map((r, i) => ({
      key: i,
      role: r.role,
      who: r.signer === "contact" ? "contact" : "user_id" in r.signer ? `user:${r.signer.user_id}` : "other",
      name: typeof r.signer === "object" && "name" in r.signer ? r.signer.name : "",
      email: typeof r.signer === "object" && "email" in r.signer ? r.signer.email : "",
    }));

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
  const [signers, setSigners] = useState<Signer[]>(() => (template ? toSigners(template.roles) : [{ key: 0, role: "Client", who: "contact", name: "", email: "" }]));
  const nextSigner = useRef(signers.length);
  const [boxes, setBoxes] = useState<Box[]>(() =>
    (template?.fields ?? []).map((f, i) => ({ key: i, signer: f.signer_position - 1, kind: f.kind, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label ?? "", prefill: f.prefill ?? "", options: (f.options ?? []).join("\n") })),
  );
  const nextBox = useRef(boxes.length);
  const [selected, setSelected] = useState<number | null>(null);
  const [pages, setPages] = useState<PageSize[]>([]);
  const [addKind, setAddKind] = useState<FieldKind>("signature");
  const [addSigner, setAddSigner] = useState(signers[0]?.key ?? 0);
  const [addPage, setAddPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [announce, setAnnounce] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toBoxes, setToBoxes] = useState(false); // fix round 1 (M4): the error is a missing signing box: a button goes to Add a signing box
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const position = (key: number) => signers.findIndex((s) => s.key === key) + 1;
  const signerWords = (key: number) => {
    const at = position(key);
    return at > 0 ? `signer ${at} (${signers[at - 1]!.role.trim() || "no role yet"})` : "a removed signer";
  };
  const boxWords = (b: Box) => `${b.label.trim() || FIELD_WORDS[b.kind]} for ${signerWords(b.signer)}, page ${b.page}`;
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
    setSigners((list) => [...list, { key, role: "", who: team[0] ? `user:${team[0].userId}` : "other", name: "", email: "" }]);
    requestAnimationFrame(() => document.getElementById(`tsigner-role-${key}`)?.focus());
  }
  function removeSignerRow(key: number) {
    const gone = boxes.filter((b) => b.signer === key).length;
    setSigners((list) => list.filter((s) => s.key !== key));
    setBoxes((list) => list.filter((b) => b.signer !== key));
    if (addSigner === key) setAddSigner(signers.find((s) => s.key !== key)?.key ?? 0);
    setAnnounce(gone > 0 ? `Removed the signer and their ${gone} ${gone === 1 ? "field" : "fields"}.` : "Removed the signer.");
  }

  // ---------------------------------------------------------------- fields

  const changeBox = (key: number, values: Partial<Box>) =>
    setBoxes((list) =>
      list.map((b) => {
        if (b.key !== key) return b;
        const next = { ...b, ...values };
        next.w = round(clamp(next.w, 0.01, 1));
        next.h = round(clamp(next.h, 0.01, 1));
        next.x = round(clamp(next.x, 0, 1 - next.w));
        next.y = round(clamp(next.y, 0, 1 - next.h));
        return next;
      }),
    );
  const focusBox = (key: number) => requestAnimationFrame(() => document.getElementById(`tfield-${key}`)?.focus());

  function addBox(kind: FieldKind, signer: number, page: number, at?: { x: number; y: number }) {
    if (boxes.length >= MAX_FIELDS) return setAnnounce(`A template can have at most ${MAX_FIELDS} fields.`);
    const [w, h] = SIZES[kind];
    const key = nextBox.current++;
    const box: Box = {
      key, signer, kind, page, w, h, required: true, label: "", prefill: "", options: "",
      x: round(clamp((at?.x ?? 0.5) - w / 2, 0, 1 - w)),
      y: round(clamp((at?.y ?? 0.5) - h / 2, 0, 1 - h)),
    };
    setBoxes((list) => [...list, box]);
    setSelected(key);
    setAnnounce(`Added ${boxWords(box)}. Move it with the arrow keys.`);
    focusBox(key);
  }
  function removeBox(key: number) {
    const box = boxes.find((b) => b.key === key);
    setBoxes((list) => list.filter((b) => b.key !== key));
    setSelected(null);
    if (box) setAnnounce(`Removed ${boxWords(box)}.`);
    requestAnimationFrame(() => document.getElementById("tfield-add")?.focus());
  }

  function onBoxKey(event: KeyboardEvent<HTMLButtonElement>, b: Box) {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (event.key in moves) {
      event.preventDefault();
      const [dx, dy] = moves[event.key]!;
      changeBox(b.key, { x: b.x + dx, y: b.y + dy });
      setSelected(b.key);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      removeBox(b.key);
    }
  }

  // pointer: a field follows the pointer while pressed, within its page
  const drag = useRef<{ key: number; startX: number; startY: number; x: number; y: number; width: number; height: number } | null>(null);
  function onBoxDown(event: PointerEvent<HTMLButtonElement>, b: Box) {
    const page = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!page) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { key: b.key, startX: event.clientX, startY: event.clientY, x: b.x, y: b.y, width: page.width, height: page.height };
    setSelected(b.key);
  }
  function onBoxMove(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    changeBox(d.key, { x: d.x + (event.clientX - d.startX) / d.width, y: d.y + (event.clientY - d.startY) / d.height });
  }
  const onBoxUp = () => {
    drag.current = null;
  };

  // dragging a kind from the list onto a page adds it where it is dropped
  function onDrop(event: DragEvent<HTMLDivElement>, page: number) {
    const kind = event.dataTransfer.getData("text/x-field-kind") as FieldKind;
    if (!FIELD_KINDS.includes(kind)) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    addBox(kind, addSigner, page, { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
  }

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

  async function save(form: HTMLFormElement) {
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
    if (Object.keys(fields).length > 0) return stop(null, fields);
    const written = way === "write" ? (writer.current?.read() ?? { error: "Write the document first" }) : null;
    if (written && "error" in written) return stop(written.error);
    const blocks = written?.content.blocks;
    const missing = signers.filter((s, i) =>
      blocks ? !blocks.some((b) => b.type === "field" && b.kind === "signature" && b.signer === i + 1) : !boxes.some((b) => b.signer === s.key && b.kind === "signature"),
    );
    const who = missing.map((s) => signerWords(s.key));
    setToBoxes(missing.length > 0 && !!blocks);
    if (missing.length > 0) return stop(blocks ? placeToSign(who) : `Add a signature field for ${who.join(" and ")}.`);
    // ES-2a fix round 1 (item 6, review R2): a box that prints text holds one line at 6 pt (the save checks again); the box is chosen
    const small = blocks ? undefined : boxes.find((b) => pages[b.page - 1] && tooSmallToPrint(b.kind, b.h * pages[b.page - 1]!.height));
    if (small) {
      setSelected(small.key);
      focusBox(small.key);
      const share = Math.ceil((MIN_TEXT_BOX / pages[small.page - 1]!.height) * 1000) / 10;
      return stop(`${tooSmallWords(small)} On this page that is ${share} % of its height or more.`);
    }
    // ES-2a fix round 1b: and one character across (the save checks again)
    const narrow = blocks ? undefined : boxes.find((b) => pages[b.page - 1] && tooNarrowToPrint(b.kind, b.w * pages[b.page - 1]!.width));
    if (narrow) {
      setSelected(narrow.key);
      focusBox(narrow.key);
      const share = Math.ceil((minTextWidth(narrow.kind) / pages[narrow.page - 1]!.width) * 1000) / 10;
      return stop(`${tooNarrowWords(narrow)} On this page that is ${share} % of its width or more.`);
    }
    setStatus(written ? "Making the PDF and saving…" : "Saving…");
    const result = await saveSigningTemplate({
      client_id: clientId,
      template_id: template?.id ?? null,
      name: String(data.get("template_name") ?? ""),
      title: String(data.get("template_title") ?? ""),
      ...(written ? { content: written.content, logo: written.logo } : { document_id: Number(documentId), fields: boxFields() }),
      roles: signers.map((s, i) => ({
        position: i + 1,
        role: s.role.trim(),
        signer: s.who === "contact" ? ("contact" as const) : s.who.startsWith("user:") ? { user_id: s.who.slice(5) } : { name: s.name.trim(), email: s.email.trim() },
      })),
      expires_in_days: days,
      remind_every_days: every,
      not_excluded: data.get("template_not_excluded") === "on",
    });
    if (!result.ok) {
      const firstField = Object.values(result.fieldErrors ?? {})[0];
      return stop(firstField ?? result.error);
    }
    setBusy(false);
    setError(null);
    setStatus("Saved the template.");
    if (!template) router.push(`/clients/${clientId}/documents/templates/${result.data.template_id}?saved=1`);
    else router.refresh();
  }

  function boxFields() {
    return boxes.map((b) => ({
      signer_position: position(b.signer),
      kind: b.kind,
      page: b.page,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      required: FILLED_KINDS.includes(b.kind) ? b.required : true,
      label: b.label.trim() || null,
      prefill: b.kind === "text" && b.prefill ? (b.prefill as (typeof PREFILL_KEYS)[number]) : null,
      options: CHOICE_KINDS.includes(b.kind) ? optionList(b.options) : null,
    }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setToBoxes(false);
    setFieldErrors({});
    try {
      await save(event.currentTarget);
    } catch {
      stop(UNREACHABLE);
    }
  }

  const chosen = boxes.find((b) => b.key === selected) ?? null;
  const footer = (
    <>
      <FormError id="template-error" message={error} />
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
      <div>
        <Button type="submit" form={formId} disabled={busy}>
          Save template
        </Button>
      </div>
    </>
  );
  const pageCount = pages.length;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <form ref={formRef} id={formId} method="post" noValidate onSubmit={onSubmit} className="card flex min-w-0 flex-col gap-4 p-4">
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
      <DocumentWriter
        hidden={way !== "write"}
        clientId={clientId}
        initial={template?.content ?? null}
        initialLogo={template?.logo ?? null}
        signers={signers.map((s) => ({ key: s.key, role: s.role }))}
        title={() => (formRef.current?.elements.namedItem("template_title") as HTMLInputElement | null)?.value ?? ""}
        api={writer}
      />
      {/* Task 88: a written document's Save comes after it, where the writing ends (the button submits the form above) */}
      {way === "write" && <div className="card flex flex-col gap-2 p-4">{footer}</div>}
      <section aria-labelledby="template-fields" hidden={way !== "pdf"} className="card flex min-w-0 flex-col gap-4 p-4">
        <h2 id="template-fields" className="section-title">
          Fields
        </h2>
        <p className="text-sm">
          Drag a kind of field onto a page, or choose it below and press Add field. Select a field to move it: arrow keys move it a little, Shift and an arrow
          key move it more, Delete removes it.
        </p>
        <p role="status" aria-live="polite" className="sr-only">
          {announce}
        </p>
        <div className="flex flex-wrap gap-2" aria-label="Kinds of field to drag onto a page" role="group">
          {FIELD_KINDS.map((kind) => (
            <span
              key={kind}
              draggable
              onDragStart={(event) => event.dataTransfer.setData("text/x-field-kind", kind)}
              className="cursor-grab rounded-md border px-3 py-1.5 text-sm"
            >
              {FIELD_WORDS[kind]}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4">
          <SelectField label="Kind of field to add" id="tfield-kind" value={addKind} onChange={(event) => setAddKind(event.target.value as FieldKind)}>
            {FIELD_KINDS.map((kind) => (
              <option key={kind} value={kind}>{FIELD_WORDS[kind]}</option>
            ))}
          </SelectField>
          <SelectField label="Who fills it" id="tfield-signer" value={addSigner} onChange={(event) => setAddSigner(Number(event.target.value))}>
            {signers.map((s, i) => (
              <option key={s.key} value={s.key}>{`Signer ${i + 1} (${s.role.trim() || "no role yet"})`}</option>
            ))}
          </SelectField>
          <TextField label="On page" id="tfield-page" type="number" inputMode="numeric" min={1} max={Math.max(1, pageCount)} value={addPage} onChange={(event) => setAddPage(clamp(Math.trunc(Number(event.target.value) || 1), 1, Math.max(1, pageCount)))} />
          <Button type="button" id="tfield-add" disabled={!pdfSrc || pageCount === 0 || boxes.length >= MAX_FIELDS} onClick={() => addBox(addKind, addSigner, addPage)}>
            Add field
          </Button>
        </div>

        <p className="text-sm font-medium">{`Fields placed: ${boxes.length} of at most ${MAX_FIELDS}`}</p>
        {/* fix round 1 (M6): every placed field is also a full-size button here, so a small box is never hard to choose (WCAG 2.5.8) */}
        {boxes.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Placed fields">
            {boxes.map((b) => (
              <li key={b.key}>
                <Button type="button" variant={b.key === selected ? "default" : "outline"} size="sm" className="h-auto min-h-6 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]" aria-pressed={b.key === selected} onClick={() => (setSelected(b.key), focusBox(b.key))}>
                  {`Choose ${boxWords(b)}`}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {chosen && (
          <fieldset className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
            <legend className="text-sm font-medium">{`Selected: ${boxWords(chosen)}`}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <TextField label="Page of this field" id="tbox-page" type="number" min={1} max={Math.max(1, pageCount)} value={chosen.page} onChange={(event) => changeBox(chosen.key, { page: clamp(Math.trunc(Number(event.target.value) || 1), 1, Math.max(1, pageCount)) })} />
              {(["x", "y", "w", "h"] as const).map((part) => (
                <TextField
                  key={part}
                  label={{ x: "From left (%)", y: "From top (%)", w: "Width (%)", h: "Height (%)" }[part]}
                  id={`tbox-${part}`}
                  type="number"
                  step={0.1}
                  min={part === "w" || part === "h" ? 1 : 0}
                  max={100}
                  value={Math.round(chosen[part] * 1000) / 10}
                  onChange={(event) => event.target.value !== "" && changeBox(chosen.key, { [part]: Number(event.target.value) / 100 })}
                />
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SelectField label="Kind of this field" id="tbox-kind" value={chosen.kind} onChange={(event) => changeBox(chosen.key, { kind: event.target.value as FieldKind })}>
                {FIELD_KINDS.map((kind) => (
                  <option key={kind} value={kind}>{FIELD_WORDS[kind]}</option>
                ))}
              </SelectField>
              <SelectField label="Who fills this field" id="tbox-signer" value={chosen.signer} onChange={(event) => changeBox(chosen.key, { signer: Number(event.target.value) })}>
                {signers.map((s, i) => (
                  <option key={s.key} value={s.key}>{`Signer ${i + 1} (${s.role.trim() || "no role yet"})`}</option>
                ))}
              </SelectField>
              <TextField label="Label (optional)" id="tbox-label" maxLength={80} autoComplete="off" value={chosen.label} onChange={(event) => changeBox(chosen.key, { label: event.target.value })} hint="What the signer sees, such as Company name." />
              {chosen.kind === "text" && (
                <SelectField label="Filled in from the record" id="tbox-prefill" value={chosen.prefill} onChange={(event) => changeBox(chosen.key, { prefill: event.target.value })}>
                  <option value="">No: the signer types it</option>
                  {PREFILL_KEYS.map((key) => (
                    <option key={key} value={key}>{PLACEHOLDERS[key]!.label}</option>
                  ))}
                </SelectField>
              )}
            </div>
            {CHOICE_KINDS.includes(chosen.kind) && (
              <TextAreaField
                label="Options, one on each line"
                id="tbox-options"
                rows={4}
                value={chosen.options}
                onChange={(event) => changeBox(chosen.key, { options: event.target.value })}
                hint={`What the signer chooses from, in this order: 1 to ${MAX_OPTIONS}, each 80 characters or fewer.`}
              />
            )}
            {FILLED_KINDS.includes(chosen.kind) && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-5" checked={chosen.required} onChange={(event) => changeBox(chosen.key, { required: event.target.checked })} />
                Required
              </label>
            )}
            <div>
              <Button type="button" variant="outline" onClick={() => removeBox(chosen.key)}>
                Remove field<span className="sr-only">{`: ${boxWords(chosen)}`}</span>
              </Button>
            </div>
          </fieldset>
        )}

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
        {pdfSrc ? (
          <PdfPages
            key={pdfSrc}
            src={pdfSrc}
            retry={retry}
            onPages={(sizes) => {
              setPages(sizes);
              setRefused(null);
              setAddPage((p) => Math.min(p, sizes.length));
            }}
            onRefused={(code, text) => {
              if (code === 401) setAsking(true);
              setRefused(text || "The document could not be opened. Try again.");
            }}
            overlay={(page) => (
              <div className="absolute inset-0" onDragOver={(event) => event.preventDefault()} onDrop={(event) => onDrop(event, page)}>
                {boxes
                  .filter((b) => b.page === page)
                  .map((b) => (
                    <button
                      key={b.key}
                      id={`tfield-${b.key}`}
                      type="button"
                      aria-label={boxWords(b)}
                      aria-pressed={b.key === selected}
                      onFocus={() => setSelected(b.key)}
                      onKeyDown={(event) => onBoxKey(event, b)}
                      onPointerDown={(event) => onBoxDown(event, b)}
                      onPointerMove={onBoxMove}
                      onPointerUp={onBoxUp}
                      className="absolute flex touch-none items-start overflow-hidden border-2 bg-white/60 text-left text-xs leading-tight focus-visible:outline-3 focus-visible:outline-offset-2"
                      style={{
                        left: `${b.x * 100}%`,
                        top: `${b.y * 100}%`,
                        width: `${b.w * 100}%`,
                        height: `${b.h * 100}%`,
                        borderColor: COLOURS[(position(b.signer) - 1 + COLOURS.length) % COLOURS.length],
                        outlineColor: COLOURS[(position(b.signer) - 1 + COLOURS.length) % COLOURS.length],
                        borderStyle: b.key === selected ? "solid" : "dashed",
                      }}
                    >
                      <span aria-hidden="true" className="bg-white px-0.5 text-black">{`${FIELD_WORDS[b.kind]} · ${position(b.signer)}`}</span>
                    </button>
                  ))}
              </div>
            )}
          />
        ) : (
          <p className="meta">Choose a saved contract or upload a PDF to see its pages.</p>
        )}
      </section>
    </div>
  );
}
