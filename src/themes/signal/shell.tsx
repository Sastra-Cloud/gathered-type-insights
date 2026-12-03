"use client";

import { msg } from "@/i18n";
import { useIdentity } from "@/components/identity-context";
import { BrandMark } from "@/components/brand-mark";
import { Suspense, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AudioLines, Menu } from "lucide-react";
import { SignOutButton, ThemeToggle } from "@/components/shell/nav";
import { CHANNELS } from "@/config/channels";
import type { ShellProps } from "../types";
import "./signal.css";
import { keptRangeQuery } from "@/data/range";

const channels = [
  ["websites", msg("Websites"), CHANNELS.web.color, CHANNELS.web.color],
  ["search", msg("Search"), "#9085e9", "#6250d6"],
  ["youtube", msg("YouTube"), CHANNELS.youtube.color, CHANNELS.youtube.color],
  ["facebook", msg("Facebook"), CHANNELS.facebook.color, CHANNELS.facebook.color],
  ["app", msg("App"), CHANNELS.app.color, CHANNELS.app.color],
  ["shop", msg("Shop"), CHANNELS.shop.color, CHANNELS.shop.color],
] as const;

const destinations = [
  ["overview", msg("Overview")], ["books", msg("Books")], ...channels, ["infographic", msg("Infographic")], ["sources", msg("Sources")], ["account", msg("Account")],
] as const;

function colors(night?: string, day?: string) {
  return night && day ? { "--night": night, "--day": day } as CSSProperties : undefined;
}

interface SelectorProps {
  section: ShellProps["section"];
  name: string;
  close: () => void;
}

function Selector({ section, name, close, range }: SelectorProps & { range?: string }) {
  const { app } = useIdentity();
  return (
    <nav id="signal-nav" aria-label={msg("Main navigation")} className="nav">
      {destinations.map(([id, label, night, day]) => {
        const href = id === "overview" ? "/" : `/${id}`;
        return (
          <Link key={id} href={range ? `${href}?${range}` : href}
            transitionTypes={["dashboard-navigation"]} style={colors(night, day)}
            aria-current={section === id ? "page" : undefined} onClick={close}>
            {night && <i aria-hidden />}{id === "app" ? app : label}
          </Link>
        );
      })}
      <span className="mobile-operator">{name}</span>
    </nav>
  );
}

function RangeSelector(props: SelectorProps) {
  const range = keptRangeQuery(useSearchParams()) || undefined;
  return <Selector {...props} range={range} />;
}

export function Shell({ section, user, children }: ShellProps) {
  const identity = useIdentity();
  const [open, setOpen] = useState(false);
  const channel = channels.find(([id]) => id === section);
  return (
    <div className="signal-overview">
      <header className="header" onKeyDown={event => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          event.currentTarget.querySelector<HTMLButtonElement>(".menu")?.focus();
        }
      }}>
        <Link className="brand" href="/" onClick={() => setOpen(false)}><BrandMark identity={identity} fallback={<AudioLines size={20} aria-hidden />} />{identity.name}</Link>
        <button type="button" className="menu" aria-expanded={open} aria-controls="signal-nav"
          onClick={() => setOpen(!open)}><Menu size={18} aria-hidden />{" "}{msg("Menu")}</button>
        <Suspense fallback={<Selector section={section} name={user.name} close={() => setOpen(false)} />}>
          <RangeSelector section={section} name={user.name} close={() => setOpen(false)} />
        </Suspense>
        <div className="actions"><span className="operator" title={user.name}>{user.name}</span><ThemeToggle /><SignOutButton /></div>
      </header>
      <main className="main" data-section={section} style={colors(channel?.[2], channel?.[3])}>{children}</main>
    </div>
  );
}
