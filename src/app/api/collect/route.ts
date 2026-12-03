import { runCollection } from "@/collect/run";
import { SOURCES, type Source } from "@/collectors/types";
import { isDay } from "@/lib/dates";
import { safeEqual, strongSecret } from "@/lib/secure";

/**
 * Starts a collection for an external scheduler or a backfill:
 *   curl -X POST -H "Authorization: Bearer $COLLECT_TOKEN" "https://host/api/collect?days=400"
 * The token must be at least 32 characters and travels only in the Authorization header.
 * It answers at once and collects in the background, since a backfill can take minutes.
 */
const NO_STORE = { "cache-control": "no-store" };

export async function POST(request: Request) {
  // Off, and indistinguishable from a missing route, until a strong token is configured.
  const expected = strongSecret(process.env.COLLECT_TOKEN);
  if (!expected) return new Response(null, { status: 404 });
  const given = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
  if (!safeEqual(given, expected)) return Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });

  const params = new URL(request.url).searchParams;
  const days = params.get("days");
  const from = params.get("from") ?? undefined;
  const to = params.get("to") ?? undefined;
  const sources = params.get("source")?.split(",").map((source) => source.trim()).filter(Boolean);
  if (days && !(Number.isInteger(Number(days)) && Number(days) > 0)) return Response.json({ error: "days must be a positive integer" }, { status: 400 });
  if ((from && !isDay(from)) || (to && !isDay(to))) return Response.json({ error: "from and to take YYYY-MM-DD" }, { status: 400 });
  if (sources?.some((source) => !(SOURCES as readonly string[]).includes(source))) {
    return Response.json({ error: `source must be one of ${SOURCES.join(", ")}` }, { status: 400 });
  }

  void runCollection({ trigger: "manual", days: days ? Number(days) : undefined, from, to, sources: sources as Source[] | undefined })
    .then(({ locked, results }) => {
      const summary = locked ? "another run was in progress" : results.map((result) => `${result.source}=${result.status}`).join(" ");
      console.log(`[collect] requested run: ${summary}`);
    })
    .catch((error) => console.error("[collect] requested run failed", error));

  return Response.json({ started: true }, { status: 202, headers: NO_STORE });
}
