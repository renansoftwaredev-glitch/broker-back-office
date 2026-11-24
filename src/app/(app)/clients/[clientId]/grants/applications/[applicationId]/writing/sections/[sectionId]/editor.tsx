"use client";

import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { createContext, type FormEvent, type ReactNode, type RefObject, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { AppLink } from "@/components/app-link";
import { TermTip } from "@/components/grants/term-tip";
import { SourceChip } from "@/components/grants/writer/source-chip";
import { control, FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { ConfirmDialog } from "@/components/workflow-list";
import { requestMissingInformation, requestSectionWrite, restoreVersion, saveSection, takeNewResearch } from "@/lib/actions/grant-writing";
import type { SectionBody, Sentence } from "@/lib/grants/writer/draft/body";
import type { Flag } from "@/lib/grants/writer/draft/check";
import { counts } from "@/lib/grants/writer/draft/counts";
import type { WriteAction } from "@/lib/grants/writer/draft/prompts/write";
import { blockedWay } from "@/lib/grants/writer/guide/steps";
import type { SourceView } from "@/lib/grants/writer/sources";

// The section editor (grant writer Phase 4 Task 13, spec §10, §11): the text sentence by sentence, each with its kind, its source chips (a
// chip opens the source in place) and its flags beside it; sources added from a picker over the research's refs a sentence may cite, with
// their labels and quotes; sentences added, removed and moved; counts against the funder's limit as you type. "Save" writes a manual_edit
// version (saveSection checks every sentence again, and the refreshed page shows the new flags). The model actions show only when the
// funder's rule allows AI-written text (the page decides), each after the spend question of spec §7.3. "Ask for missing information" adds
// a request and its gap sentence after the sentence the cursor was last in. Also the history's Restore, "Start this section over by hand"
// (ruling T10-c) and "Take the new research" (T12-d). Every action is checked again by its server action and its SQL writer.

const ASK = "This will use part of this month's AI allowance. Continue?"; // spec §7.3
const GAP_LEAD = "Information needed: ";
const QUESTION_MAX = 500 - GAP_LEAD.length; // requestMissingInformation's limit
const KINDS: { value: Sentence["kind"]; label: string; tip: string }[] = [
  { value: "fact", label: "Fact", tip: "States something about the customer, the funder, the grant, a rule or an award. It needs a verified source, and each number and name in it must be in that source." },
  { value: "plan", label: "Plan", tip: "What the customer will do: activities, objectives, timeline. The customer checks every plan sentence before approval." },
  { value: "framing", label: "Framing", tip: "A transition or a restated question. It holds no number, date or amount, and names only the grant, the funder or the customer." },
  { value: "gap", label: "Information needed", tip: "Marks something the customer still has to give. It opens a request, shows highlighted, and blocks approval until it is filled in or removed." },
];
const RULE: Readonly<Record<Flag["rule"], string>> = {
  cite_missing: "Needs a source",
  cite_unknown: "Source not in this research",
  basis_only_cited: "Source cannot back a sentence",
  number_untraced: "Number not in its sources",
  name_untraced: "Name not in its sources",
  banned_word: "Promise or odds",
  quote_too_long: "Quote too long",
  link_only_quoted: "Source may not be quoted",
  gap_shape: "Need not named",
  source_changed: "Source changed",
};
const MODEL: { action: WriteAction; label: string; ask: (title: string) => string; what: string }[] = [
  { action: "draft", label: "Draft this section", ask: (t) => `Draft ${t}?`, what: "Writes this section from its plan and the research." },
  { action: "regenerate", label: "Regenerate", ask: (t) => `Regenerate ${t}?`, what: "Writes this section again from its plan. The text you have stays in the history." },
  { action: "improve_clarity", label: "Improve clarity", ask: (t) => `Improve the clarity of ${t}?`, what: "Rewrites for plain reading. Facts, plans and their sources stay as they are; reword those by hand." },
  { action: "strengthen_evidence", label: "Strengthen evidence", ask: (t) => `Strengthen the evidence of ${t}?`, what: "Adds sentences with sources this section does not use yet. Every sentence you have stays word for word." },
  { action: "align_criteria", label: "Align with criteria", ask: (t) => `Align ${t} with its criteria?`, what: "Adds what each criterion of this section still needs, keeping every fact and plan sentence." },
];
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const sentencesOf = (paragraphs: Sentence[][]) => paragraphs.flat();
const dialogClass = "m-auto w-full max-w-lg rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]";

type Ids = { clientId: number; sectionId: number };
export type NeedOption = { value: string; label: string; group: string };
export type EditorProps = Ids & {
  title: string;
  versionId: number | null; // the version the text is on (the parent of the next save)
  body: SectionBody;
  flags: Flag[];
  refs: Readonly<Record<string, SourceView>>; // every ref of the research
  pickable: string[]; // the refs a sentence may cite, in the research's order
  limit: { kind: string; value: number } | null;
  planned: number; // the word budget's total (0: none), a guide shown beside the count (fix round 1, M1)
  needs: NeedOption[];
  editable: boolean;
  model: { writing: boolean } | null; // the model actions, when the funder's rule allows AI-written text and the research is current
};

// Fix round 1 (M8): whether the editor holds unsaved changes, for the history's Restore, which would replace them.
const Unsaved = createContext<{ dirty: boolean; setDirty: (dirty: boolean) => void }>({ dirty: false, setDirty: () => {} });
const onHashChange = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};
export function UnsavedChanges({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  return <Unsaved value={{ dirty, setDirty }}>{children}</Unsaved>;
}

export function SectionEditor({ clientId, sectionId, title, versionId, body, flags, refs, pickable, limit, planned, needs, editable, model }: EditorProps) {
  const initial = () => body.paragraphs.map((p) => p.sentences);
  const [paras, setParas] = useState<Sentence[][]>(initial);
  // a new version from the server (a save, a restore, a model draft) replaces the text
  const [shown, setShown] = useState(versionId);
  if (shown !== versionId) {
    setShown(versionId);
    setParas(initial());
  }
  const nextId = useRef(0);
  const [cursor, setCursor] = useState<number | null>(null); // the sentence the cursor was last in
  const [picking, setPicking] = useState<number | null>(null);
  const [said, setSaid] = useState("");
  const [emptyId, setEmptyId] = useState<number | null>(null);
  const { formRef, busy, error, submit } = useSubmit();

  const all = sentencesOf(paras);
  const savedText = new Map(body.paragraphs.flatMap((p) => p.sentences).map((s) => [s.id, JSON.stringify(s)]));
  const dirty = JSON.stringify(paras) !== JSON.stringify(initial());
  const { setDirty } = useContext(Unsaved);
  useEffect(() => setDirty(dirty), [dirty, setDirty]);
  const flagged = new Set(flags.map((f) => f.sentenceId)).size;
  // Task 18 fix round 1 (M6): the address's sentence, read after an in-app link too (:target follows only a full load or a hash change)
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash, () => "");
  const { words, characters } = counts({ paragraphs: paras.map((sentences) => ({ sentences })) });

  const newSentence = (): Sentence => {
    nextId.current = Math.max(nextId.current, ...all.map((s) => s.id)) + 1;
    return { id: nextId.current, text: "", kind: "fact", cites: [] };
  };
  const focusLater = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());
  const edit = (change: (ps: Sentence[][]) => Sentence[][]) => {
    setSaid("");
    setParas(change);
  };
  const update = (id: number, change: (s: Sentence) => Sentence) => edit((ps) => ps.map((p) => p.map((s) => (s.id === id ? change(s) : s))));
  function remove(id: number) {
    const at = all.findIndex((s) => s.id === id);
    edit((ps) => ps.map((p) => p.filter((s) => s.id !== id)).filter((p) => p.length > 0));
    const near = all[at + 1] ?? all[at - 1];
    focusLater(near ? `sentence-${near.id}-text` : "add-paragraph");
  }
  function move(id: number, way: -1 | 1) {
    edit((ps) => {
      const p = ps.findIndex((x) => x.some((s) => s.id === id));
      const i = ps[p]!.findIndex((s) => s.id === id);
      const next = ps.map((x) => [...x]);
      const j = i + way;
      if (j >= 0 && j < next[p]!.length) [next[p]![i], next[p]![j]] = [next[p]![j]!, next[p]![i]!];
      else if (next[p + way]) {
        const [s] = next[p]!.splice(i, 1);
        if (way < 0) next[p + way]!.push(s!);
        else next[p + way]!.unshift(s!);
      }
      return next.filter((x) => x.length > 0);
    });
    focusLater(`sentence-${id}-${way < 0 ? "up" : "down"}`);
  }
  function add(paragraph: number | null) {
    const s = newSentence();
    edit((ps) => (paragraph === null ? [...ps, [s]] : ps.map((p, i) => (i === paragraph ? [...p, s] : p))));
    focusLater(`sentence-${s.id}-text`);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaid("");
    const empty = all.find((s) => s.text.trim() === "");
    setEmptyId(empty?.id ?? null);
    if (empty) return document.getElementById(`sentence-${empty.id}-text`)?.focus();
    const saved = await submit(() => saveSection(clientId, sectionId, { paragraphs: paras.map((sentences) => ({ sentences })) }, versionId));
    if (saved) setSaid("Saved.");
  }

  const number = new Map(all.map((s, i) => [s.id, i + 1]));
  const pickFor = picking === null ? null : all.find((s) => s.id === picking) ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="max-w-[70ch] text-sm text-muted-foreground">
        Each sentence is a{" "}
        {KINDS.map((k, i) => (
          <span key={k.value}>
            {i === KINDS.length - 1 ? " or " : i > 0 ? ", " : ""}
            <TermTip term={k.label} tip={k.tip} />
          </span>
        ))}
        . Its sources show under it; open one to read it.
      </p>
      {model && <ModelActions clientId={clientId} sectionId={sectionId} title={title} empty={versionId === null} blank={all.length === 0} dirty={dirty} writing={model.writing} />}

      <form id="section-text" ref={formRef} onSubmit={(event) => void onSubmit(event)} aria-label={`Text of ${title}`} className="flex min-w-0 flex-col gap-4">
        {all.length === 0 && <p className="text-sm">Not written yet.{editable && " Add a sentence to start; the plan notes say what this section must show."}</p>}
        {paras.map((p, pi) => (
          <div key={p[0]!.id} role="group" aria-label={`Paragraph ${pi + 1}`} className="flex min-w-0 flex-col gap-3 border-l pl-3">
            {p.map((s) => (
              <SentenceRow key={s.id} s={s} n={number.get(s.id)!} total={all.length} refs={refs} editable={editable}
                flags={flags.filter((f) => f.sentenceId === s.id)} changed={savedText.get(s.id) !== JSON.stringify(s)}
                empty={emptyId === s.id} target={hash === `#sentence-${s.id}`} onChange={(change) => update(s.id, change)} onFocus={() => setCursor(s.id)}
                onRemove={() => remove(s.id)} onMove={(way) => move(s.id, way)} onPick={() => setPicking(s.id)} />
            ))}
            {editable && (
              <div>
                <Button type="button" variant="ghost" size="sm" onClick={() => add(pi)}>
                  <Plus aria-hidden="true" />Add a sentence<span className="sr-only"> to paragraph {pi + 1}</span>
                </Button>
              </div>
            )}
          </div>
        ))}

        <p className="text-sm tabular-nums">
          {limit?.kind === "words" ? `${words.toLocaleString("en-US")} of ${plural(limit.value, "word")}` : plural(words, "word")} ·{" "}
          {limit?.kind === "characters" ? `${characters.toLocaleString("en-US")} of ${plural(limit.value, "character")}` : plural(characters, "character")}
          {planned > 0 && ` · about ${planned.toLocaleString("en-US")} planned`}
          {limit?.kind === "pages" && `. The limit is ${plural(limit.value, "page")}, measured when the file is made.`}
          {limit?.kind === "words" && words > limit.value && <strong className="block text-destructive">Over the funder&apos;s limit by {plural(words - limit.value, "word")}.</strong>}
          {limit?.kind === "characters" && characters > limit.value && (
            <strong className="block text-destructive">Over the funder&apos;s limit by {plural(characters - limit.value, "character")}.</strong>
          )}
        </p>
      </form>

      {/* outside the form: the request's own dialog holds a form, and forms do not nest */}
      {editable && (
        <div className="flex flex-wrap items-start gap-3 border-t pt-4">
          <Button type="submit" form="section-text" focusableWhenDisabled disabled={busy || !dirty} className="data-disabled:cursor-not-allowed data-disabled:opacity-50">
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button id="add-paragraph" type="button" variant="outline" onClick={() => add(null)}>
            <Plus aria-hidden="true" />{all.length === 0 ? "Add a sentence" : "Add a paragraph"}
          </Button>
          <MissingInformation clientId={clientId} sectionId={sectionId} after={cursor !== null && number.has(cursor) && !dirty ? cursor : null}
            afterNumber={cursor === null ? null : (number.get(cursor) ?? null)} dirty={dirty} needs={needs} />
        </div>
      )}
      <FormError id="save-section-error" message={emptyId !== null ? "Write each sentence, or remove it, before saving." : error} />
      <p role="status" className="text-sm empty:sr-only">
        {[said, said && (flagged === 0 ? "No sentence is flagged." : `${plural(flagged, "sentence")} ${flagged === 1 ? "is" : "are"} flagged. Each flag shows beside its sentence.`)].filter(Boolean).join(" ")}
      </p>

      {pickFor && (
        <SourcePicker sentence={pickFor} n={number.get(pickFor.id)!} refs={refs} pickable={pickable}
          onAdd={(key) => update(pickFor.id, (s) => ({ ...s, cites: [...s.cites, key] }))}
          onClose={() => {
            focusLater(`sentence-${pickFor.id}-pick`);
            setPicking(null);
          }} />
      )}
    </div>
  );
}

