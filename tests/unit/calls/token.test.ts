import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { identityOf, VOICE_TOKEN_SECONDS, voiceAccessToken, voiceIdentity } from "@/lib/calls/token";

// Task R4b-2: the browser's access token, an HS256 JWT made with Node's crypto in the shape Twilio's Access Token page gives
// (https://www.twilio.com/docs/iam/access-tokens): header typ JWT, alg HS256, cty "twilio-fpa;v=1"; payload jti, iss (the API key's SID),
// sub (the Account SID), iat, exp (at most 24 hours; ours one hour), and grants with the identity and the voice grant
// (incoming.allow, outgoing.application_sid). DOC is that page's decoded Voice example, with its placeholder SIDs filled in.
const DOC = {
  jti: "SKxxxx-1643993631",
  grants: { identity: "alice", voice: { incoming: { allow: true }, outgoing: { application_sid: "APxxxx" }, push_credential_sid: "CRxxxx" } },
  iat: 1643993631,
  exp: 1643997231,
  iss: "SKxxxx",
  sub: "ACxxxx",
};
const KEY = { sid: `SK${"1".repeat(32)}`, secret: "s3cr3t-of-the-key" };
const ACCOUNT = `AC${"2".repeat(32)}`;
const APP = `AP${"3".repeat(32)}`;
const USER = "44444444-4444-4444-4444-444444444444";
const BARE = USER.replaceAll("-", ""); // the identity carries the user id without its hyphens (Twilio allows letters, digits and _ only)
const NOW = new Date("2026-10-17T15:00:00Z");

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
const token = (incoming = true) =>
  voiceAccessToken({ accountSid: ACCOUNT, keySid: KEY.sid, keySecret: KEY.secret, appSid: APP, identity: voiceIdentity(USER, 7), incoming, now: NOW });

test("the token is Twilio's documented JWT: its header, then the payload of the page's Voice example (no push credential: mobile only)", () => {
  const [header, payload, signature] = token().split(".");
  expect(decode(header!)).toEqual({ typ: "JWT", alg: "HS256", cty: "twilio-fpa;v=1" });
  const body = decode(payload!);
  const iat = NOW.getTime() / 1000;
  expect(body).toEqual({
    jti: expect.stringMatching(new RegExp(`^${KEY.sid}-[0-9a-f]{16}$`)), // the page's SK…-<unique> form
    grants: { identity: `u${BARE}_c7`, voice: { incoming: { allow: true }, outgoing: { application_sid: APP } } },
    iat,
    exp: iat + 3600,
    iss: KEY.sid,
    sub: ACCOUNT,
  });
  // the same fields and nesting as the page's example
  expect(Object.keys(body).sort()).toEqual(Object.keys(DOC).sort());
  expect(Object.keys((body.grants as { voice: object }).voice).sort()).toEqual(Object.keys(DOC.grants.voice).filter((k) => k !== "push_credential_sid").sort());
  // HS256 over "<header>.<payload>" with the API key's secret, base64url with no padding
  expect(signature).toBe(createHmac("sha256", KEY.secret).update(`${header}.${payload}`).digest("base64url"));
});

test("an hour at most (Twilio allows 24), and each token has its own id", () => {
  expect(VOICE_TOKEN_SECONDS).toBe(3600);
  const a = decode(token().split(".")[1]!);
  expect((a.exp as number) - (a.iat as number)).toBeLessThanOrEqual(3600);
  expect(decode(token().split(".")[1]!).jti).not.toBe(a.jti);
});

test("incoming calls only for someone who takes calls in the browser", () => {
  expect((decode(token(false).split(".")[1]!).grants as { voice: { incoming: { allow: boolean } } }).voice.incoming).toEqual({ allow: false });
});

test("an identity names the person and the client, and reads back only from Twilio's client: address of that shape", () => {
  expect(voiceIdentity(USER, 7)).toBe(`u${BARE}_c7`);
  expect(identityOf(`client:u${BARE}_c7`)).toEqual({ userId: USER, clientId: 7 });
  for (const other of [undefined, "", `u${BARE}_c7`, `client:u${BARE}_c0`, `client:u${USER}-c7`, `client:u${USER}_c7`, "client:uABCDEF00444444444444444444444444_c7", "client:alice", "+13125550111", `client:u${BARE}_c7x`]) {
    expect(identityOf(other)).toBeNull();
  }
});

// Twilio's Access Token and Device pages: "The identity may only contain alpha-numeric and underscore characters", at most 121 of them.
test("a real identity, at its longest, passes Twilio's allowed pattern", () => {
  const TWILIO = /^[A-Za-z0-9_]{1,121}$/;
  for (const [user, client] of [[USER, 7], [crypto.randomUUID(), 1], ["ffffffff-ffff-ffff-ffff-ffffffffffff", Number.MAX_SAFE_INTEGER]] as const) {
    const identity = voiceIdentity(user, client);
    expect(identity).toMatch(TWILIO);
    expect(identityOf(`client:${identity}`)).toEqual({ userId: user, clientId: client });
  }
});
