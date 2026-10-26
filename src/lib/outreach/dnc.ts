// Task R6a-6 (spec "Phone rules"): the national do-not-call registry's lists, as an owner uploads the files Renan's SAN downloads. The
// registry's own page for the file layout sits behind the SAN's login (not read; Verify-first in the report), so the parser takes any line
// whose digits are one US number of 10 digits (or 11 with the leading 1): "813,5550101", "8135550101", "(813) 555-0101" and "1-813-555-0101"
// alike. Anything else on a line is skipped and counted. The browser parses the file and sends it in chunks a server action takes
// (Next.js's default body limit is 1 MB); call_start reads the lists (OB021, OB022).

/** Numbers per chunk: 50,000 ten-digit numbers are about 650 kB as JSON. */
export const DNC_CHUNK = 50_000;
/** A list counts this many days from its download (47 CFR 64.1200(c)(2)'s safe harbor); dnc_check warns 3 days [A] before. */
export const DNC_MAX_AGE_DAYS = 31;

const NUMBER = /^[2-9][0-9]{2}[2-9][0-9]{6}$/;

/** The file's numbers (10 digits, each once, in file order), their area codes (sorted) and how many non-blank lines were not a number. */
export function parseDncFile(text: string): { numbers: string[]; areaCodes: string[]; skipped: number } {
  const seen = new Set<string>();
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const digits = line.replace(/\D/g, "");
    const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
    if (NUMBER.test(ten)) seen.add(ten);
    else skipped++;
  }
  const numbers = [...seen];
  return { numbers, areaCodes: [...new Set(numbers.map((n) => n.slice(0, 3)))].sort(), skipped };
}

/** The numbers in chunks of DNC_CHUNK. */
export const dncChunks = (numbers: string[]): string[][] =>
  Array.from({ length: Math.ceil(numbers.length / DNC_CHUNK) }, (_, i) => numbers.slice(i * DNC_CHUNK, (i + 1) * DNC_CHUNK));
