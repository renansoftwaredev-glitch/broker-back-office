// A positive whole number written as plain digits ("12"): not "1e3", "0x10", "5.0" or " 5". Null for anything else.
export const positiveInt = (text: string): number | null => (/^[1-9]\d{0,9}$/.test(text) ? Number(text) : null);
