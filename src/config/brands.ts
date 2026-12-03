import { z } from "zod";

/**
 * A brand groups the properties that belong to one ministry across sources, so its GA4 property,
 * Search Console site and Cloudflare zone show up together. A property joins the first brand whose
 * pattern appears in its name or URL; anything unmatched is listed under "Other".
 */
export interface Brand {
  id: string;
  name: string;
  match: string[];
}

const brandList = z.array(z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().trim().min(1),
  match: z.array(z.string().trim().min(1)).min(1),
})).refine((items) => new Set(items.map(({ id }) => id)).size === items.length);

function configuredBrands(env: Record<string, string | undefined>): Brand[] {
  if (!env.INSIGHTS_BRANDS?.trim()) return [];
  try {
    return brandList.parse(JSON.parse(env.INSIGHTS_BRANDS));
  } catch {
    throw new Error("INSIGHTS_BRANDS must be a JSON array of brand groups with unique IDs, names and match patterns.");
  }
}

export function brandFor(name: string, url?: string | null, env: Record<string, string | undefined> = process.env): string | null {
  const haystack = `${name} ${url ?? ""}`.toLowerCase();
  return configuredBrands(env).find((brand) => brand.match.some((pattern) => haystack.includes(pattern.toLowerCase())))?.id ?? null;
}

export function brandName(id: string | null | undefined, env: Record<string, string | undefined> = process.env) {
  return configuredBrands(env).find((brand) => brand.id === id)?.name ?? "Other";
}
