// The funding deal page's Missing band (F1-6b, spec §14.3, §15.2, §17.1 item 3), the approvals Cancel reminders stops, and the application's
// one record (C433, C428). Pure: the page loads the rows; this reads them. Dates leave as the client's own calendar days.
import { contactName } from "@/lib/contacts/phone";
import { dayIn, dayWords } from "@/lib/format";
import { isItemKey, itemOf, staffTitle } from "@/lib/funding/items";
import type { WantedItem } from "@/lib/funding/missing";
import { ownerShare } from "@/lib/funding/submissions";
import { localDate } from "@/lib/time";
import type { VaultClass } from "@/lib/vault/files";

// `open`: on a link still open (Task F1-11 part B: the requests an email sent now lists); `linkId`, `linkMade`: that link and when it was made
// (fix round 1, B2: an email reads one link, the newest that asks). F2-J fix round 1 (EN944, 1): `owner`, the first name of the other owner
// whose own link it is on (their photo ID): never the applicant's to upload, and no email of the applicant's reads it; `ownerId`, that
// owner's id (F2-L, C588 (e): two owners can share a first name)
export type BandRequest = {
  itemKey: string | null;
  stipId: number | null;
  status: string;
  createdAt: string;
  receivedAt: string | null;
  open: boolean;
  linkId: number;
  linkMade: string;
  owner?: string;
  ownerId?: number;
};
// the deal's stips not cleared; `ended`: its submission ended (submissionEnded): never asked, and the email leaves it out (EN747, N1, N3);
// `lender`: the lender that asked it, by name (F1-11 part B, M1: the card names a lender whose ask is not on the link)
export type BandStip = { id: number; itemKey: string | null; status: string; title?: string; ended?: boolean; lender?: string };
// What a card's button sends through the Send dialog (§15.2): a lender's conditions asked through their stips (every open one of the item,
// across lenders: stips_ask_client, then one email); a catalogue item through a link that asks for it, then the documents email; an item
// already asked, the email again (Remind). Task F1-11 part B (C480, F1-2j's review M2): Remind's `template` is the one the approval sends,
// and `values` what the send fills in it from the link (none when no open link's request of the key is known: the dialog's own then)
export type Ask =
  | { kind: "stip"; stipIds: number[]; key: string }
  | { kind: "document"; key: string; title: string; class: VaultClass }
  | { kind: "remind"; template: "documents_missing" | "stip_requested"; key: string; values: Record<string, string> }
  // F2-B: the fee agreement's one button, Ask Dana, asked or not (fee_agreement_ask, then fee_agreement_ready)
  | { kind: "fee_agreement" };
// `note`: a line the Send dialog adds (M8: a Remind for a lender's title-only item names every open one on the link). F2-C2: `owners`, on
// the owners' signature card, each owner who has not signed, with their state and whether they can be asked now (Ask Luis)
export type BandOwner = { id: number; first: string; name: string; email: string | null; asked: boolean; line: string; canAsk: boolean };
// F2-H fix round 1 (EN933, 1, 6): `apply`, an item only the applicant's link asks (the identity numbers always): the line goes on to point at
// the application's link in Apply (APPLY_POINTER, a link to it), where Send the application or Copy link hands it out
export type BandCard = { id: string; title: string; line: string; ask: Ask | null; note: string | null; owners?: BandOwner[]; apply?: boolean };
export const APPLY_POINTER = { link: "the application's link in Apply", after: " asks for them" } as const;
// Fix round 1 (EN729, I3): every catalogue item not asked yet, asked in one press: one link that asks for them all, one approval and one
// email that counts them ("5 of 5"); never one link and one email chain per item. Task F1-10 (C464): the same for the lenders' conditions
// not asked yet, in a press of their own (askClientForStips: one link, one approval, one chain that counts them). Fix round 1 (EN745, M2):
// an item's every open condition, across lenders (`ids`), under the item's own key
export type AskStip = { ids: number[]; key: string; title: string };
export type AskAll = { documents: { key: string; title: string; class: VaultClass }[]; stips: AskStip[] };

