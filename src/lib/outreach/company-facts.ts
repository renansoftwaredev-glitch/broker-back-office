// Task R6b-1 (Rulings EN418, EN424): every claim about Trifecta comes from this code-owned list. Each fact has its value, its source, who
// confirmed it and when, and an expiry after which it must be confirmed again. A fact with no source, no confirmer or past its expiry does
// not exist for the writer. Changing one is a code change with its confirmation. Pure: the editor and the Data sources page may import it.
//   company_name                       the name the sender uses in outreach (EN424: "use just Trifecta for now")
//   serves_trade_area:{trade}:{area}   at least one current client in that trade and area (source: the CRM count; an owner confirms)
//   offers:{capability}                a live module delivers it (answering, booking, messages, reviews)
import { bannedWordIn } from "./words";

export type CompanyFact = { id: string; value: string; source: string; confirmedBy: string; confirmedOn: string; expiresOn: string | null };

// serves_trade_area and offers entries stay out until someone confirms them (EN418): without them intro_local and the offers are not offered.
export const COMPANY_FACTS: readonly CompanyFact[] = [
  { id: "company_name", value: "Trifecta", source: "Renan's decision of 2026-10-25", confirmedBy: "Renan", confirmedOn: "2026-10-25", expiresOn: null },
];

export class CompanyFactError extends Error {
  readonly code = "OB020";
  constructor(word: string) {
    super(`OB020: the sending name holds the restricted word "${word}"`);
    this.name = "CompanyFactError";
  }
}

/**
 * The facts the writer may use on `now`: sourced, confirmed and not expired (an expiry date is the last day it holds, read in UTC).
 * Throws OB020 when the current company_name holds a word from OB_WORDS_FL ("Trifecta Credit Solutions", "Trifecta Funding").
 */
export function loadCompanyFacts(now: Date, facts: readonly CompanyFact[] = COMPANY_FACTS): CompanyFact[] {
  // ponytail: the day is UTC's, so a fact can lapse up to five hours early in Eastern time (the safe side)
  const today = now.toISOString().slice(0, 10);
  const current = facts.filter((f) => f.source.trim() && f.confirmedBy.trim() && (f.expiresOn === null || f.expiresOn >= today));
  for (const f of current) {
    const word = f.id === "company_name" ? bannedWordIn(f.value) : null;
    if (word) throw new CompanyFactError(word);
  }
  return current.map((f) => ({ ...f }));
}
