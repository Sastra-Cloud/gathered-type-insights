import { msg } from "@/i18n";
import { readIdentity } from "@/config/identity";
import { Suspense } from "react";
import { requireUser } from "@/lib/guard";
import { resolveKit } from "@/themes";
import { DashboardFrame } from "@/themes/dashboard-frame";

export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<div className="min-h-dvh" role="status" aria-label={msg("Loading dashboard")} />}>
      <ThemedDashboard>{children}</ThemedDashboard>
    </Suspense>
  );
}

async function ThemedDashboard({ children }: { children: React.ReactNode }) {
  const { name, admin, theme } = await requireUser();
  const { Shell } = resolveKit(theme);
  return <DashboardFrame identity={readIdentity(process.env)} Shell={Shell} user={{ name, admin }}>{children}</DashboardFrame>;
}