type RowProps = {
  s: Sentence;
  n: number;
  total: number;
  refs: Readonly<Record<string, SourceView>>;
  editable: boolean;
  flags: Flag[];
  changed: boolean;
  empty: boolean;
  target: boolean; // the sentence the address names (#sentence-<id>)
  onChange: (change: (s: Sentence) => Sentence) => void;
  onFocus: () => void;
  onRemove: () => void;
  onMove: (way: -1 | 1) => void;
  onPick: () => void;
};

// One sentence: its kind, its text, its sources (each opens in place; a cross takes it off) and its flags. A gap sentence shows highlighted.
function SentenceRow({ s, n, total, refs, editable, flags, changed, empty, target, onChange, onFocus, onRemove, onMove, onPick }: RowProps) {
  const id = `sentence-${s.id}`;
  const gap = s.kind === "gap";
  const kind = KINDS.find((k) => k.value === s.kind)!;
  return (
    // Task 18: the sentence's anchor (#sentence-<id>), so the Review page's Fix opens the section at the sentence, marked
    <fieldset id={id} aria-label={`Sentence ${n}`} data-gap={gap ? "true" : undefined} data-target={target || undefined}
      className={`flex min-w-0 scroll-mt-24 flex-col gap-2 rounded-md p-2 data-target:ring-2 data-target:ring-ring ${gap ? "bg-warning-soft/70" : ""}`} onFocus={onFocus}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="meta">Sentence {n}</span>
        {gap && <Chip tone="warning">Information needed</Chip>}
        {editable ? (
          <label className="flex items-center gap-1.5 text-sm">
            <span className="sr-only">Kind</span>
            <select id={`${id}-kind`} value={s.kind} className={`h-8 ${control}`}
              onChange={(e) => onChange((x) => {
                const next: Sentence = { ...x, kind: e.target.value as Sentence["kind"] };
                if (next.kind !== "gap") delete next.gap; // only a gap sentence names a need
                return next;
              })}>
              {KINDS.filter((k) => k.value !== "gap" || gap).map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </label>
        ) : !gap && <Chip>{kind.label}</Chip>}
        {editable && (
          <div className="ml-auto flex gap-1">
            <Button id={`${id}-up`} type="button" variant="ghost" size="icon-sm" focusableWhenDisabled disabled={n === 1} aria-label={`Move sentence ${n} up`}
              className="data-disabled:opacity-50" onClick={() => onMove(-1)}>
              <ArrowUp aria-hidden="true" />
            </Button>
            <Button id={`${id}-down`} type="button" variant="ghost" size="icon-sm" focusableWhenDisabled disabled={n === total} aria-label={`Move sentence ${n} down`}
              className="data-disabled:opacity-50" onClick={() => onMove(1)}>
              <ArrowDown aria-hidden="true" />
            </Button>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove sentence ${n}`} onClick={onRemove}>
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
      {editable ? (
        <textarea id={`${id}-text`} aria-label={`Text of sentence ${n}`} value={s.text} maxLength={1200} rows={2}
          aria-invalid={empty || undefined} aria-describedby={empty ? "save-section-error" : undefined}
          className={`min-h-16 py-2 field-sizing-content ${control}`} onChange={(e) => onChange((x) => ({ ...x, text: e.target.value }))} />
      ) : (
        <p className="max-w-[70ch] text-sm [overflow-wrap:anywhere]">{s.text}</p>
      )}
      <div className="flex min-w-0 flex-wrap items-start gap-1.5">
        {s.cites.length > 0 && (
          <ul aria-label={`Sources of sentence ${n}`} className="flex min-w-0 flex-wrap gap-1.5">
            {s.cites.map((key) => (
              <li key={key} className="flex max-w-full min-w-0 items-start gap-0.5 has-[details[open]]:basis-full">
                <SourceChip refKey={key} refs={refs} />
                {editable && (
                  <Button type="button" variant="ghost" size="icon-xs" aria-label={`Take ${refs[key]?.label ?? "this source"} off sentence ${n}`}
                    onClick={() => onChange((x) => ({ ...x, cites: x.cites.filter((c) => c !== key) }))}>
                    <X aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {editable && !gap && (
          <Button id={`${id}-pick`} type="button" variant="ghost" size="xs" onClick={onPick}>
            <Plus aria-hidden="true" />Add a source<span className="sr-only"> to sentence {n}</span>
          </Button>
        )}
      </div>
      {changed ? (
        flags.length > 0 && <p className="meta">Changed since the last save. Save to check it again.</p>
      ) : flags.length > 0 && (
        <ul aria-label={`Problems with sentence ${n}`} className="flex flex-col gap-1">
          {flags.map((f) => (
            <li key={f.rule} className="flex flex-wrap items-start gap-1.5 text-sm">
              <Chip tone="warning">{RULE[f.rule]}</Chip>
              <span className="min-w-0 [overflow-wrap:anywhere]">{f.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

// The picker: every ref of the research a sentence may cite, with its label and quote, found by any word of them.
function SourcePicker({ sentence, n, refs, pickable, onAdd, onClose }: {
  sentence: Sentence; n: number; refs: Readonly<Record<string, SourceView>>; pickable: string[]; onAdd: (key: string) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const titleId = useId();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = (s: SourceView) => `${s.kind} ${s.label} ${s.cites.map((c) => c.quote ?? "").join(" ")}`.toLowerCase();
  const found = pickable.flatMap((k) => (refs[k] && words.every((w) => text(refs[k]!).includes(w)) ? [refs[k]!] : []));
  const SHOWN = 50;
  return (
    <Modal titleId={titleId} onClose={onClose}>
      <h2 id={titleId} className="section-title">Add a source to sentence {n}</h2>
      <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{sentence.text || "This sentence has no text yet."}</p>
      <div className="mt-3">
        <TextField label="Find a source" id="find-source" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          hint={found.length > SHOWN ? `${found.length} sources match. The first ${SHOWN} show; type more words to narrow them.` : `${found.length} sources match.`} />
      </div>
      <ul aria-label="Sources" className="mt-3 flex max-h-[50vh] flex-col overflow-y-auto">
        {found.slice(0, SHOWN).map((s) => {
          const quote = s.cites.find((c) => c.quote)?.quote;
          const added = sentence.cites.includes(s.key);
          return (
            <li key={s.key} className="flex min-w-0 items-start justify-between gap-3 border-b py-2 last:border-b-0">
              <div className="flex min-w-0 flex-col gap-1 text-sm">
                <p className="[overflow-wrap:anywhere]"><span className="font-medium">{s.kind}:</span> {s.label}</p>
                {quote && <blockquote className="line-clamp-3 border-l border-foreground/20 pl-2 text-muted-foreground [overflow-wrap:anywhere]">“{quote}”</blockquote>}
              </div>
              <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={added} aria-label={`${added ? "Added" : "Add"} ${s.kind}: ${s.label}`}
                className="data-disabled:opacity-50" onClick={() => onAdd(s.key)}>
                {added ? "Added" : "Add"}
              </Button>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex justify-end">
        <Button type="button" onClick={onClose}>Done</Button>
      </div>
    </Modal>
  );
}

// A modal dialog open while it is drawn; Escape and Done close it.
function Modal({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <dialog ref={(d) => {
      ref.current = d;
      if (d && !d.open) d.showModal();
    }} aria-labelledby={titleId} className={dialogClass} onClose={onClose}>
      {children}
    </dialog>
  );
}

// The model actions (spec §11), each after the spend question: Draft for a section with no text; Regenerate and the three guided edits
// for one with text (only Regenerate while it is empty). Not while there are unsaved changes, or while the section is being written.
function ModelActions({ clientId, sectionId, title, empty, blank, dirty, writing }: Ids & { title: string; empty: boolean; blank: boolean; dirty: boolean; writing: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  const [chosen, setChosen] = useState(MODEL[0]!);
  const [said, setSaid] = useState("");
  const offered = MODEL.filter((m) => (empty ? m.action === "draft" : m.action === "regenerate" || (m.action !== "draft" && !blank)));
  const why = writing ? "This section is being written. It appears here when it is ready." : dirty ? "Save your changes first." : null;
  async function confirm() {
    if ((await submit(() => requestSectionWrite(clientId, sectionId, chosen.action))) === null) return;
    dialog.current?.close();
    setSaid("Asked. You are told when the text is ready.");
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap gap-2">
        {offered.map((m) => (
          <Button key={m.action} type="button" variant="outline" focusableWhenDisabled disabled={why !== null} aria-describedby="model-actions-hint"
            className="data-disabled:cursor-not-allowed data-disabled:opacity-50" onClick={() => {
              setChosen(m);
              dialog.current?.showModal();
            }}>
            {m.label}
          </Button>
        ))}
      </div>
      <p id="model-actions-hint" className="meta">{why ?? "Each one shows the new text here as a new version. Nothing you have is lost."}</p>
      <p role="status" className="text-sm empty:sr-only">{said}</p>
      <ConfirmDialog dialogRef={dialog} title={chosen.ask(title)} confirmLabel="Yes, write it" busy={busy} error={error} onConfirm={() => void confirm()}>
        <p className="text-sm">{chosen.what}</p>
        <p className="mt-2 text-sm">{ASK}</p>
      </ConfirmDialog>
    </div>
  );
}

// "Ask for missing information" (spec §11): a request and its gap sentence, "Information needed: <question>", after the sentence the cursor
// was last in (or at the end). It saves on top of the saved text, so it waits while there are unsaved changes.
function MissingInformation({ clientId, sectionId, after, afterNumber, dirty, needs }: Ids & { after: number | null; afterNumber: number | null; dirty: boolean; needs: NeedOption[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, fieldErrors, submit } = useSubmit();
  const groups = [...new Set(needs.map((n) => n.group))];
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const need = String(form.get("need") ?? "");
    const question = String(form.get("question") ?? "").trim();
    const named = need.startsWith("fact:") ? { factKey: need.slice(5) } : need.startsWith("doc:") ? { docKind: need.slice(4) } : { other: question };
    if (!(await submit(() => requestMissingInformation(clientId, sectionId, named, question, after)))) return;
    formEl.reset();
    dialog.current?.close();
  }
  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant="outline" focusableWhenDisabled disabled={dirty} aria-describedby={dirty ? "missing-hint" : undefined}
        className="data-disabled:cursor-not-allowed data-disabled:opacity-50" onClick={() => dialog.current?.showModal()}>
        Ask for missing information
      </Button>
      {dirty && <p id="missing-hint" className="meta">Save your changes first.</p>}
      <NeedDialog dialogRef={dialog} busy={busy} error={error} questionError={fieldErrors.question ?? fieldErrors["need.other"] ?? null} onSubmit={onSubmit}
        where={after !== null && afterNumber !== null ? `It goes after sentence ${afterNumber}.` : "It goes at the end of the section."}>
        <SelectField label="What is needed" id="need" required defaultValue="" error={fieldErrors.need ?? null}>
          <option value="" disabled>Choose one</option>
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {needs.filter((n) => n.group === g).map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
            </optgroup>
          ))}
        </SelectField>
      </NeedDialog>
    </div>
  );
}

function NeedDialog({ dialogRef, busy, error, questionError, where, onSubmit, children }: {
  dialogRef: RefObject<HTMLDialogElement | null>; busy: boolean; error: string | null; questionError: string | null; where: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>; children: ReactNode;
}) {
  const titleId = useId();
  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className={dialogClass}>
      <form onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-3">
        <h2 id={titleId} className="section-title">Ask for missing information</h2>
        <p className="text-sm">{where} It reads &ldquo;{GAP_LEAD}&rdquo; and your question, shows highlighted, and opens a request for the customer.</p>
        {children}
        <TextAreaField label="Question for the customer" id="question" required maxLength={QUESTION_MAX} error={questionError}
          hint="Plain words the customer can answer. No ID or card numbers." />
        <FormError id="need-error" message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialogRef.current?.close()}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Adding…" : "Add the request"}</Button>
        </div>
      </form>
    </dialog>
  );
}

// History's "Restore this version": a revert version, checked against the current research (restoreVersion). It waits while the editor
// has unsaved changes, which the restored text would replace (fix round 1, M8).
export function RestoreButton({ clientId, versionId, versionNo }: { clientId: number; versionId: number; versionNo: number }) {
  const { busy, error, submit } = useSubmit();
  const { dirty } = useContext(Unsaved);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy || dirty} aria-label={`Restore version ${versionNo}`}
        aria-describedby={dirty ? `restore-${versionId}-hint` : undefined} className="data-disabled:cursor-not-allowed data-disabled:opacity-50"
        onClick={() => void submit(() => restoreVersion(clientId, versionId))}>
        {busy ? "Restoring…" : "Restore this version"}
      </Button>
      {dirty && <p id={`restore-${versionId}-hint`} className="meta">Save your changes first.</p>}
      <FormError id={`restore-${versionId}-error`} message={error} />
    </div>
  );
}

// Ruling T10-c: AI-drafted text the funder's rule no longer allows is started over by hand: an empty, hand-written version. `kept`:
// "for this funder", or "until the funder's AI rule is recorded" (aiTextKept, fix round 1, M9).
export function StartOver({ clientId, sectionId, kept }: Ids & { kept: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  async function confirm() {
    if (await submit(() => saveSection(clientId, sectionId, { paragraphs: [] }, null))) dialog.current?.close();
  }
  return (
    <div>
      <Button type="button" variant="outline" onClick={() => dialog.current?.showModal()}>Start this section over by hand</Button>
      <ConfirmDialog dialogRef={dialog} title="Start this section over by hand?" confirmLabel="Yes, start over" busy={busy} error={error} onConfirm={() => void confirm()}>
        <p className="text-sm">
          AI-drafted text cannot be kept {kept}. The section starts empty, and you write it by hand. Every earlier version stays in the history.
        </p>
      </ConfirmDialog>
    </div>
  );
}

// Ruling T12-d: the research changed, so the section is moved onto the new research before anything else is done. Delta review M4: research
// Phase 3 holds back comes with its step, whose label and link show under the refusal (blockedWay).
export function TakeResearch({ clientId, applicationId }: { clientId: number; applicationId: number }) {
  const { busy, error, submit } = useSubmit();
  const [said, setSaid] = useState("");
  const [way, setWay] = useState<{ label: string; href: string } | null>(null);
  async function take() {
    setWay(null);
    const done = await submit(async () => {
      const result = await takeNewResearch(clientId, applicationId);
      if (!result.ok && "step" in result && result.step) setWay(blockedWay(result.step.action, `/clients/${clientId}/grants/applications/${applicationId}`));
      return result;
    });
    if (done) setSaid(done.refused.length === 0 ? "Taken." : `Taken. ${plural(done.refused.length, "section")} kept text on the earlier research; open each to start it over by hand.`);
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" focusableWhenDisabled disabled={busy} onClick={() => void take()}>{busy ? "Taking…" : "Take the new research"}</Button>
      <FormError id="take-research-error" message={error} />
      {error && way && <AppLink href={way.href} className="text-sm">{way.label}</AppLink>}
      <p role="status" className="text-sm empty:sr-only">{said}</p>
    </div>
  );
}
