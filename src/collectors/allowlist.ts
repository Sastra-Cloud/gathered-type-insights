import { listEnv } from "./http";

/**
 * A credential often sees more than this dashboard should show: other websites in the same Google
 * account, other Facebook Pages, other YouTube channels. These settings name what to collect.
 * Each is optional; when one is unset, that source collects everything its credential can see.
 */

function hostOf(value: string) {
  const trimmed = value.trim().toLowerCase().replace(/^sc-domain:/, "");
  try {
    return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`).hostname.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^www\./, "");
  }
}

/** The sites named in INSIGHTS_SITES, or null when the setting is empty. */
export function siteAllowlist(env: Record<string, string | undefined>): Set<string> | null {
  const sites = listEnv(env.INSIGHTS_SITES).map(hostOf).filter(Boolean);
  return sites.length ? new Set(sites) : null;
}

/**
 * Whether a URL, host or Search Console property belongs to an allowed site. Hosts must match
 * exactly, ignoring a leading "www.": listing press.example.org does not admit another.press.example.org.
 */
export function siteAllowed(allowed: Set<string> | null, value: string | null | undefined) {
  if (!allowed) return true;
  return Boolean(value) && allowed.has(hostOf(value!));
}

/** The identifiers named in a setting such as META_PAGE_IDS, or null when it is empty. */
export function idAllowlist(value: string | undefined): Set<string> | null {
  const ids = listEnv(value);
  return ids.length ? new Set(ids) : null;
}
