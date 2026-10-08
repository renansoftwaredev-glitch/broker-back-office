import { describe, expect, it } from "vitest";
import { consentsInForce } from "@/lib/consents";

const row = (id: number, channel: string, purpose: string, captured_at: string, status = "granted") => ({ id, channel, purpose, captured_at, status });

describe("consentsInForce", () => {
  it("is empty without rows", () => {
    expect(consentsInForce([])).toEqual([]);
  });

  it("keeps the newest of several rows for one channel and purpose", () => {
    const rows = [
      row(1, "sms", "marketing", "2026-01-01T10:00:00+00:00", "granted"),
      row(2, "sms", "marketing", "2026-03-01T10:00:00+00:00", "revoked"),
      row(3, "sms", "marketing", "2026-02-01T10:00:00+00:00", "granted"),
    ];
    expect(consentsInForce(rows).map((r) => r.id)).toEqual([2]);
    expect(consentsInForce([...rows].reverse()).map((r) => r.id)).toEqual([2]); // input order does not matter
  });

  it("breaks a tie on the time by the higher id", () => {
    const rows = [row(7, "email", "marketing", "2026-01-01T10:00:00+00:00"), row(9, "email", "marketing", "2026-01-01T10:00:00+00:00", "revoked")];
    expect(consentsInForce(rows).map((r) => r.id)).toEqual([9]);
  });

  it("compares instants, not strings (different fraction lengths and offsets)", () => {
    const rows = [row(1, "voice", "transactional", "2026-01-01T10:00:00.5+00:00"), row(2, "voice", "transactional", "2026-01-01T05:30:00-05:00")];
    expect(consentsInForce(rows).map((r) => r.id)).toEqual([2]); // 10:30Z is after 10:00:00.5Z
  });

  it("keeps one row per channel and purpose", () => {
    const rows = [
      row(1, "sms", "marketing", "2026-01-01T00:00:00Z"),
      row(2, "sms", "transactional", "2026-01-02T00:00:00Z"),
      row(3, "email", "marketing", "2026-01-03T00:00:00Z"),
      row(4, "sms", "marketing", "2026-01-04T00:00:00Z", "revoked"),
      row(5, "email", "marketing", "2026-01-05T00:00:00Z", "revoked"),
    ];
    expect(consentsInForce(rows).map((r) => r.id)).toEqual([4, 2, 5]);
  });
});
