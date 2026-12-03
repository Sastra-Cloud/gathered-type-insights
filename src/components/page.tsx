import { msg } from "@/i18n";
import type { ComponentType } from "react";
import type { PageHeaderProps } from "@/themes/types";
import { FlaskConical, Plug } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { CollectedTime } from "@/components/collected-time";
import { latestCollection } from "@/data/queries";
import { RangeSwitch, SiteSelect, type SiteOption } from "@/components/filters";
import type { Range } from "@/data/range";
import { yesterday } from "@/lib/dates";

/** Title, the period in words, and the one filter row that scopes everything below it. */
export async function DashboardPageHeader({
  Header = PageHeader,
  title,
  range,
  sites,
  site,
  siteLabel,
  demo,
}: {
  Header?: ComponentType<PageHeaderProps>;
  title: string;
  range: Range;
  sites?: SiteOption[];
  site?: string;
  /** What the site filter picks, for its accessible name: "Site" unless given. */
  siteLabel?: string;
  demo?: boolean;
}) {
  const collected = await latestCollection();
  return (
    <Header title={title} period={range.previousText ? msg("{period} · compared with {previous}", { period: range.periodText, previous: range.previousText }) : msg("{period} · no earlier period to compare", { period: range.periodText })}
      collectedAt={collected?.toISOString() ?? null} demo={demo}
      filters={
        <Suspense>
          {sites && sites.length > 2 ? <SiteSelect options={sites} value={site ?? "all"} label={siteLabel} /> : null}
          <RangeSwitch range={{ id: range.id, from: range.from, to: range.to }} latest={yesterday()} />
        </Suspense>
      }
    />
  );
}

export function PageHeader({ title, period, collectedAt, demo, filters }: PageHeaderProps) {
  return (
    <>
      {demo ? (
        <div className="border-warn/30 bg-warn/10 text-foreground flex items-start gap-2.5 mb-4 rounded-lg border px-3 py-2.5 text-[13px]">
          <FlaskConical className="text-warn mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-medium">{msg("These are invented demo numbers.")}</span>{" "}{msg("Connect a source on the")}{" "}
            <Link href="/sources" className="underline underline-offset-2">{msg("Sources page")}</Link>.</p>
        </div>
      ) : null}
      <div className="filter-header sticky top-0 z-20 mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2 py-2">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-tight">{title}</h1>
          <p className="text-muted-foreground mt-1 text-[13px]">
            {period}
            {collectedAt ? <CollectedTime timestamp={collectedAt} /> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {filters}
        </div>
      </div>
    </>
  );
}

export function NotConnected({ source, children }: { source: string; children: React.ReactNode }) {
  return (
    <div className="bg-card flex flex-col items-center gap-3 rounded-xl px-6 py-14 text-center elevation-panel">
      <span className="bg-muted flex size-10 items-center justify-center rounded-full">
        <Plug className="text-muted-foreground size-5" aria-hidden="true" />
      </span>
      <h2 className="text-base font-medium">{msg("{source} is not connected yet", { source })}</h2>
      <p className="text-muted-foreground max-w-md text-[13px] leading-relaxed">{children}</p>
      <Link href="/sources" className="text-foreground text-[13px] font-medium underline underline-offset-4">{msg("See what each source needs")}</Link>
    </div>
  );
}

type SkeletonVariant = "overview" | "books" | "infographic" | "shop" | "sources" | "account" | "websites" | "search" | "youtube" | "facebook" | "app";

export function PageSkeleton({ variant }: { variant: SkeletonVariant }) {
  const management = variant === "account" || variant === "sources";
  const tileCount = variant === "overview" || variant === "shop" ? 8 : variant === "facebook" ? 5 : 4;
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label={msg("Loading")}>
      <div className="flex flex-wrap items-end justify-between gap-3 py-2">
        <div className="space-y-2">
          <div className="bg-muted h-7 w-28 rounded-md" />
          <div className="bg-muted h-4 w-56 max-w-full rounded-md" />
        </div>
        {management ? null : <div className="bg-muted h-8 w-64 max-w-full rounded-lg" />}
      </div>
      {variant === "overview" ? <div className="bg-muted h-80 rounded-xl lg:h-56" /> : null}
      {management ? (
        <>
          <div className="bg-muted h-52 rounded-xl" />
          <div className="bg-muted h-36 rounded-xl" />
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: tileCount }, (_, index) => <div key={index} className="bg-muted h-[90px] rounded-xl" />)}
          </div>
          <div className="bg-muted h-[350px] rounded-xl" />
        </>
      )}
    </div>
  );
}

export const comparisonLabel = (range: Range) => range.comparisonText ?? "";
