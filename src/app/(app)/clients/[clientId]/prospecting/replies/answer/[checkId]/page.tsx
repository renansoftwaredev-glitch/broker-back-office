import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { EmailView } from "@/components/prospecting/email-view";
import type { Structure } from "@/components/prospecting/editor/ops";
import { type Problem, StructuredEditor } from "@/components/prospecting/editor/structured-editor";
import { param, parseId, rows } from "@/lib/data/load";
import { BOOKING_LINE } from "@/lib/outreach/answers";
import { BOOKING_NOTE } from "@/lib/outreach/answer-words";
import { loadDraftEditor } from "@/lib/outreach/review";
import { SENDS_WORDS } from "@/lib/outreach/review-rules";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";

export const metadata = { title: "Edit answer" };

// The structured editor for an answer to a prospect's reply (Task R6d-2; Screen decision 7 as Ruling EN418 revised it): R6b-4's editor, its
// rows, bound facts and checks; a person may add sentences of their own, which follow the draft rule (no number, date, weekday, time or name
// that is not on a bound fact, nothing about Trifecta that is not a company fact). Each Save is the answer's next revision. It is sent from
// Replies (a person's Send is its approval), so there is no Approve here; once it went it reads only. Trifecta's own account only (the
// Replies layout's 404).
export default async function AnswerPage({ params, searchParams }: PageProps<"/clients/[clientId]/prospecting/replies/answer/[checkId]">) {
  const { clientId: rawClient, checkId: rawCheck } = await params;
  const clientId = parseId(rawClient);
  const checkId = parseId(rawCheck);
  const saved = param((await searchParams).saved) === "1";
  const supabase = await createServerSupabase();
  const view = await loadDraftEditor(supabase, scopedDb(createAdminSupabase(), clientId), clientId, checkId, "answer");
  const replies = `/clients/${clientId}/prospecting/replies`;
  const back = { href: replies, label: "Replies" };
  if (view.kind === "superseded") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader back={back} title="Edit answer" />
        <p className="card p-5 text-sm">This version was changed since. <Link href={`${replies}/answer/${view.newest}`} className="underline underline-offset-4">Open the newest version</Link>.</p>
      </div>
    );
  }
  const title = `Answer to ${view.name}`;
  if (view.kind !== "open") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader back={back} title={title} intro="This answer was sent, so it can no longer be edited." />
        <section aria-label="The answer" className="card p-5 max-md:p-4"><EmailView email={view.email} to={view.to} sends={SENDS_WORDS} /></section>
      </div>
    );
  }
  // the reply it answers, and whether Send adds a booking link (fix round, EN479 M4: the database's answer, while the run's calendar books)
  const [replyRead, link] = await Promise.all([
    supabase.from("outreach_checks").select("reply_message_id").eq("client_id", clientId).eq("id", checkId),
    supabase.rpc("outreach_answer_link", { p_client_id: clientId, p_check_id: checkId }),
  ]);
  const [read] = rows(replyRead, "load the answer's reply") as { reply_message_id: number | null }[];
  if (link.error) throw new Error(`could not read whether Send adds a link (${link.error.code})`);
  const booking = link.data === true ? BOOKING_LINE.replace("{link}", "a link of its own that books one call") : BOOKING_NOTE.none;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader back={back} title={title} meta={`To ${view.to ?? "no address"} · from ${view.from ?? "the mailbox that got the reply"} · version ${view.revision}${view.edited ? ", edited" : ""}`} />
      {saved && <p role="status" className="card p-4 text-sm font-medium">Saved as version {view.revision}.</p>}
      <section aria-label="The answer's sentences" className="card min-w-0 p-5 max-md:p-4">
        <StructuredEditor
          mode="draft" clientId={clientId} leadId={view.leadId} checkId={view.checkId} baseHref={`${replies}/answer`} structure={view.structure as Structure}
          facts={view.facts} phrases={view.phrases} subjects={view.subjects} notOffered={view.notOffered} problems={view.problems as Problem[]} footer={view.footer}
          fact={view.fact} factReasons={view.factReasons} passed={view.passed} stale={view.stale} skip={null}
          answer={{ booking, repliesHref: read?.reply_message_id ? `${replies}?reply=${read.reply_message_id}#open-reply` : replies }}
        />
      </section>
    </div>
  );
}
