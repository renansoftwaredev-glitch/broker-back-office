// Stripe Connect OAuth for a client's own Stripe account (engine Task 26), as https://docs.stripe.com/connect/oauth-reference says it
// (task-26-verify.md rows 1, 8-13; EN168). One platform: Trifecta's key (STRIPE_SECRET_KEY, client.ts) and its Connect client id
// (STRIPE_CONNECT_CLIENT_ID, read when a call is made). Only the account id (stripe_user_id) is kept, in connections.account_ref; the
// deprecated per-account tokens are never stored or used (row 9): every call carries the Stripe-Account header instead.
import "server-only";
import Stripe from "stripe";
import { appUrl } from "@/lib/app-url";
import { ProviderError } from "@/lib/automation/errors";
import { stripeClient, stripeFailure } from "./client";

export const STRIPE_CALLBACK_PATH = "/api/oauth/stripe/callback";
export const STRIPE_ACCOUNT = /^acct_[A-Za-z0-9]{1,250}$/;

const clientId = () => process.env.STRIPE_CONNECT_CLIENT_ID?.trim() || null;

/** Whether this app can connect a client's Stripe account: the platform key and the Connect client id are both set. */
export const stripeConnectConfigured = (): boolean => Boolean(process.env.STRIPE_SECRET_KEY && clientId());

/** Where Stripe sends the owner back (EF14: APP_URL plus the path; throws APP_URL_MISSING without one). */
export const stripeRedirectUri = (): string => appUrl(STRIPE_CALLBACK_PATH);

/** Stripe's own sign-in page: read_write (row 12; read_only is for extensions), the single-use state, and the listed redirect (the owner's
 *  own callback, or an invite's: /c/callback/stripe, Task 69). */
export function stripeAuthorizeUrl(state: string, redirectUri: string = stripeRedirectUri()): string {
  const id = clientId();
  if (!id) throw new ProviderError("STRIPE_NOT_SET_UP", null, false, null);
  const query = new URLSearchParams({ response_type: "code", client_id: id, scope: "read_write", state, redirect_uri: redirectUri });
  return `https://connect.stripe.com/oauth/authorize?${query}`;
}

/**
 * The code for the account id, once. Row 11: a code used twice revokes the connection, so this is never retried (the SDK's own network
 * retry is off for it) and the caller consumes its state before calling it. The code lasts 5 minutes (row 10).
 */
export async function exchangeStripeCode(code: string): Promise<string> {
  let answer;
  try {
    answer = await stripeClient().oauth.token({ grant_type: "authorization_code", code }, { maxNetworkRetries: 0 });
  } catch (error) {
    throw stripeFailure(error);
  }
  if (!answer.stripe_user_id || !STRIPE_ACCOUNT.test(answer.stripe_user_id)) throw new ProviderError("STRIPE_ANSWER_INVALID", null, true, null);
  return answer.stripe_user_id;
}

/** Disconnects the platform from the account at Stripe (row 13). invalid_client means it was not connected any more: done. */
export async function deauthorizeStripe(account: string): Promise<void> {
  const id = clientId();
  if (!id) throw new ProviderError("STRIPE_NOT_SET_UP", null, false, null);
  try {
    await stripeClient().oauth.deauthorize({ client_id: id, stripe_user_id: account }, { maxNetworkRetries: 0 });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidClientError) return;
    throw stripeFailure(error);
  }
}
