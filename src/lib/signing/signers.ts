import { z } from "zod";

// Who signs a document and in what order (engine Task 85a). Pure, so the send form, the action and the tests share it; signing_create
// checks the same again. Signers sign one at a time, in their positions' order: 1, 2, 3 and so on, with no gap.

export const MAX_SIGNERS = 10; // [A]

/** A written template's missing-box message (QF-5 fix round 2, R2): who needs a place to sign, then the button's own words and the panel's
 *  own choice. `who` names each signer as the editor does, such as "signer 1 (Client)". */
export function placeToSign(who: string[]): string {
  const names = who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who.at(-1)}` : (who[0] ?? "");
  const words = `${names} ${who.length > 1 ? "need" : "needs"} a place to sign. Use Add a signing box and choose Signature${who.length > 1 ? " for each" : ""}.`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const NO_CONTROL = "Leave out line breaks and special characters";
const CONTROL = /\p{Cc}/u;

/** One signer: the request's contact, a team member (who signs from their own email link), or someone else by name and email. */
export const signerSchema = z.union([
  z.literal("contact"),
  z.strictObject({ user_id: z.uuid("Choose a team member") }),
  z.strictObject({
    name: z.string().trim().min(1, "Type the signer's name").max(200, "Use 200 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL),
    email: z.email("Type the signer's email address").max(320, "Use 320 characters or fewer"),
  }),
]);

export type SignerWho = z.infer<typeof signerSchema>;

/**
 * Task ES-2b (item 3): signing groups. Signers in one group sign at the same time (for example two owners), then the next group. `together`
 * is, for each signer in order, whether they sign at the same time as the signer before them (the first's is ignored); the groups are
 * numbered 1, 2, 3 from it. Without groups every signer is a group of their own: one at a time.
 */
export const groupsOf = (together: readonly boolean[]): number[] =>
  together.reduce<number[]>((groups, withBefore, i) => [...groups, i === 0 ? 1 : groups[i - 1]! + (withBefore ? 0 : 1)], []);
/** The other way: whether each signer, in order, signs with the one before (a signer without a group is their position's own). */
export const togetherOf = (roles: readonly { position: number; group?: number }[]): boolean[] => {
  const groups = [...roles].sort((a, b) => a.position - b.position).map((r) => r.group ?? r.position);
  return groups.map((g, i) => i > 0 && g === groups[i - 1]);
};
/** "Signer 1 and signer 2 sign at the same time, then signer 3": the order in words, or null when every signer signs on their own. */
export function orderWords(groups: readonly number[]): string | null {
  if (new Set(groups).size === groups.length) return null;
  const parts: string[] = [];
  for (const g of [...new Set(groups)]) {
    const who = groups.flatMap((x, i) => (x === g ? [`signer ${i + 1}`] : []));
    parts.push(who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who.at(-1)} sign at the same time` : `${who[0]} signs`);
  }
  const words = parts.join(", then ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

/** The signers of one request: 1 to 10, numbered 1 to n with no gap, at most one the contact, each with a role in words. */
export const rolesSchema = z
  .array(
    z.object({
      position: z.int().min(1).max(MAX_SIGNERS),
      role: z.string().trim().min(1, "Give each signer a role, such as Client").max(60, "Use 60 characters or fewer for a role").refine((t) => !CONTROL.test(t), NO_CONTROL),
      signer: signerSchema,
      group: z.int().min(1).max(MAX_SIGNERS).optional(), // Task ES-2b (item 3); left out: a group of their own
    }),
  )
  .min(1, "Add at least one signer")
  .max(MAX_SIGNERS, `Add at most ${MAX_SIGNERS} signers`)
  .superRefine((signers, ctx) => {
    const positions = signers.map((s) => s.position).sort((a, b) => a - b);
    const gap = positions.some((p, i) => p !== i + 1);
    if (signers.length <= MAX_SIGNERS && gap) ctx.addIssue({ code: "custom", message: "Number the signers 1, 2, 3 and so on, with no gap" });
    // Task ES-2b: in the signers' order the groups start at 1 and each is the one before or the next (signing_start checks the same)
    const groups = [...signers].sort((a, b) => a.position - b.position).map((s) => s.group ?? s.position);
    if (!gap && groups.some((g, i) => (i === 0 ? g !== 1 : g !== groups[i - 1] && g !== groups[i - 1]! + 1))) {
      ctx.addIssue({ code: "custom", message: "Number the signing groups 1, 2, 3 in the signers' order" });
    }
    if (signers.filter((s) => s.signer === "contact").length > 1) ctx.addIssue({ code: "custom", message: "Only one signer can be the contact" });
    // each person signs once (fix round 1, M3): the same team member or the same address (any case) twice
    const seen = new Set<string>();
    for (const s of [...signers].sort((a, b) => a.position - b.position)) {
      const who = typeof s.signer === "string" ? null : "user_id" in s.signer ? `user:${s.signer.user_id}` : `email:${s.signer.email.trim().toLowerCase()}`;
      if (who && seen.has(who)) ctx.addIssue({ code: "custom", message: `Each person signs once: remove the second ${s.role}` });
      if (who) seen.add(who);
    }
  });

export type Roles = z.infer<typeof rolesSchema>;

/** Task ES-2a (item 10): people who get the signed copy by email and never sign, at most MAX_COPIES, each once (signing_copies_add checks again). */
/**
 * ES-2b fix round 1 (security M1): a request's signer that a template made from it keeps by name and email, so asks to sign every document
 * sent from it: neither the contact it went to nor a team member (saveRequestAsTemplate's roles; its form names each and asks a tick).
 */
export const keptByName = (s: { contact_id: number | null; user_id: string | null }, contactId: number | null): boolean =>
  !(s.contact_id !== null && s.contact_id === contactId) && !s.user_id;
/** Each such signer needs a tick: the form names each one, saying they will be asked to sign every document sent from the template. */
export const FIXED_SIGNERS = "Tick each signer named here: each one will be asked to sign every document sent from this template.";

export const MAX_COPIES = 5; // [A]
export const copiesSchema = z
  .array(
    z.strictObject({
      email: z.email("Type the email address of each person who gets a copy").max(320, "Use 320 characters or fewer"),
      name: z.string().trim().max(200, "Use 200 characters or fewer").refine((t) => !CONTROL.test(t), NO_CONTROL).optional(),
    }),
  )
  .max(MAX_COPIES, `Add at most ${MAX_COPIES} people for a copy`)
  .refine((list) => new Set(list.map((c) => c.email.toLowerCase())).size === list.length, "Add each person for a copy once");
export type Copies = z.infer<typeof copiesSchema>;
