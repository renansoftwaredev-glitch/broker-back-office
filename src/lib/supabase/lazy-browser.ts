// The Supabase browser client's factory, downloaded when a handler needs it (sign out, step-up, vault upload) rather than with the page.
// Null when the download fails (offline, or the connection dropped): the caller shows OFFLINE_MESSAGE and re-enables its buttons (RO12).
export const OFFLINE_MESSAGE = "Could not reach the server. Check your connection and try again.";

export async function loadBrowserSupabase() {
  try {
    return (await import("./browser")).createBrowserSupabase;
  } catch {
    return null;
  }
}
