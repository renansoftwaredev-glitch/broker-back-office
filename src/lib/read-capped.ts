// A request body read with a cap (QF-3 SI7; as /api/errors and /api/hooks/in did on their own): a sender that sends no length cannot make
// a route read more than `max` bytes. Not "server-only": the route tests import it through the routes.

/** The raw body, cut off past `max` bytes; null when it is longer (the rest is never read). */
export async function readCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(Buffer.concat(chunks));
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}
