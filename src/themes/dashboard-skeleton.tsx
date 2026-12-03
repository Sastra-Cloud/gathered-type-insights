import type { ComponentProps } from "react";
import { requireUser } from "@/lib/guard";
import { resolveKit } from ".";
import type { ResolvedThemeKit } from "./types";

export async function DashboardSkeleton(props: ComponentProps<ResolvedThemeKit["Skeleton"]>) {
  const { theme } = await requireUser();
  const { Skeleton } = resolveKit(theme);
  return <Skeleton {...props} />;
}
