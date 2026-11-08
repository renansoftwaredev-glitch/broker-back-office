import type { ReactNode } from "react";
import { Collapsible } from "@/components/collapsible";
import { Details } from "@/components/contact-sections";
import { ConsentOptOuts } from "@/components/funding/consent-opt-outs";
import { RevokeGrant } from "@/components/funding/link-panel";
import { type ConsentState, consentLines, doneLine, OPT_OUT_KEYS, optOutsDone, optOutWords, scopeWords } from "@/components/funding/consent-words";
import { Chip, type ChipTone } from "@/components/ui/chip";
import type { FundingConsents } from "@/lib/data/funding-consents";
import { formatDateTime, humanize } from "@/lib/format";

const TONE: Record<ConsentState, ChipTone> = { Agreed: "success", Stopped: "warning", "Not recorded": "neutral" };

export type ShownText = { title: string; body: string };

// The "Consent and permissions" card on a funding client's contact page (Task F1-7, funding spec §7): for each channel and purpose the
// consent in force, since when, how and the evidence; then the contact's other rules (Task F1-7b: the consent history, Record consent and
// Do not disturb, which the page's Contact rules holds for other packs); then every permission the contact gave, with its scope in words
// (§7.4), the text's version, given on, revoked on, the text exactly as they were shown it, and Revoke while it is in force (Task F1-7b:
// the page's Authorizations given list is not drawn for a funding contact); then the four opt-outs. Read with the member's own session
// (loadFundingConsents). Every member who reaches this page may use the opt-outs: the actions check only the session, access to the client
// and MFA, as the page does. A server component: a fee line left out for a member without money access never reaches the browser.
export function ConsentCard({ contactId, name, business, money, lenders, timeZone, ledger, dnd, texts, rules }: {
  contactId: number;
  name: string;
  business: string;
  money: boolean; // the member's money power (client_powers): the fee shows only with it
  lenders: ReadonlyMap<number, string>; // the names of the lenders the grants name by id, as the member reads them
  timeZone: string;
  ledger: FundingConsents;
  dnd: string[]; // the channels Do not disturb is on for
  texts: Map<number, ShownText>;
  rules: ReactNode; // the consent history, Record consent and Do not disturb, drawn by the page
}) {
  const when = (iso: string) => formatDateTime(iso, timeZone);
  const done = optOutsDone(ledger.consents, dnd, ledger.authorizations);
  return (
    <>
      <h3 className="text-sm font-semibold">Messages and calls</h3>
      <ul aria-label="Consent by channel" className="flex flex-col divide-y">
        {consentLines(ledger.consents).map((line) => (
          <li key={line.key} className="flex flex-col gap-2 py-3 first:pt-0">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="text-sm font-medium">{line.label}</span>
              <Chip tone={TONE[line.state]}>{line.state}</Chip>
            </div>
            {line.since && (
              <Details
                items={[
                  ["Since", when(line.since)],
                  ["How", line.source ? humanize(line.source) : "Not recorded"],
                  ["Evidence", line.evidence ?? "None recorded"],
                ]}
              />
            )}
          </li>
        ))}
      </ul>
      {/* the rules' buttons are phone action buttons here: 44 px tall (§17.7), as the opt-outs' */}
      <div className="flex flex-col gap-3 max-md:[&_button]:h-11">{rules}</div>

      <h3 className="border-t pt-4 text-sm font-semibold">Permissions given</h3>
      {ledger.authorizations.length === 0 ? (
        <p className="meta">No permissions given yet.</p>
      ) : (
        <ul aria-label="Permissions given" className="flex flex-col divide-y">
          {ledger.authorizations.map((grant) => {
            const scope = scopeWords(grant, { business, money, lenders });
            const text = grant.textId === null ? undefined : texts.get(grant.textId);
            const version = grant.version === null ? "Not recorded" : `Version ${grant.version}`;
            return (
              <li key={grant.id} className="flex flex-col gap-2 py-3 first:pt-0">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="text-sm font-medium">{grant.label}</span>
                  <Chip tone={grant.inForce ? "success" : "neutral"}>{grant.inForce ? "In force" : "Revoked"}</Chip>
                </div>
                <Details
                  items={[
                    ...(scope.length > 0
                      ? [
                          [
                            "Scope",
                            <ul key="scope" className="flex flex-col gap-1">
                              {scope.map((s) => (
                                <li key={s}>{s}</li>
                              ))}
                            </ul>,
                          ] as [string, ReactNode],
                        ]
                      : []),
                    ["Text", version],
                    ["Given on", when(grant.givenOn)],
                    ["Revoked on", grant.revokedOn ? when(grant.revokedOn) : "Not revoked"],
                  ]}
                />
                {text && grant.version !== null && (
                  <Collapsible flat title={`The text as shown, version ${grant.version}`} label={`The text as shown, version ${grant.version}, ${grant.label}, given ${when(grant.givenOn)}`}>
                    <article className="flex flex-col gap-1 text-sm">
                      <p className="font-medium [overflow-wrap:anywhere]">{text.title}</p>
                      <p className="whitespace-pre-line [overflow-wrap:anywhere]">{text.body}</p>
                    </article>
                  </Collapsible>
                )}
                {/* only while in force: a revoked permission has nothing to revoke, so no empty status line and no gap (C436, F1-7b review M2) */}
                {grant.inForce && (
                  <div className="flex flex-col gap-2 text-sm max-md:[&_button]:h-11">
                    <RevokeGrant id={grant.id} label={grant.label} inForce />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <ConsentOptOuts
        contactId={contactId}
        items={OPT_OUT_KEYS.map((key) => {
          const words = optOutWords(key, name);
          return { key, words, done: done[key] ? doneLine(key, words, ledger.authorizations) : null };
        })}
      />
    </>
  );
}
