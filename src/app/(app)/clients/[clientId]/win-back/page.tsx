import { Circle, CircleCheck, type LucideIcon, Mail, Phone, UsersRound } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, param, parseId } from "@/lib/data/load";
import { formatCount } from "@/lib/format";
import { previewSentence, WINBACK_PRESETS, winbackPreview } from "@/lib/outreach/winback";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Win-back" };

// Win-back setup (Task R6a-8; lead engine spec rev 8 "Win-back audiences"; drawn first: design/mocks/r6/winback-setup.html): pick one of the
// four audiences (?audience=<key>, so a link opens the same one) and see the split, counted through the person's own session
// (winback_preview: members of the client, the campaigns module). Only customers with email marketing consent are emailed (EN426 Q9); the
// rest are the call list. The Start button is R6b-4's, on R6b-2's startWinback (EN428 C17).
export default async function WinbackPage({ params, searchParams }: PageProps<"/clients/[clientId]/win-back">) {
  const client = await getClient(parseId((await params).clientId));
  if (!(await moduleOn(client.id, "campaigns"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const audience = param((await searchParams).audience);
  const chosen = WINBACK_PRESETS.find((preset) => preset.key === audience);
  const split = chosen ? await winbackPreview(await createServerSupabase(), client.id, chosen.filter) : null;
  const tiles: [LucideIcon, string, number][] = split ? [[UsersRound, "Match", split.match], [Mail, "Can be emailed", split.emailable], [Phone, "Call list", split.callList]] : [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Win-back" intro="Email past customers who said yes to marketing email. Call the rest." />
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
          <dl className="grid gap-3 sm:grid-cols-3">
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
          <p className="meta">
            {split.match === 0
              ? "No customer fits this audience yet. Visits come from completed appointments, deals from Deals, replies from Conversations."
              : "Win-back emails go only to customers who said yes to marketing email. Everyone else in the audience is on the call list: no permission, no email address, asked not to be emailed, or an address that bounced."}
          </p>
        </section>
      ) : (
        <EmptyState icon={UsersRound} title="No audience picked yet">
          Pick an audience to see how many customers it reaches.
        </EmptyState>
      )}
    </div>
  );
}
