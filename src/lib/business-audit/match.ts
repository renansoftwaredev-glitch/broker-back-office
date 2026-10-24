// Whether an assistant's answer names the business (Audit Task 11; spec §5.3). Pure.
// The name is normalised (lookalike letters and dashes folded, lower case, punctuation as spaces, a company suffix such as "LLC" dropped)
// and matched as whole words. A one-word name is common words too often, so it counts only beside the city. A cited page on the business's
// own domain (or a subdomain of it) counts as named.
import { normalise } from "@/lib/proposals/modules";

const SUFFIXES = new Set(["llc", "inc", "co", "ltd", "pllc", "pc", "corp", "company"]);
const words = (text: string) => normalise(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
const phrase = (list: string[]) => ` ${list.join(" ")} `;

export function namedIn(answer: string, citedUrls: string[], business: { name: string; domain: string; city?: string | null }): boolean {
  const domain = business.domain.toLowerCase().replace(/^www\./, "");
  if (domain && citedUrls.some((u) => URL.canParse(u) && (new URL(u).hostname.toLowerCase() === domain || new URL(u).hostname.toLowerCase().endsWith(`.${domain}`)))) return true;
  const name = words(business.name);
  while (name.length > 1 && SUFFIXES.has(name.at(-1)!)) name.pop();
  if (name.length === 0) return false;
  const text = phrase(words(answer));
  if (!text.includes(phrase(name))) return false;
  if (name.length >= 2) return true;
  const city = words(business.city ?? "");
  return city.length > 0 && text.includes(phrase(city));
}
