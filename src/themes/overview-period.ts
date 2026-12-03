import { DEFAULT_RANGE } from "@/data/range";

/**
 * Records a range the Overview switched to on its own (it preloads the rolling windows), so the
 * address still matches what is shown and can be bookmarked. Other ranges load through the URL.
 */
export function showRangeInUrl(id: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete("from");
  url.searchParams.delete("to");
  if (id === DEFAULT_RANGE) url.searchParams.delete("range");
  else url.searchParams.set("range", id);
  window.history.replaceState(null, "", url);
}
