import { afterEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { appUrl } from "@/lib/app-url";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("appUrl joins APP_URL and a path, and fails closed with APP_URL_MISSING without it", () => {
  vi.stubEnv("APP_URL", " https://app.example.com/ ");
  expect(appUrl("/api/hooks/in/abc")).toBe("https://app.example.com/api/hooks/in/abc");
  expect(appUrl("u/tok")).toBe("https://app.example.com/u/tok");
  vi.stubEnv("APP_URL", "http://localhost:3100");
  expect(appUrl("/api/hooks/in/abc")).toBe("http://localhost:3100/api/hooks/in/abc"); // http in dev (EF14)
  for (const missing of ["", "   "]) {
    vi.stubEnv("APP_URL", missing);
    expect(() => appUrl("/x")).toThrow("APP_URL_MISSING");
  }
  vi.stubEnv("APP_URL", undefined);
  expect(() => appUrl("/x")).toThrow("APP_URL_MISSING");
});
