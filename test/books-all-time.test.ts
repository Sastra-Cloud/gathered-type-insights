import { createElement, Fragment, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CCR_UNDATED_EBOOKS, ccrLinkMetric } from "@/collectors/ccr-downloads";
import { EBOOK_DOWNLOADS } from "@/collectors/ebook-downloads";
import type { Stat } from "@/components/charts/stat-tile";
import { resolveRange } from "@/data/range";
import { addDays, yesterday } from "@/lib/dates";

vi.mock("server-only", () => ({}));
const { state } = vi.hoisted(() => ({ state: { range: "all" } }));

const to = yesterday();
const ids = { ga4: ["g1"], landing_downloads: ["l1"], ccr_downloads: ["c1"], book_shop: ["s1"], reader_app: ["a1"] } as Record<string, string[]>;

vi.mock("@/data/load", async (original) => ({
  ...(await original<typeof import("@/data/load")>()),
  pageFilters: async () => ({ user: { theme: "standard" }, range: resolveRange({ range: state.range }, { earliest: "2021-02-16" }) }),
  loadCatalog: async () => ({ all: [], demo: false, ids: (source: string) => ids[source] ?? [], of: () => [] }),
  loadMetrics: async (scope: string[], metrics: string[]) => {
    const values: Record<string, number> = scope.includes("g1") ? { file_downloads: 100, document_downloads: 40, audio_downloads: 60 }
      : scope.includes("l1") ? { [EBOOK_DOWNLOADS]: 12 }
      : scope.includes("c1") ? { [EBOOK_DOWNLOADS]: 2 }
      : scope.includes("s1") ? { downloads: 5 } : {};
    const current = Object.fromEntries(metrics.map((metric) => [metric, values[metric] ?? 0]));
    return { current, previous: {}, series: Object.fromEntries(metrics.map((metric) => [metric, [current[metric]]])), labels: ["x"], days: [1] };
  },
  top: async (scope: string[], dimension: string) => (dimension === "book" && scope.includes("c1")
    ? [{ key: "landing-book", label: "Landing book", value: 10 }, { key: "bible", label: "Study Bible", value: 2 }]
    : []),
}));

vi.mock("@/data/queries", async (original) => ({
  ...(await original<typeof import("@/data/queries")>()),
  dailySeries: async (scope: string[]) => (scope.includes("a1")
    ? new Map([["lifetime_downloads", new Map([[addDays(to, -1), 1000], [addDays(to, 1), 1010]])]])
    : scope.includes("c1")
      ? new Map([
          [CCR_UNDATED_EBOOKS, new Map([[addDays(to, 1), 144_824]])],
          [ccrLinkMetric("audio"), new Map([[addDays(to, -1), 4_900], [addDays(to, 1), 5_123]])],
          [ccrLinkMetric("missionary_audio"), new Map([[addDays(to, -1), 100], [addDays(to, 1), 100]])],
        ])
      : new Map()),
  breakdownReadings: async (scope: string[], _dimension: string, metrics: string[]) => (scope.includes("c1") && metrics.includes(CCR_UNDATED_EBOOKS)
    ? new Map([[CCR_UNDATED_EBOOKS, new Map([["bible", { label: "Study Bible", readings: new Map([[addDays(to, 1), 13_664]]) }]])]])
    : new Map()),
  snapshots: async () => ({}),
  firstDays: async (scope: string[]) => (scope.includes("c1") ? { [EBOOK_DOWNLOADS]: "2026-11-25" } : {}),
}));

const text = (children: ReactNode) => createElement("div", null, children);
vi.mock("@/themes", () => ({
  resolveKit: () => ({
    PageHeader: () => null,
    NotConnected: ({ children }: { children: ReactNode }) => text(children),
    Stats: ({ stats }: { stats: Stat[] }) => createElement(Fragment, null, ...stats.map((stat) => text(`[${stat.label}: ${stat.value} | ${stat.note ?? ""}]`))),
    Trend: ({ description }: { description: string }) => text(`[chart: ${description}]`),
    Ranking: ({ title, measure, items }: { title: string; measure: string; items: Array<{ label: string; value: number }> }) =>
      text(`[${title} (${measure}): ${items.map((item) => `${item.label}=${item.value}`).join(", ")}]`),
    Section: ({ title, description, children }: { title: string; description?: string; children: ReactNode }) =>
      createElement("section", null, text(`[${title}${description ? `: ${description}` : ""}]`), children),
  }),
}));
vi.mock("@/components/page", () => ({ DashboardPageHeader: () => null, comparisonLabel: () => "" }));
vi.mock("@/components/filter-transition", () => ({ PageContent: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/themes/dashboard-skeleton", () => ({ DashboardSkeleton: () => null }));

async function render(range: string) {
  state.range = range;
  const { default: BooksPage } = await import("@/app/(dashboard)/books/page");
  const stream = await renderToReadableStream(BooksPage({ params: Promise.resolve({}), searchParams: Promise.resolve({ range }) } as never));
  await stream.allReady;
  // React separates adjacent text with comment markers; drop them so each figure reads as one string.
  return (await new Response(stream).text()).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
}

describe("Books page", () => {
  beforeEach(() => vi.resetModules());

  it("adds every total without a date to All time, and says how much has none", async () => {
    const html = await render("all");
    // 100 files + 12 form and CCR requests + 1,010 app + 5 Shop + 144,824 undated on CCR.
    expect(html).toContain("[Downloads: 145951 | websites, app and Shop together · 145,824 with no date]");
    expect(html).toContain("[From websites: 144936 | files, Gathered Type website, download forms and eBook library · 144,824 with no date]");
    expect(html).toContain("[eBook downloads: 144881 | PDFs and eBooks from websites and Shop · 144,824 with no date]");
    expect(html).toContain("The 145,824 downloads with no date are in the totals above, not the chart");
    // The CCR section: dated downloads plus undated ones, and listen clicks from both counters.
    expect(html).toContain("[eBook downloads: 144826 | incl. 144,824 from before Nov 25, with no date]");
    expect(html).toContain("[Listen clicks: 5223 | incl. 5,000 from before");
    expect(html).toContain("eBook library: 144,824 eBook downloads, before Nov 25, 2026.");
    expect(html).toContain("eBook library: 5,000 listen clicks, before");
    expect(html).toContain("Gathered Type app: 1,000 downloads, before");
    expect(html).toContain("[Most requested eBooks (Download forms and eBook library downloads, all time): Study Bible=13666, Landing book=10]");
  });

  it("keeps undated totals out of other ranges", async () => {
    const html = await render("28d");
    expect(html).toContain("[Downloads: 127 | websites, app and Shop together]");
    expect(html).toContain("[eBook downloads: 2 | counted by day since Nov 25]");
    expect(html).not.toContain("with no date");
    expect(html).not.toContain("Counted before daily counts began");
    expect(html).toContain("[Most requested eBooks (Download forms and eBook library downloads): Landing book=10, Study Bible=2]");
  });
});
