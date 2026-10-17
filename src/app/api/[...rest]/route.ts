// An /api address with no route (Task 92-13, C137): 404 JSON for every method. Next alone answers a POST there with its not-found page and
// 200, so a provider posting to an old or wrong webhook address would see success and never retry. Every real route wins over this one
// (a catch-all has the lowest priority), and the proxy skips it (src/proxy.ts), so a call with no session gets the 404, not /login.
const notFound = () => Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });

export { notFound as GET, notFound as POST, notFound as PUT, notFound as PATCH, notFound as DELETE, notFound as HEAD, notFound as OPTIONS };
