"use client";

import { CircleHelp, Globe, MessageSquare, MessageSquareText, MessagesSquare, Phone, Plus, StickyNote } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { ConfirmDelete, Modal, openModal } from "@/components/calendars/shared";
import { EmptyState } from "@/components/empty-state";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { RowMenu, type RowMenuItem } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import {
  addKnowledgePage,
  answerKnowledgeGap,
  dismissKnowledgeGap,
  readKnowledgePageAgain,
  removeKnowledgeEntry,
  saveKnowledgeEntry,
  setKnowledgeEntry,
} from "@/lib/actions/receptionist-knowledge";
import { type HoursRange, weekWords } from "@/lib/conversations/hours";
import {
  ANSWER_MAX,
  GAP_SOURCE_WORDS,
  dismissWords,
  type GapSource,
  GAPS_SHOWN,
  KNOWLEDGE_BUDGET,
  type KnowledgeStatus,
  lengthWords,
  NOTE_MAX,
  PAGES_MAX,
  QUESTION_MAX,
  readFailureWords,
  REFRESH_CHOICES,
  type Refresh,
  REMOVE_WORDS,
  STATUS_WORDS,
  TITLE_MAX,
  visitWords,
} from "@/lib/receptionist/knowledge-words";

// Settings → Receptionist → Knowledge (Task RXc-1; spec rx-receptionist-spec.md §8.6, §17): what the receptionist answers callers from. The
// room used (60,000 characters [A]), the business details it reads live (hours, services and their length, the ways to book; never a
// price), then questions and answers, notes and pages of the client's own website, each on, off or not readable (words and a dot, never
// colour alone), with Edit, Read now, how often a page is read again, Turn on or off and Remove (in ⋮). Owners and admins only (the page).
// Task RXc-2 (spec §8.6, §17): first, the questions it could not answer (knowledge gaps), most asked first, each with how often and where it
// was last asked (words and a shape), "Add this answer" (the question dialog, filled with the gap's words; saved through the knowledge
// save's checks, then the gap is answered) and Dismiss (asks first). After either, focus moves to the list's heading.

export type KnowledgeRow = {
  id: number;
  kind: "page" | "faq" | "note";
  title: string | null;
  question: string | null;
  body: string;
  source_url: string | null;
  refresh: Refresh | null;
  status: KnowledgeStatus;
  fetched_at: string | null;
  failure: string | null;
  chars: number;
};
export type GapRow = { id: number; question: string; source: GapSource; times_asked: number; last_at: string };
type Facts = { hours: HoursRange[]; services: { name: string; duration_min: number }[]; calendars: { name: string; location_kind: string }[] };
type Editing = { kind: "faq" | "note"; entry: KnowledgeRow | null; gap?: GapRow; n: number };

const TONE: Record<KnowledgeStatus, ChipTone> = { active: "success", off: "neutral", failed: "danger" };
const count = (n: number) => n.toLocaleString("en-US");
const CHECKS = "No prices, discounts, offers, links, phone numbers or promises: anything like that is refused."; // Ruling EN584 (C1)
const SOURCE_ICON = { voice: Phone, autopilot: MessageSquare, chat: MessagesSquare } as const;

