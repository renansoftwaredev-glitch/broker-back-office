// A member's GET that opens a file (the signed copy and a template's PDF log a vault open; a voicemail asks Twilio) answers only a request
// the app's own page or the address bar started (Task 92-2, C11; T89 security M3). Every current browser sends Sec-Fetch-Site and no page
// can set it, so a link, <img> or <audio> on another site that borrows a signed-in member's cookies says "cross-site" (or "same-site" from
// a sibling subdomain) and is refused before anything is read or logged. A request without the header is not a browser's (or a browser
// too old to send it) and is answered as before.
export function fromAnotherSite(request: Request): Response | null {
  const site = request.headers.get("sec-fetch-site");
  if (site !== "cross-site" && site !== "same-site") return null;
  return new Response("Open this from the app.", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
