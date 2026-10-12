import { dayWords } from "@/lib/format";

// Ruling EN100: a deleted client waits this many days in Deleted, then the nightly client-purge removes it for good
// (private.purge_deleted_clients; the database's deleted_clients() gives the day as purge_on).
export const CLIENT_PURGE_DAYS = 30;

// A row of the owners' Deleted list (public.deleted_clients()). kept_reason: the purge could not remove it, in words.
export type DeletedClient = { id: number; name: string; pack: string | null; deleted_at: string; purge_on: string; kept_reason: string | null };

// The confirmation an owner reads before typing the client's name.
export const deleteWarning = (name: string) =>
  `This removes ${name} and everything in it — contacts, deals, tasks, workflows and connections — from every list now, and permanently after ${CLIENT_PURGE_DAYS} days. Type the client's name to confirm.`;

// "Deleted on Oct 12, 2026 · removed for good on Nov 12, 2026", both UTC days, as the purge runs at 03:41 UTC; a kept client says why.
export const deletedWords = ({ deleted_at, purge_on, kept_reason }: Pick<DeletedClient, "deleted_at" | "purge_on" | "kept_reason">) =>
  `Deleted on ${dayWords(deleted_at)} · ${kept_reason ?? `removed for good on ${dayWords(purge_on)}`}`;
