import type { SourceTitle } from "@/data/download-history";

/** Suggestions always need confirmation, including exact normalized title matches. */
export function suggestBookLinks(titles: SourceTitle[]) {
  const groups = new Map<string, SourceTitle[]>();
  for (const entry of titles) {
    const key = entry.title.normalize("NFC").toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}]/gu, "");
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) =>
    group.length > 1 && new Set(group.map((entry) => entry.source)).size === group.length,
  );
}
