// Calls in the browser (Task R4b-2): the client's calling key and app. The first time someone on a client needs a token, the client's own
// Twilio account (PR1) gets one API Key (POST /2010-04-01/Accounts/{Sid}/Keys.json; its secret is shown only then) and one TwiML App
// (POST .../Applications.json) whose Voice URL is voice/out and whose StatusCallback is the status step for browser calls, both POST.
// {api_key_sid, api_key_secret, app_sid} are kept in Vault as conn_twilio_voice_<client> and read for one token at a time, never logged.
// Once per client: call_voice_claim (an advisory lock per client, then Vault re-read, then a 60-second lease) lets one request make them
// while the others wait and read. Each later token checks both are still there (GET each); one Twilio says is gone (404) is made again,
// with what is left of the old pair deleted there; an app whose addresses no longer match APP_URL is updated (M-3). Disconnect deletes
// both at Twilio when it can (removeVoiceApp); the database drops the secret with the connection either way. The pages are in task-r4b-2-report.md.
import "server-only";
import { getBrand } from "@/lib/brand";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { notReached, type TwilioAuth, twilioCall, twilioCredentials } from "./client";
import { browserAppUrls } from "./voice";

export type VoiceApp = { api_key_sid: string; api_key_secret: string; app_sid: string };

// what the client sees in their Twilio Console (broker P0 Task 10: the broker's brand)
const friendly = async () => `${(await getBrand()).name} calls in the browser`;
const WAIT_MS = 500; // [A] while another request makes the pair
const TRIES = 20; // [A] about 10 seconds, then the person is asked to try again
const KEY = /^SK[0-9a-f]{32}$/;
const APP = /^AP[0-9a-f]{32}$/;

const keyPath = (auth: TwilioAuth, sid = "") => `/2010-04-01/Accounts/${auth.accountSid}/Keys${sid ? `/${sid}` : ""}.json`;
const appPath = (auth: TwilioAuth, sid = "") => `/2010-04-01/Accounts/${auth.accountSid}/Applications${sid ? `/${sid}` : ""}.json`;

async function saved(db: ScopedDb, clientId: number): Promise<VoiceApp | null> {
  const read = await db.rpc("connection_secret_read", { p_name: `conn_twilio_voice_${clientId}` });
  if (read.error) throw notReached(new DbError("read the calling key", read.error.code));
  return read.data ? (JSON.parse(read.data as string) as VoiceApp) : null;
}

// Whether Twilio still has it: its answer, or null when Twilio says it is gone (only a 404; any other failure keeps the pair as {}, and a
// token made with it simply fails)
async function present<T extends object>(auth: TwilioAuth, path: string): Promise<T | null> {
  try {
    return await twilioCall<T>(auth, "api", path);
  } catch (failure) {
    if (failure instanceof ProviderError && failure.status === 404) return null;
    return {} as T;
  }
}

type AppAnswer = { voice_url?: unknown; status_callback?: unknown };
// The app's addresses follow APP_URL (fix round 1, M-3): an app made before a domain change is pointed at the new one, else every browser
// call would go to the old domain. Best effort: a failure is logged as a code and tried again with the next token.
async function follow(auth: TwilioAuth, sid: string, app: AppAnswer, clientId: number) {
  const urls = browserAppUrls();
  if (app.voice_url === undefined || (app.voice_url === urls.voice && app.status_callback === urls.status)) return; // unread, or right
  await twilioCall(auth, "api", appPath(auth, sid), {
    method: "POST",
    form: { VoiceUrl: urls.voice, VoiceMethod: "POST", StatusCallback: urls.status, StatusCallbackMethod: "POST" },
  }).catch((failure: unknown) => {
    console.error("twilio: calling app address not updated", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId });
  });
}

