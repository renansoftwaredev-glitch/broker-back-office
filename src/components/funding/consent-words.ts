// The "Consent and permissions" card's rules (Task F1-7, funding spec §7): pure, over what loadFundingConsents (F1-1) gives. Server code
// only (describeScope is the document link's own scope wording): the page turns these into plain props for the card.
import type { ConsentInForce, GivenAuthorization } from "@/lib/data/funding-consents";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { describeScope } from "@/lib/vault/link";

// Every channel and purpose, in the opt-outs' order (emails, texts, calls). Funding is never offered by text (funding-offer-policy), so a
// marketing text has no "other funding" in its name.
const LINES: [channel: string, purpose: string, label: string][] = [
  ["email", "transactional", "Emails about their file"],
  ["email", "marketing", "Emails about other funding"],
  ["sms", "transactional", "Texts about their file"],
  ["sms", "marketing", "Marketing texts"],
  ["voice", "transactional", "Calls about their file"],
  ["voice", "marketing", "Calls about other funding"],
];
const STATE: Record<string, ConsentState> = { granted: "Agreed", revoked: "Stopped" };

export type ConsentState = "Agreed" | "Stopped" | "Not recorded";
export type ConsentLine = { key: string; label: string; state: ConsentState; since: string | null; source: string | null; evidence: string | null };

/** All six rows, each with the consent in force (since when, how, the evidence) or "Not recorded". */
export function consentLines(consents: ConsentInForce[]): ConsentLine[] {
  return LINES.map(([channel, purpose, label]) => {
    const c = consents.find((x) => x.channel === channel && x.purpose === purpose);
    return { key: `${channel}/${purpose}`, label, state: (c && STATE[c.status]) ?? "Not recorded", since: c?.since ?? null, source: c?.source ?? null, evidence: c?.evidence ?? null };
  });
}

export const NAMED_LENDER = "a named lender";
const FEE_LINE = `${LINK_COPY.scopeFee}: `;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const said = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

// A lender grant's lenders: each by the name the client was shown (lender_names, matched to lender_ids as the link matches them), else as
// the member reads it now, else "a named lender"; never the class sentence (review M2)
function lenderNames(scope: Record<string, unknown>, lenders: ReadonlyMap<number, string>): string {
  const ids = list(scope.lender_ids);
  const shown = list(scope.lender_names);
  const each =
    ids.length > 0
      ? ids.map((id, i) => (ids.length === shown.length ? said(shown[i]) : null) ?? (typeof id === "number" ? lenders.get(id) : undefined) ?? NAMED_LENDER)
      : shown.map((name) => said(name) ?? NAMED_LENDER);
  return each.length > 0 ? each.join(", ") : NAMED_LENDER;
}

/**
 * An authorization's scope in words. Sharing with lenders (§7.4): "Business lenders <business> chooses with you" for a class grant (no
 * lender named), each lender by name for a lender grant; then, for every kind, the rest of the scope as the client's link said it (fail
 * closed: a scope that cannot be said in full adds nothing). The fee is money data: without money access its line says so, with no fee
 * words (review I1, as the deal page hides it).
 */
export function scopeWords(grant: Pick<GivenAuthorization, "kind" | "scope">, viewer: { business: string; money: boolean; lenders: ReadonlyMap<number, string> }): string[] {
  const view = describeScope(grant.scope, grant.kind);
  const all = view ? [...view.details, ...view.figures].map((l) => `${l.label}: ${l.value}`) : [];
  const lines = viewer.money ? all : all.map((l) => (l.startsWith(FEE_LINE) ? `${FEE_LINE}shown to people with money access` : l));
  if (grant.kind !== "data_sharing") return lines;
  const lenderLine = `${LINK_COPY.scopeLenderNames}: `;
  const named = Object.hasOwn(grant.scope, "lender_ids") || Object.hasOwn(grant.scope, "lender_names");
  return [named ? lenderNames(grant.scope, viewer.lenders) : `Business lenders ${viewer.business} chooses with you`, ...lines.filter((l) => !l.startsWith(lenderLine))];
}

export const OPT_OUT_KEYS = ["emails", "texts", "calls", "sharing"] as const;
export type OptOutKey = (typeof OPT_OUT_KEYS)[number];

/**
 * Which opt-outs are already in force, so their buttons hide: emails once email marketing in force is stopped; texts or calls once Do not
 * disturb is on for the channel and no consent on it stands as agreed; sharing while no sharing grant is in force (nothing to stop).
 */
export function optOutsDone(consents: ConsentInForce[], dnd: string[], authorizations: Pick<GivenAuthorization, "kind" | "inForce">[]): Record<OptOutKey, boolean> {
  const quiet = (channel: string) => dnd.includes(channel) && !consents.some((c) => c.channel === channel && c.status === "granted");
  return {
    emails: consents.some((c) => c.channel === "email" && c.purpose === "marketing" && c.status === "revoked"),
    texts: quiet("sms"),
    calls: quiet("voice"),
    sharing: !authorizations.some((a) => a.kind === "data_sharing" && a.inForce),
  };
}

export type OptOutWords = { label: string; title: string; body: string; action: string; done: string };

export const NO_SHARING = "No sharing with lenders was agreed.";

/** The line an opt-out in force shows instead of its button: "stopped" only for what was given and ended (review M3). */
export const doneLine = (key: OptOutKey, words: OptOutWords, authorizations: Pick<GivenAuthorization, "kind">[]): string =>
  key === "sharing" && !authorizations.some((a) => a.kind === "data_sharing") ? NO_SHARING : words.done;

/** Each opt-out's button, its confirm (what stops, in plain words) and the line after it is recorded. */
export function optOutWords(key: OptOutKey, name: string): OptOutWords {
  switch (key) {
    case "emails":
      return {
        label: "Stop emails about other funding",
        title: `Stop emails about other funding to ${name}?`,
        body: "No more emails about other funding go to them. Emails about their own file still go.",
        action: "Stop these emails",
        done: "Emails about other funding are stopped.",
      };
    case "texts":
      return {
        label: "Stop texts",
        title: `Stop texts to ${name}?`,
        body: "No more texts go to them, status updates included. Do not disturb turns on for texts.",
        action: "Stop texts",
        done: "Texts are stopped.",
      };
    case "calls":
      return {
        label: "Stop calls",
        title: `Stop calls to ${name}?`,
        body: "No more calls go to them, about their file or anything else. Do not disturb turns on for calls.",
        action: "Stop calls",
        done: "Calls are stopped.",
      };
    case "sharing":
      return {
        label: "Stop sharing with lenders",
        title: `Stop sharing ${name}'s file with lenders?`,
        body: "Every permission they gave to share their file with lenders ends now. To share again, they agree again on a new link.",
        action: "Stop sharing",
        done: "Sharing with lenders is stopped.",
      };
  }
}
