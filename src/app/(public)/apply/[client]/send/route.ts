import { appUrl } from "@/lib/app-url";
import { submitIntake } from "@/lib/funding/intake-server";

const MAX_BODY = 8192; // step 1 is a few short fields

// Step 1 of the online application (Task F1-2a, funding spec §11.4, §11.5, §19), posted by the public page /apply/<booking slug> as a form
// (or JSON). The Origin must be the app's own (the page's same-origin referrer policy keeps it, next.config.ts); the body is small. Then the
// honeypot, the SQL rate limit, the schema and funding_intake_submit (C1). Answers a 303 the browser follows:
//  * to /d/<token> for a new person, whose portal opens on step 2;
//  * to /apply/<slug>?sent=1, "Check your email", for everyone else alike: an email already on file (the continue email goes to the address
//    on file, never a token to this browser), Save and finish later, or a filled honeypot;
//  * to /apply/<slug>?busy=1 past the limit ("Too many tries. Please call us").
// 400 { error: "invalid", fieldErrors } for answers the page's own schema would have refused; 404 for a page that does not exist. Logs
// codes only: never an answer, the IP, the email or the token.
export async function POST(request: Request, { params }: RouteContext<"/apply/[client]/send">) {
  const length = request.headers.get("content-length");
  if (length === null || !/^[0-9]{1,5}$/.test(length) || Number(length) > MAX_BODY) return reply({ error: "Not found" }, 404);
  if (request.headers.get("origin") !== new URL(appUrl("/")).origin) return reply({ error: "Not found" }, 404);
  const { client } = await params;
  const raw = await read(request);
  if (!raw) return reply({ error: "invalid", fieldErrors: {} }, 400);
  try {
    const answer = await submitIntake(client, raw, {
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 100) || "unknown",
      userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? "",
    });
    switch (answer.kind) {
      case "portal":
        return see(answer.path);
      case "email":
        return see(`/apply/${client}?sent=1`);
      case "busy":
        return see(`/apply/${client}?busy=1`);
      case "gone":
        return reply({ error: "Not found" }, 404);
      default:
        return reply({ error: "invalid", fieldErrors: answer.fieldErrors }, 400);
    }
  } catch (error) {
    console.error("online application: could not take step 1", { code: (error as { code?: unknown })?.code ?? "UNEXPECTED" });
    return reply({ error: "Try again" }, 500);
  }
}

const reply = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const see = (path: string) => new Response(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });

// The form's fields as strings (a JSON body as it is); null for anything else
async function read(request: Request): Promise<Record<string, unknown> | null> {
  try {
    if ((request.headers.get("content-type") ?? "").includes("application/json")) {
      const body: unknown = await request.json();
      return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    }
    const form = await request.formData();
    return Object.fromEntries([...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return null;
  }
}