// Deletes what it is given at Twilio; already gone (404) is done, any other failure is logged as a code (best effort)
async function remove(auth: TwilioAuth, pair: Partial<VoiceApp>, clientId: number) {
  for (const path of [pair.api_key_sid && keyPath(auth, pair.api_key_sid), pair.app_sid && appPath(auth, pair.app_sid)]) {
    if (!path) continue;
    await twilioCall(auth, "api", path, { method: "DELETE" }).catch((failure: unknown) => {
      if (failure instanceof ProviderError && failure.status === 404) return;
      console.error("twilio: calling key not removed", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId });
    });
  }
}

async function make(auth: TwilioAuth, clientId: number): Promise<VoiceApp> {
  const key = await twilioCall<{ sid?: unknown; secret?: unknown }>(auth, "api", keyPath(auth), { method: "POST", form: { FriendlyName: await friendly() } });
  if (typeof key.sid !== "string" || !KEY.test(key.sid) || typeof key.secret !== "string" || !key.secret) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
  try {
    const urls = browserAppUrls();
    const app = await twilioCall<{ sid?: unknown }>(auth, "api", appPath(auth), {
      method: "POST",
      form: { FriendlyName: await friendly(), VoiceUrl: urls.voice, VoiceMethod: "POST", StatusCallback: urls.status, StatusCallbackMethod: "POST" },
    });
    if (typeof app.sid !== "string" || !APP.test(app.sid)) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
    return { api_key_sid: key.sid, api_key_secret: key.secret, app_sid: app.sid };
  } catch (failure) {
    await remove(auth, { api_key_sid: key.sid }, clientId); // no key without its app
    throw failure;
  }
}

/** The client's calling key and app, made once (above). Throws ProviderError (TWILIO_<code>, TWILIO_VOICE_BUSY when another request held
 *  the lease for all of TRIES, DB_<code>). */
export async function voiceApp(db: ScopedDb, clientId: number, auth: TwilioAuth): Promise<VoiceApp> {
  const lease = randomUUID();
  let gone: string | null = null;
  for (let tries = 0; tries < TRIES; tries++) {
    const now = await saved(db, clientId);
    if (now && now.api_key_sid !== gone) {
      const [key, app] = await Promise.all([present(auth, keyPath(auth, now.api_key_sid)), present<AppAnswer>(auth, appPath(auth, now.app_sid))]);
      if (key && app) {
        await follow(auth, now.app_sid, app, clientId);
        return now;
      }
      gone = now.api_key_sid;
      await remove(auth, { api_key_sid: key ? now.api_key_sid : undefined, app_sid: app ? now.app_sid : undefined }, clientId);
    }
    const claim = await db.rpc("call_voice_claim", { p_lease: lease, ...(gone && { p_gone: gone }) });
    if (claim.error) throw notReached(new DbError("claim the calling key", claim.error.code));
    if (claim.data === "mine") {
      const made = await make(auth, clientId).catch(async (failure: unknown) => {
        await db.rpc("call_voice_store", { p_lease: lease }); // no secret: the lease is let go, so the next request tries at once (N-4)
        throw failure;
      });
      const stored = await db.rpc("call_voice_store", { p_lease: lease, p_secret: JSON.stringify(made) });
      if (stored.error || stored.data !== true) {
        await remove(auth, made, clientId); // the lease ran out, or the client was disconnected meanwhile
        throw stored.error ? notReached(new DbError("store the calling key", stored.error.code)) : new ProviderError("TWILIO_VOICE_BUSY", null, false, null);
      }
      return made;
    }
    if (claim.data === "busy") await sleep(WAIT_MS);
  }
  throw new ProviderError("TWILIO_VOICE_BUSY", null, false, null);
}

/** Disconnect: the client's calling key and app are deleted in its Twilio account (best effort; the secret goes with the connection). */
export async function removeVoiceApp(db: ScopedDb, clientId: number): Promise<void> {
  const pair = await saved(db, clientId);
  if (!pair) return;
  const { auth } = await twilioCredentials(db, { connected: false });
  await remove(auth, pair, clientId);
}
