"use client";

import { msg } from "@/i18n";
import { useIdentity } from "@/components/identity-context";
import { BrandMark, BrandTitle } from "@/components/brand-mark";
import Link from "next/link";
import { useState } from "react";
import { ChartNoAxesCombined, Menu } from "lucide-react";
import { SignOutButton, ThemeToggle } from "@/components/shell/nav";
import type { DashboardSection, ShellProps } from "../types";
import "./strip.css";

const navigation = {
  overview: "Overview", books: "Books", websites: "Websites", search: "Search", youtube: "YouTube", facebook: "Facebook",
  app: "App", shop: "Shop", infographic: "Infographic", sources: "Sources", account: "Account",
} satisfies Record<DashboardSection, string>;

export function Shell({ user, section, children }: ShellProps) {
  const identity = useIdentity();
  const [menu, setMenu] = useState(false);
  return <div className="ov-strip-shell" data-section={section}>
    <header className="ov-strip-header"><div className="ov-strip-headerInner">
      <Link href="/" className="ov-strip-brand" onClick={() => setMenu(false)}>
        <BrandMark identity={identity} fallback={<ChartNoAxesCombined size={19} aria-hidden />} /><BrandTitle identity={identity} />
      </Link>
      <button className="ov-strip-menu" aria-label={msg("Navigation")} aria-expanded={menu} aria-controls="strip-navigation" onClick={() => setMenu(!menu)}>
        <Menu size={19} />
      </button>
      <nav id="strip-navigation" className="ov-strip-nav" data-open={menu} aria-label={msg("Main navigation")}>
        {Object.entries(navigation).map(([id, label]) => <Link key={id} href={id === "overview" ? "/" : `/${id}`}
          aria-current={id === section ? "page" : undefined} onClick={() => setMenu(false)}>{id === "app" ? identity.app : label}</Link>)}
      </nav>
      <div className="ov-strip-actions">
        <Link href="/account" className="strip-user" title={user.name}>{user.name}</Link>
        <ThemeToggle /><SignOutButton />
      </div>
    </div></header>
    <main className="ov-strip-main">{children}</main>
  </div>;
}
