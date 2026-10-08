// Words for what the settings screens and the pack viewer show in place of the stored keys.

export const OBJECTS = [
  ["contact", "Contact"],
  ["company", "Company"],
  ["opportunity", "Opportunity"],
] as const;
export type FieldObject = (typeof OBJECTS)[number][0];

// The same list as field_definitions.type (see the core schema migration).
export const FIELD_TYPES = [
  ["text", "Text"],
  ["number", "Number"],
  ["money", "Money (USD)"],
  ["date", "Date"],
  ["boolean", "Yes or no"],
  ["dropdown", "Dropdown"],
  ["multi-select", "Multi-select"],
  ["phone", "Phone"],
  ["email", "Email"],
  ["url", "Web address"],
] as const;

export type FieldType = (typeof FIELD_TYPES)[number][0];
export const fieldTypeLabel = (type: string) => FIELD_TYPES.find(([value]) => value === type)?.[1] ?? type;
export const hasOptions = (type: string) => type === "dropdown" || type === "multi-select";

export const STAGE_KINDS = [
  ["open", "Open"],
  ["won", "Won"],
  ["lost", "Lost"],
] as const;
export type StageKind = (typeof STAGE_KINDS)[number][0];
export const stageKindLabel = (kind: string) => `${STAGE_KINDS.find(([value]) => value === kind)?.[1] ?? kind} stage`;