export function KnowledgeSettings({ clientId, timeZone, unavailable, entries, gaps, moreGaps, facts }: {
  clientId: number;
  timeZone: string;
  unavailable: string | null;
  entries: KnowledgeRow[];
  gaps: GapRow[];
  moreGaps: boolean;
  facts: Facts;
}) {
  const [said, setSaid] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<KnowledgeRow | null>(null);
  const [dismissing, setDismissing] = useState<GapRow | null>(null);
  const { busy, error, submit } = useSubmit();
  // the gap last opened to answer or dismiss (set as its dialog opens; a dialog cancelled leaves the gap listed): once its row has left the
  // list and no dialog is open, focus goes to the list's heading, as its buttons are gone. Checked when the list is read again and when the
  // dialog closes, whichever comes last.
  const closed = useRef<number | null>(null);
  const settle = () => {
    const heading = document.getElementById("knowledge-gaps");
    if (closed.current === null || !heading || document.querySelector(`[data-gap="${closed.current}"]`) || document.querySelector("dialog[open]")) return;
    closed.current = null;
    heading.focus();
  };
  useEffect(settle, [gaps]);
  const used = entries.reduce((sum, e) => sum + e.chars, 0);
  const edit = (kind: Editing["kind"], entry: KnowledgeRow | null, gap?: GapRow) => {
    setSaid("");
    setEditing({ kind, entry, ...(gap ? { gap } : {}), n: (editing?.n ?? 0) + 1 });
  };
  const act = async (run: Parameters<typeof submit>[0], words: string) => {
    setSaid("");
    if ((await submit(run)) !== null) setSaid(words);
  };
  // ⋮ for an entry: turn it on or off, a page's reading schedule, then Remove
  const menu = (e: KnowledgeRow, name: string): RowMenuItem[] => [
    e.status === "off"
      ? { label: "Turn on", run: () => void act(() => setKnowledgeEntry({ clientId, id: e.id, on: true }), `${name} is on.`) }
      : { label: "Turn off", run: () => void act(() => setKnowledgeEntry({ clientId, id: e.id, on: false }), `${name} is off.`) },
    ...(e.kind === "page"
      ? REFRESH_CHOICES.filter((c) => c.key !== e.refresh).map((c) => ({
          label: c.key === "never" ? "Never read it again" : `Read it again ${c.label.toLowerCase()}`,
          run: () => void act(() => setKnowledgeEntry({ clientId, id: e.id, refresh: c.key }), `${name}: read again ${c.label.toLowerCase()}.`),
        }))
      : []),
    { label: "Remove", destructive: true, opens: true, run: () => setRemoving(e) },
  ];

  if (unavailable) {
    return (
      <section aria-labelledby="knowledge-title" className="flex min-w-0 flex-col gap-2">
        <h2 id="knowledge-title" className="section-title">Knowledge</h2>
        <p className="meta max-w-prose">{unavailable}</p>
      </section>
    );
  }

  const faqs = entries.filter((e) => e.kind === "faq");
  const notes = entries.filter((e) => e.kind === "note");
  const pages = entries.filter((e) => e.kind === "page");
  const state = (e: KnowledgeRow) => (
    <Chip tone={TONE[e.status]} dot>
      {STATUS_WORDS[e.status]}
    </Chip>
  );
  const actions = (e: KnowledgeRow, name: string, first: ReactNode) => (
    <div className="relative z-10 flex items-center justify-end gap-0.5 max-md:justify-start">
      {first}
      <RowMenu id={`knowledge-${e.id}-more`} label={`More for ${name}`} items={menu(e, name)} disabled={busy} />
    </div>
  );
  const editButton = (e: KnowledgeRow, name: string) => (
    <Button variant="outline" size="sm" className="mr-1" aria-label={`Edit ${name}`} disabled={busy} onClick={() => edit(e.kind as Editing["kind"], e)}>
      Edit
    </Button>
  );
  const clamp = (text: string) => <span className="line-clamp-2 text-muted-foreground [overflow-wrap:anywhere]">{text}</span>;
  const noteName = (e: KnowledgeRow) => e.title ?? (e.body.length > 60 ? `${e.body.slice(0, 60).trimEnd()}…` : e.body);
  const day = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(new Date(iso));

  const gapColumns: DataColumn<GapRow>[] = [
    { header: "Question", phone: "title", cell: (g) => <span className="font-medium [overflow-wrap:anywhere]">{g.question}</span> },
    {
      header: "Asked",
      phone: "below",
      cell: (g) => {
        const Icon = SOURCE_ICON[g.source];
        return (
          <span className="flex flex-col">
            <span>{g.times_asked === 1 ? "Asked once" : `Asked ${count(g.times_asked)} times`}</span>
            <span className="meta inline-flex items-center gap-1">
              <Icon aria-hidden="true" className="size-3.5 shrink-0" />
              {`Last ${GAP_SOURCE_WORDS[g.source]}, ${day(g.last_at)}`}
            </span>
          </span>
        );
      },
    },
    {
      header: <span className="sr-only">Actions</span>,
      phone: "below",
      cell: (g) => (
        <div className="relative z-10 flex flex-wrap items-center justify-end gap-1 max-md:justify-start">
          <Button variant="outline" size="sm" aria-label={`Add this answer: ${g.question}`} data-gap={g.id} disabled={busy}
            onClick={() => {
              closed.current = g.id;
              edit("faq", null, g);
            }}>
            Add this answer
          </Button>
          <Button variant="ghost" size="sm" aria-label={`Dismiss: ${g.question}`} disabled={busy}
            onClick={() => {
              closed.current = g.id;
              setSaid("");
              setDismissing(g);
            }}>
            Dismiss
          </Button>
        </div>
      ),
    },
  ];
  const pageName = (e: KnowledgeRow) => e.title ?? e.source_url ?? "Page";

  const faqColumns: DataColumn<KnowledgeRow>[] = [
    { header: "Question", phone: "title", cell: (e) => <span className="font-medium [overflow-wrap:anywhere]">{e.question}</span> },
    { header: "Answer", phone: "below", cell: (e) => clamp(e.body) },
    { header: "State", phone: "aside", cell: state },
    { header: <span className="sr-only">Actions</span>, phone: "below", cell: (e) => actions(e, e.question ?? "the question", editButton(e, e.question ?? "the question")) },
  ];
  const noteColumns: DataColumn<KnowledgeRow>[] = [
    { header: "Note", phone: "title", cell: (e) => <span className="font-medium [overflow-wrap:anywhere]">{noteName(e)}</span> },
    { header: "Text", phone: "below", cell: (e) => clamp(e.body) },
    { header: "State", phone: "aside", cell: state },
    { header: <span className="sr-only">Actions</span>, phone: "below", cell: (e) => actions(e, noteName(e), editButton(e, noteName(e))) },
  ];
  const pageColumns: DataColumn<KnowledgeRow>[] = [
    {
      header: "Page",
      phone: "title",
      cell: (e) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium [overflow-wrap:anywhere]">{pageName(e)}</span>
          {e.title && <span className="meta [overflow-wrap:anywhere]">{e.source_url}</span>}
        </span>
      ),
    },
    {
      header: "Last read",
      phone: "below",
      cell: (e) => (
        <span className="flex flex-col">
          <span>
            <span className="md:hidden">Last read </span>
            {e.fetched_at ? new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" }).format(new Date(e.fetched_at)) : "Not yet"}
          </span>
          {e.failure && (
            <span className="meta text-warning">
              {`Last try: ${readFailureWords(e.failure)} ${e.status === "failed" ? "It is left out until it can be read again." : "The last good copy is kept."}`}
            </span>
          )}
        </span>
      ),
    },
    {
      header: "Read again",
      phone: "meta",
      cell: (e) => (
        <>
          <span className="md:hidden">Read again: </span>
          {REFRESH_CHOICES.find((c) => c.key === e.refresh)?.label}
        </>
      ),
    },
    { header: "State", phone: "aside", cell: state },
    {
      header: <span className="sr-only">Actions</span>,
      phone: "below",
      cell: (e) =>
        actions(
          e,
          pageName(e),
          <Button variant="outline" size="sm" className="mr-1" aria-label={`Read now: ${pageName(e)}`} disabled={busy}
            onClick={() => void act(() => readKnowledgePageAgain({ clientId, id: e.id }), `Read ${pageName(e)} again.`)}>
            Read now
          </Button>,
        ),
    },
  ];

  return (
    <section aria-labelledby="knowledge-title" className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 id="knowledge-title" className="section-title">Knowledge</h2>
        <p className="meta max-w-prose">
          The receptionist (on calls) and Auto-pilot (in texts) answer only from what is here, your business details and the conversation itself.
          When they can&apos;t answer, they pass the question to your team. They never say a price, a discount or an offer.
        </p>
        <Room used={used} />
      </div>

      <Part id="gaps" title="Questions it couldn't answer" focusable
        note="Asked on calls and by text, with no answer here yet. Add an answer and it is used from the next call or text.">
        {gaps.length === 0 ? (
          <EmptyState icon={CircleHelp} title="No questions waiting">When the receptionist or Auto-pilot can&apos;t answer a question, it shows here.</EmptyState>
        ) : (
          <>
            <DataList caption="Questions it couldn't answer" rows={gaps} rowKey={(g) => g.id} columns={gapColumns} />
            {moreGaps && <p className="meta">{`The ${GAPS_SHOWN} asked most are shown. Answer or dismiss some to see the rest.`}</p>}
          </>
        )}
      </Part>

      <FactsCard clientId={clientId} facts={facts} />

      <Part id="faqs" title="Questions and answers" note="What callers ask most, answered the way you want it said." add="Add a question" onAdd={() => edit("faq", null)} busy={busy}>
        {faqs.length === 0 ? (
          <EmptyState icon={MessageSquareText} title="No questions yet">Add the questions callers ask most, such as the areas you serve.</EmptyState>
        ) : (
          <DataList caption="Questions and answers" rows={faqs} rowKey={(e) => e.id} columns={faqColumns} />
        )}
      </Part>

      <Part id="notes" title="Notes" note="Anything else it should know: parking, what to bring, how visits work." add="Add a note" onAdd={() => edit("note", null)} busy={busy}>
        {notes.length === 0 ? (
          <EmptyState icon={StickyNote} title="No notes yet">Add what a new team member would tell a caller.</EmptyState>
        ) : (
          <DataList caption="Notes" rows={notes} rowKey={(e) => e.id} columns={noteColumns} />
        )}
      </Part>

      <Part id="pages" title="Pages of your website" note={`Up to ${PAGES_MAX} pages of your own website. Menus, prices, links and phone numbers are left out.`}>
        <AddPage clientId={clientId} full={pages.length >= PAGES_MAX} onAdded={setSaid} />
        {pages.length === 0 ? (
          <EmptyState icon={Globe} title="No pages yet">Add your services, service area or FAQ page.</EmptyState>
        ) : (
          <DataList caption="Pages of your website" rows={pages} rowKey={(e) => e.id} columns={pageColumns} />
        )}
      </Part>

      <p role="status" className="meta min-h-5">{said}</p>
      <FormError id="knowledge-error" message={error} />

      {editing && (
        <EntryDialog key={editing.n} clientId={clientId} editing={editing} onClose={() => setEditing(null)}
          onDone={(words) => {
            setSaid(words);
            settle();
          }} />
      )}
      {dismissing && (
        <ConfirmDelete
          title="Dismiss this question?"
          body={dismissWords(dismissing.question)}
          action="Dismiss"
          run={async () => {
            const result = await dismissKnowledgeGap({ clientId, id: dismissing.id });
            if (result.ok) setSaid("Dismissed.");
            return result;
          }}
          onClosed={() => setDismissing(null)}
          onDeleted={settle}
        />
      )}
      {removing && (
        <ConfirmDelete
          title={`Remove ${removing.kind === "faq" ? removing.question : removing.kind === "note" ? noteName(removing) : pageName(removing)}?`}
          body={REMOVE_WORDS}
          action="Remove"
          run={async () => {
            const result = await removeKnowledgeEntry({ clientId, id: removing.id });
            if (result.ok) setSaid("Removed.");
            return result;
          }}
          onClosed={() => setRemoving(null)}
          onDeleted={() => {}}
        />
      )}
    </section>
  );
}

