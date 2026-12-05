import { msg } from "@/i18n";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageContent } from "@/components/filter-transition";
import { buttonVariants } from "@/components/ui/button";
import { auth } from "@/lib/auth";
import { requireUser } from "@/lib/guard";
import { resolveKit, themes } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";
import { BackupSettings } from "./backup-settings";
import { RemovePersonButton } from "./forms";
import { ThemePicker } from "./theme-picker";

export const metadata: Metadata = { title: msg("Account") };

export default function AccountPage() {
  return (
    <Suspense fallback={<DashboardSkeleton variant="account" />}>
      <Account />
    </Suspense>
  );
}

async function Account() {
  await connection();
  const me = await requireUser();
  const { Section } = resolveKit(me.theme);
  const people = me.admin ? (await auth().api.listUsers({ query: { limit: 200, sortBy: "createdAt", sortDirection: "asc" }, headers: await headers() })).users : [];

  return (
    <PageContent>
      <div className="mb-6">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight">{msg("Account")}</h1>
        <p className="text-muted-foreground mt-1 text-[13px]">{msg("Signed in as")}{" "}{me.name} ({me.email}).
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <Section title={msg("Theme")}>
          <ThemePicker current={me.theme} options={themes.map(({ id, name, description }) => ({ id, name, description }))} />
        </Section>
        <Section title={msg("Your password")}>
          <Link href="/account/password" prefetch={false} className={buttonVariants({ variant: "outline", size: "lg", className: "mt-3" })}>{msg("Change password")}</Link>
        </Section>

        {me.admin ? (
          <>
            <Section title={msg("People with access")} description={msg("Nobody can register. Only the people listed here can sign in.")}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-[13px]">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-1.5 pr-3 text-left font-medium">{msg("Name")}</th>
                      <th className="px-3 py-1.5 text-left font-medium">{msg("Email")}</th>
                      <th className="px-3 py-1.5 text-left font-medium">{msg("Access")}</th>
                      <th className="py-1.5 pl-3 text-right font-medium">
                        <span className="sr-only">{msg("Remove")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((person) => (
                      <tr key={person.id} className="border-border border-t">
                        <td className="py-2 pr-3 font-medium">{person.name}</td>
                        <td className="text-ink-2 px-3 py-2">{person.email}</td>
                        <td className="text-ink-2 px-3 py-2">{person.role === "admin" ? msg("Admin") : msg("Can view")}</td>
                        <td className="py-1 pl-3">
                          <div className="flex justify-end">
                            {person.id === me.id ? <span className="text-muted-foreground py-2 text-xs">{msg("You")}</span> : <RemovePersonButton userId={person.id} name={person.name} />}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
            <Section title={msg("Add a person")}>
              <Link href="/account/add-person" prefetch={false} className={buttonVariants({ variant: "outline", size: "lg", className: "mt-3" })}>{msg("Add a person")}</Link>
            </Section>
            <BackupSettings />
          </>
        ) : null}
      </div>
    </PageContent>
  );
}
