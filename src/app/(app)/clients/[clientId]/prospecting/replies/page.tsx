import { Ban, CircleCheck, CircleSlash, Clock, MailX, Pause, Plug, Reply, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { AnswerActions, DraftAnswerButton } from "@/components/prospecting/reply-answer";
import { ReplyLabelForm, StopLiftForm } from "@/components/prospecting/reply-label";
import { buttonVariants } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { getClient, getClientPowers, getOwnAccount, getUserId, parseId, rows, withTexts } from "@/lib/data/load";
import type { Json } from "@/lib/database.types";
import { getClientTeam } from "@/lib/data/team";
import { dayWords, formatCount, formatDateTime } from "@/lib/format";
import { answerState, BOOKING_NOTE, draftedBeforeDay, laterWords, waitCame, waitWords } from "@/lib/outreach/answer-words";
import { waitsUntil } from "@/lib/outreach/answers";
import { answerDue, type BoardGroup, clockWords, groupOf, needsLine } from "@/lib/outreach/replies/board";
import { stopKeptWords } from "@/lib/outreach/lead-words";
import { LABEL_DOES, LABEL_WORDS, POSITIVE, REPLY_LABELS, type ReplyLabel } from "@/lib/outreach/replies/labels";
import { staleChecks } from "@/lib/outreach/screens";
import { createServerSupabase } from "@/lib/supabase/server";
import { wallClockToIso } from "@/lib/time";

export const metadata = { title: "Replies" };

// The Replies board (Task R6d-1; lead engine spec rev 8 R6d; the approved mock design/mocks/r6/replies.html): Trifecta's own account's
// prospects' replies, as the poll read them from the outreach mailboxes. Each prospect's newest reply, by group: Needs you (a positive reply or
// one not labelled yet, with the 2-business-hour clock, the email it answers and the reply; a person changes its label), Waiting on them,
// Booked, a spam reply that paused a mailbox, and Closed (each label and what it did, and the addresses that bounced). A mailbox the app cannot
// read says so first. Nothing here sends: an answer to a reply has its own gate path (R6d-2, carry C227). Every member who reaches the account
// reads it and may label a reply (the definer checks again).
// Fix round 1 (Ruling EN468): the spam card and every closed reply carry the label form, and a closed stop shows its text; an owner or admin
// lifts a block the stop words wrote (Y4, Y6); a rejection reads as one (Y3); a chosen reply opens at its own place (Y15). Fix round 2 (Ruling
// EN470 Z7): any reply whose stop-word block stands, relabelled or not, says "Blocked by the stop words", with the lift while nothing else
// asks for the block.
// Task R6d-2: the open reply in Needs you carries its drafted answer (the yes flow's: three findings, an offer whose fact exists, the
// booking link at Send), with both checks' results; Send exists only there, on the opened answer, once both passed (Screen decisions 4 and
// 7; EN418); Edit opens the structured editor; Check again while the Fact check could not run; "Draft the answer" when none was drafted. A
// "not now" or out-of-office reply says the day it asked us to wait until, or that none could be read (R6d-1 not built 3). Fix round (Ruling
// EN479 I3): once a "not now" reply's day has come (the account's zone), it is in Needs you, its clock from 9 a.m. that day (its task's
// time), and its answer is drafted with no deal and no audit.
const INTRO = "Replies to prospecting email, read from the outreach mailboxes every 5 minutes. Replies from prospects are never answered automatically: a person answers each one.";

type ReplyRead = {
  id: number; contact_id: number; mailbox_id: number; reply_label: ReplyLabel | null; label_by: string | null; subject: string | null; body: string | null; created_at: string;
  waits_until: string | null;
};
type AnswerRead = {
  id: number; lead_id: number; reply_message_id: number; revision: number; subject: string | null; body: string | null; structure: Json; rules_result: string;
  rules_problems: Json; fact_result: string | null; fact_reasons: Json; passed: boolean | null; edited_by: string | null; created_at: string;
  send_at: string | null; send_code: string | null; send_until: string | null;
};
// the problems and reasons a check stored, as their words
const textsOf = (value: Json, key: "message" | "reason"): string[] =>
  (Array.isArray(value) ? value : []).map((p) => (typeof p === "string" ? p : p && typeof p === "object" && !Array.isArray(p) && typeof p[key] === "string" ? (p[key] as string) : "")).filter(Boolean);
type SendRead = { id: number; contact_id: number; mailbox_id: number | null; subject: string | null; body: string | null; created_at: string; bounce_code: string | null; bounced_at: string | null };
type OutRead = { contact_id: number; created_at: string; sent_by: string | null; step_run_id: number | null; status: string };
type BoxRead = { id: number; address: string | null; first_name: string; last_name: string; status: string; readable: boolean; paused_kind: string | null; last_poll_at: string | null };
type Card = {
  reply: ReplyRead;
  business: string;
  first: string;
  email: string | null;
  zone: string | null;
  answers: SendRead | null;
  group: BoardGroup;
  answer: OutRead | null;
  booked: { starts_at: string } | null;
  due: Date;
};

const TONES: Record<ReplyLabel, ChipTone> = {
  interested: "success", wants_time: "success", question: "info", not_now: "neutral", not_interested: "neutral", wrong_person: "neutral",
  out_of_office: "neutral", auto_reply: "neutral", spam: "danger", stop: "danger",
};
const LabelChip = ({ label }: { label: ReplyLabel | null }) =>
  label ? <Chip tone={TONES[label]}>{LABEL_WORDS[label]}</Chip> : <Chip tone="warning">Not labelled yet</Chip>;
const lines = (text: string | null, n: number) => (text ?? "").split("\n").filter((l) => l.trim() !== "").slice(0, n).join("\n");

function Section({ id, kind, title, count, children }: { id: string; kind: string; title: string; count?: number; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className="flex min-w-0 scroll-mt-4 flex-col gap-3">
      <h2 id={`${id}-title`} className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        <span className="rounded border px-1.5 py-0.5 text-xs font-medium text-muted-foreground">{kind}</span>
        {title}
        {count !== undefined && <span className="meta tabular-nums">{formatCount(count)}</span>}
      </h2>
      {children}
    </section>
  );
}

export default async function RepliesPage({ params, searchParams }: PageProps<"/clients/[clientId]/prospecting/replies">) {
  const clientId = parseId((await params).clientId);
  // the layout answers 404 for any other account; the page and the layout render side by side, so the page asks too (cached) before reading
  if (!(await getOwnAccount(clientId, (await getClient(clientId)).pack_key))) notFound();
  const query = await searchParams;
  const chosen = Number(query.reply);
  const answered = Number(query.answered); // Task R6d-2: the reply a person's Send just answered
  const supabase = await createServerSupabase();
  const [client, powers, team, me, replyRead, bounceRead, sentCount, boxRead, hoursRead, closedRead, stopRead] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    getClientTeam(clientId),
    getUserId(),
    supabase.from("messages").select("id, contact_id, mailbox_id, reply_label, label_by, created_at, waits_until")
      .eq("client_id", clientId).eq("direction", "in").not("mailbox_id", "is", null).not("contact_id", "is", null).order("created_at", { ascending: false }).limit(300),
    supabase.from("messages").select("id, contact_id, mailbox_id, created_at, bounce_code, bounced_at")
      .eq("client_id", clientId).eq("purpose", "outreach").in("bounce_code", ["GMAIL_BOUNCED", "GMAIL_REJECTED"]).order("bounced_at", { ascending: false }).limit(100),
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("purpose", "outreach").in("status", ["sent", "delivered", "undelivered", "unknown"]),
    supabase.from("sender_mailboxes").select("id, address, first_name, last_name, status, readable, paused_kind, last_poll_at").eq("client_id", clientId).order("id"),
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId),
    supabase.from("client_closed_days").select("starts_on, ends_on, repeats_yearly").eq("client_id", clientId),
    supabase.rpc("outreach_stop_blocks", { p_client_id: clientId }),
  ]);
  const zone = client.timezone;
  const now = new Date();
  if (sentCount.error) throw new Error(`could not count the prospecting emails (${sentCount.error.code})`);
  const boxes = new Map((rows(boxRead, "load the mailboxes") as BoxRead[]).map((b) => [b.id, b]));
  // the replies whose stop-word block stands: whether it may be lifted now (nothing else asks for it), else what keeps it (EN472 W3)
  type StopRead = { message_id: number; liftable: boolean; kept_by: string | null };
  const stopBlocks = new Map((rows(stopRead, "load the stop-word blocks") as StopRead[]).map((b) => [b.message_id, b]));
  const newest = new Map<number, ReplyRead>();
  // C600: members read the words of messages through message_texts (withTexts)
  type Unworded<T> = Omit<T, "subject" | "body">;
  const [replies, bounced] = await Promise.all([
    withTexts(supabase, clientId, rows(replyRead, "load the replies") as Unworded<ReplyRead>[]),
    withTexts(supabase, clientId, rows(bounceRead, "load the bounces") as Unworded<SendRead>[]),
  ]);
  for (const r of replies) if (!newest.has(r.contact_id)) newest.set(r.contact_id, r);
  const bounces = bounced.filter((b) => !newest.has(b.contact_id));
  const ids = [...new Set([...newest.keys(), ...bounces.map((b) => b.contact_id)])];

  const [contactRead, sendRead, outRead, apptRead] = ids.length === 0 ? [null, null, null, null] : await Promise.all([
    supabase.from("contacts").select("id, first_name, last_name, email, timezone, company_id, companies(name)").eq("client_id", clientId).in("id", ids),
    supabase.from("messages").select("id, contact_id, mailbox_id, created_at, bounce_code, bounced_at").eq("client_id", clientId).eq("purpose", "outreach").eq("direction", "out")
      .in("contact_id", ids).order("created_at", { ascending: false }),
    supabase.from("messages").select("contact_id, created_at, sent_by, step_run_id, status").eq("client_id", clientId).eq("direction", "out").eq("channel", "email").in("contact_id", ids)
      .in("status", ["sending", "sent", "delivered", "unknown", "demo"]).order("created_at", { ascending: true }),
    supabase.from("appointments").select("contact_id, starts_at, created_at").eq("client_id", clientId).neq("status", "cancelled").in("contact_id", ids),
  ]);
  type ContactRead = { id: number; first_name: string | null; last_name: string | null; email: string | null; timezone: string | null; companies: { name: string } | { name: string }[] | null };
  const contacts = new Map((contactRead ? rows(contactRead, "load the prospects") as ContactRead[] : []).map((c) => [c.id, c]));
  const sends: SendRead[] = sendRead ? await withTexts(supabase, clientId, rows(sendRead, "load the emails they answered") as Unworded<SendRead>[]) : [];
  const outs = outRead ? (rows(outRead, "load the answers") as OutRead[]) : [];
  const appts = apptRead ? (rows(apptRead, "load the bookings") as { contact_id: number; starts_at: string; created_at: string }[]) : [];
  const hours = rows(hoursRead, "load the business hours") as { weekday: number; opens: string; closes: string }[];
  const closedDays = rows(closedRead, "load the closed days") as { starts_on: string; ends_on: string; repeats_yearly: boolean }[];
  const businessOf = (id: number) => {
    const c = contacts.get(id);
    const company = Array.isArray(c?.companies) ? c.companies[0] : c?.companies;
    return {
      business: company?.name || [c?.first_name, c?.last_name].filter(Boolean).join(" ") || "A prospect", first: c?.first_name?.trim() || "They", email: c?.email ?? null,
      zone: c?.timezone ?? null,
    };
  };
  const nameOf = (userId: string | null) => (userId === null ? null : userId === me ? "you" : (team.find((m) => m.userId === userId)?.email ?? "a person"));
  const personOf = (mailboxId: number | null) => { const b = mailboxId === null ? null : boxes.get(mailboxId); return b ? `${b.first_name} ${b.last_name}` : "Our mailbox"; };

  const cards: Card[] = [...newest.values()].map((reply) => {
    const at = Date.parse(reply.created_at);
    // an answer is an email a person (or R6d-2's answer path) sent after the reply; a sequence's own step is not one
    const answer = outs.find((o) => o.contact_id === reply.contact_id && Date.parse(o.created_at) > at && o.step_run_id === null) ?? null;
    const booked = appts.find((a) => a.contact_id === reply.contact_id && Date.parse(a.created_at) >= at) ?? null;
    const came = reply.reply_label === "not_now" && waitCame(reply.waits_until, now, zone);
    const from = came ? wallClockToIso(`${reply.waits_until}T09:00`, zone) : null; // the write-again task's time
    return {
      reply, ...businessOf(reply.contact_id),
      answers: sends.find((s) => s.contact_id === reply.contact_id && Date.parse(s.created_at) <= at) ?? null,
      group: groupOf(reply.reply_label, { answered: answer !== null, booked: booked !== null, waitCame: came }),
      answer, booked,
      due: answerDue(new Date(from ?? reply.created_at), hours, closedDays, zone),
    };
  });
  const needs = cards.filter((c) => c.group === "needs").sort((a, b) => a.due.getTime() - b.due.getTime());
  const waiting = cards.filter((c) => c.group === "waiting");
  const booked = cards.filter((c) => c.group === "booked");
  const spamPaused = cards.filter((c) => c.reply.reply_label === "spam" && boxes.get(c.reply.mailbox_id)?.paused_kind === "spam_reply");
  const closed = cards.filter((c) => c.group === "closed" && !spamPaused.includes(c));
  const late = needs.filter((c) => clockWords(c.due, now).late).length;
  const open = needs.find((c) => c.reply.id === chosen) ?? needs[0] ?? null;
  // the open reply's drafted answer (its newest revision), whether it quotes a fact no longer current, and whether Send adds a link (fix round,
  // EN479 M4: the database's answer, outreach_answer_link: the run's calendar books now)
  const answerRead = open ? await supabase.from("outreach_checks")
    .select("id, lead_id, reply_message_id, revision, subject, body, structure, rules_result, rules_problems, fact_result, fact_reasons, passed, edited_by, created_at, send_at, send_code, send_until")
    .eq("client_id", clientId).eq("kind", "answer").eq("reply_message_id", open.reply.id).is("superseded_by", null).limit(1) : null;
  const drafted = answerRead ? ((rows(answerRead, "load the answer") as AnswerRead[])[0] ?? null) : null;
  // EN484 C-3: on a not-now reply's day, an answer drafted before it (for its earlier positive label) is not offered: "Draft the answer"
  // replaces it with a not-now draft
  const answer = drafted && open && draftedBeforeDay(drafted.created_at, open.reply, zone) ? null : drafted;
  const [stale, linkRead] = answer
    ? await Promise.all([staleChecks(supabase, clientId, [answer]), supabase.rpc("outreach_answer_link", { p_client_id: clientId, p_check_id: answer.id })])
    : [new Set<number>(), null];
  if (linkRead?.error) throw new Error(`could not read whether Send adds a link (${linkRead.error.code})`);
  const booking = linkRead?.data === true;
  const answerCheck = answer && answerState({
    rulesResult: answer.rules_result, factResult: answer.fact_result, passed: answer.passed === true, stale: stale.has(answer.id),
    problems: textsOf(answer.rules_problems, "message"), factReasons: textsOf(answer.fact_reasons, "reason"),
  });
  // Task R6f-1 (carry C244): its later send waiting (Send when the window opens), or why it is back here
  const later = answer && laterWords(answer.send_at, answer.send_code, (iso) => formatDateTime(iso, zone), answer.send_until);
  // the wait a "not now" or out-of-office reply asked for, and whether its day was read from the reply
  const waitLine = (c: Card) => {
    const label = c.reply.reply_label;
    if (label !== "not_now" && label !== "out_of_office") return null;
    const read = c.reply.waits_until !== null && waitsUntil(label, c.reply.body ?? "", new Date(c.reply.created_at), c.zone ?? zone).read;
    return waitWords(label, c.reply.waits_until, read, dayWords);
  };
  const unreadable = [...boxes.values()].filter((b) => b.status === "connected" && !b.readable);
  const options = REPLY_LABELS.map((value) => ({ value, label: LABEL_WORDS[value] }));
  const liftOptions = options.filter((o) => o.value !== "stop" && o.value !== "spam");
  const labelForm = (c: Card) => <ReplyLabelForm key={c.reply.id} clientId={clientId} messageId={c.reply.id} label={c.reply.reply_label} business={c.business} options={options} />;
  // the lift while nothing else asks for the block; else why there is none (EN472 W3)
  const stopLift = (c: Card) => {
    const block = stopBlocks.get(c.reply.id);
    if (block?.kept_by) return <p className="meta max-w-prose">{stopKeptWords(block.kept_by)}</p>;
    return powers.admin && block?.liftable && <StopLiftForm clientId={clientId} messageId={c.reply.id} business={c.business} options={liftOptions} />;
  };
  // a reply relabelled after the stop words read it as stop, whose block stands (EN470 Z7)
  const stopChip = (c: Card) =>
    stopBlocks.has(c.reply.id) && c.reply.reply_label !== "stop" && <Chip tone="danger"><Ban aria-hidden="true" />Blocked by the stop words</Chip>;
  const base = `/clients/${clientId}/prospecting`;
  const nothing = cards.length === 0 && bounces.length === 0;
  // what a person's Send did, from what the database now holds: the reply has its answer
  const sent = cards.find((c) => c.reply.id === answered && c.answer !== null);
  const [head, ...rest] = needsLine(needs.length, late).split(/(?<=\.) /);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Replies"
        intro={INTRO}
        actions={<Link href={`${base}/sending`} className={buttonVariants({ variant: "outline" })}>Sending today</Link>}
      />

      {sent && (
        <p id="answered" role="status" className="card flex items-start gap-2 p-4 text-sm font-medium">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          {sent.answer!.status === "demo"
            ? `Answer to ${sent.business} recorded as sent. This is demo data, so nothing left the app.`
            : `Answer to ${sent.business} sent. It is in Waiting on them.`}
        </p>
      )}

      {unreadable.map((b) => (
        <div key={b.id} role="status" className="card flex min-w-0 flex-col gap-3 border-destructive/40 bg-destructive/5 p-4 text-sm md:flex-row md:items-center md:justify-between">
          <p className="flex min-w-0 items-start gap-3">
            <Plug aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span className="[overflow-wrap:anywhere]">
              <b>{`We can't read ${b.address ?? "a mailbox"}${b.last_poll_at ? ` since ${formatDateTime(b.last_poll_at, zone)}` : ""}.`}</b>{" "}
              Replies to it show here once it is reconnected: it is read again from where it stopped, up to 30 days back. Sending from it is held meanwhile.
            </span>
          </p>
          <Link href={`/clients/${clientId}/settings/sending`} className={cn(buttonVariants(), "shrink-0")}>Reconnect</Link>
        </div>
      ))}

      {nothing ? (
        <EmptyState icon={Reply} title="No replies yet">
          {`${sentCount.count === 1 ? "1 prospecting email" : `${formatCount(sentCount.count ?? 0)} prospecting emails`} sent so far. Replies, bounces and stop requests show here within 5 minutes of arriving.`}
        </EmptyState>
      ) : (
        <>
          <div className="card flex items-start gap-3 p-4">
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-strong"><Reply className="size-4" /></span>
            <p className="text-sm leading-6"><b>{head}</b>{rest.length > 0 && ` ${rest.join(" ")}`}</p>
          </div>

          <nav aria-label="Reply groups" className="flex flex-wrap gap-2">
            {([["needs", "Needs you", needs.length], ["waiting", "Waiting on them", waiting.length], ["booked", "Booked", booked.length], ["closed", "Closed", closed.length + spamPaused.length + bounces.length]] as const).map(([id, words, n]) => (
              <a key={id} href={`#${id}`} className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-sm font-medium hover:bg-accent">
                {words}<span className="meta tabular-nums">{formatCount(n)}</span>
              </a>
            ))}
          </nav>

          <Section id="needs" kind="Needs you" title="Replies a person answers" count={needs.length}>
            {needs.length === 0 ? (
              <p className="card p-4 text-sm">Every positive reply has an answer or a booked call.</p>
            ) : (
              <div className="card grid min-w-0 overflow-hidden md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <ul aria-label="Replies that need an answer" className="flex min-w-0 flex-col border-b md:border-r md:border-b-0">
                  {needs.map((c) => {
                    const clock = clockWords(c.due, now);
                    const current = c === open;
                    return (
                      <li key={c.reply.id} className={cn("border-b last:border-b-0", current && "bg-accent")}>
                        <Link href={`?reply=${c.reply.id}#open-reply`} aria-current={current ? "true" : undefined} className="flex min-w-0 flex-col gap-1 px-4 py-3 hover:bg-accent">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="font-semibold [overflow-wrap:anywhere]">{c.business}</span>
                            <span className={cn("meta shrink-0 tabular-nums", clock.late && "font-semibold text-destructive")}>{clock.text}</span>
                          </span>
                          <span className="flex flex-wrap items-center gap-2"><LabelChip label={c.reply.reply_label} /><span className="meta">{c.first}</span></span>
                          <span className="meta truncate">{lines(c.reply.body, 1) || "No text"}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {open && (
                  <article id="open-reply" aria-labelledby="open-title" className="flex min-w-0 scroll-mt-4 flex-col gap-4 p-5 max-md:p-4">
                    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                      <div className="flex min-w-0 flex-col">
                        <h3 id="open-title" className="section-title [overflow-wrap:anywhere]">{open.business}</h3>
                        <span className="meta [overflow-wrap:anywhere]">{open.email ? `${open.first}, at ${open.email}` : open.first}</span>
                      </div>
                      <div className="flex shrink-0 flex-col items-start gap-2 md:items-end">
                        {(() => { const clock = clockWords(open.due, now); return <Chip tone={clock.late ? "danger" : "warning"}><Clock aria-hidden="true" />{clock.late ? clock.text : `${clock.text} to answer`}</Chip>; })()}
                        {labelForm(open)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                      <div className="flex flex-wrap gap-2">
                        <Chip tone="neutral"><CircleSlash aria-hidden="true" />Follow-ups stopped</Chip>
                        {stopChip(open)}
                      </div>
                      {stopLift(open)}
                    </div>
                    {open.answers && (
                      <details className="rounded-lg border bg-card px-4 py-3 text-sm">
                        <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <span><b>{personOf(open.answers.mailbox_id)}</b><span className="meta">{` to ${open.first} · the email they answered`}</span></span>
                          <span className="meta">{formatDateTime(open.answers.created_at, zone)}</span>
                        </summary>
                        <p className="mt-2 font-medium [overflow-wrap:anywhere]">{open.answers.subject}</p>
                        <p className="mt-1 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{open.answers.body}</p>
                      </details>
                    )}
                    <div className="rounded-lg border bg-secondary/50 px-4 py-3 text-sm">
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <span><b>{open.first}</b><span className="meta"> replied</span></span>
                        <span className="meta">{formatDateTime(open.reply.created_at, zone)}</span>
                      </p>
                      <p className="mt-2 text-[0.9375rem] leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{open.reply.body || "No text: open it in the mailbox."}</p>
                    </div>
                    <section aria-labelledby="answer-title" className="flex min-w-0 flex-col gap-3 rounded-lg border p-4">
                      <h4 id="answer-title" className="text-sm font-semibold">{answer ? `Your answer, from ${personOf(open.reply.mailbox_id)}` : "Your answer"}</h4>
                      {answer && answerCheck ? (
                        <>
                          <p className="meta">{`Version ${answer.revision}${answer.edited_by ? ", edited" : ""}`}</p>
                          <div className="flex min-w-0 flex-col gap-2 text-sm">
                            <p className="font-medium [overflow-wrap:anywhere]">{answer.subject}</p>
                            <p className="whitespace-pre-wrap leading-6 [overflow-wrap:anywhere]">{answer.body}</p>
                          </div>
                          <p className="meta">{booking ? BOOKING_NOTE.link : BOOKING_NOTE.none}</p>
                          <p className={cn("flex items-start gap-2 text-sm", answerCheck.send ? "text-success" : "text-warning")}>
                            {answerCheck.send ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
                            <span className="[overflow-wrap:anywhere]">{answerCheck.words}</span>
                          </p>
                          {later && (
                            <p className={cn("flex items-start gap-2 text-sm", answer.send_at ? "" : "text-warning")}>
                              {answer.send_at ? <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
                              <span className="[overflow-wrap:anywhere]">{later}</span>
                            </p>
                          )}
                          <AnswerActions clientId={clientId} checkId={answer.id} replyId={open.reply.id} business={open.business} structure={answer.structure} editHref={`${base}/replies/answer/${answer.id}`}
                            send={answerCheck.send} checkAgain={answerCheck.checkAgain} later={answer.send_at !== null} />
                        </>
                      ) : open.reply.reply_label !== null && POSITIVE.has(open.reply.reply_label) ? (
                        <>
                          <p className="text-sm">No answer is drafted yet. Drafting it makes their deal in Sales and starts the full site check too.</p>
                          <DraftAnswerButton clientId={clientId} messageId={open.reply.id} business={open.business} />
                        </>
                      ) : open.reply.reply_label === "not_now" && open.reply.waits_until ? (
                        <>
                          <p className="text-sm">{`They asked us to write again on ${dayWords(open.reply.waits_until)}, and that day has come. No answer is drafted yet.`}</p>
                          <DraftAnswerButton clientId={clientId} messageId={open.reply.id} business={open.business} />
                        </>
                      ) : (
                        <p className="text-sm">Choose a label first: an answer is drafted for a reply that is interested, wants a time or has a question.</p>
                      )}
                    </section>
                    <p className="meta">
                      {open.reply.reply_label === null ? "The reply has no label yet: choose one. " : ""}
                      Replies from prospects are never answered automatically. A person sends every answer.{" "}
                      <Link href={`/clients/${clientId}/contacts/${open.reply.contact_id}`} className="underline underline-offset-2">Open the contact</Link>
                    </p>
                  </article>
                )}
              </div>
            )}
          </Section>

          <Section id="waiting" kind="Working" title="Waiting on them" count={waiting.length}>
            <Rows empty="Nobody we answered is waiting." items={waiting.map((c) => ({
              key: c.reply.id, business: c.business, meta: c.first, label: c.reply.reply_label, contact: c.reply.contact_id,
              words: c.answer ? `Answer sent ${formatDateTime(c.answer.created_at, zone)}${nameOf(c.answer.sent_by) ? ` by ${nameOf(c.answer.sent_by)}` : ""}. No reply yet.`
                : (waitLine(c) ?? "Asked us to write again later. The sequence stopped; a person writes when they asked."),
              more: (
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                  {labelForm(c)}
                  {stopChip(c)}
                  {stopLift(c)}
                </div>
              ),
            }))} clientId={clientId} />
          </Section>

          <Section id="booked" kind="Working" title="Booked" count={booked.length}>
            <Rows empty="No call booked from a reply yet." items={booked.map((c) => ({
              key: c.reply.id, business: c.business, meta: c.first, label: c.reply.reply_label, contact: c.reply.contact_id,
              words: `Call booked for ${formatDateTime(c.booked!.starts_at, zone)}.`, chip: <Chip tone="success">Booked</Chip>,
            }))} clientId={clientId} />
          </Section>

          {spamPaused.map((c) => {
            const b = boxes.get(c.reply.mailbox_id)!;
            return (
              <Section key={c.reply.id} id={`spam-${c.reply.id}`} kind="Paused" title="A spam reply that paused a mailbox">
                <article className="card flex min-w-0 flex-col gap-3 p-5 max-md:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col">
                      <h3 className="section-title [overflow-wrap:anywhere]">{c.business}</h3>
                      <span className="meta [overflow-wrap:anywhere]">{c.email ?? c.first}</span>
                    </div>
                    <Chip tone="danger"><TriangleAlert aria-hidden="true" />Spam or abuse</Chip>
                  </div>
                  <div className="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm md:flex-row md:items-center md:justify-between">
                    <p className="flex min-w-0 items-start gap-2">
                      <Pause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                      <span className="[overflow-wrap:anywhere]"><b>This reply called our email spam.</b>{` The sender is blocked for every account, and ${b.address ?? "the mailbox"} is paused until a person reviews it. Its leads' follow-ups wait up to 5 business days.`}</span>
                    </p>
                    <Link href={`${base}/sending`} className={cn(buttonVariants({ variant: "outline" }), "shrink-0")}>Review the mailbox</Link>
                  </div>
                  <div className="rounded-lg border bg-secondary/50 px-4 py-3 text-sm">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span><b>{c.business}</b><span className="meta"> replied</span></span><span className="meta">{formatDateTime(c.reply.created_at, zone)}</span></p>
                    <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{c.reply.body}</p>
                  </div>
                  <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
                    <p className="meta">Nothing more goes to this business from any run. Not a complaint? Change its label: its block for every account is lifted, unless another reply or an erasure still asks for it.</p>
                    {labelForm(c)}
                  </div>
                </article>
              </Section>
            );
          })}

          <Section id="closed" kind="Working" title="Closed, by label, and what each label did" count={closed.length + spamPaused.length + bounces.length}>
            <Rows empty="No reply is closed yet." clientId={clientId} items={[
              ...closed.map((c) => ({
                key: c.reply.id, business: c.business, meta: c.first, label: c.reply.reply_label, contact: c.reply.contact_id,
                words: [c.reply.reply_label ? LABEL_DOES[c.reply.reply_label] : "", c.reply.reply_label === "out_of_office" && c.reply.waits_until ? waitLine(c) : null].filter(Boolean).join(" "),
                more: (
                  <div className="flex min-w-0 flex-col gap-3">
                    {c.reply.reply_label === "stop" && (
                      <div className="rounded-lg border bg-secondary/50 px-4 py-3 text-sm">
                        <p className="meta">{`${c.first} replied ${formatDateTime(c.reply.created_at, zone)}${c.reply.label_by === "rule" ? ", read as stop by the stop words" : ""}`}</p>
                        <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{c.reply.body || "No text"}</p>
                      </div>
                    )}
                    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                      {labelForm(c)}
                      {stopChip(c)}
                      {stopLift(c)}
                    </div>
                  </div>
                ),
              })),
              ...bounces.map((s) => ({
                key: -s.id, business: businessOf(s.contact_id).business, meta: "mail server", label: null, contact: s.contact_id,
                words: s.bounce_code === "GMAIL_REJECTED"
                  ? "Their server refused our email (a policy or reputation block). Counted toward the mailbox's bounces; the address is not blocked."
                  : "The address no longer exists. Counted toward the mailbox's bounces; it is never emailed again.",
                chip: <Chip tone="neutral"><MailX aria-hidden="true" />{s.bounce_code === "GMAIL_REJECTED" ? "Refused by their server" : "Bounce or auto-reply"}</Chip>,
              })),
            ]} />
          </Section>
        </>
      )}
    </div>
  );
}

type RowItem = { key: number; business: string; meta: string; words: string; label: ReplyLabel | null; contact: number; chip?: ReactNode; more?: ReactNode };
function Rows({ items, empty, clientId }: { items: RowItem[]; empty: string; clientId: number }) {
  if (items.length === 0) return <p className="card p-4 text-sm">{empty}</p>;
  return (
    <ul className="card flex min-w-0 flex-col">
      {items.map((r) => (
        <li key={r.key} className="grid min-w-0 gap-x-6 gap-y-2 border-b px-5 py-4 last:border-b-0 md:grid-cols-[14rem_minmax(0,1fr)_12rem_4.5rem] md:items-center max-md:px-4">
          <div className="flex min-w-0 flex-col">
            <span className="font-semibold [overflow-wrap:anywhere]">{r.business}</span>
            <span className="meta">{r.meta}</span>
          </div>
          <p className="text-sm">{r.words}</p>
          <div>{r.chip ?? <LabelChip label={r.label} />}</div>
          <Link href={`/clients/${clientId}/contacts/${r.contact}`} aria-label={`Open ${r.business}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start")}>Open</Link>
          {r.more && <div className="min-w-0 md:col-span-4">{r.more}</div>}
        </li>
      ))}
    </ul>
  );
}