// How much of the 60,000 characters [A] the entries use, as words and a bar.
function Room({ used }: { used: number }) {
  const share = Math.min(1, used / KNOWLEDGE_BUDGET);
  return (
    <div className="flex max-w-md flex-col gap-1.5">
      <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
        <div className={share >= 0.9 ? "h-full bg-warning" : "h-full bg-primary"} style={{ width: `${share * 100}%` }} />
      </div>
      <p className="text-sm">
        {`${count(used)} of ${count(KNOWLEDGE_BUDGET)} characters used.`}
        {share >= 0.9 && <span className="text-warning">{" Almost full: remove something before adding more."}</span>}
      </p>
    </div>
  );
}

// The business details the receptionist reads live, with where to change them.
function FactsCard({ clientId, facts }: { clientId: number; facts: Facts }) {
  const settings = `/clients/${clientId}/settings`;
  return (
    <section aria-labelledby="knowledge-facts" className="card flex flex-col gap-3 p-5 max-md:px-4">
      <div>
        <h3 id="knowledge-facts" className="font-heading text-lg font-semibold">Business details it reads</h3>
        <p className="meta">Read live, so a change shows on the next call.</p>
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="font-medium">Hours</dt>
        <dd className="[overflow-wrap:anywhere]">
          {facts.hours.length > 0 ? weekWords(facts.hours) : "None set."} <AppLink href={`${settings}/business-hours`}>Change hours</AppLink>
        </dd>
        <dt className="font-medium">Services</dt>
        <dd className="[overflow-wrap:anywhere]">
          {facts.services.length > 0 ? facts.services.map((s) => `${s.name} (${lengthWords(s.duration_min)})`).join(", ") : "None set."}{" "}
          <AppLink href={`${settings}/calendars?tab=services`}>Change services</AppLink>
        </dd>
        <dt className="font-medium">Ways to book</dt>
        <dd className="[overflow-wrap:anywhere]">
          {facts.calendars.length > 0 ? facts.calendars.map((c) => `${c.name} (${visitWords(c.location_kind)})`).join(", ") : "None set."}{" "}
          <AppLink href={`${settings}/calendars`}>Change calendars</AppLink>
        </dd>
      </dl>
    </section>
  );
}

