import { notFound } from "next/navigation";
import { FundingOnly } from "@/components/funding-only";
import { Collapsible } from "@/components/collapsible";
import { AuthorizationTextForm, type LatestText } from "@/components/funding/authorization-text-form";
import { SettingsHead } from "@/components/page-header";
import { canManageBilling, getClient, getMemberRoles, parseId, rows } from "@/lib/data/load";
import { dayWords, formatDateTime } from "@/lib/format";
import { AUTH_KIND_LABELS, AUTH_KINDS, type AuthKind, isFundingPack } from "@/lib/funding/authorizations";
import { getFeeAgreement } from "@/lib/funding/fee-agreement-server";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Authorization settings" };

const review = (on: string | null) => (on ? `Counsel reviewed on ${dayWords(on)}` : "Not reviewed");

// Funding and credit-repair clients only (ruling FR7); owners and admins read, owners publish. Anyone else gets a 404, as for a page that
// does not exist; the database refuses a publish by anyone but an owner as well. One section per kind, in the link's order: its latest
// version, and every published version, read-only.
export default async function AuthorizationSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/authorizations">) {
  const client = await getClient(parseId((await params).clientId));
  const roles = await getMemberRoles();
  if (!isFundingPack(client.pack_key)) return <FundingOnly clientId={client.id} what="Authorization texts" />;
  if (!canManageBilling(roles, client.agency_id)) notFound();
  const owner = roles.some((member) => member.agency_id === client.agency_id && member.role === "owner");

  const supabase = await createServerSupabase();
  const texts = rows(
    await supabase
      .from("authorization_texts")
      .select("id, kind, version, title, body, body_sha256, counsel_reviewed_on, created_at")
      .eq("client_id", client.id)
      .order("version", { ascending: false }),
    "load the authorization texts",
  );
  // F2-B (§5.2 (a)): the fee agreement is the broker's published one (broker P0 Task 13), word for word, shown apart and never edited
  // here; its per-client texts carry the hash of a published version, and a fee text published here is another fee's
  const agreement = await getFeeAgreement();
  const agreementHashes = new Set((agreement?.history ?? []).map((hex) => `\\x${hex}`)); // a bytea column reads as "\x" and its hex
  const isAgreement = (text: (typeof texts)[number]) => text.kind === "fee_terms" && agreementHashes.has(String(text.body_sha256));
  const versions = (kind: AuthKind) => texts.filter((text) => text.kind === kind && !isAgreement(text));
  const latest: Partial<Record<AuthKind, LatestText>> = {};
  for (const kind of AUTH_KINDS) {
    const top = versions(kind)[0];
    if (top) latest[kind] = { version: top.version, title: top.title, body: top.body };
  }
  const published = (text: (typeof texts)[number]) => `Published ${formatDateTime(text.created_at, client.timezone)} · ${review(text.counsel_reviewed_on)}`;

  return (
    <div className="flex flex-col gap-6">
      <SettingsHead
        slug="authorizations"
        intro={`The exact words a client agrees to on their document link. Each publish adds a new version; a published version never changes.${owner ? "" : " Only owners publish."}`}
      />
      {owner && <AuthorizationTextForm clientId={client.id} latest={latest} />}
      {AUTH_KINDS.map((kind) => {
        const list = versions(kind);
        return (
          <section key={kind} aria-labelledby={`authorization-${kind}`} className="card flex flex-col gap-3 p-5">
            <h2 id={`authorization-${kind}`} className="section-title">{AUTH_KIND_LABELS[kind]}</h2>
            <p className="meta">{list[0] ? `Version ${list[0].version} · ${published(list[0])}` : "Not published yet"}</p>
            {kind === "fee_terms" && (
              <p className="meta">{`A text published here is for Another fee.${agreement ? " The fee agreement has its own text, below." : " No fee agreement published yet."}`}</p>
            )}
            {kind === "fee_terms" && agreement && (
              <article aria-labelledby="authorization-fee-agreement" className="flex flex-col gap-1 rounded-md border bg-surface-2 px-4 py-3">
                <h3 id="authorization-fee-agreement" className="font-medium">
                  {`Fee agreement, version ${agreement.terms.agreement_version}`}
                </h3>
                <p className="meta">The fee agreement, word for word. It cannot be edited here.</p>
                <Collapsible title="Read the agreement" flat>
                  <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{agreement.body}</p>
                </Collapsible>
              </article>
            )}
            {list.length > 0 && (
              <Collapsible title={`Published versions (${list.length})`} flat>
                <div className="flex flex-col gap-5">
                  {list.map((text) => (
                    <article key={text.id} aria-labelledby={`authorization-text-${text.id}`} className="flex flex-col gap-1">
                      <h3 id={`authorization-text-${text.id}`} className="font-medium [overflow-wrap:anywhere]">Version {text.version}: {text.title}</h3>
                      <p className="meta">{published(text)}</p>
                      <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text.body}</p>
                    </article>
                  ))}
                </div>
              </Collapsible>
            )}
          </section>
        );
      })}
    </div>
  );
}
