import "server-only";
import { getClient, getClientPowers, getTrifectaClientIds, rows } from "@/lib/data/load";
import { plural } from "@/lib/format";
import { waitCame } from "@/lib/outreach/answer-words";
import { roundWaitWords } from "@/lib/outreach/deliverability/gates";
import { answerDue, clockWords, groupOf, needsLine } from "@/lib/outreach/replies/board";
import { loadReviewQueue } from "@/lib/outreach/review";
import { createServerSupabase } from "@/lib/supabase/server";

// Task R6e-1 (lead engine spec rev 8 "HQ tile and Health"): Agency HQ's "Outreach needs you" for a member of Trifecta's own account: Stop
// all, the leads waiting to be approved, the drafts in To review, the replies that need an answer and those past 2 business hours (the
// Replies board's own rules, board.ts), the mailboxes paused or that we cannot read, seed tests due, a gate waiting for an owner, and the
// open outreach Health problems (import failed, light checks stuck, links not aligned, records failing, replies not checked). Every count
// is the database's (public.outreach_attention, the review queue, the replies); each line links to where it is dealt with. Null when the
// member reaches no own account.

export type OutreachLine = { key: string; tone: "danger" | "warning" | "info"; text: string; href: string; label: string };
export type OutreachTile = { clientId: number; name: string; stopped: boolean; admin: boolean; lines: OutreachLine[] };
type Attention = {
  stopped: boolean; ready: number; paused: number; broken: number; seed_due: number; gates: string[]; problems: string[];
  rounds?: { domain: string; opened_by: string; ready: number }[]; // EN489: later gate 2 rounds still pending
};
type Reply = { contact_id: number; reply_label: string | null; created_at: string; waits_until: string | null };

/** The replies that need an answer now and how many are past 2 business hours, by the Replies board's rules. */
async function repliesWaiting(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, zone: string, now: Date) {
  const [replyRead, hoursRead, closedRead] = await Promise.all([
    supabase.from("messages").select("contact_id, reply_label, created_at, waits_until").eq("client_id", clientId).eq("direction", "in")
      .not("mailbox_id", "is", null).not("contact_id", "is", null).order("created_at", { ascending: false }).limit(300),
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId),
    supabase.from("client_closed_days").select("starts_on, ends_on, repeats_yearly").eq("client_id", clientId),
  ]);
  const newest = new Map<number, Reply>();
  for (const r of rows(replyRead, "load the replies") as Reply[]) if (!newest.has(r.contact_id)) newest.set(r.contact_id, r);
  const ids = [...newest.keys()];
  if (ids.length === 0) return { needs: 0, late: 0 };
  const [outRead, apptRead] = await Promise.all([
    supabase.from("messages").select("contact_id, created_at, step_run_id").eq("client_id", clientId).eq("direction", "out").eq("channel", "email").in("contact_id", ids)
      .in("status", ["sending", "sent", "delivered", "unknown", "demo"]),
    supabase.from("appointments").select("contact_id, created_at").eq("client_id", clientId).neq("status", "cancelled").in("contact_id", ids),
  ]);
  const outs = rows(outRead, "load the answers") as { contact_id: number; created_at: string; step_run_id: number | null }[];
  const appts = rows(apptRead, "load the bookings") as { contact_id: number; created_at: string }[];
  const hours = rows(hoursRead, "load the business hours") as { weekday: number; opens: string; closes: string }[];
  const closed = rows(closedRead, "load the closed days") as { starts_on: string; ends_on: string; repeats_yearly: boolean }[];
  let needs = 0;
  let late = 0;
  for (const r of newest.values()) {
    const at = Date.parse(r.created_at);
    const answered = outs.some((o) => o.contact_id === r.contact_id && Date.parse(o.created_at) > at && o.step_run_id === null);
    const booked = appts.some((a) => a.contact_id === r.contact_id && Date.parse(a.created_at) >= at);
    const came = r.reply_label === "not_now" && waitCame(r.waits_until, now, zone);
    if (groupOf(r.reply_label as Parameters<typeof groupOf>[0], { answered, booked, waitCame: came }) !== "needs") continue;
    needs++;
    // ponytail: a "not now" reply's clock starts at the reply here, not at 9:00 on its day as the board's does; it only marks late sooner
    if (clockWords(answerDue(new Date(at), hours, closed, zone), now).late) late++;
  }
  return { needs, late };
}

export async function loadOutreachTile(now = new Date()): Promise<OutreachTile | null> {
  const [clientId] = [...(await getTrifectaClientIds())];
  if (clientId === undefined) return null;
  const supabase = await createServerSupabase();
  const [client, powers, attention, queue] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.rpc("outreach_attention", { p_client_id: clientId }),
    loadReviewQueue(supabase, clientId, 0),
  ]);
  if (attention.error) throw new Error(`could not load what outreach needs (${attention.error.code})`);
  const a = attention.data as unknown as Attention;
  const replies = await repliesWaiting(supabase, clientId, client.timezone, now);
  const base = `/clients/${clientId}/prospecting`;
  const sending = `/clients/${clientId}/settings/sending`;
  const lines: OutreachLine[] = [
    ...(a.gates.length ? [{ key: "gates", tone: "danger" as const, text: `A pilot gate waits for an owner's choice: ${a.gates.join(", ")}.`, href: `${base}/sending`, label: "Open Sending today" }] : []),
    ...(a.rounds ?? []).map((r) => ({ key: `round-${r.domain}`, tone: "warning" as const, text: `Gate 2 on ${r.domain}: ${roundWaitWords(r.opened_by, r.ready)}`,
      href: `${base}/sending`, label: "Open Sending today" })),
    ...(a.broken ? [{ key: "broken", tone: "danger" as const, text: `${plural(a.broken, "mailbox", "mailboxes")} we can't read, so nothing sends from ${a.broken === 1 ? "it" : "them"}.`, href: sending, label: "Reconnect" }] : []),
    ...(a.paused ? [{ key: "paused", tone: "danger" as const, text: `${plural(a.paused, "mailbox", "mailboxes")} paused.`, href: `${base}/sending`, label: "Open Sending today" }] : []),
    ...(replies.needs ? [{ key: "replies", tone: replies.late ? ("warning" as const) : ("info" as const), text: needsLine(replies.needs, replies.late), href: `${base}/replies`, label: "Open Replies" }] : []),
    ...(a.ready ? [{ key: "ready", tone: "info" as const, text: `${plural(a.ready, "lead")} ready to approve, each with its first email.`, href: base, label: "Open the runs" }] : []),
    ...(queue.total ? [{ key: "review", tone: "info" as const, text: `${plural(queue.total, "draft")} to review.`, href: `${base}/review`, label: "Open To review" }] : []),
    ...(a.seed_due ? [{ key: "seeds", tone: "warning" as const, text: `A seed test is due for ${plural(a.seed_due, "mailbox", "mailboxes")}.`, href: `${sending}#seed-tests-title`, label: "Record a seed test" }] : []),
    // Task R6f-3 fix round (EN502 M1): Health words for any member of Trifecta's own account, not only its owners (System health is the
    // platform owners'). Acceptable: outreach_attention reads only this account's own domains', mailboxes' and light checks' problems and
    // the platform's imports, whose words name no client (health_privacy.test.sql pins those kinds)
    ...a.problems.map((words, i) => ({ key: `problem-${i}`, tone: "warning" as const, text: words, href: sending, label: "Open Sending settings" })),
  ];
  return { clientId, name: client.name, stopped: a.stopped, admin: powers.admin, lines };
}
