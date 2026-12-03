"use client";

import { useIdentity } from "@/components/identity-context";
import { BrandMark } from "@/components/brand-mark";
import { Suspense } from "react";
import { Cormorant_Garamond } from "next/font/google";
import { NavLinks, SignOutButton, ThemeToggle } from "@/components/shell/nav";
import type { ShellProps } from "../types";
import "./atlas.css";

const serif = Cormorant_Garamond({ subsets: ["latin"], weight: "300", style: "italic", variable: "--atlas-serif" });

export function Shell({ children, user, section }: ShellProps) {
  const identity = useIdentity();
  return <div className={`nightAtlas-atlas ${serif.variable}`} data-section={section}>
    <header className="nightAtlas-mast">
      <div className="nightAtlas-brand"><BrandMark identity={identity} fallback={<span aria-hidden="true">✦</span>} />{identity.name}</div>
      <Suspense><NavLinks orientation="horizontal" /></Suspense>
      <div className="nightAtlas-tools">
        <span className="nightAtlas-user" title={user.name}>{user.name}</span>
        <ThemeToggle /><SignOutButton />
      </div>
    </header>
    <main className="nightAtlas-main">{children}</main>
  </div>;
}
