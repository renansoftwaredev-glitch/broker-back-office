// The outside services an audit run uses (Audit Task 7; plan refresh G6): the reader, and Google's speed test when AUDIT_GOOGLE_API_KEY is
// set (a server-only Vercel variable; with none the speed check is skipped as NOT_SET_UP). Tasks 9 and 11 add Places and the answer check.
// Tests and the e2e run point the reader at a site mock with AUDIT_SITE_BASE_URL (refused in production, like every test override): each
// request then goes to <mock>/__site?url=<address>, with the headers the reader would have sent; nothing reaches a real site.
import "server-only";
import http from "node:http";
import type https from "node:https";
import { testBase } from "@/lib/connectors/test-override";
import { createReader, type Reader } from "./reader";
import { runSpeedTest, type SpeedFacts } from "./speed";

export type AuditServices = { reader: Reader; speed: ((url: string) => Promise<SpeedFacts>) | null };

function testReader(base: string): Reader {
  const viaMock = ((options: https.RequestOptions, callback: (response: http.IncomingMessage) => void) => {
    const address = `${options.port === 80 ? "http" : "https"}://${options.hostname}${options.path}`;
    const target = new URL(`${base}/__site`);
    target.searchParams.set("url", address);
    return http.request(target, { method: options.method, headers: options.headers }, callback);
  }) as unknown as typeof https.request;
  return createReader({ request: viaMock, httpRequest: viaMock as unknown as typeof http.request });
}

/** A fresh reader (its robots.txt answers and turns last one run) and the speed test, for one run of the worker. */
export function auditServices(): AuditServices {
  const base = testBase("AUDIT_SITE_BASE_URL"); // refused in production (Task 89)
  const key = process.env.AUDIT_GOOGLE_API_KEY?.trim();
  return { reader: base ? testReader(base) : createReader(), speed: key ? (url) => runSpeedTest(url, key) : null };
}
