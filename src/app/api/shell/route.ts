import { ActionError } from "@/lib/actions/result";
import { readCapped } from "@/lib/read-capped";
import { readShell, shellRequest } from "@/lib/shell-reads";

// The app shell's reads (Task 96, src/lib/shell-reads.ts): the sidebar's count on Workflows and the find-anything palette. Behind the proxy's
// session check; the same origin only; the body is JSON of at most 2 KB. Answers { error } with 400 for a request it does not take, 403 for
// another origin or a refusal, and never echoes the search text or a database message.
const MAX_BODY = 2_048;
const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== new URL(request.url).host) return answer({ error: "Not allowed." }, 403);
  const raw = await readCapped(request, MAX_BODY); // QF-3 SI7: never read past the cap
  if (raw === null) return answer({ error: "Too long." }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer({ error: "Not valid." }, 400);
  }
  const parsed = shellRequest.safeParse(body);
  if (!parsed.success) return answer({ error: "Not valid." }, 400);
  try {
    return answer(await readShell(parsed.data));
  } catch (error) {
    if (error instanceof ActionError) return answer({ error: error.result.error }, 403);
    // the code only: never a message, which can carry row values or the text searched for
    console.error("could not read for the app shell", { what: parsed.data.what, code: error instanceof Error ? error.name : "UNKNOWN" });
    return answer({ error: "Could not load this. Try again." }, 500);
  }
}
