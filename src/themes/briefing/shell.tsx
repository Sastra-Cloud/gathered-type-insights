"use client";

import { msg } from "@/i18n";
import { useIdentity } from "@/components/identity-context";
import { BrandMark, BrandTitle } from "@/components/brand-mark";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SignOutButton, ThemeToggle } from "@/components/shell/nav";
import { CHANNELS } from "@/config/channels";
import { Suspense, type CSSProperties } from "react";
import type { ShellProps } from "../types";
import "./briefing.css";

const links = [
  ["overview", msg("Overview")], ["books", msg("Books")], ["websites", msg("Websites"), CHANNELS.web.color],
  ["search", msg("Search"), "var(--briefing-search)"], ["youtube", msg("YouTube"), CHANNELS.youtube.color],
  ["facebook", msg("Facebook"), CHANNELS.facebook.color], ["app", msg("App"), CHANNELS.app.color],
  ["shop", msg("Shop"), CHANNELS.shop.color], ["infographic", msg("Infographic")], ["sources", msg("Sources")], ["account", msg("Account")],
] as const;

function NavigationWithRange({ section }: Pick<ShellProps, "section">) {
  const range = useSearchParams().get("range");
  return <Navigation section={section} range={range} />;
}

function Navigation({ section, range }: Pick<ShellProps, "section"> & { range?: string | null }) {
  const { app } = useIdentity();
  return (
    <nav className="briefing-nav" aria-label={msg("Sections")}>
      {links.map(([id, label, hue]) => (
        <Link key={id} href={{ pathname: id === "overview" ? "/" : `/${id}`, query: range ? { range } : {} }} aria-current={section === id ? "page" : undefined}
          style={{ "--hue-light": hue, "--hue-dark": hue } as CSSProperties}>
          {hue && <i className="briefing-mark" />}{id === "app" ? app : label}
        </Link>
      ))}
    </nav>
  );
}

export function Shell({ children, section, user }: ShellProps) {
  const identity = useIdentity();
  return (
    <div className="briefing-page" style={{ "--edition": links.find(([id]) => id === section)?.[2] } as CSSProperties}>
      <header className="briefing-header">
        <div className="briefing-bar">
          <Link href="/" className="briefing-brand inline-flex items-center gap-1"><BrandMark identity={identity} fallback={null} /><BrandTitle identity={identity} /></Link>
          <Suspense fallback={<Navigation section={section} />}>
            <NavigationWithRange section={section} />
          </Suspense>
          <div className="briefing-actions">
            <span className="briefing-user" title={user.name}>{user.name}</span>
            <ThemeToggle /><SignOutButton />
          </div>
        </div>
      </header>
      <main className="briefing-main" data-section={section}>{children}</main>
    </div>
  );
}
