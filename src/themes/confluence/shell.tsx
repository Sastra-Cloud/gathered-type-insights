"use client";

import { msg } from "@/i18n";
import { useIdentity } from "@/components/identity-context";
import { BrandMark, BrandTitle } from "@/components/brand-mark";
import { GitMerge, Menu } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useRef } from "react";
import { SignOutButton, ThemeToggle } from "@/components/shell/nav";
import { CHANNELS } from "@/config/channels";
import type { DashboardSection, ShellProps } from "../types";
import "./river.css";

const sections = [
  ["overview", msg("Overview")],
  ["books", msg("Books")],
  ["websites", CHANNELS.web.label, CHANNELS.web.color],
  ["search", msg("Search"), "var(--confluence-search)"],
  ["youtube", CHANNELS.youtube.label, CHANNELS.youtube.color],
  ["facebook", CHANNELS.facebook.label, CHANNELS.facebook.color],
  ["app", CHANNELS.app.label, CHANNELS.app.color],
  ["shop", CHANNELS.shop.label, CHANNELS.shop.color],
  ["infographic", msg("Infographic")],
  ["sources", msg("Sources")],
  ["account", msg("Account")],
] as const;

function Links({ section, close }: { section: DashboardSection; close?: () => void }) {
  const { app } = useIdentity();
  const range = useSearchParams().get("range");
  return sections.map(([id, label, color]) => (
    <Link key={id} href={{ pathname: id === "overview" ? "/" : `/${id}`, query: range ? { range } : {} }}
      transitionTypes={["dashboard-navigation"]} aria-current={id === section ? "page" : undefined} onClick={close}>
      {color && <i style={{ background: color }} aria-hidden="true" />}
      {id === "app" ? app : label}
    </Link>
  ));
}

export function Shell({ children, section, user }: ShellProps) {
  const identity = useIdentity();
  const menu = useRef<HTMLDetailsElement>(null);
  function close() {
    if (menu.current) menu.current.open = false;
  }

  return (
    <div className="confluence-world" data-section={section}>
      <header className="confluence-header">
        <Link className="confluence-brand" href="/"><BrandMark identity={identity} fallback={<GitMerge size={22} aria-hidden="true" />} /><BrandTitle identity={identity} /></Link>
        <nav className="confluence-desktopNav" aria-label={msg("Sections")}><Suspense><Links section={section} /></Suspense></nav>
        <div className="confluence-actions">
          <span className="confluence-user" title={user.name}>{user.name}</span>
          <ThemeToggle />
          <SignOutButton />
          <details ref={menu} className="confluence-menu" onKeyDown={(event) => {
            if (event.key === "Escape" && menu.current?.open) {
              close();
              menu.current.querySelector("summary")?.focus();
            }
          }}>
            <summary aria-label={msg("Sections")}><Menu size={21} aria-hidden="true" /></summary>
            <nav aria-label={msg("Sections")}>
              <Suspense><Links section={section} close={close} /></Suspense>
              <span className="confluence-menuUser">{user.name}</span>
            </nav>
          </details>
        </div>
      </header>
      <main className="confluence-main">{children}</main>
    </div>
  );
}
