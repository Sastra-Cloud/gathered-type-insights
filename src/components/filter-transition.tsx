"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useTransition, ViewTransition, type ReactNode } from "react";

const FilterTransition = createContext<ReturnType<typeof useTransition> | null>(null);

export function FilterProvider({ children }: { children: ReactNode }) {
  const transition = useTransition();
  return <FilterTransition.Provider value={transition}>{children}</FilterTransition.Provider>;
}

export function useFilterTransition() {
  const transition = useContext(FilterTransition);
  if (!transition) throw new Error("Missing filter provider");
  return transition;
}

export function PageContent({ children }: { children: ReactNode }) {
  const [pending] = useFilterTransition();
  const pathname = usePathname();
  const classes = { "dashboard-navigation": "dashboard-page", default: "none" };
  return (
    <ViewTransition key={pathname} name="dashboard-content" enter={classes} exit={classes} share={classes} default="none">
      <div className="filter-content" data-pending={pending || undefined} aria-busy={pending || undefined}>{children}</div>
    </ViewTransition>
  );
}