// `focusable`: the heading takes focus when a row it lists leaves (the gaps)
function Part({ id, title, note, add, onAdd, busy, focusable, children }: {
  id: string; title: string; note: string; add?: string; onAdd?: () => void; busy?: boolean; focusable?: boolean; children: ReactNode;
}) {
  return (
    <section aria-labelledby={`knowledge-${id}`} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`knowledge-${id}`} tabIndex={focusable ? -1 : undefined} className="font-heading text-lg font-semibold">{title}</h3>
          <p className="meta max-w-prose">{note}</p>
        </div>
        {add && (
          <Button variant="outline" className="max-md:h-11 max-md:w-full" disabled={busy} onClick={onAdd}>
            <Plus aria-hidden="true" />
            {add}
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

// A page's address and how often it is read again; the read takes a few seconds, said in the status line.
function AddPage({ clientId, full, onAdded }: { clientId: number; full: boolean; onAdded: (words: string) => void }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const added = await submit(() => addKnowledgePage({ clientId, url: String(form.get("page-url") ?? ""), refresh: String(form.get("page-refresh") ?? "weekly") as Refresh }));
    if (!added) return;
    formRef.current?.reset();
    onAdded(`Added ${added.title ?? "the page"}: ${count(added.kept)} characters kept.`);
  }
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className="card flex flex-col gap-3 p-5 max-md:px-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem] sm:items-start">
        <TextField label="Page address" id="page-url" type="text" inputMode="url" autoComplete="url" placeholder="yourbusiness.com/services" maxLength={2048}
          disabled={full} error={fieldErrors.url ?? null} hint={full ? `You have ${PAGES_MAX} pages. Remove one to add another.` : undefined} />
        <SelectField label="Read it again" id="page-refresh" defaultValue="weekly" disabled={full}>
          {REFRESH_CHOICES.map((c) => (
            <option key={c.key} value={c.key}>{c.label}</option>
          ))}
        </SelectField>
      </div>
      <FormError id="page-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="max-md:h-11 max-md:w-full" disabled={busy || full}>
          <Plus aria-hidden="true" />
          Add page
        </Button>
        <p role="status" className="meta">{busy ? "Reading the page. This takes a few seconds." : ""}</p>
      </div>
    </form>
  );
}

function EntryDialog({ clientId, editing, onClose, onDone }: { clientId: number; editing: Editing; onClose: () => void; onDone: (words: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => openModal(dialog), []);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const { kind, entry, gap } = editing;
  const faq = kind === "faq";
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = String(form.get("entry-body") ?? "");
    const saved = await submit(() =>
      gap
        ? answerKnowledgeGap({ clientId, gapId: gap.id, question: String(form.get("entry-question") ?? ""), body })
        : saveKnowledgeEntry({
          clientId,
          id: entry?.id ?? null,
          kind,
          ...(faq ? { question: String(form.get("entry-question") ?? "") } : { title: String(form.get("entry-title") ?? "") }),
          body,
          on: form.get("entry-on") === "on",
        }),
    );
    if (!saved) return;
    dialog.current?.close();
    onDone(gap ? "Answer added. It is used from the next call or text." : entry ? "Saved." : faq ? "Question added." : "Note added."); // EN588 R4
  }
  const title = gap ? "Add this answer" : entry ? (faq ? "Edit the question" : "Edit the note") : faq ? "Add a question" : "Add a note";
  return (
    <Modal dialog={dialog} title={title} onClose={onClose} wide>
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
        {faq ? (
          <TextField label="Question" id="entry-question" autoComplete="off" maxLength={QUESTION_MAX} defaultValue={entry?.question ?? gap?.question ?? ""}
            error={fieldErrors.question ?? null}
            hint={gap ? "As it was last asked. Reword it as a caller would ask it; [number] marks a number that was hidden." : "As a caller would ask it, such as: Do you work in Brandon?"} />
        ) : (
          <TextField label="Title (optional)" id="entry-title" autoComplete="off" maxLength={TITLE_MAX} defaultValue={entry?.title ?? ""} error={fieldErrors.title ?? null} />
        )}
        <TextAreaField label={faq ? "Answer" : "Note"} id="entry-body" rows={faq ? 4 : 6} maxLength={faq ? ANSWER_MAX : NOTE_MAX} defaultValue={entry?.body ?? ""}
          error={fieldErrors.body ?? null} hint={`Up to ${count(faq ? ANSWER_MAX : NOTE_MAX)} characters. ${CHECKS}`} />
        {!gap && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="entry-on" defaultChecked={entry ? entry.status !== "off" : true} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>Used on calls and in automatic texts</span>
          </label>
        )}
        <FormError id="entry-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {gap ? "Save answer" : faq ? "Save question" : "Save note"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
