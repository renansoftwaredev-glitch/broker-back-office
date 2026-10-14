import { recordAppError } from "@/lib/monitoring/record";
import { browserReport } from "@/lib/monitoring/scrub";

// A browser's error report (engine Task 89, EN178), sent by reportBrowserError. Outside the proxy's session check (src/proxy.ts), so an
// error on a public link page (/p/, /d/, /s/) is captured too. Anyone can post here, so: the same origin only (a page on another site
// cannot post from a visitor's browser), 8 KB at most, only the fields browserReport keeps (scrubbed again), and app_error_record keeps
// one row per error with a count, at most 60 new rows a minute and 1,000 in all. Answers 204 whatever it kept, so it tells a sender nothing.
export const maxDuration = 10;

const MAX_BODY = 8_192;
const answer = (status = 204) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== new URL(request.url).host) return answer(403);
  const raw = await readCapped(request);
  if (raw === null) return answer(413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer();
  }
  const report = browserReport(body);
  if (report) await recordAppError(report);
  return answer();
}

// The raw body, cut off past MAX_BODY bytes (a sender that sends no length cannot make it read more); null when it is longer.
async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(Buffer.concat(chunks));
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}
