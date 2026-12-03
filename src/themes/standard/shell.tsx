"use client";

import { msg } from "@/i18n";
import { useIdentity } from "@/components/identity-context";
import { BrandMark } from "@/components/brand-mark";
import type { ShellProps } from "../types";
import { Suspense } from "react";
import { NavLinks, SignOutButton, ThemeToggle } from "@/components/shell/nav";

function Wordmark() {
  const identity = useIdentity();
  return (
    <div className="flex items-center gap-2.5 px-2.5">
      <BrandMark identity={identity} fallback={<span className="bg-foreground text-background flex size-6 items-center justify-center rounded-md text-[11px] font-bold tracking-tight">{identity.initials}</span>} />
      <span className="text-sm font-semibold tracking-tight">{identity.shortName}</span>
    </div>
  );
}

function SidebarUser({ user }: Pick<ShellProps, "user">) {
  return (
    <div className="min-w-0 flex-1 px-2">
      <p className="truncate text-sm font-medium">{user.name}</p>
      <p className="text-muted-foreground text-xs">{user.admin ? msg("Admin") : msg("Member")}</p>
    </div>
  );
}

export function StandardShell({ children, user }: ShellProps) {
  return (
    <div className="flex min-h-dvh">
      <aside className="bg-sidebar border-sidebar-border sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-6 border-e px-3 py-4 lg:flex">
        <Wordmark />
        <Suspense>
          <NavLinks orientation="vertical" />
        </Suspense>
        <div className="mt-auto flex items-center gap-1">
          <SidebarUser user={user} />
          <ThemeToggle />
          <SignOutButton />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-sidebar border-sidebar-border border-b lg:hidden">
          <div className="flex items-center justify-between py-3 pe-3 ps-1.5">
            <Wordmark />
            <div className="flex items-center gap-1">
              <ThemeToggle />
              <SignOutButton />
            </div>
          </div>
          <Suspense>
            <NavLinks orientation="horizontal" />
          </Suspense>
        </header>
        <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
