"use client";

import { CircleAlert, CircleCheck, Copy, ExternalLink, Hourglass, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { markLinkedInNote } from "@/lib/actions/review";

// LinkedIn note tasks (Task R6b-4; spec "Voice, LinkedIn"): "Send this note to {name} on LinkedIn yourself", the note built the structured
// way and checked, the profile link a person typed. Copy is allowed here only (never for prospecting email); Mark sent once both checks
// passed; Log reply once it was sent. Nothing here sends anything: a person sends the note on LinkedIn themselves.
export type NoteTask = {
  id: number; leadId: number; name: string; firstName: string | null; profileUrl: string; note: string; passed: boolean; fact: string | null; problems: string[];
  factReasons: string[]; sentAt: string | null; repliedAt: string | null; reply: string | null;
};
const OFFLINE = "Could not reach the server. Check your connection and try again.";

export function LinkedInTasks({ clientId, notes, editHref, title = true }: { clientId: number; notes: NoteTask[]; editHref: string; title?: boolean }) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [replying, setReplying] = useState<number | null>(null);
  const [reply, setReply] = useState("");

  async function mark(note: NoteTask, kind: "sent" | "reply") {
    setBusy(true);
    setError(null);
    try {
      const result = kind === "sent" ? await markLinkedInNote({ clientId, noteId: note.id, kind }) : await markLinkedInNote({ clientId, noteId: note.id, kind, reply });
      if (!result.ok) setError(result.error);
      else {
        setStatus(kind === "sent" ? `${note.name}: marked sent.` : `${note.name}: reply logged.`);
        setReplying(null);
        setReply("");
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }
  async function copy(note: NoteTask) {
    try {
      await navigator.clipboard.writeText(note.note);
      setStatus(`${note.name}: note copied.`);
    } catch {
      setError("Could not copy. Select the note's words and copy them instead.");
    }
  }

  return (
    <section aria-labelledby="linkedin-title" className="flex flex-col gap-3">
      {title && (
        <div className="flex flex-col gap-1">
          <h2 id="linkedin-title" className="section-title">LinkedIn notes: {notes.length}</h2>
          <p className="meta">Notes you send on LinkedIn yourself. Write one from a lead&apos;s page. We never send on LinkedIn or look people up there.</p>
        </div>
      )}
      {!title && <h2 id="linkedin-title" className="sr-only">LinkedIn note</h2>}
      <p role="status" className="text-sm font-medium">{status}</p>
      <FormError id="linkedin-error" message={error} />
      {notes.length === 0 ? (
        <p className="card p-5 text-sm text-muted-foreground">No LinkedIn notes are waiting.</p>
      ) : (
        <ul aria-label="LinkedIn notes" className="flex flex-col gap-3">
          {notes.map((n) => {
            const who = n.firstName ?? n.name;
            const state = n.repliedAt ? <Chip tone="success"><CircleCheck aria-hidden="true" />Replied</Chip>
              : n.sentAt ? <Chip tone="info"><Send aria-hidden="true" />Sent, waiting for a reply</Chip>
              : n.passed ? <Chip tone="success"><CircleCheck aria-hidden="true" />Checks passed</Chip>
                : n.problems.length ? <Chip tone="danger"><CircleAlert aria-hidden="true" />Rules check failed</Chip>
                  : n.fact === "unsupported" ? <Chip tone="danger"><CircleAlert aria-hidden="true" />Fact check: not supported</Chip>
                    : <Chip tone="warning"><Hourglass aria-hidden="true" />Second check pending</Chip>;
            return (
              <li key={n.id}>
                <article aria-labelledby={`note-${n.id}`} className="card flex min-w-0 flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 id={`note-${n.id}`} className="font-semibold [overflow-wrap:anywhere]">Send this note to {who} on LinkedIn yourself</h3>
                    {state}
                  </div>
                  <p className="meta">{n.name}</p>
                  <p className="rounded-md border bg-card px-3 py-2 text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{n.note}</p>
                  {[...n.problems, ...n.factReasons].length > 0 && (
                    <ul className="list-disc pl-5 text-sm text-destructive">{[...n.problems, ...n.factReasons].map((p) => <li key={p}>{p}</li>)}</ul>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {/* fix round 1 (EN467, B3): only words both checks passed leave the app */}
                    {n.passed && <Button type="button" variant="outline" size="sm" onClick={() => copy(n)} aria-label={`Copy the note to ${who}`}><Copy aria-hidden="true" />Copy</Button>}
                    <a href={n.profileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm underline underline-offset-4">
                      <ExternalLink aria-hidden="true" className="size-4" />Open their profile<span className="sr-only"> (opens in a new tab)</span>
                    </a>
                    {!n.sentAt && n.passed && <Button type="button" size="sm" disabled={busy} onClick={() => mark(n, "sent")} aria-label={`Mark the note to ${who} sent`}>Mark sent</Button>}
                    {n.sentAt && !n.repliedAt && replying !== n.id && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setReplying(n.id)} aria-label={`Log ${who}'s reply`}>Log reply</Button>
                    )}
                    {!n.sentAt && <Link href={`${editHref}/${n.leadId}`} className="text-sm underline underline-offset-4" aria-label={`Edit the note to ${who}`}>Edit note</Link>}
                  </div>
                  {!n.sentAt && !n.passed && <p className="meta">Copy and Mark sent come once both checks pass.</p>}
                  {n.reply && <p className="text-sm"><b>They answered:</b> {n.reply}</p>}
                  {replying === n.id && (
                    <form onSubmit={(e) => { e.preventDefault(); void mark(n, "reply"); }} className="flex max-w-xl flex-col gap-2">
                      <label htmlFor={`reply-${n.id}`} className="text-sm font-medium">What {who} answered</label>
                      <textarea id={`reply-${n.id}`} value={reply} maxLength={1000} onChange={(e) => setReply(e.target.value)} className={`min-h-16 py-2 ${control}`} />
                      <div className="flex gap-2">
                        <Button type="submit" size="sm" disabled={busy || !reply.trim()}>Save reply</Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => setReplying(null)}>Cancel</Button>
                      </div>
                    </form>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
