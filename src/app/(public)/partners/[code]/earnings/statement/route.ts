import { cookieFrom, isProgramCode, SESSION_COOKIE } from "@/lib/partners/auth";
import { earningsCsv } from "@/lib/partners/commissions";
import { partnerEarnings, statementMonth } from "@/lib/partners/earnings";
import { seeOther, signInPath } from "@/lib/partners/portal";

// The partner's statement as a spreadsheet (Task 94d; spec §11.4): the session's own lines (all months, or ?month=YYYY-MM), from
// partner_earnings_read, so the same amounts and words as the page and nothing more (never a rate, a fee, a base or a deal value). A read:
// a GET with the session cookie; no session (or a partner who earns no commission) goes to sign in.
export async function GET(request: Request, { params }: RouteContext<"/partners/[code]/earnings/statement">) {
  const { code } = await params;
  if (!isProgramCode(code)) return new Response("Not found", { status: 404 });
  const month = statementMonth(new URL(request.url).searchParams.get("month"));
  let earnings: Awaited<ReturnType<typeof partnerEarnings>>;
  try {
    earnings = await partnerEarnings(code, cookieFrom(request, SESSION_COOKIE) ?? "", month);
  } catch (error) {
    console.error("partner statement failed", { code: (error as { code?: string }).code });
    return new Response("Could not make the statement. Please try again.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (!earnings?.earns) return seeOther(signInPath(code));
  return new Response(earningsCsv(earnings.lines), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="statement-${month ?? "all"}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
