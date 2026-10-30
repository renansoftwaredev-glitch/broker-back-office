"use server";

// Task R5b-2: the public booking page's posts (server actions, so every one is a POST that Next checks against the app's own origin, and
// the page's server side checks it again). Thin: the work and its order are in server.ts.
import { redirect } from "next/navigation";
import { isLinkToken } from "@/lib/proposals/token";
import { payNow } from "./pay";
import { bookOnPage, cancelOnPage, confirmUse, leadOnPage, moveOnPage } from "./server";
import { type BookAnswer, BOOKING_WORDS, PAY_WORDS } from "./words";

/** "Book this time" (the calendar's page, or a one-time link's). */
export async function bookTime(input: unknown): Promise<BookAnswer> {
  return bookOnPage(input);
}

/** A valid phone or email typed and left (debounced by the page): a "Started a booking" lead. Answers nothing. */
export async function startedBooking(input: unknown): Promise<void> {
  await leadOnPage(input);
}

/** "Confirm my booking" on the confirmation link's page (a plain form post): then the page again, which says how it stands. */
export async function confirmBooking(token: string): Promise<void> {
  await confirmUse(token);
  redirect(`/b/confirm/${isLinkToken(token) ? token : "x"}`);
}

/** Task R5b-3: "Move my booking to …" on the reschedule link's page. */
export async function moveTime(input: unknown): Promise<BookAnswer> {
  return moveOnPage(input);
}

/** Task R5d-1: "Pay now" on the pay page (a form post): the provider's hosted page; the page again when the booking takes no payment now
 *  (it says why); else what went wrong, in words. */
export async function payDeposit(token: string): Promise<{ error: string | null }> {
  const outcome = await payNow(token);
  if ("url" in outcome) redirect(outcome.url);
  if (outcome.error === "closed") redirect(`/b/pay/${/^[A-Za-z0-9_.-]{1,100}$/.test(token) ? token : "x"}`);
  return { error: outcome.error === "no_provider" ? PAY_WORDS.noPay : PAY_WORDS.payFailed };
}

export type CancelResult = { done: boolean; gone: boolean; error: string | null };

/** Task R5b-3: "Cancel my booking" on the cancel link's page (a form post; the page then says it is cancelled). */
export async function cancelBooking(token: string): Promise<CancelResult> {
  const outcome = await cancelOnPage(token);
  if (outcome === "cancelled") return { done: true, gone: false, error: null };
  if (outcome === "gone") return { done: false, gone: true, error: null };
  return { done: false, gone: false, error: outcome === "ip" ? BOOKING_WORDS.tooMany : BOOKING_WORDS.cancelFailed };
}
