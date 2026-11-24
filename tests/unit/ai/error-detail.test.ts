// Task FW-f (step 1): why a writer call failed, as its run keeps it: the API error's own type and message (or the SDK's error name and
// message when no answer came back), scrubbed of keys, headers and any text of the request, and cut to the run's column sizes.
import { APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { errorDetailOf, ERROR_MESSAGE_MAX } from "@/lib/ai/error-detail";

const apiError = (status: number, type: string, message: string) =>
  APIError.generate(status, { type: "error", error: { type, message }, request_id: "req_011" }, undefined, new Headers({ "request-id": "req_011" }));
const SYSTEM = "You plan one section of a grant application for a grant consultant.";
const INPUT = '<packet>\n{"grant":{"title":"Brownfields Cleanup Grants for the Riverside Mill District"},"sources":[{"key":"fact:1","text":"The applicant owns the Riverside Mill parcel since 2019."}]}\n</packet>';

describe("errorDetailOf", () => {
  it("keeps the API's own error type and message of a 400", () => {
    const limit = "You have reached your specified workspace API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.";
    expect(errorDetailOf(apiError(400, "invalid_request_error", limit), [SYSTEM, INPUT])).toEqual({ type: "invalid_request_error", message: limit });
  });

  it("gives the SDK's error name and message when no answer came back", () => {
    expect(errorDetailOf(new APIConnectionTimeoutError(), [SYSTEM, INPUT])).toEqual({ type: "APIConnectionTimeoutError", message: "Request timed out." });
  });

  it("is null for anything that is not an API failure (a refusal or an unreadable answer has no cause)", () => {
    expect(errorDetailOf(undefined, [SYSTEM, INPUT])).toBeNull();
    expect(errorDetailOf(new Error("boom"), [SYSTEM, INPUT])).toBeNull();
  });

  it("takes out a key, a bearer token and a header value", () => {
    const got = errorDetailOf(apiError(401, "authentication_error",
      "invalid x-api-key: sk-ant-api03-AbCdEf_1234567890-xyz; Authorization: Bearer eyJhbGciOi.payload.sig; anthropic-version: 2023-06-01"), [SYSTEM, INPUT])!;
    expect(got.message).not.toMatch(/sk-ant|AbCdEf|eyJhbGciOi|2023-06-01/);
    expect(got.message).toContain("[key]");
    expect(got.message).toContain("[token]");
  });

  it("takes out any run of the request's own text the message quotes, as sent or with its < escaped", () => {
    const quoted = errorDetailOf(apiError(400, "invalid_request_error",
      'messages.0.content: text "The applicant owns the Riverside Mill parcel since 2019." is not allowed here'), [SYSTEM, INPUT])!;
    expect(quoted.message).toMatch(/^messages\.0\.content: text "?\[request text\]"? is not allowed here$/);
    const escaped = errorDetailOf(apiError(400, "invalid_request_error", "bad block near \\u003cpacket>\n{\"grant\":{\"title\":\"Brownfields Cleanup"), [SYSTEM, INPUT])!;
    expect(escaped.message).not.toContain("Brownfields");
    expect(errorDetailOf(apiError(400, "invalid_request_error", `system: ${SYSTEM}`), [SYSTEM, INPUT])!.message).toBe("system: [request text]");
  });

  it("cuts the message to the run's column and leaves no control character", () => {
    const got = errorDetailOf(apiError(400, "invalid_request_error", `line one\nline\ttwo ${"x".repeat(900)}`), [SYSTEM, INPUT])!;
    expect(Array.from(got.message).length).toBeLessThanOrEqual(ERROR_MESSAGE_MAX);
    expect(got.message).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(got.message.startsWith("line one line two x")).toBe(true);
  });

  it("names an unknown type plainly, never with the API's raw text", () => {
    expect(errorDetailOf(apiError(400, "not a type: <b>", "x"), [SYSTEM, INPUT])!.type).toBe("unknown");
  });

  it("never gives an empty message (the run's column holds 1 to 500 characters, and a run that cannot be written is lost)", () => {
    expect(errorDetailOf(apiError(400, "invalid_request_error", " \n "), [SYSTEM, INPUT])).toEqual({ type: "invalid_request_error", message: "(none)" });
  });
});
