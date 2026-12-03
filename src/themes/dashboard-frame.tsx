"use client";

import { IdentityContext } from "@/components/identity-context";
import type { Identity } from "@/config/identity";
import { useSelectedLayoutSegment } from "next/navigation";
import type { ComponentType } from "react";
import { FilterProvider } from "@/components/filter-transition";
import type { DashboardSection, ShellProps } from "./types";

export function DashboardFrame({ Shell, user, children, identity }: Omit<ShellProps, "section"> & {
  Shell: ComponentType<ShellProps>;
  identity: Identity;
}) {
  const section = (useSelectedLayoutSegment() ?? "overview") as DashboardSection;
  return (
    <IdentityContext.Provider value={identity}>
      <FilterProvider>
        <Shell user={user} section={section}>{children}</Shell>
      </FilterProvider>
    </IdentityContext.Provider>
  );
}
