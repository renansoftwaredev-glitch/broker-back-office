"use client";

import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, Clock, Hourglass, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { approveFirstEmails } from "@/lib/actions/prospecting";
import { addLeadFact, checkDraft, checkLinkedInNote, saveDraft, saveLinkedInNote } from "@/lib/actions/review";
import { PENDING_WORDS, reasonLines } from "@/lib/outreach/review-rules";
import { addRow, type FactRow, moveRow, type PhraseRow, removeRow, type Row, setSubject, setText, type Structure, swapPhrase, toggleFact } from "./ops";

// The structured editor (Task R6b-4; lead engine spec rev 8 "The structured editor"; the mock to-review.html): each sentence is a row. A
// phrase row takes another phrase of its kind (its slots hold this lead's one value each); a fact row's words are edited inline and its bound
// facts stay beside it; "Add a fact" records what a person saw, which can then be bound; rows are added, removed and moved. There is no
// free-text box: the subject too is a library line or one line tied to facts. Every change runs the Rules check again (debounced, nothing
// saved); Save writes the next revision and runs the Fact check (C215: "Check again" saves the same words when it could not run). Approve
// exists here only once both checks passed and nothing is unsaved: the email is open on the page (Screen decision 4). A LinkedIn note
// (mode "note") is built the same way, with no subject and at most 300 characters.
export type EditorFact = { id: string; n: number; text: string; date: string; source: string };
export type Choice = { id: string; text: string; slots: { name: string; value: string }[] };
export type Problem = { code: string; at: number | "subject" | "footer" | "draft"; message: string };

const KINDS: Record<string, string> = {
  greet_team: "Greeting", greet_name: "Greeting", intro: "Introduction", intro_local: "Introduction", ask_send: "Question", close_reply: "Close",
  followup: "Follow-up", followup_colleague: "Follow-up", offer_answering: "Offer", offer_booking: "Offer", offer_messages: "Offer", offer_reviews: "Offer",
};
const kindOf = (id: string) => KINDS[id] ?? "Phrase";
const filled = (c: { text: string; slots: { name: string; value: string }[] }) => c.text.replace(/\{(\w+)\}/g, (all, k: string) => c.slots.find((s) => s.name === k)?.value ?? all);
const isFact = (row: Row | undefined): row is FactRow => row !== undefined && "text" in row;
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const CHECK_DELAY_MS = 400; // C215: the Rules check waits for a pause in typing

type Common = {
  clientId: number; leadId: number; structure: Structure; facts: EditorFact[]; phrases: Choice[]; subjects: Choice[]; problems: Problem[];
  fact: string | null; factReasons: string[]; passed: boolean;
};
type Props = Common & (
  | { mode: "draft"; checkId: number; footer: string | null; baseHref: string }
  | { mode: "note"; profileUrl: string; noteMax: number; sent: boolean }
);

