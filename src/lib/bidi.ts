// QF-3 SI2: the hidden characters that change the direction text is drawn in (embeddings and overrides U+202A to U+202E, isolates U+2066
// to U+2069, the marks U+200E, U+200F and U+061C). Taken out where untrusted text comes in (imports, webhooks, forms, the booking page and
// the online application), so a name such as "qa2" + U+202E + "fdp.exe" can never be shown as "qa2exe.pdf". Pure; browser-safe.
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;

export const stripBidi = (text: string): string => text.replace(BIDI, "");