const GIVEN = ["received", "accepted", "done"];
type LinkRow = { id: number; created_at: string; state: string; document_requests: { status: string; item_key?: string | null; stip_id?: number | null; created_at?: string; received_at?: string | null }[] };
/**
 * The requests the band and missingItems read (fix round 1, EN729, I2): every request of an open link; on a link turned off or expired,
 * only the ones received, accepted or given, which are on the deal wherever they sit. One still waiting there is not asked any more: no
 * Remind can reach it (the approval needs an open link that asks), so the item goes back to not asked and is asked again on a new link.
 */
export const bandRequests = (links: LinkRow[]): BandRequest[] =>
  links.flatMap((l) =>
    l.document_requests
      .filter((q) => l.state === "active" || GIVEN.includes(q.status))
      .map((q) => ({ itemKey: q.item_key ?? null, stipId: q.stip_id ?? null, status: q.status, createdAt: q.created_at ?? "", receivedAt: q.received_at ?? null, open: l.state === "active", linkId: l.id, linkMade: l.created_at })),
  );

const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const waits = (r: BandRequest) => r.status === "needed" || r.status === "replace";

/**
 * F2-J fix round 1 (ruling EN944, 1): once the applicant's own photo ID is in (received or accepted on a link of hers) and nothing of the
 * key waits on her links (a lender's condition of it asked of her included), the item waits on the other owners who sign, each asked on
 * their own link with their signature: their first names (the ones asked there, else every other owner). Never the applicant's to upload
 * or be reminded of. [] for any other item, or while a person has a file to accept.
 */
export function idsOfOthers(item: Pick<WantedItem, "key" | "stipId" | "state">, requests: readonly BandRequest[], owners: readonly OwnerRow[]): string[] {
  if (item.key !== "owner_id" || item.stipId !== null || !["not_asked", "asked", "replace"].includes(item.state)) return [];
  const mine = requests.filter((r) => r.itemKey === "owner_id");
  const hers = mine.filter((r) => r.owner === undefined);
  if (hers.some(waits) || !hers.some((r) => r.stipId === null && GIVEN.includes(r.status))) return [];
  const asked = [...new Set(mine.flatMap((r) => (r.owner !== undefined && waits(r) ? [r.owner] : [])))];
  // F2-K (C585 (1)): never an owner whose own ID is in; F2-L (C588 (e)): matched by the owner's id, not the first name
  const given = new Set(mine.flatMap((r) => (r.ownerId !== undefined && GIVEN.includes(r.status) ? [r.ownerId] : [])));
  return asked.length > 0 ? asked : owners.filter((o) => !o.applicant && !given.has(o.id)).map(ownerFirst);
}
const ownerFirst = (o: Pick<OwnerRow, "first" | "name">) => o.first || o.name;

/**
 * F2-J fix round 1 (EN944, 1): each other owner's own link asks for their own photo ID, so its owner_id requests are the file's too, named by
 * whose link they sit on (`links`: the deal's links that are not the file's). F2-K (C585 (1)): only a link someone was handed (`handedOut`,
 * deal_links_handed_out, F2-H's rule): one made and never handed out asks nothing yet.
 */
export function ownerIdRequests(
  links: readonly (LinkRow & { contact_id: number | null })[],
  owners: readonly OwnerRow[],
  handedOut: readonly number[],
): BandRequest[] {
  return links
    .filter((l) => handedOut.includes(l.id))
    .flatMap((l) => {
      const owner = owners.find((o) => o.id === l.contact_id);
      return bandRequests([{ ...l, document_requests: l.document_requests.filter((q) => q.item_key === "owner_id" && q.stip_id == null) }]).map((r) => ({
        ...r,
        owner: owner ? ownerFirst(owner) : "the other owner",
        ...(owner && { ownerId: owner.id }),
      }));
    });
}
const SENT = ["received", "sent_to_lender"]; // a condition whose file the client sent: its request no longer waits (client_message_link_items)
// Fix round 1 (B2): the newest link these requests sit on, as client_message_approve and stip_ask_client order links (made last, then the
// higher id); null with none
const newestLink = (requests: readonly BandRequest[]) =>
  requests.reduce<BandRequest | null>((a, r) => {
    const [made, was] = [Date.parse(r.linkMade), a === null ? 0 : Date.parse(a.linkMade)];
    return a === null || made > was || (made === was && r.linkId > a.linkId) ? r : a;
  }, null)?.linkId ?? null;
