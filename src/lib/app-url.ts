import "server-only";

// Every absolute link the app shows, sends or registers (webhook addresses, OAuth redirect_uri, /u/, /r/, /c/, /e/, /pay/; EF14) is
// APP_URL plus a path. APP_URL is https://<app> in production (go-live §6) and the checkout's own http://localhost:<port> in dev. With no
// APP_URL the caller fails closed with APP_URL_MISSING: the engine runs from cron with no request to read a host from.
export function appUrl(path: string): string {
  const base = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (!base) throw new Error("APP_URL_MISSING");
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}
