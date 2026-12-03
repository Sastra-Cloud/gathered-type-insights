import { msg } from "@/i18n";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageContent } from "@/components/filter-transition";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { requireAdmin } from "@/lib/guard";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";
import { AddPersonForm } from "../forms";

export const metadata: Metadata = { title: msg("Add a person") };

export default function AddPersonPage() {
  return (
    <Suspense fallback={<DashboardSkeleton variant="account" />}>
      <AddPerson />
    </Suspense>
  );
}

async function AddPerson() {
  await requireAdmin();

  return (
    <PageContent>
      <div className="mb-6">
        <Link href="/account" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm">
          <ArrowLeft className="size-4" aria-hidden="true" />{msg("Back to Account")}</Link>
        <h1 className="mt-3 text-2xl leading-tight font-semibold tracking-tight">{msg("Add a person")}</h1>
        <p className="text-muted-foreground mt-1 text-[13px]">{msg("Choose a starting password and give it to them in person or over a private channel.")}</p>
      </div>
      <AddPersonForm minLength={MIN_PASSWORD_LENGTH} />
    </PageContent>
  );
}
