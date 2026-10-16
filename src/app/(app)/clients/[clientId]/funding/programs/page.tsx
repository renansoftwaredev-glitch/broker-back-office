import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { LoadLenderDirectory } from "@/components/funding/lender-form";
import { ProgramCard, type ProgramCardData } from "@/components/funding/program-card";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { canManageBilling, getClient, getClientPowers, getMemberRoles, one, parseId, rows } from "@/lib/data/load";
import { loadBroker } from "@/lib/data/lenders";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { figureWords, packAnswers, PROGRAM_WORDS, readGates, readQuestions } from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";
import { rankPrograms } from "@/lib/funding/programs";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Programs" };

// The program hub of a funding client (Funding Task 22, spec §5.2): every lender program loaded from the research, in three groups by
// their entry gates against the broker's computed figures, "Open now", "Gates not published" and "Not yet" (each gap in words, no
// score), programs covering more of the funding pack's products first. Each card has its application pack. Funding clients only; any
// other client gets a 404. Owners and admins load the programs (Task 21's loadLenderDirectory, carry 1). The lender hub must be on the
// client's plan (plans spec §9.4): otherwise the locked page. Task 98-3d: the page says once, at the top, what starting an application
// does (the cards no longer repeat it), and an empty "Open now" says what to do.
export default async function ProgramsPage({ params }: PageProps<"/clients/[clientId]/funding/programs">) {
  const client = await getClient(parseId((await params).clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "lender_hub"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const supabase = await createServerSupabase();
  const mine = { client_id: client.id };
  const [powers, broker, programRows] = await Promise.all([
    getClientPowers(client.id),
    loadBroker(supabase, client.id, localDate(new Date(), client.timezone)),
    supabase
      .from("lender_programs")
      .select(
        "id, key, name, url, verified_on, gates, products, reply_hours, reply_text, reply_source, method, questions, opportunity_id, lenders!lender_programs_client_id_lender_id_fkey(name, status, lender_agreements(status))",
      )
      .match(mine)
      .order("name"),
  ]);
  const programs = rows(programRows, "load the programs");
  const dealIds = programs.flatMap((p) => (p.opportunity_id === null ? [] : [p.opportunity_id]));
  const deals =
    dealIds.length === 0
      ? []
      : rows(await supabase.from("opportunities").select("id, pipeline_stages(key, name)").match(mine).in("id", dealIds), "load the application deals");
  const stageOf = new Map(deals.map((d) => [d.id, one(d.pipeline_stages)]));

  const facts = { ...broker, values: broker.values.filter((v) => v.disposed_at === null) };
  const cards = programs.map((p): ProgramCardData => {
    const lender = one(p.lenders);
    const stage = p.opportunity_id === null ? null : stageOf.get(p.opportunity_id);
    return {
      id: p.id,
      key: p.key,
      name: p.name,
      lender: lender?.name ?? "",
      lenderStatus: (lender?.status ?? "prospect") as LenderStatus,
      hasActiveAgreement: lender?.lender_agreements.some((a) => a.status === "active") ?? false,
      url: p.url,
      verified_on: p.verified_on,
      products: p.products,
      reply_hours: p.reply_hours,
      reply_text: p.reply_text,
      reply_source: p.reply_source,
      method: p.method,
      gaps: [],
      answers: packAnswers(readQuestions(p.questions), facts),
      deal: p.opportunity_id !== null && stage ? { id: p.opportunity_id, stageKey: stage.key, stageName: stage.name } : null,
    };
  });
  const { open, notPublished, notYet } = rankPrograms(
    cards.map((card, i) => ({ card, name: card.name, products: card.products, gates: readGates(programs[i]!.gates) })),
    broker.figures,
    [...FUNDING_PRODUCTS],
  );
  const kit = broker.kit.filter((d) => d.status === "stored").map((d) => ({ id: d.id, file_name: d.file_name }));
  const group = (list: ProgramCardData[], none: ReactNode) =>
    list.length === 0 ? (
      none
    ) : (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
        {list.map((p) => (
          <ProgramCard key={p.id} clientId={client.id} timeZone={client.timezone} canOpen={powers.vault} kit={kit} program={p} />
        ))}
      </div>
    );

  const profile = <AppLink href={`/clients/${client.id}/funding/profile`}>broker profile</AppLink>;
  const none = <p className="meta">{PROGRAM_WORDS.none}</p>;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Programs"
        intro={PROGRAM_WORDS.intro}
        meta={
          <>
            <span className="text-foreground">Your figures: {figureWords(broker.figures)}.</span> Computed from the deals, submissions and lenders here, never
            typed; the rest is on the {profile}.
          </>
        }
        actions={powers.admin && <LoadLenderDirectory clientId={client.id} compact />}
      />
      {programs.length === 0 && <p className="card meta px-5 py-4">No programs yet.{powers.admin ? " Load them from the research with the button above." : " An owner or admin loads them from the research."}</p>}
      {programs.length > 0 && (
        <>
          <Section id="open" title={PROGRAM_WORDS.open}>
            {group(
              open.map((r) => r.card),
              <div className="flex flex-col gap-1 rounded-md bg-surface-2 px-4 py-3">
                <p className="font-medium">{PROGRAM_WORDS.noneOpen}</p>
                <p className="meta">
                  {notYet.length > 0 ? `The ${notYet.length === 1 ? "program" : `${notYet.length} programs`} under Not yet each say what is missing. ` : ""}
                  Gates that read your figures change once the {profile} or the funded deals here do.
                </p>
              </div>,
            )}
          </Section>
          <Section id="not-published" title={PROGRAM_WORDS.notPublished}>
            {group(notPublished.map((r) => r.card), none)}
          </Section>
          <Section id="not-yet" title={PROGRAM_WORDS.notYet}>
            {group(notYet.map((r) => ({ ...r.card, gaps: r.gaps })), none)}
          </Section>
        </>
      )}
    </div>
  );
}
