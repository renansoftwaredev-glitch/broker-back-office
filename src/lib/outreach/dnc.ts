// Task R6a-6 (spec "Phone rules"; EN443): the national do-not-call registry's lists, as an owner uploads the files Renan's SAN downloads.
// The registry's own page for the file layout sits behind the SAN's login (not read; Verify-first in the report), so the parser takes a
// line whose digits are one US number of 10 digits (or 11 with the leading 1): "813,5550101", "8135550101", "(813) 555-0101" and
// "1-813-555-0101" alike. A full list only: one line that is anything else refuses the whole file, and an area code's new list under 90% [A]
// of the one before is refused by the database (dnc_import_check), keeping the old lists. The browser parses the file and sends it in
// chunks a server action takes (Next.js's default body limit is 1 MB); call_start reads the lists (OB021, OB022).

/** Numbers per chunk: 50,000 ten-digit numbers are about 650 kB as JSON. */
export const DNC_CHUNK = 50_000;
/** A list counts this many days from its download (47 CFR 64.1200(c)(2)'s safe harbor); dnc_check warns 3 days [A] before. */
export const DNC_MAX_AGE_DAYS = 31;

const NUMBER = /^[2-9][0-9]{2}[2-9][0-9]{6}$/;

/** The file's numbers (10 digits, each once, in file order), their area codes (sorted) and the line numbers (from 1) of the non-blank
 *  lines that are not one number: any of them refuses the file. */
export function parseDncFile(text: string): { numbers: string[]; areaCodes: string[]; bad: number[] } {
  const seen = new Set<string>();
  const bad: number[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const digits = line.replace(/\D/g, "");
    const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
    if (NUMBER.test(ten)) seen.add(ten);
    else bad.push(i + 1);
  });
  const numbers = [...seen];
  return { numbers, areaCodes: [...new Set(numbers.map((n) => n.slice(0, 3)))].sort(), bad };
}

const FULL_FILE = "Upload the full list file as it was downloaded.";
/** Why a file with lines that are not numbers was not uploaded (up to three lines named). */
export function dncBadLineWords(bad: number[]): string {
  if (bad.length === 1) return `Line ${bad[0]} is not a phone number, so this file was not uploaded. ${FULL_FILE}`;
  const named = bad.length > 3 ? `${bad.slice(0, 3).join(", ")} and ${bad.length - 3} more` : `${bad.slice(0, -1).join(", ")} and ${bad.at(-1)}`;
  return `Lines ${named} are not phone numbers, so this file was not uploaded. ${FULL_FILE}`;
}

export type DncArea = { area_code: string; numbers: number; previous: number | null };
/** Why dnc_import_check refused an upload: each area code whose new list is under 90% [A] of the one before, with both counts. */
export function dncShortWords(areas: DncArea[]): string {
  const short = areas.filter((a) => a.previous !== null && a.numbers * 10 < a.previous * 9);
  const each = short.map(
    (a) => `area code ${a.area_code} has ${a.numbers.toLocaleString("en-US")} numbers, fewer than 90% of the ${a.previous!.toLocaleString("en-US")} in its list now`,
  );
  return `This upload was not saved: ${each.join("; ")}. Upload the full list for each area code, not a list of changes. The lists you have stay as they are.`;
}

/** The numbers in chunks of DNC_CHUNK. */
export const dncChunks = (numbers: string[]): string[][] =>
  Array.from({ length: Math.ceil(numbers.length / DNC_CHUNK) }, (_, i) => numbers.slice(i * DNC_CHUNK, (i + 1) * DNC_CHUNK));