export function StructuredEditor(props: Props) {
  const router = useRouter();
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(props.structure));
  const [s, setS] = useState<Structure>(props.structure);
  const [facts, setFacts] = useState(props.facts);
  const [problems, setProblems] = useState<Problem[]>(props.problems);
  const [footer, setFooter] = useState(props.mode === "draft" ? props.footer : null);
  const [length, setLength] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [profileUrl, setProfileUrl] = useState(props.mode === "note" ? props.profileUrl : "");
  const [adding, setAdding] = useState(false);
  const asked = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = JSON.stringify(s) !== savedJson;
  const locked = props.mode === "note" && props.sent;

  // a fact row with no words is the person's to finish: said here, never sent to the check
  const blank = s.sentences.flatMap((row, i): Problem[] => (isFact(row) && !row.text.trim() ? [{ code: "BLANK", at: i, message: "Write this sentence's words, or remove it." }] : []));
  const subjectBlank = isFact(s.subject) && !s.subject.text.trim() ? [{ code: "BLANK", at: "subject" as const, message: "Write the subject line." }] : [];
  const shown = [...blank, ...subjectBlank, ...(blank.length || subjectBlank.length ? [] : problems)];

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // Every change: the new structure now, and its Rules check once typing pauses (C215); an answer to an older change is dropped
  function change(next: Structure) {
    setS(next);
    if (timer.current) clearTimeout(timer.current);
    const ask = ++asked.current;
    if (next.sentences.some((row) => isFact(row) && !row.text.trim()) || (isFact(next.subject) && !next.subject.text.trim())) return setChecking(false);
    setChecking(true);
    timer.current = setTimeout(async () => {
      try {
        const result = props.mode === "draft"
          ? await checkDraft({ clientId: props.clientId, checkId: props.checkId, structure: next })
          : await checkLinkedInNote({ clientId: props.clientId, leadId: props.leadId, sentences: next.sentences as never });
        if (ask !== asked.current) return;
        if (!result.ok) setError(result.error);
        else {
          setError(null);
          setProblems(result.data.problems as Problem[]);
          if ("footer" in result.data) setFooter(result.data.footer);
          if ("length" in result.data) setLength(result.data.length);
        }
      } catch {
        if (ask === asked.current) setError(OFFLINE);
      }
      if (ask === asked.current) setChecking(false);
    }, CHECK_DELAY_MS);
  }

  const rulesOk = shown.length === 0 && !checking;
  const reasons = useMemo(() => reasonLines(dirty ? [] : props.factReasons), [dirty, props.factReasons]);
  const pending = !dirty && rulesOk && props.fact !== "supported" && props.fact !== "unsupported";
  const canApprove = props.mode === "draft" && !dirty && props.passed && rulesOk;
  const at = (i: number | "subject") => shown.filter((p) => p.at === i);
  const other = shown.filter((p) => p.at === "draft" || p.at === "footer");

  async function save(again = false) {
    setBusy(true);
    setError(null);
    setStatus(again ? "Checking again…" : "Saving…");
    try {
      if (props.mode === "draft") {
        const result = await saveDraft({ clientId: props.clientId, checkId: props.checkId, structure: s });
        if (!result.ok) {
          setError(result.error);
          setStatus("");
        } else {
          setSavedJson(JSON.stringify(s));
          router.replace(`${props.baseHref}/${result.data.checkId}?saved=1`);
          return;
        }
      } else {
        const result = await saveLinkedInNote({ clientId: props.clientId, leadId: props.leadId, profileUrl, sentences: s.sentences as never });
        if (!result.ok) {
          setError(result.error);
          setStatus("");
        } else {
          setProblems(result.data.problems as Problem[]);
          if (result.data.noteId === null) setStatus("Not saved: fix the problems marked above.");
          else {
            setSavedJson(JSON.stringify(s));
            setStatus("Note saved.");
          }
        }
      }
    } catch {
      setError(OFFLINE);
      setStatus("");
    }
    setBusy(false);
  }

  async function approve() {
    if (props.mode !== "draft") return;
    setBusy(true);
    setError(null);
    try {
      const result = await approveFirstEmails({ clientId: props.clientId, checkIds: [props.checkId] });
      if (!result.ok) setError(result.error);
      else if (result.data.refused.length) setError(result.data.refused.map((r) => r.error).join(" "));
      else {
        setStatus("Approved.");
        router.refresh();
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  const factWords = (id: string) => facts.find((f) => f.id === id);
  const bound = (row: FactRow, where: string, i: number) => (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <ul aria-label={`Facts bound to ${where}`} className="flex flex-wrap gap-1.5">
        {row.facts.map((id) => {
          const f = factWords(id);
          return (
            <li key={id} className="inline-flex max-w-full items-center gap-1 rounded-md border bg-secondary px-2 py-0.5 text-xs">
              <span className="min-w-0 [overflow-wrap:anywhere]">{f ? `Fact ${f.n}: ${f.text} (${f.date})` : `A fact no longer on this lead's sheet`}</span>
              {!locked && (
                <button type="button" aria-label={`Unbind fact ${f?.n ?? id} from ${where}`} onClick={() => change(toggleFact(s, i, id))}
                  className="rounded-sm p-0.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!locked && facts.some((f) => !row.facts.includes(f.id)) && (
        <select aria-label={`Bind another fact to ${where}`} value="" onChange={(e) => e.target.value && change(toggleFact(s, i, e.target.value))} className={`h-8 max-w-full text-xs ${control}`}>
          <option value="">Bind another fact…</option>
          {facts.filter((f) => !row.facts.includes(f.id)).map((f) => <option key={f.id} value={f.id}>{`Fact ${f.n}: ${f.text}`.slice(0, 90)}</option>)}
        </select>
      )}
    </div>
  );
  const rowProblems = (list: Problem[], factLines: string[]) =>
    (list.length > 0 || factLines.length > 0) && (
      <div role="alert" className="mt-2">
        <ul className="flex flex-col gap-1 text-sm text-destructive">
          {list.map((p) => <li key={`${p.code}${p.message}`} className="flex items-start gap-1.5"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Rules check: {p.message}</li>)}
          {factLines.map((r) => <li key={r} className="flex items-start gap-1.5"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Fact check: {r}</li>)}
        </ul>
      </div>
    );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
        {checking ? <Chip tone="neutral"><Clock aria-hidden="true" />Rules check: running</Chip>
          : shown.length ? <Chip tone="danger"><CircleAlert aria-hidden="true" />Rules check: {shown.length === 1 ? "1 problem" : `${shown.length} problems`}</Chip>
            : <Chip tone="success"><CircleCheck aria-hidden="true" />Rules check: passed</Chip>}
        {dirty ? <Chip tone="neutral"><Hourglass aria-hidden="true" />Fact check: runs on Save</Chip>
          : props.fact === "supported" ? <Chip tone="success"><CircleCheck aria-hidden="true" />Fact check: passed</Chip>
            : props.fact === "unsupported" ? <Chip tone="danger"><CircleAlert aria-hidden="true" />Fact check: not supported</Chip>
              : !rulesOk ? <Chip tone="neutral"><Hourglass aria-hidden="true" />Fact check: waits for the Rules check</Chip>
                : <Chip tone="warning"><Hourglass aria-hidden="true" />Fact check: pending</Chip>}
        <span className="meta">Rules run on every change. The Fact check runs on Save.</span>
      </div>

      {props.mode === "draft" && s.subject && (
        <section aria-labelledby="subject-title" className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="subject-title" className="text-sm font-semibold">Subject</h3>
            <fieldset className="flex flex-wrap gap-3 text-sm">
              <legend className="sr-only">How to write the subject</legend>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="subject-kind" checked={!isFact(s.subject)} disabled={props.subjects.length === 0}
                  onChange={() => props.subjects[0] && change(setSubject(s, { phrase: props.subjects[0].id, slots: props.subjects[0].slots }))} />
                A library line
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="subject-kind" checked={isFact(s.subject)} onChange={() => change(setSubject(s, { text: "", facts: [] }))} />
                One line tied to a fact
              </label>
            </fieldset>
          </div>
          {isFact(s.subject) ? (
            <>
              <label htmlFor="subject-line" className="sr-only">Subject line</label>
              <input id="subject-line" value={s.subject.text} maxLength={60} onChange={(e) => change(setText(s, -1, e.target.value))} className={`h-9 ${control}`} aria-describedby="subject-count" />
              <span id="subject-count" className="meta">{s.subject.text.length} of 60 characters. &quot;Re:&quot; and &quot;Fwd:&quot; are never allowed on a first email.</span>
              {bound(s.subject, "the subject", -1)}
            </>
          ) : (
            <select aria-label="Subject line" value={(s.subject as PhraseRow).phrase} className={`h-9 ${control}`}
              onChange={(e) => { const c = props.subjects.find((x) => x.id === e.target.value); if (c) change(setSubject(s, { phrase: c.id, slots: c.slots })); }}>
              {props.subjects.map((c) => <option key={c.id} value={c.id}>{filled(c)}</option>)}
            </select>
          )}
          {rowProblems(at("subject"), reasons.subject)}
        </section>
      )}

      <ol aria-label={props.mode === "draft" ? "Sentences of the email" : "Sentences of the note"} className="flex flex-col gap-2">
        {s.sentences.map((row, i) => {
          const where = `sentence ${i + 1}`;
          const choice = !isFact(row) ? props.phrases.find((c) => c.id === row.phrase) : undefined;
          const others = !isFact(row) ? props.phrases.filter((c) => c.id !== row.phrase && kindOf(c.id) === kindOf(row.phrase)) : [];
          return (
            <li key={i} aria-label={`Sentence ${i + 1}: ${isFact(row) ? "fact sentence" : kindOf(row.phrase)}`}
              className={`grid gap-2 rounded-lg border p-3 sm:grid-cols-[8rem_minmax(0,1fr)_auto] ${at(i).length || reasons.sentences.get(i) ? "border-destructive" : ""}`}>
              <div className="flex flex-col">
                <span className="text-sm font-semibold">{isFact(row) ? "Fact sentence" : kindOf(row.phrase)}</span>
                <span className="meta">{isFact(row) ? "Your words" : "Phrase"}</span>
              </div>
              <div className="min-w-0">
                {isFact(row) ? (
                  <>
                    <label htmlFor={`words-${i}`} className="sr-only">Words of {where}</label>
                    <textarea id={`words-${i}`} value={row.text} rows={2} maxLength={600} disabled={locked} onChange={(e) => change(setText(s, i, e.target.value))}
                      className={`min-h-16 w-full py-2 ${control}`} />
                    {bound(row, where, i)}
                  </>
                ) : (
                  <>
                    <p className="text-sm leading-6 [overflow-wrap:anywhere]">{choice ? filled(choice) : filled({ text: row.phrase, slots: row.slots })}</p>
                    {!choice && <p className="meta">This phrase is not offered for this lead any more. Choose another or remove it.</p>}
                    {others.length > 0 && !locked && (
                      <select aria-label={`Choose another ${kindOf(row.phrase).toLowerCase()} for ${where}`} value="" className={`mt-2 h-8 max-w-full text-xs ${control}`}
                        onChange={(e) => { const c = props.phrases.find((x) => x.id === e.target.value); if (c) change(swapPhrase(s, i, { phrase: c.id, slots: c.slots })); }}>
                        <option value="">Other {kindOf(row.phrase).toLowerCase()} phrases…</option>
                        {others.map((c) => <option key={c.id} value={c.id}>{filled(c)}</option>)}
                      </select>
                    )}
                  </>
                )}
                {rowProblems(at(i), reasons.sentences.get(i) ?? [])}
              </div>
              {!locked && (
                <div className="flex items-start gap-1">
                  <Button type="button" variant="ghost" size="icon" aria-label={`Move ${where} up`} disabled={i === 0} onClick={() => change(moveRow(s, i, -1))}><ArrowUp aria-hidden="true" /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Move ${where} down`} disabled={i === s.sentences.length - 1} onClick={() => change(moveRow(s, i, 1))}><ArrowDown aria-hidden="true" /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${where}`} onClick={() => change(removeRow(s, i))}><X aria-hidden="true" /></Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {!locked && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Add a phrase" value="" className={`h-9 max-w-full ${control}`}
            onChange={(e) => { const c = props.phrases.find((x) => x.id === e.target.value); if (c) change(addRow(s, { phrase: c.id, slots: c.slots })); }}>
            <option value="">Add a phrase…</option>
            {props.phrases.map((c) => <option key={c.id} value={c.id}>{`${kindOf(c.id)}: ${filled(c)}`}</option>)}
          </select>
          <Button type="button" variant="outline" size="sm" onClick={() => change(addRow(s, { text: "", facts: [] }))}><Plus aria-hidden="true" />Add a fact sentence</Button>
          <Button type="button" variant="outline" size="sm" aria-expanded={adding} aria-controls="add-fact" onClick={() => setAdding((a) => !a)}>Add a fact</Button>
        </div>
      )}
      {adding && <AddFact clientId={props.clientId} leadId={props.leadId} onAdded={(f) => { setFacts((list) => [...list, { ...f, n: list.length + 1 }]); setAdding(false); setStatus(`Fact ${facts.length + 1} added. Bind it to a sentence.`); }} />}

      {rowProblems(other, reasons.email)}
      {props.mode === "note" && length !== null && <p className="meta">{length} of {props.noteMax} characters.</p>}
      {props.mode === "draft" && (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm [overflow-wrap:anywhere]">
          <b>Footer, added when it sends (not editable):</b> {footer ?? "It cannot be built yet: the sender, the postal address or the day we read the site is missing."}
        </p>
      )}
      {props.mode === "note" && (
        <div className="flex max-w-xl flex-col gap-1.5">
          <label htmlFor="profile-url" className="text-sm font-medium">Their LinkedIn profile link</label>
          <input id="profile-url" value={profileUrl} disabled={locked} onChange={(e) => setProfileUrl(e.target.value)} placeholder="https://www.linkedin.com/in/their-name"
            className={`h-9 ${control}`} aria-describedby="profile-hint" />
          <p id="profile-hint" className="meta">Typed by a person: we never look people up on LinkedIn.</p>
        </div>
      )}

      {pending && (
        <div className="flex flex-wrap items-start gap-3 rounded-lg border border-warning bg-warning-soft p-3 text-sm">
          <Hourglass aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="min-w-0 flex-1"><b>{PENDING_WORDS}</b> The Fact check did not answer, so {props.mode === "draft" ? "Approve" : "Mark sent"} stays off until it passes. Nothing is sent meanwhile.</p>
          {!locked && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => save(true)}>Check again</Button>}
        </div>
      )}

      <p role="status" className="text-sm font-medium">{status}</p>
      <FormError id="editor-error" message={error} />
      {!locked && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {props.mode === "draft" && !canApprove && <span id="approve-why" className="meta">{dirty ? "Save first: Approve comes once both checks pass." : "Approve comes once both checks pass."}</span>}
          <Button type="button" variant="outline" disabled={busy || (!dirty && props.mode === "draft") || blank.length > 0 || subjectBlank.length > 0} onClick={() => save()}>
            {props.mode === "draft" ? "Save" : "Save note"}
          </Button>
          {canApprove && <Button type="button" disabled={busy} onClick={approve}>Approve</Button>}
        </div>
      )}
    </div>
  );
}

function AddFact({ clientId, leadId, onAdded }: { clientId: number; leadId: number; onAdded: (fact: Omit<EditorFact, "n">) => void }) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const [text, setTextValue] = useState("");
  const [seenOn, setSeenOn] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await addLeadFact({ clientId, leadId, text, seenOn, note: note || undefined });
      if (!result.ok) setError(result.error);
      else onAdded(result.data);
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }
  return (
    <form id="add-fact" onSubmit={add} aria-labelledby="add-fact-title" className="flex max-w-2xl flex-col gap-3 rounded-lg border p-4">
      <div>
        <h3 id="add-fact-title" className="text-sm font-semibold">Add a fact</h3>
        <p className="meta">A fact you saw yourself. It shows as from your team, with its day, and can then be bound to a sentence.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="fact-text" className="text-sm font-medium">What you saw</label>
        <input id="fact-text" value={text} maxLength={300} onChange={(e) => setTextValue(e.target.value)} className={`h-9 ${control}`} aria-describedby="fact-text-hint" />
        <p id="fact-text-hint" className="meta">One fact, said plainly. Numbers and times written here may then be used in a sentence.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="fact-day" className="text-sm font-medium">Day you saw it</label>
        <input id="fact-day" type="date" value={seenOn} max={today} onChange={(e) => setSeenOn(e.target.value)} className={`h-9 w-fit ${control}`} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="fact-note" className="text-sm font-medium">How you know</label>
        <textarea id="fact-note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className={`min-h-16 py-2 ${control}`} />
      </div>
      <FormError id="fact-error" message={error} />
      <div><Button type="submit" disabled={busy}>Add fact</Button></div>
    </form>
  );
}
