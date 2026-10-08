// The PostgREST `or` expression for the contacts search box: the text anywhere in first name, last name, email or
// phone; digits alone also match a stored +1212... number; "pat riv" matches first name "pat" with last name "riv".
// Each term is double-quoted, so a comma or parenthesis typed by the user cannot add conditions of its own.
// Quotes and backslashes are dropped (they cannot be escaped safely inside a LIKE pattern); % and _ stay wildcards.
export function contactSearchFilter(text: string): string | null {
  const q = text.replace(/["\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
  if (!q) return null;
  const like = (column: string, term: string) => `${column}.ilike."%${term}%"`;
  const parts = ["first_name", "last_name", "email", "phone"].map((column) => like(column, q));
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 3 && digits !== q) parts.push(like("phone", digits));
  const [first, ...rest] = q.split(" ");
  if (rest.length > 0) parts.push(`and(${like("first_name", first!)},${like("last_name", rest.join(" "))})`);
  return parts.join(",");
}
