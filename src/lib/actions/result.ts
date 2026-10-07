// What every server action returns: data on success, a plain message on failure.
// fieldErrors maps an input path ("name", "location.phone") to a message for that field.
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };
