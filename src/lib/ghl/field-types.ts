import type { GhlDataType } from "./types";

// Local field types (field_definitions.type) and GHL's custom field data types.
// Only contact and opportunity fields are exported: GHL has no company model.

/** The two choices a local boolean becomes in GHL (a SINGLE_OPTIONS field). Pass them as `options` when creating it. */
export const GHL_BOOLEAN_OPTIONS = ["Yes", "No"] as const;

// Maps, not objects: the keys of fromGhlType come from GHL, and "constructor" must not find Object's.
const TO_GHL = new Map<string, GhlDataType>([
  ["text", "TEXT"],
  ["number", "NUMERICAL"],
  ["money", "MONETORY"],
  ["date", "DATE"],
  ["boolean", "SINGLE_OPTIONS"], // options: GHL_BOOLEAN_OPTIONS
  ["dropdown", "SINGLE_OPTIONS"], // options: the definition's own
  ["multi-select", "MULTIPLE_OPTIONS"],
  ["phone", "PHONE"],
  ["email", "TEXT"],
  ["url", "TEXT"],
]);

const FROM_GHL = new Map<string, string>([
  ["TEXT", "text"],
  ["LARGE_TEXT", "text"],
  ["NUMERICAL", "number"],
  ["FLOAT", "number"],
  ["MONETORY", "money"],
  ["DATE", "date"],
  ["SINGLE_OPTIONS", "dropdown"],
  ["MULTIPLE_OPTIONS", "multi-select"],
  ["CHECKBOX", "multi-select"],
  ["PHONE", "phone"],
]);

export const toGhlType = (type: string): GhlDataType => TO_GHL.get(type) ?? "TEXT";

/** The local field type for a GHL data type; anything this app has no type for is text. */
export const fromGhlType = (dataType: string): string => FROM_GHL.get(dataType) ?? "text";