const forWhom = (askedBy: (string | null)[]) => {
  const names = [...new Set(askedBy.map((by) => by ?? "the application"))];
  return names.includes("the application") ? ["the application", ...names.filter((n) => n !== "the application")] : names;
};

/** The band's heading and one card per item still missing (received ones too: a person accepts them); null when nothing is missing. */
// `canAskAgreement` (EN901, M7): the fee agreement's Ask is any member's on an open deal with a contact, with or without the lender hub
export function missingBand(i: {
  first: string;
  missing: WantedItem[];
  requests: BandRequest[];
  stips: BandStip[];
  timeZone: string;
  canAsk: boolean;
  canAskAgreement?: boolean;
  owners?: OwnerRow[]; // F2-C2: the 20%+ owners (ownerRows), for the owners' signature card
  // F2-H fix round 1 (EN933, 1): on a business funding file, the item keys the applicant's link asks while no token of it was handed out
  // (unsentApplicantLinks); absent on a file with no applicant's link to point at (personal funding)
  viaApply?: readonly string[];
}): {
  heading: string;
  cards: BandCard[];
  askAll: AskAll | null;
} | null {
  if (i.missing.length === 0) return null;
  const day = (iso: string) => dayWords(localDate(new Date(iso), i.timeZone));
  const parts = forWhom(i.missing.flatMap((m) => m.askedBy));
  const n = i.missing.length;
  const heading = `Missing · ${n} ${n === 1 ? "item" : "items"}, ${parts.length === 1 && n > 1 ? "all " : ""}for ${list(parts)}`;
  const rows = i.missing.map((item): { card: BandCard; behind: AskStip | null } => {
    // F2-C2 (§6.4): one row per owner who has not signed, each with its own Ask (any member, as the fee agreement's), never the applicant
    if (item.key === "owner_sign") {
      const left = (i.owners ?? []).filter((o) => !o.applicant && o.signedAt === null);
      const can = i.canAskAgreement ?? i.canAsk;
      const line = `${list(left.map((o) => o.name))} ${left.length === 1 ? "has" : "have"} not signed the application`;
      // EN908 (M4): each row says who and where it stands; the card's line says what is missing, once
      const owners = left.map((o) => ({ id: o.id, first: o.first, name: o.name, email: o.email, asked: o.askedAt !== null, line: `${o.name} · ${askState(o, day)}`, canAsk: can && o.email !== null }));
      return { card: { id: item.key, title: item.title, line, ask: null, note: null, owners }, behind: null };
    }
    const stips = i.stips.filter((s) => (item.stipId !== null ? s.id === item.stipId : s.itemKey === item.key));
    // the requests that are this item's, as missing.ts matches them: a title-only stip by its own id, else by key or by its stips
    const mine = i.requests.filter((r) => (item.stipId !== null ? r.stipId === item.stipId : r.itemKey === item.key || (r.stipId !== null && stips.some((s) => s.id === r.stipId))));
    const firstAsked = mine.flatMap((r) => (r.createdAt ? [r.createdAt] : [])).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const lastIn = mine.flatMap((r) => (r.status === "received" && r.receivedAt ? [r.receivedAt] : [])).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    const due = item.dueOn ? [`due ${dayWords(item.dueOn)}`] : [];
    const details = item.key === "details"; // never on a staff link (createDocumentLink refuses it): the client gives them on the application
    // fix round 2 (EN731, N1), then Task F1-10 fix round 1 (EN745): a condition asked only on a link no longer open, with nothing received
    // (else the item would read received), is asked again by the band's press: F1-2g's stip_ask_client takes it
    const dead = item.state === "not_asked" && stips.some((s) => s.status === "asked_of_client");
    // Task F1-11 (C480): only a live lender's condition makes the item a lender's (an ended submission's asks for nothing, N3)
    const live = stips.filter((s) => !s.ended);
    const stipItem = item.stipId !== null || live.length > 0;
    // Task F1-11 part B (C480, F1-2j's review M2): the key's requests on an open link, as the send reads them (client_message_link_items): a
    // lender's only while its condition is live and not cleared; one is open while it waits and its condition's file was not sent in
    const liveStip = (id: number | null) => i.stips.find((s) => s.id === id && !s.ended);
    // EN944 (1): an owner's own link is never the one an email of the applicant's reads
    const onLink = i.requests.filter((r) => r.open && r.owner === undefined && r.itemKey === item.key && (r.stipId === null || liveStip(r.stipId) !== undefined));
    const isOpen = (r: BandRequest) => waits(r) && !SENT.includes(liveStip(r.stipId)?.status ?? "");
    const asLender = onLink.filter((r) => r.stipId !== null);
    // Task F1-11 (C480, F1-8's review M3): a catalogue request makes the item read asked (since F2-J, another owner's "Your photo ID" on
    // their own link), but a lender's condition of it not on an open link goes in the lenders' press too, as its own request (F1-2h keeps
    // them apart): one still Requested, and (part B, F1-11's review M3) one asked on a link no longer open while no lender's request of the
    // key waits on an open link. By key, not by condition: C474's shared request carries only its first condition's id
    const offLink =
      item.state === "asked" || item.state === "replace" ? live.filter((s) => s.status === "requested" || (s.status === "asked_of_client" && !asLender.some(isOpen))) : []; // fix round 1 (B5): open, not raw waits
    // F1-11's review M1: the card names as asked only those whose ask is on the link, and says which lender's is not yet
    const named = (pick: (s: BandStip) => boolean) => [...new Set(offLink.filter(pick).map((s) => s.lender ?? "a lender"))];
    const notYet = named((s) => s.status === "requested");
    const deadLink = named((s) => s.status !== "requested");
    const askers = item.askedBy.filter((by) => by === null || (!notYet.includes(by) && !deadLink.includes(by)));
    const who = askers.length > 0 ? [`for ${list(forWhom(askers))}`] : [];
    const off = [
      ...(notYet.length > 0 ? [`not asked yet for ${list(notYet)}`] : []),
      ...(deadLink.length > 0 ? [`asked for ${list(deadLink)} on a link that is no longer open`] : []),
    ];
    // EN944 (1): an item only the other owners give now (their own photo IDs): where it is asked, and no ask or Remind of the applicant's
    const others = idsOfOthers(item, i.requests, i.owners ?? []);
    const ownerAsked = mine.filter((r) => r.owner !== undefined && waits(r)).flatMap((r) => (r.createdAt ? [r.createdAt] : [])).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const state =
      others.length > 0
        ? item.state === "not_asked"
          ? `Not asked yet · on ${list(others)}'s own link, with the signature`
          : `Asked of ${list(others)} on their own link${ownerAsked ? ` ${day(ownerAsked)}` : ""}`
        : item.state === "received"
        ? `Received ${lastIn ? `${day(lastIn)} ` : ""}· accept it in Documents`
        : item.state === "replace"
          ? "Asked to replace"
          : item.state === "asked"
            ? `Asked on ${i.first ? `${i.first}'s` : "the client's"} link${firstAsked ? ` ${day(firstAsked)}` : ""}`
            : details
              ? "Not asked yet" // F2-H (Should fix 1): on a business file the card points at Apply (`apply`)
              : dead
                ? "Asked on a link that is no longer open"
                : "Not asked yet";
    // F2-B (§5.4): the fee agreement is signed, never uploaded: "Not signed yet", and when it was asked
    const agreement = item.key === "fee_agreement";
    // F2-H fix round 1 (EN933, 1): asked only on the applicant's link, not handed out yet: not asked, and Apply is where it is sent
    const apply = i.viaApply !== undefined && item.state === "not_asked" && (details || i.viaApply.includes(item.key));
    const line = agreement
      ? ["Not signed yet", ...(item.state === "asked" ? [`asked on ${i.first ? `${i.first}'s` : "the client's"} link${firstAsked ? ` ${day(firstAsked)}` : ""}`] : [])].join(" · ")
      : (details && item.state === "not_asked") || apply ? "Not asked yet" : [state, ...who, ...due, ...off].join(" · ");
    // fix round 1 (EN745, M2): every condition of the item still to ask, whichever lender asked it (requested, or asked on a dead link), a
    // live lender's only (N3). Task F1-8 (C474): stip_ask_client puts the first on the link and the others share its request, so the link
    // holds one request per key (one card, counted once, stopped by one upload) and every condition is marked asked
    const toAsk = live.filter((s) => s.status === "requested" || s.status === "asked_of_client").map((s) => s.id);
    const known = isItemKey(item.key) ? itemOf(item.key) : null;
    // Remind (part B): the stip email while a lender's request of the key waits on the open link, else the documents email while a
    // catalogue request of it waits there, key by key as client_message_approve sends it (F1-2j fix round 2); with the values the send
    // fills from the link's requests (approvedState): the documents email counts them, the stip email names the lenders' still open
    const template = asLender.some(isOpen) ? "stip_requested" : onLink.some((r) => r.stipId === null && isOpen(r)) ? "documents_missing" : stipItem ? "stip_requested" : "documents_missing";
    // fix round 1 (B2): the approval sends on one link, the newest open link that asks the key under the template, and the send reads it alone
    const asks = template === "stip_requested" ? asLender : onLink;
    const link = newestLink(asks);
    const listed = asks.filter((r) => r.linkId === link);
    const waiting = listed.filter(isOpen);
    const values: Record<string, string> =
      listed.length === 0
        ? {}
        : template === "documents_missing"
          ? { missing: String(waiting.length), total: String(listed.length) }
          : { stip: waiting.map((r) => liveStip(r.stipId)?.title ?? "").join(", "), count: String(waiting.length) };
    const ask: Ask | null = agreement
      ? (i.canAskAgreement ?? i.canAsk)
        ? { kind: "fee_agreement" }
        : null
      : !i.canAsk || item.state === "received" || apply
        ? null
        : others.length > 0 // a lender's condition of it is still the applicant's, asked through the press
          ? toAsk.length > 0
            ? { kind: "stip", stipIds: toAsk, key: item.key }
            : null
        : item.state === "asked" || item.state === "replace"
          ? { kind: "remind", template, key: item.key, values }
          : toAsk.length > 0
            ? { kind: "stip", stipIds: toAsk, key: item.key }
            : known?.class // never the identity numbers: they have no class, and a staff link never asks for them
              ? { kind: "document", key: item.key, title: item.title, class: known.class }
              : null;
    const note = ask?.kind === "remind" && ask.key === "other" ? "The email lists every open item from the lender on the link." : null;
    const behind = ask?.kind === "remind" && offLink.length > 0 ? { ids: offLink.map((s) => s.id), key: item.key, title: item.title } : null;
    return { card: { id: item.stipId !== null ? `other:${item.stipId}` : item.key, title: item.title, line, ask, note, ...(apply && { apply }) }, behind };
  });
  const cards = rows.map((r) => r.card);
  // the catalogue items are asked all together (I3), and so are the lenders' conditions (C464): their cards hold no button of their own
  const documents = cards.flatMap((c) => (c.ask?.kind === "document" ? [{ key: c.ask.key, title: c.ask.title, class: c.ask.class }] : []));
  const stips = rows.flatMap(({ card: c, behind }) => (c.ask?.kind === "stip" ? [{ ids: c.ask.stipIds, key: c.ask.key, title: c.title }] : behind ? [behind] : []));
  return {
    heading,
    cards: cards.map((c) => (c.ask?.kind === "document" || c.ask?.kind === "stip" ? { ...c, ask: null } : c)),
    askAll: documents.length > 0 || stips.length > 0 ? { documents, stips } : null,
  };
}

/**
 * The one Ask's words (fix round 2, EN731, N6): the item itself when it is the only one ("Ask Dana for operating agreement"), so the
 * button says what it asks for (WCAG 2.4.6), else how many ("Ask Dana for these 5 items", "these 3 lender items" for the conditions).
 */
export function askAllLabel(first: string, items: readonly { title: string }[], noun = "items"): string {
  const who = first || "the client";
  const only = items.length === 1 ? staffTitle(items[0]!.title) : null; // F2-K (C586): a staff button, in staff words
  // a title's first letter in lower case, unless its first word is an abbreviation ("SBA Form 1919")
  const lower = (t: string) => (/^[A-Z]{2,}\b/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));
  return `Ask ${who} for ${only !== null ? lower(only) : `these ${items.length} ${noun}`}`;
}

// Fix round 1 (EN745, M3): askClientForStips takes at most 20 conditions a press; the items whose conditions fit go now, in order, and the
// rest stay on the band for the next press
export const STIPS_PER_PRESS = 20;
export function stipsBatch(stips: readonly AskStip[]): { batch: AskStip[]; left: number } {
  const batch: AskStip[] = [];
  let taken = 0;
  for (const s of stips) {
    if (taken + s.ids.length > STIPS_PER_PRESS) break;
    batch.push(s);
    taken += s.ids.length;
  }
  return { batch, left: stips.length - batch.length };
}

/** The lenders' press, in words: the item itself, "these 3 lender items", or "the first 20 of these 23 lender items" (M3). */
export function askStipsLabel(first: string, stips: readonly AskStip[]): string {
  const { batch, left } = stipsBatch(stips);
  return left === 0 ? askAllLabel(first, stips, "lender items") : `Ask ${first || "the client"} for the first ${batch.length} of these ${stips.length} lender items`;
}

/**
 * The titles the lenders' email lists, as its send fills them (M4, approvedState over client_message_link_items): one line per request of
 * the press's keys still open on the link, the ones asked before first (the link's order), then each item asked now. Task F1-8 (C474): a
 * key's conditions share one request, so an item is one line however many lenders asked it, and none for a key already open on the link
 * (they join its request); title-only items never share, each its own line.
 */
export function stipsEmail(batch: readonly AskStip[], requests: readonly BandRequest[], stips: readonly BandStip[]): string[] {
  const now = new Set(batch.flatMap((s) => s.ids));
  const keys = new Set(batch.map((s) => s.key));
  const link = newestLink(requests.filter((r) => r.open)); // fix round 1 (B2): the press goes to the newest open link, and the email reads it alone
  const before = requests.flatMap((r) => {
    if (r.linkId !== link) return [];
    const s = r.stipId === null || now.has(r.stipId) ? undefined : stips.find((x) => x.id === r.stipId && !x.ended); // N3: as the send
    const open = (r.status === "needed" || r.status === "replace") && s !== undefined && s.status !== "received" && s.status !== "sent_to_lender";
    return open && keys.has(r.itemKey ?? "other") ? [{ key: r.itemKey ?? "other", title: s.title ?? "" }] : [];
  });
  const open = new Set(before.map((b) => b.key));
  // fix round 1 (B1): each item asked now by the title its request will carry: stip_ask_client writes the first condition's own title (the
  // others of the key share that request), never the card's
  const title = (s: AskStip) => stips.find((x) => x.id === s.ids[0])?.title ?? s.title;
  return [...before.map((b) => b.title), ...batch.filter((s) => s.key === "other" || !open.has(s.key)).map(title)];
}

/**
 * F2-H fix round 1 (EN933, 1): the deal contact's open links that ask the application (the applicant's link, as funding_link_make makes it)
 * whose token nobody was handed yet (`handedOut`: deal_links_handed_out, a token row: the email, Copy link, the online application's own).
 * The server issues such a link at the staff form's save with a token nobody holds, so what it asks is not asked until one is handed out.
 */
export const unsentApplicantLinks = <L extends { id: number; contact_id: number; state: string; document_requests: { kind: string }[] }>(
  links: readonly L[],
  contactId: number | null,
  handedOut: readonly number[],
): L[] => links.filter((l) => l.contact_id === contactId && l.state === "active" && l.document_requests.some((q) => q.kind === "application") && !handedOut.includes(l.id));

// ---------------------------------------------------------------- Cancel reminders

const MESSAGE_WORDS: Record<string, string> = {
  documents_missing: "Documents needed",
  stip_requested: "A lender's item",
  application_ready: "Sign your application",
  offer_ready: "An offer to review",
  status_update: "A status update",
  fee_agreement_ready: "The fee agreement", // F2-B
  lenders_consent_ready: "Allow the lenders", // F2-H
};
export type WaitingRow = { id: number; template: string; approved_at: string | null; due_at: string; item_keys: string[] };

/** The approvals with messages still waiting (client_message_cancel stops one approval's by any of its ids): one each, soonest first. */
export function waitingApprovals(rows: WaitingRow[], timeZone: string): { id: number; label: string; line: string }[] {
  const groups = new Map<string, WaitingRow[]>();
  for (const r of rows) groups.set(`${r.template} ${r.approved_at}`, [...(groups.get(`${r.template} ${r.approved_at}`) ?? []), r]);
  return [...groups.values()]
    .map((g) => {
      const first = g.reduce((a, b) => (b.id < a.id ? b : a));
      const next = g.map((r) => r.due_at).sort((a, b) => Date.parse(a) - Date.parse(b))[0]!;
      const what = MESSAGE_WORDS[first.template] ?? "A message";
      const items = first.item_keys.flatMap((key) => (isItemKey(key) ? [staffTitle(itemOf(key).title)] : []));
      const named = first.template === "documents_missing" || first.template === "stip_requested" ? `: ${items.length > 0 ? items.join(", ") : "every item on the link"}` : "";
      return { id: first.id, next, label: `${what}${named}`, line: `${g.length} still to go, the next on ${dayWords(localDate(new Date(next), timeZone))}` };
    })
    .sort((a, b) => Date.parse(a.next) - Date.parse(b.next) || a.id - b.id)
    .map(({ id, label, line }) => ({ id, label, line }));
}

// ---------------------------------------------------------------- the application (C433, C428)

export type AppRequest = {
  id: number;
  status: string;
  signed_at: string | null;
  sent_by: string | null;
  contact_id: number | null;
  signing_signers: { contact_id: number | null; status: string }[];
};
const WAITING = ["sent", "viewed", "partly_signed"];
const signedByContact = (r: AppRequest) => r.status === "signed" && r.signing_signers.some((g) => g.contact_id !== null && g.contact_id === r.contact_id && g.status === "signed");

/** When the deal's contact signed the application (C433): the first signed funding_application request that contact signed, as the portal reads it. */
export function applicationSignedAt(rows: AppRequest[], contactId: number | null): string | null {
  if (contactId === null) return null;
  return rows.filter((r) => r.contact_id === contactId && r.signed_at !== null && signedByContact(r)).map((r) => r.signed_at!).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
}

/** F2-B (§5.3): the Apply phase's line once signed: the application, and the fee agreement when it is signed too (one day when both were). */
export function signedLine(who: string, applicationAt: string, agreementAt: string | null, timeZone: string): string {
  const [app, fee] = [dayIn(applicationAt, timeZone), agreementAt && dayIn(agreementAt, timeZone)];
  if (!fee) return `${who} signed the application on ${app}.`;
  return fee === app ? `${who} signed the application and the fee agreement on ${app}.` : `${who} signed the application on ${app} and the fee agreement on ${fee}.`;
}

/**
 * A staff-emailed application still waiting (it reminds every 3 days) though a newer request of the same contact was signed since (C428):
 * staff void it. F2-C2: an owner's own signed copy is another contact's, so it never leaves the applicant's request "live".
 */
export const leftLive = <T extends AppRequest>(rows: T[]): T[] =>
  rows.filter((r) => r.sent_by !== null && WAITING.includes(r.status) && rows.some((s) => s.status === "signed" && s.id > r.id && s.contact_id === r.contact_id));

// ---------------------------------------------------------------- F2-C2: every owner with 20% or more (§6.3, §6.4)

// `askedAt`: when they were asked (EN908 M2: their own open link that still asks their signature, once the server issued it, or a person's
// approval of owner_sign_ready to them, whichever is newest); null for the applicant, whose link is the file's
export type OwnerRow = { id: number; name: string; first: string; share: number; email: string | null; applicant: boolean; signedAt: string | null; askedAt: string | null };
type Person = { id: number; first_name: string | null; last_name: string | null; email: string | null; phone?: string | null; custom: unknown };
type OwnerLink = { contact_id: number; created_at: string; issued_at: string | null; state: string; document_requests: { kind: string; status: string }[] };

/** The deal's owners who sign (ownerShare's 20% to 100%): the applicant first, then the others by id, each with when they signed or were asked. */
export function ownerRows(
  people: Person[],
  applications: AppRequest[],
  links: OwnerLink[],
  applicantId: number | null,
  approved: readonly { contact_id: number | null; approved_at: string | null }[] = [], // owner_sign_ready approvals on the deal
): OwnerRow[] {
  const first = (dates: string[], newest = false) => dates.sort((a, b) => (newest ? Date.parse(b) - Date.parse(a) : Date.parse(a) - Date.parse(b)))[0] ?? null;
  const signedAt = (id: number) =>
    first(applications.filter((r) => r.status === "signed" && r.signed_at !== null && r.signing_signers.some((g) => g.contact_id === id && g.status === "signed")).map((r) => r.signed_at!));
  const askedAt = (id: number) =>
    first(
      [
        ...links
          .filter((l) => l.contact_id === id && l.state === "active" && l.issued_at !== null && l.document_requests.some((q) => q.kind === "application" && q.status !== "done"))
          .map((l) => l.issued_at!),
        ...approved.filter((m) => m.contact_id === id && m.approved_at !== null).map((m) => m.approved_at!),
      ],
      true,
    );
  return people
    .filter((p) => ownerShare(p.custom) !== null)
    .sort((a, b) => Number(b.id === applicantId) - Number(a.id === applicantId) || a.id - b.id)
    .map((p) => ({
      id: p.id,
      name: contactName({ ...p, phone: p.phone ?? null }),
      first: p.first_name?.trim() ?? "",
      share: ownerShare(p.custom)!,
      email: p.email?.trim() || null,
      applicant: p.id === applicantId,
      signedAt: signedAt(p.id),
      askedAt: p.id === applicantId ? null : askedAt(p.id),
    }));
}

// an owner not signed yet: asked on their link, or the email to add first, or not asked yet
const askState = (o: OwnerRow, day: (iso: string) => string) =>
  o.askedAt ? `asked ${day(o.askedAt)}` : o.email === null ? `Add ${o.first || "the owner"}'s email to ask them.` : "not asked yet";

/** The Apply phase's line for one owner (§6.4): "Luis Ortiz · 40% · signed Oct 31, 2026", "· asked Oct 30, 2026", "· not asked yet". */
export function ownerLine(o: OwnerRow, timeZone: string): string {
  const day = (iso: string) => dayWords(localDate(new Date(iso), timeZone));
  const state = o.signedAt ? `signed ${day(o.signedAt)}` : o.applicant ? "not signed yet" : askState(o, day);
  return `${o.name} · ${o.share}% · ${state}`;
}
