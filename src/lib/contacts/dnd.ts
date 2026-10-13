// Do not disturb (engine Task 28b, rulings EN127 to EN130): the words of the contact page's card. No server imports: the card is a
// client component. A row in public.contact_dnd is a channel switched on; its source says who set it. An email unsubscribe is never a
// switch (EN129): it is a consent, shown as a note beside the email switch.

export const DND_CHANNELS = ["sms", "email", "voice"] as const;
export type DndChannel = (typeof DND_CHANNELS)[number];
export const DND_CHANNEL_WORDS: Record<DndChannel, string> = { sms: "Texts", email: "Email", voice: "Calls" };

// The sources the contact made by opting out: turning one off asks first (EN128); the database refuses it unconfirmed (CR037).
const OPT_OUT_SOURCES = new Set(["sms_stop", "carrier_opt_out"]);

export type DndRow = { channel: string; source: string; set_at: string; set_by: string | null };
/** `optedOut`: when the contact opted out on this channel ("on Oct 1, 2026"), or null. */
export type DndSwitch = { channel: DndChannel; label: string; on: boolean; from: string | null; optedOut: string | null };
/** The STOP in force for the contact's number: `on` beside a texts switch someone else set, `off` when the texts switch is off. */
export type TextsNotes = { on: string; off: string };

/** Where a switch came from, in words. `when` gives "on <date>"; `nameOf` a member's name (their email) by user id. */
export function dndFrom(row: DndRow, when: (iso: string) => string, nameOf: (userId: string) => string | undefined): string {
  switch (row.source) {
    case "sms_stop":
      return `They texted STOP ${when(row.set_at)}`;
    case "carrier_opt_out":
      return `Their phone carrier reported they opted out ${when(row.set_at)}`;
    case "workflow":
      return `Turned on by a workflow ${when(row.set_at)}`;
    case "ghl":
      return "From GoHighLevel import";
    default:
      return `Turned on by ${(row.set_by && nameOf(row.set_by)) || "a former team member"} ${when(row.set_at)}`;
  }
}

/** The three switches, texts, email and calls, from the contact's rows. */
export function dndSwitches(rows: DndRow[], when: (iso: string) => string, nameOf: (userId: string) => string | undefined): DndSwitch[] {
  return DND_CHANNELS.map((channel) => {
    const row = rows.find((r) => r.channel === channel);
    return {
      channel,
      label: DND_CHANNEL_WORDS[channel],
      on: !!row,
      from: row ? dndFrom(row, when, nameOf) : null,
      optedOut: row && OPT_OUT_SOURCES.has(row.source) ? when(row.set_at) : null,
    };
  });
}

const FINES = "Turning this off can bring fines if they did not ask you to. Turn it off?";
/** The question when the database refuses an unconfirmed off the page did not see coming (a STOP after it loaded). */
export const CONFIRM_ANY = `They opted out themselves. ${FINES}`;

/** The question asked before turning off switches the contact set by opting out, or null when none of them is one. */
export function confirmOffWords(switches: DndSwitch[]): string | null {
  const opted = switches.filter((s) => s.on && s.optedOut);
  if (opted.length === 0) return null;
  const which = opted.length === 1 ? ` ${opted[0]!.optedOut}` : ` (${opted.map((s) => `${s.label.toLowerCase()} ${s.optedOut}`).join(", ")})`;
  return `They opted out themselves${which}. ${FINES}`;
}

/** The notes for the STOP in force for the contact's number (contact_texts_stopped: no row after START), or null. */
export function textsNotes(stopped: readonly { source: string; stopped_at: string }[], when: (iso: string) => string): TextsNotes | null {
  const stop = stopped[0];
  if (!stop) return null;
  if (stop.source === "sms_stop") return { on: `They texted STOP ${when(stop.stopped_at)}`, off: "Texts are still blocked: they texted STOP. They can text START to allow them again." };
  if (stop.source === "carrier_opt_out") {
    return {
      on: `Their phone carrier reported they opted out ${when(stop.stopped_at)}`,
      off: "Texts are still blocked: their phone carrier reported they opted out. They can text START to allow them again.",
    };
  }
  return { on: `Texts to this number are blocked ${when(stop.stopped_at)}`, off: "Texts are still blocked for this number. They can text START to allow them again." };
}

/** The email unsubscribe in force (the newest email marketing consent is the link's revoke), as a note; else null (EN129). */
export function emailUnsubscribed(
  consentsInForce: readonly { channel: string; purpose: string; status: string; source: string | null; captured_at: string }[],
  when: (iso: string) => string,
): string | null {
  const link = consentsInForce.find((c) => c.channel === "email" && c.purpose === "marketing" && c.status === "revoked" && c.source === "unsubscribe_link");
  return link ? `Unsubscribed from marketing email ${when(link.captured_at)}` : null;
}
