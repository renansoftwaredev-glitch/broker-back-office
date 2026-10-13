// Do not disturb (engine Task 28b, rulings EN127 and EN128): the words of the contact page's card. No server imports: the card is a
// client component. A row in public.contact_dnd is a channel switched on; its source says who set it.

export const DND_CHANNELS = ["sms", "email", "voice"] as const;
export type DndChannel = (typeof DND_CHANNELS)[number];
export const DND_CHANNEL_WORDS: Record<DndChannel, string> = { sms: "Texts", email: "Email", voice: "Calls" };

// The sources the contact made by opting out: turning one off asks first (EN128).
const OPT_OUT_SOURCES = new Set(["sms_stop", "carrier_opt_out", "unsubscribe_link"]);

export type DndRow = { channel: string; source: string; set_at: string; set_by: string | null };
/** `optedOut`: when the contact opted out on this channel ("on Oct 1, 2026"), or null. */
export type DndSwitch = { channel: DndChannel; label: string; on: boolean; from: string | null; optedOut: string | null };

/** Where a switch came from, in words. `when` gives "on <date>"; `nameOf` a member's name (their email) by user id. */
export function dndFrom(row: DndRow, when: (iso: string) => string, nameOf: (userId: string) => string | undefined): string {
  switch (row.source) {
    case "sms_stop":
      return `They texted STOP ${when(row.set_at)}`;
    case "carrier_opt_out":
      return `Their phone carrier reported they opted out ${when(row.set_at)}`;
    case "unsubscribe_link":
      return `They unsubscribed by email link ${when(row.set_at)}`;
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

/** The question asked before turning off switches the contact set by opting out, or null when none of them is one. */
export function confirmOffWords(switches: DndSwitch[]): string | null {
  const opted = switches.filter((s) => s.on && s.optedOut);
  if (opted.length === 0) return null;
  const which = opted.length === 1 ? ` ${opted[0]!.optedOut}` : ` (${opted.map((s) => `${s.label.toLowerCase()} ${s.optedOut}`).join(", ")})`;
  return `They opted out themselves${which}. Turning this off can bring fines if they did not ask you to. Turn it off?`;
}

/** With the texts switch off, texts a STOP still blocks (the consent in force is the opt-out's revoke), in one sentence; else null. */
export function textsStillBlocked(consentsInForce: readonly { channel: string; status: string; source: string | null; purpose?: string }[]): string | null {
  const stop = consentsInForce.find((c) => c.channel === "sms" && c.status === "revoked" && (c.source === "sms_stop" || c.source === "carrier_opt_out"));
  if (!stop) return null;
  const why = stop.source === "sms_stop" ? "they texted STOP" : "their phone carrier reported they opted out";
  return `Texts are still blocked: ${why}. They can text START to allow them again.`;
}
