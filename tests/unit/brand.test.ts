import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Broker P0 Task 9: the brand each copy shows, read through the anon client, with a fallback that never breaks a page.
const rpc = vi.fn();
const anon = vi.hoisted(() => ({ missing: false }));
vi.mock("@/lib/supabase/anon", () => ({
  createAnonSupabase: () => {
    if (anon.missing) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
    return { rpc };
  },
}));

const { BRAND_FALLBACK, getBrand } = await import("@/lib/brand");
const { BrandLogo } = await import("@/components/brand-logo");

describe("getBrand", () => {
  beforeEach(() => {
    rpc.mockReset();
    anon.missing = false;
  });

  it("falls back when no brand is set", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await getBrand()).toEqual(BRAND_FALLBACK);
  });

  it("falls back to the default name when the row has none", async () => {
    rpc.mockResolvedValue({ data: [{ name: null, logo_url: null, support_email: "help@example.com", support_phone: null }], error: null });
    expect(await getBrand()).toEqual({ ...BRAND_FALLBACK, supportEmail: "help@example.com" });
  });

  it("falls back when the read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "not found" } });
    expect((await getBrand()).name).toBe("Funding desk");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("falls back when the client cannot be made (no Supabase address)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    anon.missing = true;
    expect(await getBrand()).toEqual(BRAND_FALLBACK);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("returns the brand that is set", async () => {
    rpc.mockResolvedValue({
      data: [{ name: "Acme Funding", logo_url: "https://cdn.example.com/logo.png", support_email: "help@acme.example", support_phone: "+15551234567" }],
      error: null,
    });
    expect(await getBrand()).toEqual({
      name: "Acme Funding",
      logoUrl: "https://cdn.example.com/logo.png",
      supportEmail: "help@acme.example",
      supportPhone: "+15551234567",
    });
    expect(rpc).toHaveBeenCalledWith("platform_brand");
  });
});

describe("BrandLogo", () => {
  it("shows the name when there is no logo", () => {
    const html = renderToStaticMarkup(createElement(BrandLogo, { brand: BRAND_FALLBACK, tone: "dark" }));
    expect(html).toContain("Funding desk");
    expect(html).not.toContain("<img");
  });

  it("shows the logo with the name as its alt text", () => {
    const html = renderToStaticMarkup(createElement(BrandLogo, { brand: { ...BRAND_FALLBACK, name: "Acme Funding", logoUrl: "https://cdn.example.com/logo.png" }, tone: "light" }));
    expect(html).toContain('src="https://cdn.example.com/logo.png"');
    expect(html).toContain('alt="Acme Funding"');
  });
});
