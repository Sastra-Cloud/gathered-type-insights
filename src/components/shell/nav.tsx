"use client";

import { msg } from "@/i18n";
import { useIdentity } from "@/components/identity-context";
import { BookOpen, ImageDown, LayoutDashboard, LogOut, Moon, Plug, Search, Sun, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, useLayoutEffect, useRef } from "react";
import { CHANNELS } from "@/config/channels";
import { signOut } from "@/app/login/actions";
import { cn } from "@/lib/utils";
import { keptRangeQuery } from "@/data/range";

const ITEMS = [
  { href: "/", label: msg("Overview"), icon: LayoutDashboard },
  { href: "/books", label: msg("Books"), icon: BookOpen },
  { href: "/websites", label: msg("Websites"), channel: CHANNELS.web },
  { href: "/search", label: msg("Search"), icon: Search },
  { href: "/youtube", label: msg("YouTube"), channel: CHANNELS.youtube },
  { href: "/facebook", label: msg("Facebook"), channel: CHANNELS.facebook },
  { href: "/app", label: msg("App"), channel: CHANNELS.app },
  { href: "/shop", label: msg("Shop"), channel: CHANNELS.shop },
  { href: "/infographic", label: msg("Infographic"), icon: ImageDown },
  { href: "/sources", label: msg("Sources"), icon: Plug },
  { href: "/account", label: msg("Account"), icon: UserRound },
];

/** Links keep the chosen date range, so moving between channels compares like with like. */
export function NavLinks({ orientation }: { orientation: "vertical" | "horizontal" }) {
  const { app } = useIdentity();
  const pathname = usePathname();
  const range = keptRangeQuery(useSearchParams());
  const nav = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (!active) return;
    if (orientation === "horizontal") {
      active.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else if (highlight.current) {
      highlight.current.style.transform = `translateY(${active.offsetTop}px)`;
    }
  }, [pathname, orientation]);

  return (
    <nav ref={nav} aria-label={msg("Sections")} className={cn("relative flex gap-0.5", orientation === "vertical" ? "flex-col" : "overflow-x-auto px-3 pb-2")}>
      {orientation === "vertical" ? <span ref={highlight} className="nav-highlight bg-sidebar-accent pointer-events-none absolute inset-x-0 top-0 h-10 rounded-lg" aria-hidden="true" /> : null}
      {ITEMS.map((item) => {
        const { href, label } = item;
        const current = pathname === href ? "page" : pathname.startsWith(`${href}/`) ? "location" : undefined;
        const group = href === "/websites" ? msg("Channels") : href === "/infographic" ? msg("Share") : href === "/sources" ? msg("Manage") : null;
        return (
          <Fragment key={href}>
            {orientation === "vertical" && group ? <p className="text-muted-foreground mt-3 px-2.5 pb-1 text-xs font-medium">{group}</p> : null}
            <Link
              href={range ? `${href}?${range}` : href}
              transitionTypes={["dashboard-navigation"]}
              aria-current={current}
              className={cn(
                "relative flex h-10 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-150 active:bg-sidebar-accent",
                current ? cn("text-foreground", orientation === "horizontal" && "bg-sidebar-accent") : "text-ink-2 hover:bg-sidebar-accent/60 hover:text-foreground",
              )}
            >
              {"channel" in item && item.channel ? (
                <span className="grid size-4 place-items-center" aria-hidden="true">
                  <span className="size-2 rounded-full" style={{ backgroundColor: item.channel.color }} />
                </span>
              ) : "icon" in item && item.icon ? <item.icon className="text-muted-foreground size-4" aria-hidden="true" /> : null}
              {href === "/app" ? app : label}
            </Link>
          </Fragment>
        );
      })}
    </nav>
  );
}

export function ThemeToggle() {
  const toggle = () => {
    const dark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      // Private browsing: the choice lasts for this page only.
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={msg("Switch between light and dark theme")}
      className="text-ink-2 hover:bg-sidebar-accent/60 hover:text-foreground relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors"
    >
      <Sun className="theme-icon theme-sun absolute size-4" aria-hidden="true" />
      <Moon className="theme-icon theme-moon absolute size-4" aria-hidden="true" />
    </button>
  );
}

export function SignOutButton() {
  return (
    <form action={signOut}>
      <button
        type="submit"
        aria-label={msg("Sign out")}
        className="text-ink-2 hover:bg-sidebar-accent/60 hover:text-foreground relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors"
      >
        <LogOut className="size-4" aria-hidden="true" />
      </button>
    </form>
  );
}
