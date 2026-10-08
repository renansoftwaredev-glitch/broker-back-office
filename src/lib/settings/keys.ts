// A name as a key the settings actions accept: lower-case letters, numbers and underscores, starting with a letter, 64 characters at most.
// A key that is taken gets a number, so adding a row never lands on (and renames) one that exists.
export function keyFromName(name: string, taken: Iterable<string>): string {
  let base = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 56);
  if (!/^[a-z]/.test(base)) base = `x_${base}`.replace(/_$/, ""); // "24 hour" is x_24_hour, and no name at all is x
  const used = new Set(taken);
  let key = base;
  for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
  return key;
}
