import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { EmailView } from "@/components/prospecting/email-view";
import type { Structure } from "@/components/prospecting/editor/ops";
import { type Problem, StructuredEditor } from "@/components/prospecting/editor/structured-editor";
import { param, parseId } from "@/lib/data/load";
import { loadDraftEditor, loadReviewQueue } from "@/lib/outreach/review";
import { SENDS_WORDS, STATE_WORDS } from "@/lib/outreach/review-rules";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";

export const metadata = { title: "Edit email" };

// The structured editor for one draft (Task R6b-4; spec "The structured editor"; the mock to-review.html): its rows, its bound facts, its
// checks, beside the queue on a wide screen. Each Save is the draft's next revision (a new address); an approved draft reads only.
// Trifecta's own account only (the prospecting layout's 404).
export default async function DraftPage({ params, searchParams }: PageProps<"/clients/[clientId]/prospecting/review/[checkId]">) {
  const { clientId: rawClient, checkId: rawCheck } = await params;
  const clientId = parseId(rawClient);
  const checkId = parseId(rawCheck);
  const saved = param((await searchParams).saved) === "1";
  const supabase = await createServerSupabase();
  const [view, queue] = await Promise.all([loadDraftEditor(supabase, scopedDb(createAdminSupabase(), clientId), clientId, checkId), loadReviewQueue(supabase, clientId)]);
  const base = `/clients/${clientId}/prospecting/review`;
  const back = { href: base, label: "To review" };
  if (view.kind === "superseded") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader back={back} title="Edit email" />
        <p className="card p-5 text-sm">This version was changed since. <Link href={`${base}/${view.newest}`} className="underline underline-offset-4">Open the newest version</Link>.</p>
      </div>
    );
  }
  const lead = view.runId ? `/clients/${clientId}/prospecting/runs/${view.runId}/leads?lead=${view.leadId}` : null;
  const openLead = lead && <Link href={lead} className="text-sm underline underline-offset-4">Open the lead</Link>;
  const title = `${view.first ? "First email" : "Follow-up"} to ${view.name}`;
  if (view.kind === "approved") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader back={back} title={title} intro="Approved. It goes as its run sends; it can no longer be edited." actions={openLead} />
        <section aria-label="The approved email" className="card p-5 max-md:p-4"><EmailView email={view.email} to={view.to} sends={SENDS_WORDS} /></section>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader back={back} title={title} actions={openLead}
        meta={`To ${view.to ?? "no address"} · from ${view.from ?? "the run's sender"} · version ${view.revision}${view.edited ? ", edited" : ""}`} />
      {saved && <p role="status" className="card p-4 text-sm font-medium">Saved as version {view.revision}.</p>}
      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav aria-label="Drafts to review" className="card flex flex-col gap-1 self-start p-3 max-lg:hidden">
          <h2 className="px-2 pb-1 text-sm font-semibold">To review: {queue.length}</h2>
          <ul className="flex flex-col">
            {queue.map((q) => (
              <li key={q.checkId}>
                <Link href={`${base}/${q.checkId}`} aria-current={q.checkId === checkId ? "page" : undefined}
                  className="flex flex-col rounded-md px-2 py-1.5 text-sm hover:bg-accent aria-[current=page]:bg-accent">
                  <span className="font-medium [overflow-wrap:anywhere]">{q.name}</span>
                  <span className="meta">{q.first ? "First email" : "Follow-up"} · {STATE_WORDS[q.state]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <section aria-label="The email's sentences" className="card min-w-0 p-5 max-md:p-4">
          <StructuredEditor
            mode="draft" clientId={clientId} leadId={view.leadId} checkId={view.checkId} baseHref={base} structure={view.structure as Structure}
            facts={view.facts} phrases={view.phrases} subjects={view.subjects} problems={view.problems as Problem[]} footer={view.footer}
            fact={view.fact} factReasons={view.factReasons} passed={view.passed}
          />
        </section>
      </div>
    </div>
  );
}
