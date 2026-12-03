import { msg } from "@/i18n";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageContent } from "@/components/filter-transition";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { requireUser } from "@/lib/guard";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";
import { ChangePasswordForm } from "../forms";

export const metadata: Metadata = { title: msg("Change password") };

export default function PasswordPage() {
  return (
    <Suspense fallback={<DashboardSkeleton variant="account" />}>
      <PasswordSettings />
    </Suspense>
  );
}

async function PasswordSettings() {
  await requireUser();

  return (
    <PageContent>
      <div className="mb-6">
        <Link href="/account" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm">
          <ArrowLeft className="size-4" aria-hidden="true" />{msg("Back to Account")}</Link>
        <h1 className="mt-3 text-2xl leading-tight font-semibold tracking-tight">{msg("Change password")}</h1>
        <p className="text-muted-foreground mt-1 text-[13px]">{msg("Changing it signs you out on every other device.")}</p>
      </div>
      <ChangePasswordForm minLength={MIN_PASSWORD_LENGTH} />
    </PageContent>
  );
}
