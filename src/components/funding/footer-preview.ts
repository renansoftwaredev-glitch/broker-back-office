// Broker profile's footer line as typed (Task F1-7, funding spec §9): the same fundingFooter every funding email ends with, over the fields
// in the form, the phone read as saving stores it (E.164), so the preview reads as the emails will once the profile is saved.
import { normalizePhone } from "@/lib/contacts/phone";
import { fundingFooter } from "@/lib/funding/footer";

export type FooterFields = { legal_name: string; dba: string; address: string; phone: string };

// I7 (ruling EN660): with no address a marketing email is refused and any other goes without the line
export const FOOTER_WARNING = "Add the business address: until then, funding marketing emails will not go, and other funding emails go without a footer line.";

/** The line, or null with no address (the warning shows then). */
export const footerPreview = (f: FooterFields, client: { name: string; locationPhone: string | null }): string | null =>
  fundingFooter({ clientName: client.name, legalName: f.legal_name, dba: f.dba, address: f.address, phone: normalizePhone(f.phone), locationPhone: client.locationPhone });
