// A contact's tags as stored (Task QF-2, QA-1 C1). Tags show as words ("Do not contact") and are stored as keys ("do_not_contact"), so a
// tag typed as words is the same tag as the key whose words match. Client-safe: the tag picker and the contact actions both use it.

// A tag's words, for matching: "Do not contact", "do_not_contact" and "do-not-contact" are one tag. The migration
// 20261111061500_contact_tag_keys.sql compares tags the same way.
export const tagWords = (tag: string) => tag.replace(/[\s_-]+/g, " ").trim().toLowerCase();

// A new tag as a key: its words joined by "_" ("Hot buyer" is "hot_buyer").
export const tagKey = (tag: string) => tagWords(tag).replaceAll(" ", "_");

// The tags as stored: each typed tag becomes the first of `known` whose words match (the client's tag options, then the contact's own tags
// on an edit, so a tag it already has is kept as it is), else a new key. In order, no repeats, no blanks.
export function tagKeys(tags: readonly string[], known: readonly string[]): string[] {
  const byWords = new Map<string, string>();
  for (const k of known) if (!byWords.has(tagWords(k))) byWords.set(tagWords(k), k);
  return [...new Set(tags.map((tag) => byWords.get(tagWords(tag)) ?? tagKey(tag)).filter(Boolean))];
}
