import { type Approval, ApprovalList } from "@/components/approval-card";
import { PageHeader } from "@/components/page-header";
import { ratingWords } from "@/lib/connectors/google/spec";
import { contactName } from "@/lib/contacts/phone";
import { finalText } from "@/lib/automation/describe";
import { getClient, parseId, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime, plural } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Approvals" };

// Approvals (engine Task 32): the messages workflows of this client wait on that the viewer can decide (approvals_waiting: owners and
// admins for an owner-or-admin step, the named person for one that names them), oldest first, each with its drafts to edit, "Approve and
// send" and "Reject". A client in Deleted is out of reach, so its approvals never show.
// AIO-1 Part B (B1): also "Needs changes" and "Escalate"; an escalated message shows who sent it to the owners (or why its new draft could
// not be written), and a draft that is missing or blank is named so it is never approved.
export default async function ApprovalsPage({ params }: PageProps<"/clients/[clientId]/approvals">) {
  const clientId = parseId((await params).clientId);
  const supabase = await createServerSupabase();
  const [client, waiting, team] = await Promise.all([getClient(clientId), supabase.rpc("approvals_waiting", { p_client_id: clientId }), getClientTeam(clientId)]);
  const list = rows(waiting, "load the approvals");
  const ids = (pick: (a: (typeof list)[number]) => number | null) => [...new Set(list.flatMap((a) => (pick(a) === null ? [] : [pick(a)!])))];
  const contactIds = ids((a) => a.contact_id);
  const reviewIds = ids((a) => (a.subject_type === "review" ? a.subject_id : null));
  const [workflows, contacts, reviews] = await Promise.all([
    supabase.from("workflows").select("id, name").eq("client_id", clientId).in("id", ids((a) => a.workflow_id)),
    supabase.from("contacts").select("id, first_name, last_name, email, phone").eq("client_id", clientId).in("id", contactIds),
    supabase.from("reviews").select("id, rating, reviewed_at, comment").eq("client_id", clientId).in("id", reviewIds),
  ]);
  const names = new Map(rows(workflows, "load the workflows").map((w) => [w.id, w.name]));
  const people = new Map(rows(contacts, "load the contacts").map((c) => [c.id, contactName(c)]));
  const kept = new Map(rows(reviews, "load the reviews").map((r) => [r.id, r]));
  const when = (iso: string) => formatDateTime(iso, client.timezone);

  const escalatedWords = (mark: unknown): string | null => {
    if (!mark || typeof mark !== "object" || Array.isArray(mark)) return null;
    const m = mark as { by?: unknown; note?: unknown; code?: unknown };
    if (typeof m.code === "string") return `Escalated to an owner: the new draft could not be written (${finalText(m.code)}).`;
    const by = typeof m.by === "string" ? (team.find((t) => t.userId === m.by)?.email ?? "a former team member") : "a team member";
    return `Escalated to an owner by ${by}${typeof m.note === "string" && m.note ? `: "${m.note}"` : "."}`;
  };
  const approvals: Approval[] = list.map((a) => {
    const drafts = a.drafts && typeof a.drafts === "object" && !Array.isArray(a.drafts) ? a.drafts : {};
    const reviewed = Array.isArray(a.reviews) ? a.reviews.filter((r): r is string => typeof r === "string") : [];
    const review = a.subject_type === "review" ? kept.get(a.subject_id) : undefined;
    return {
      key: `${a.enrollment_id}:${a.node_id}`,
      enrollmentId: a.enrollment_id,
      nodeId: a.node_id,
      contact: a.contact_id === null ? null : { name: people.get(a.contact_id) ?? "A contact", href: `/clients/${clientId}/contacts/${a.contact_id}` },
      workflow: names.get(a.workflow_id) ?? "A workflow",
      // a review run (Task 31b) shows the review by its date and rating, never by the reviewer's name
      review:
        a.subject_type !== "review"
          ? null
          : review
            ? { line: `Review from ${review.reviewed_at ? when(review.reviewed_at) : "a date not given"}, ${ratingWords(review.rating)}`, comment: review.comment, gone: false }
            : { line: "A review", comment: null, gone: true },
      since: a.since,
      waitingSince: a.since ? when(a.since) : null,
      decideBy: when(a.timeout_at),
      drafts: Object.entries(drafts).flatMap(([name, text]) => (typeof text === "string" ? [{ name, text }] : [])),
      missing: reviewed.filter((name) => typeof (drafts as Record<string, unknown>)[name] !== "string" || !String((drafts as Record<string, unknown>)[name]).trim()),
      escalated: escalatedWords(a.escalated),
    };
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Approvals"
        intro="Messages a workflow waits on before it sends them."
        meta={`${plural(approvals.length, "message")} waiting for you.`}
      />
      <ApprovalList approvals={approvals} />
    </div>
  );
}
