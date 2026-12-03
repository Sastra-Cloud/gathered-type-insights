import { chunkRange } from "@/lib/dates";
import { collectEbookDownloads } from "./ebook-downloads";
import { bearer } from "./google-auth";
import { assertHttps, errorMessage, requestJson } from "./http";
import { emptyCollected, type Collector } from "./types";

const SOURCE = "landing_downloads";
const PROPERTY = "marketing-companion";
const HISTORY_DAYS = 400;
const EXPORT_RANGE_DAYS = 31;

export const landingDownloadsCollector: Collector = {
  source: SOURCE,
  label: "Landing pages",
  requires: ["LANDING_DOWNLOADS_URL", "LANDING_DOWNLOADS_TOKEN"],
  configured: (env) => Boolean(env.LANDING_DOWNLOADS_URL?.trim() && env.LANDING_DOWNLOADS_TOKEN?.trim()),
  maxHistoryDays: HISTORY_DAYS,
  // Keep all export windows in one collector call so each can succeed or fail independently.
  maxRangeDays: HISTORY_DAYS,
  async collect(context) {
    const base = context.env.LANDING_DOWNLOADS_URL!.trim();
    assertHttps(base);
    const origin = new URL(base).origin;
    const token = context.env.LANDING_DOWNLOADS_TOKEN!.trim();
    const headers = bearer(token);
    const result = emptyCollected();
    result.properties.push({ source: SOURCE, externalId: PROPERTY, name: "Gathered Type marketing companion", url: origin });

    let receivedExport = false;
    for (const chunk of chunkRange(context.from, context.to, EXPORT_RANGE_DAYS)) {
      const { from, to } = chunk;
      let data: unknown;
      try {
        data = await requestJson<unknown>(
          context.fetch,
          `${origin}/_gathered-type/analytics/ebook-downloads?from=${from}&to=${to}`,
          { headers },
        );
      } catch (error) {
        const message = errorMessage(error).replaceAll(token, "[redacted]");
        result.warnings.push(`Landing page export ${from} to ${to} failed. ${message}`);
        continue;
      }
      receivedExport = true;
      collectEbookDownloads(result, data, SOURCE, PROPERTY, { ...context, ...chunk });
    }

    if (!receivedExport && result.warnings.length) throw new Error(result.warnings[0]);
    return result;
  },
};
