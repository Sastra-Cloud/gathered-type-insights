import { msg, uiLocale } from "@/i18n";
import { sourceDisplayName } from "@/config/identity";
import { CircleCheck, CircleDashed, CircleX, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { backfillDays } from "@/collect/settings";
import { collectors } from "@/collectors";
import type { Source } from "@/collectors/types";
import { PageContent } from "@/components/filter-transition";
import { brandName } from "@/config/brands";
import { loadCatalog } from "@/data/load";
import { dataCoverage, latestRuns, type RunRow } from "@/data/queries";
import { formatDay } from "@/data/range";
import { requireUser } from "@/lib/guard";
import { cn } from "@/lib/utils";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";
import { BackfillButton } from "./backfill-button";
import { CollectButton } from "./collect-button";

export const metadata: Metadata = { title: msg("Sources") };

const SETUP: Record<Source, string> = {
  ga4: msg("Create a Google Cloud service account, then add its email as a Viewer on each GA4 property."),
  search_console: msg("Uses the same service account. Add its email as a user on each Search Console property."),
  youtube: msg("Needs a one-time OAuth consent from the channel owner. The OAuth app must be In production, or the token expires after 7 days."),
  facebook: msg("Create your own Meta app, grant it the Page, and generate a long-lived token with pages_read_engagement and read_insights."),
  cloudflare: msg("An API token with Analytics read permission for the zones. Cloudflare keeps 30 days, so history builds from the first run."),
  reader_app: msg("The Strapi backend's read-only insights endpoint and its token. Raw events live 90 days there."),
  book_shop: msg("The shop's read-only daily totals endpoint and its key: sales, visits, book views and downloads."),
  ccr_downloads: msg("The read-only daily eBook download request export."),
  landing_downloads: msg("Collects daily eBook downloads from book landing pages through the marketing companion’s read-only export."),
};

const STATUS = {
  ok: { label: msg("Working"), icon: CircleCheck, tone: "text-good" },
  partial: { label: msg("Working, with warnings"), icon: TriangleAlert, tone: "text-warn" },
  error: { label: msg("Failing"), icon: CircleX, tone: "text-bad" },
  running: { label: msg("Collecting now"), icon: CircleDashed, tone: "text-muted-foreground" },
  waiting: { label: msg("Connected, not collected yet"), icon: CircleDashed, tone: "text-muted-foreground" },
  off: { label: msg("Not connected"), icon: CircleDashed, tone: "text-muted-foreground" },
} as const;

function when(date: Date) {
  return new Intl.DateTimeFormat(uiLocale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date) + " UTC";
}

function WarningList({ warnings, className }: { warnings: string[]; className?: string }) {
  return (
    <ul className={cn("flex list-disc flex-col gap-1 pl-5", className)}>
      {warnings.map((warning, index) => (
        <li key={`${index}:${warning}`} className="break-words">
          {warning}
        </li>
      ))}
    </ul>
  );
}

export default function SourcesPage() {
  return (
    <Suspense fallback={<DashboardSkeleton variant="sources" />}>
      <Sources />
    </Suspense>
  );
}

async function Sources() {
  await connection();
  const me = await requireUser();
  const { Section } = resolveKit(me.theme);
  const [catalog, runs, coverage] = await Promise.all([loadCatalog(), latestRuns(), dataCoverage()]);
  const scheduled = process.env.COLLECT_SCHEDULE === "on";
  const hour = String(Number(process.env.COLLECT_HOUR_UTC ?? 3)).padStart(2, "0");

  return (
    <PageContent>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-tight">{msg("Sources")}</h1>
          <p className="text-muted-foreground mt-1 text-[13px]">
            {scheduled ? msg("Collected every day at {hour}:00 UTC.", { hour }) : msg("The daily schedule is off; collection runs when triggered.")}{" "}{msg("A source switches on when its environment variables are set.")}</p>
        </div>
        {me.admin ? <CollectButton /> : null}
      </div>

      <div className="flex flex-col gap-3">
        {collectors.map((collector) => {
          const run: RunRow | undefined = runs.find((candidate) => candidate.source === collector.source);
          const sourceLabel = collector.source === "landing_downloads"
            ? msg("Landing pages")
            : collector.source === "facebook"
              ? msg("Facebook Pages")
              : collector.source === "ccr_downloads"
                ? msg("{source} eBooks", { source: sourceDisplayName(collector.source, collector.label, process.env) })
                : sourceDisplayName(collector.source, collector.label, process.env);
          const configured = collector.configured(process.env);
          const properties = catalog.of(collector.source);
          const days = coverage.find((entry) => entry.source === collector.source);
          const state = !configured ? "off" : !run ? "waiting" : ((run.status in STATUS ? run.status : "error") as keyof typeof STATUS);
          const { label, icon: Icon, tone } = STATUS[state];
          return (
            <Section
              key={collector.source}
              title={sourceLabel}
              detail={
                <p className={`mt-1 flex items-center gap-1.5 text-[13px] font-medium ${tone}`}>
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </p>
              }
              aside={
                <div className="flex flex-col items-end gap-2">
                  <dl className="text-muted-foreground grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-xs">
                    {run ? (
                      <>
                        <dt>{msg("Last run")}</dt>
                        <dd className="text-foreground text-right tabular-nums">{when(run.started_at)}</dd>
                      </>
                    ) : null}
                    {days ? (
                      <>
                        <dt>{msg("Data from")}</dt>
                        <dd className="text-foreground text-right tabular-nums">
                          {msg("{first} to {last}", { first: formatDay(days.first_day, true), last: formatDay(days.last_day, true) })}
                        </dd>
                      </>
                    ) : null}
                  </dl>
                  {me.admin && configured ? <BackfillButton source={collector.source} label={sourceLabel} days={backfillDays(collector)} /> : null}
                </div>
              }
            >

              {!configured ? (
                <div className="mt-3 text-[13px] leading-relaxed">
                  <p className="text-ink-2">{SETUP[collector.source]}</p>
                  <p className="text-muted-foreground mt-1.5">{msg("Set")}{" "}
                    {collector.requires.map((name, index) => (
                      <span key={name}>
                        {index ? ", " : ""}
                        <code className="bg-muted rounded px-1 py-0.5 font-mono text-xs">{name}</code>
                      </span>
                    ))}{msg(". The README has the steps.")}</p>
                </div>
              ) : null}

              {/* Messages come from the sources' own error text, so only admins see them. */}
              {!me.admin && (run?.error || run?.warnings?.length) ? (
                <p className="text-muted-foreground mt-3 text-[13px]">{msg("An admin can see the details.")}</p>
              ) : null}
              {me.admin && run?.error ? <p className="text-bad mt-3 text-[13px] break-words">{run.error}</p> : null}
              {me.admin && run?.warnings?.length ? (
                <div className="text-ink-2 mt-3 text-[13px]">
                  <WarningList warnings={run.warnings.slice(0, 6)} />
                  {run.warnings.length > 6 ? (
                    <details className="group mt-1">
                      <summary className="hover:text-foreground w-fit cursor-pointer pl-5 select-none">
                        <span className="group-open:hidden">{msg("Show {count} more", { count: (run.warnings.length - 6).toLocaleString(uiLocale) })}</span>
                        <span className="hidden group-open:inline">{msg("Show fewer")}</span>
                      </summary>
                      <WarningList warnings={run.warnings.slice(6)} className="mt-1" />
                    </details>
                  ) : null}
                </div>
              ) : null}

              {properties.length ? (
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {properties.map((property) => (
                    <li key={property.id} className="bg-muted text-ink-2 rounded-md px-2 py-1 text-xs">
                      {catalog.demo ? property.name : sourceDisplayName(property.source, property.name, process.env)}
                      <span className="text-muted-foreground"> · {brandName(property.brand)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Section>
          );
        })}
      </div>
    </PageContent>
  );
}
