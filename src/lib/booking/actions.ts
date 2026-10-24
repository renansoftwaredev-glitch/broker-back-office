"use server";

// Task R5b-2: the public booking page's posts (server actions, so every one is a POST that Next checks against the app's own origin, and
// the page's server side checks it again). Thin: the work and its order are in server.ts.
import { redirect } from "next/navigation";
import { isLinkToken } from "@/lib/proposals/token";
import { bookOnPage, confirmUse, leadOnPage } from "./server";
import type { BookAnswer } from "./words";

/** "Book this time". */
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
