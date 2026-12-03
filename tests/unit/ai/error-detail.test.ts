// Task FW-f (step 1; fix round 1, I3 and M3): why a writer call failed, as its run keeps it. The API error's own type and message only when
// they come from the API's answer (an APIError with a status and a parsed error object), scrubbed so no part of the request and nothing
// that looks like a credential, header, cookie, email address, phone or ID number is kept, cut to 500 characters; any other SDK failure
// keeps a fixed name (by instanceof, never the class's own name) and no message; anything that is not an SDK failure keeps nothing.
import {
  APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError, InternalServerError,
} from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { errorDetailOf, ERROR_MESSAGE_MAX } from "@/lib/ai/error-detail";

const apiError = (status: number, type: unknown, message: unknown) =>
  APIError.generate(status, { type: "error", error: { type, message }, request_id: "req_011" }, undefined, new Headers({ "request-id": "req_011" }));
// a system prompt as a writer call sent one (the grant writer's first lines; the broker product removed the writer itself)
const SYSTEM = "You plan one section of a grant application for a grant consultant. You say what the section must show the funder's reviewers. You do not write the section.";
// the data as a job builds it: JSON with every "<" escaped (final merge: JSON alone, no packet tags)
const INPUT = JSON.stringify({ grant: { title: "Brownfields Cleanup Grants" }, sources: [
  { key: "fact:1", text: "Mill Co LLC owns the Riverside Mill parcel since 2019." }, { key: "fact:2", text: "EIN 12-3456789" },
] }).replace(/</g, "\\u003c");
const SENT = [SYSTEM, INPUT];
const message = (text: string) => errorDetailOf(apiError(400, "invalid_request_error", text), SENT)!.message!;
const LIMIT = "You have reached your specified workspace API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.";

describe("errorDetailOf: what comes from the API's answer", () => {
  it("keeps the API's own error type and message of a 400, its date and time included", () => {
    expect(errorDetailOf(apiError(400, "invalid_request_error", LIMIT), SENT)).toEqual({ type: "invalid_request_error", message: LIMIT });
  });

  it("keeps the API's own numbers, such as a token count", () => {
    expect(message("prompt is too long: 1052345 tokens > 1000000 maximum")).toBe("prompt is too long: 1052345 tokens > 1000000 maximum");
  });

  it("names a type that is not a plain word by the error's class, and keeps the scrubbed message", () => {
    expect(errorDetailOf(apiError(400, "not a type: <b>", "x"), SENT)).toEqual({ type: "BadRequestError", message: "x" });
  });

  it("never gives an empty message (the run's column holds 1 to 500 characters, and a run that cannot be written is lost)", () => {
    expect(errorDetailOf(apiError(400, "invalid_request_error", " \n "), SENT)).toEqual({ type: "invalid_request_error", message: "(none)" });
  });

  it("cuts the message to the run's column and leaves no control character", () => {
    const got = message(`line one\nline\ttwo ${"x".repeat(900)}`);
    expect(Array.from(got).length).toBeLessThanOrEqual(ERROR_MESSAGE_MAX);
    expect(got).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(got.startsWith("line one line two x")).toBe(true);
  });
});

describe("errorDetailOf: no part of the request, and no credential or ID number (I3)", () => {
  const leaks: [string, string, string[]][] = [
    ["a short quote of a name and an EIN", "value 'Mill Co LLC' with ein '12-3456789' is invalid", ["Mill Co", "12-3456789"]],
    ["a JSON-escaped echo of the data", 'bad block {\\"applicant\\":\\"Mill Co LLC\\",\\"ein\\":\\"12-3456789\\"} here', ["Mill Co", "12-3456789", "applicant"]],
    ["an unquoted run of the data", "the field Riverside Mill parcel since is not valid", ["Riverside Mill parcel"]],
    ["the system prompt quoted across a line break", "system: You plan one\nsection of a grant application for a grant consultant.", ["plan one section", "grant consultant"]],
    ["headers in JSON form", '{"x-api-key":"proxy-key-123456","cookie":"a=b; sess=SECRET"}', ["proxy-key-123456", "SECRET"]],
    ["a key in a plain header", "invalid x-api-key: sk-ant-api03-AbCdEf_1234567890-xyz", ["sk-ant", "AbCdEf"]],
    ["a Bearer token", "Authorization: Bearer eyJhbGciOi.payload.sig was refused", ["eyJhbGciOi"]],
    ["a Basic credential", "Authorization: Basic dXNlcjpwYXNzd29yZA== was refused", ["dXNlcjpwYXNzd29yZA"]],
    ["every cookie pair", "cookie: a=b; sess=SECRET; other=1 was refused", ["SECRET", "other=1", "a=b"]],
    ["an email address", "contact admin@example.org for access", ["admin@example.org"]],
    ["a phone number", "call (555) 123-4567 for access", ["123-4567"]],
    ["an SSN", "the number 123-45-6789 is not allowed", ["123-45-6789"]],
    ["an EIN", "the EIN 98-7654321 is not allowed", ["98-7654321"]],
  ];
  it.each(leaks)("takes out %s", (_, text, gone) => {
    const got = message(text);
    for (const g of gone) expect(got, got).not.toContain(g);
  });
});

describe("errorDetailOf: any other SDK failure keeps a fixed name and no message (M3)", () => {
  it.each([
    ["a time-out", new APIConnectionTimeoutError(), "APIConnectionTimeoutError"],
    ["a connection that never opened", new APIConnectionError({ message: "Connection error." }), "APIConnectionError"],
    ["a cancelled call", new APIUserAbortError(), "APIUserAbortError"],
    ["a body that is not the API's JSON (a proxy's page)", APIError.generate(502, undefined, "<html>proxy for Mill Co LLC</html>", new Headers()), "InternalServerError"],
    ["a JSON body without the API's error object", APIError.generate(400, { detail: "Mill Co LLC" }, undefined, new Headers()), "BadRequestError"],
  ])("%s", (_, error, name) => {
    expect(errorDetailOf(error, SENT)).toEqual({ type: name, message: null });
  });

  it("names the class it is an instance of, never the class's own name (a production build may shorten it)", () => {
    class a extends APIConnectionTimeoutError {}
    class b extends InternalServerError {}
    expect(errorDetailOf(new a(), SENT)!.type).toBe("APIConnectionTimeoutError");
    expect(errorDetailOf(new b(503, undefined, undefined, new Headers()), SENT)!.type).toBe("InternalServerError");
  });

  it("is null for anything that is not an SDK failure (a refusal or an unreadable answer has no cause)", () => {
    expect(errorDetailOf(undefined, SENT)).toBeNull();
    expect(errorDetailOf(new Error("boom"), SENT)).toBeNull();
  });
});
