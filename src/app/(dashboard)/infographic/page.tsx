import { msg } from "@/i18n";
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageContent } from "@/components/filter-transition";
import { InfographicStudio } from "@/components/infographic/studio";
import { DashboardPageHeader } from "@/components/page";
import { loadInfographicData } from "@/data/infographic";
import { pageFilters } from "@/data/load";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("Infographic") };

export default function InfographicPage({ searchParams }: PageProps<"/infographic">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="infographic" />}>
      <Infographic searchParams={searchParams} />
    </Suspense>
  );
}

/** A shareable image of the period's numbers for supporters, drawn and exported in the browser. */
async function Infographic({ searchParams }: Pick<PageProps<"/infographic">, "searchParams">) {
  const { user, range } = await pageFilters(searchParams);
  const { PageHeader } = resolveKit(user.theme);
  const data = await loadInfographicData(range);
  return (
    <>
      <DashboardPageHeader Header={PageHeader} title={msg("Infographic")} range={range} demo={data.demo} />
      <PageContent>
        <InfographicStudio key={`${range.id}:${range.from}:${range.to}`} data={data} />
      </PageContent>
    </>
  );
}
