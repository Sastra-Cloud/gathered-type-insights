import { Suspense } from "react";
import { pageFilters } from "@/data/load";
import { loadOverviewData } from "@/data/overview";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export default function OverviewPage({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<DashboardSkeleton variant="overview" />}>
      <Overview searchParams={searchParams} />
    </Suspense>
  );
}

async function Overview({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const { user, range } = await pageFilters(searchParams);
  const { Overview } = resolveKit(user.theme);
  const data = await loadOverviewData({ name: user.name, admin: user.admin }, range);
  // A range the Overview had not preloaded comes back from the server; start from it.
  return <Overview key={`${data.activeRange.id}:${data.activeRange.from}:${data.activeRange.to}`} data={data} />;
}
