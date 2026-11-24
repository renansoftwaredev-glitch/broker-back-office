// The outside services an audit run uses (Audit Tasks 7 and 11; plan refresh G6): the reader, Google's speed test when AUDIT_GOOGLE_API_KEY is
// set (a server-only Vercel variable; with none the speed check is skipped as NOT_SET_UP), and the assistant-answer sample on Trifecta's
// ANTHROPIC_API_KEY (with none it is skipped the same way). Google's live listing data is read by the pages, not the worker (google.ts).
// Tests and the e2e run point the reader at a site mock with AUDIT_SITE_BASE_URL (refused in production, like every test override): each
// request then goes to <mock>/__site?url=<address>, with the headers the reader would have sent; nothing reaches a real site.
import "server-only";
import http from "node:http";
import type https from "node:https";
import type { AiRun } from "@/lib/ai/step";
import { testBase } from "@/lib/connectors/test-override";
import type { AnswerFacts } from "./answer-rules";
import { type AnswerInput, answerClient, runAnswerCheck } from "./answers";
import { createReader, type Reader } from "./reader";
import { runSpeedTest, type SpeedFacts } from "./speed";

export type AuditServices = {
  reader: Reader;
  speed: ((url: string) => Promise<SpeedFacts>) | null;
  answers: ((input: AnswerInput, notAfter: number, run: AiRun) => Promise<AnswerFacts>) | null; // AIO-1: the audit client's ledger and AI switch
};

function testReader(base: string, options: { maxCrawlDelayMs?: number }): Reader {
  const viaMock = ((options: https.RequestOptions, callback: (response: http.IncomingMessage) => void) => {
    const address = `${options.port === 80 ? "http" : "https"}://${options.hostname}${options.path}`;
    const target = new URL(`${base}/__site`);
    target.searchParams.set("url", address);
    return http.request(target, { method: options.method, headers: options.headers }, callback);
  }) as unknown as typeof https.request;
  return createReader({ request: viaMock, httpRequest: viaMock as unknown as typeof http.request, ...options });
}

/** A fresh reader (its robots.txt answers and turns last one run): the site mock's when AUDIT_SITE_BASE_URL is set (refused in production,
 *  Task 89). Task RXc-1: the receptionist's knowledge pages are read with it too, with a cap on a site's Crawl-delay (fix round 1, I2). */
export function siteReader(options: { maxCrawlDelayMs?: number } = {}): Reader {
  const base = testBase("AUDIT_SITE_BASE_URL");
  return base ? testReader(base, options) : createReader(options);
}

/** A fresh reader and the speed test, for one run of the worker. */
export function auditServices(): AuditServices {
  const key = process.env.AUDIT_GOOGLE_API_KEY?.trim();
  let claude: ReturnType<typeof answerClient> = null;
  try {
    claude = answerClient();
  } catch {
    claude = null; // a test override left on in production: refused and logged by testBase; the check reads "not set up"
  }
  return {
    reader: siteReader(),
    speed: key ? (url) => runSpeedTest(url, key) : null,
    answers: claude ? (input, notAfter, run) => runAnswerCheck(input, claude, notAfter, run) : null,
  };
}
