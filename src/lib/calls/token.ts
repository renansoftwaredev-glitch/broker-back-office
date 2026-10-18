// Calls in the browser (Task R4b-2): the access token the browser's dialer signs in with, and the identity it rings as. The token is an
// HS256 JWT made with Node's crypto in the shape Twilio's Access Token page gives (https://www.twilio.com/docs/iam/access-tokens): header
// {typ JWT, alg HS256, cty "twilio-fpa;v=1"}; payload jti, iss (the client's API key SID), sub (its Account SID), iat, exp, and grants
// with the identity and the voice grant (outgoing.application_sid: the client's TwiML App; incoming.allow). It is signed with the API key's
// secret, handed to the person's own browser only, and never put in an address or a log.
import "server-only";
import { createHmac, randomBytes } from "node:crypto";

/** [A] How long a token lives (Twilio allows up to 24 hours); the browser asks for a new one before it ends. */
export const VOICE_TOKEN_SECONDS = 3600;

/** The identity a person rings as on one client: u<user id without hyphens>_c<client id>. Twilio's Access Token and Device pages allow
 * only letters, digits and underscores in an identity, at most 121 of them; this is 53 at most. */
export const voiceIdentity = (userId: string, clientId: number) => `u${userId.replaceAll("-", "")}_c${clientId}`;

const ADDRESS = /^client:u([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})_c([1-9][0-9]{0,17})$/;
/** Who a Twilio `client:` address is (a <Client> leg's To, a browser call's From), with the user id's hyphens put back; null for anything else. */
export function identityOf(address: string | undefined): { userId: string; clientId: number } | null {
  const m = ADDRESS.exec(address ?? "");
  return m ? { userId: m.slice(1, 6).join("-"), clientId: Number(m[6]) } : null;
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function voiceAccessToken(t: { accountSid: string; keySid: string; keySecret: string; appSid: string; identity: string; incoming: boolean; now?: Date }): string {
  const iat = Math.floor((t.now ?? new Date()).getTime() / 1000);
  const header = part({ typ: "JWT", alg: "HS256", cty: "twilio-fpa;v=1" });
  const payload = part({
    jti: `${t.keySid}-${randomBytes(8).toString("hex")}`,
    grants: { identity: t.identity, voice: { incoming: { allow: t.incoming }, outgoing: { application_sid: t.appSid } } },
    iat,
    exp: iat + VOICE_TOKEN_SECONDS,
    iss: t.keySid,
    sub: t.accountSid,
  });
  return `${header}.${payload}.${createHmac("sha256", t.keySecret).update(`${header}.${payload}`).digest("base64url")}`;
}
