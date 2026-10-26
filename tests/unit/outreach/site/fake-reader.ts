// A Reader that answers from a table, for the finder's unit tests (no network). `asked` lists every page asked for, in order.
import type { PageResult, Reader, ReaderCode } from "@/lib/business-audit/reader";

export type FakePage = { status?: number; html?: string; code?: ReaderCode; final?: string };

export function fakeReader(pages: Record<string, FakePage>): Reader & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    robots: async () => ({ rules: { all: "allow", groups: [], sitemaps: [] }, status: 404, code: null }),
    page: async (url: string): Promise<PageResult> => {
      asked.push(url);
      const p = pages[url];
      const status = p ? (p.status ?? 200) : 404;
      const html = p?.html !== undefined && status >= 200 && status < 300 && !p.code ? p.html : null;
      return { url, final_url: p?.final ?? url, status, fetched_at: "2026-10-25T12:00:00.000Z", html, sha256: null, hsts: false, code: p?.code ?? null };
    },
  };
}
