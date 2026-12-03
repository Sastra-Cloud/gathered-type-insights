import { msg, uiLocale, uiDirection } from "@/i18n";
import { readIdentity } from "@/config/identity";
import { connection } from "next/server";
import { Suspense } from "react";
import type { Metadata } from "next";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const identity = readIdentity(process.env);
  return {
    title: { default: identity.name, template: `%s · ${identity.name}` },
    description: msg("Websites, search, YouTube, Facebook and the {app} in one place.", { app: identity.app }),
    icons: { icon: identity.icon, apple: identity.icon === "/icon.svg" ? "/apple-icon.png" : identity.icon },
    robots: { index: false, follow: false },
  };
}

// Applies the saved or system theme before the first paint, so the page never flashes the wrong one.
const themeScript = `try{var t=localStorage.getItem("theme");var d=t?t==="dark":matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d)}catch(e){}`;

// Runtime metadata follows the request while static page content can still prerender.
async function RuntimeMetadata() {
  await connection();
  return null;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang={uiLocale} dir={uiDirection} className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full">
        {children}
        <Suspense><RuntimeMetadata /></Suspense>
      </body>
    </html>
  );
}
