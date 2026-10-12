// A plain object: not null, not an array. For values read from a json column or any other `unknown`.
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
