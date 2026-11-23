import { Circle, CircleAlert, CircleCheck, type LucideIcon, Mail, Phone, PhoneOff, UsersRound } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { WinbackStart } from "@/components/winback-start";
import { canManageBilling, getClient, getClientPowers, getDemoClient, getMemberRoles, param, parseId } from "@/lib/data/load";
import { DEMO_WORDS } from "@/lib/demo/words";
import { formatCount } from "@/lib/format";
import { runningWords, winbackStart } from "@/lib/outreach/review-rules";
import { previewSentence, WINBACK_PRESETS, type WinbackSplit, winbackPreview, winbackRunning } from "@/lib/outreach/winback";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Win-back" };

// Win-back setup (Task R6a-8; lead engine spec rev 8 "Win-back audiences"; drawn first: design/mocks/r6/winback-setup.html): pick one of the
// four audiences (?audience=<key>, so a link opens the same one) and see the split, counted through the person's own session
// (winback_preview: members of the client, the campaigns module). Only customers with email marketing consent are emailed (EN426 Q9); the
// others with a phone and no Do not disturb for calls are the call list; the rest can't be reached (fix round 1, EN455 I3). A count that
// fails shows the mock's "couldn't count" state (M2). Task R6b-4 (EN428 C17; carry C222): owners and admins Start the win-back for the
// emailable customers (R6b-2's startWinbackAction); more than 10,000, or nobody, and Start is off with the reason in words.
export default async function WinbackPage({ params, searchParams }: PageProps<"/clients/[clientId]/win-back">) {
  const client = await getClient(parseId((await params).clientId));
  if (!(await moduleOn(client.id, "campaigns"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const audience = param((await searchParams).audience);
  const [powers, demo] = await Promise.all([getClientPowers(client.id), getDemoClient(client.id)]);
  const chosen = WINBACK_PRESETS.find((preset) => preset.key === audience);
  // fix round 1 (EN467, B2): a win-back still running is said, and Start stays off, from the page's first draw
  // merge gate (EN469, N1): its words here, the day in the client's zone
  const now = chosen && powers.admin ? await winbackRunning(await createServerSupabase(), client.id).catch(() => null) : null;
  const running = now ? { workflowId: now.workflowId, words: runningWords(now.startedAt, now.enrolled, client.timezone) } : null;
  let split: WinbackSplit | null = null;
  let failed = false;
  if (chosen) {
    try {
      split = await winbackPreview(await createServerSupabase(), client.id, chosen.filter);
    } catch {
      failed = true; // the error's code is logged by winbackPreview; the screen says it in words
    }
  }
  const tiles: [LucideIcon, string, number][] = split
    ? [[UsersRound, "Match", split.match], [Mail, "Can be emailed", split.emailable], [Phone, "Call list", split.callList], [PhoneOff, "Can't reach", split.unreachable]]
    : [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Win-back" intro="Email past customers who said yes to marketing email, and call the others who can take a call." />
      <section aria-labelledby="winback-audiences" className="flex flex-col gap-3">
        <h2 id="winback-audiences" className="section-title">Pick an audience</h2>
        <ul aria-label="Audiences" className="grid gap-3 md:grid-cols-2">
          {WINBACK_PRESETS.map((preset) => {
            const on = preset.key === chosen?.key;
            const Mark = on ? CircleCheck : Circle;
            return (
              <li key={preset.key}>
                <Link
                  href={`/clients/${client.id}/win-back?audience=${preset.key}`}
                  aria-current={on ? "true" : undefined}
                  className={cn("card flex h-full items-start gap-3 p-4 transition-colors hover:bg-accent", on && "border-primary shadow-[0_0_0_1px_var(--primary)]")}
                >
                  <Mark aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-semibold">{preset.name}</span>
                    <span className="meta">{preset.does}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      {split ? (
        <section aria-labelledby="winback-reach" className="card flex flex-col gap-4 p-5">
          <h2 id="winback-reach" className="section-title">Who it reaches</h2>
          <p className="text-[1.0625rem] leading-7 font-medium">{previewSentence(split)}</p>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tiles.map(([Icon, label, count]) => (
              <div key={label} className="flex flex-col gap-1 rounded-lg border px-4 py-3">
                <dt className="meta flex items-center gap-1.5">
                  <Icon aria-hidden="true" className="size-4" />
                  {label}
                </dt>
                <dd className="text-2xl font-semibold tabular-nums">{formatCount(count)}</dd>
              </div>
            ))}
          </dl>
          {/* DS-10 (C551): a typed demo client emails no one: no Start, for every role, and the reason in its place */}
          {demo ? (
            <p className="meta">{DEMO_WORDS.noLive}</p>
          ) : powers.admin ? (
            <WinbackStart clientId={client.id} audience={chosen!.name} filter={chosen!.filter} emailable={split.emailable} why={winbackStart(split.emailable).why} running={running} />
          ) : (
            <p className="meta">Owners and admins start a win-back.</p>
          )}
          <p className="meta">
            {split.match === 0
              ? "No customer fits this audience yet. Visits come from completed appointments, deals from Deals, replies from Conversations."
              : "Win-back emails go only to customers who said yes to marketing email. The call list holds the others who have a phone number and have not asked for no calls. Can't reach: no email permission and no phone number you may call."}
          </p>
        </section>
      ) : failed ? (
        <section role="alert" className="card flex items-start gap-3 p-5">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div className="flex flex-col gap-0.5">
            <p className="font-medium">{"We couldn't count this audience."}</p>
            <p className="meta">Try again in a moment.</p>
          </div>
        </section>
      ) : (
        <EmptyState icon={UsersRound} title="No audience picked yet">
          Pick an audience to see how many customers it reaches.
        </EmptyState>
      )}
    </div>
  );
}
