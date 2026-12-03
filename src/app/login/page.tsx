import { msg } from "@/i18n";
import { readIdentity } from "@/config/identity";
import { connection } from "next/server";
import { BrandMark } from "@/components/brand-mark";
import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: msg("Sign in") };

export default function LoginPage() {
  return <Suspense><SignIn /></Suspense>;
}

async function SignIn() {
  await connection();
  const identity = readIdentity(process.env);
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="bg-card w-full max-w-sm rounded-2xl p-6 elevation-panel sm:p-8">
        <div className="mb-6 flex items-center gap-2.5">
          <BrandMark identity={identity} fallback={<span className="bg-foreground text-background flex size-7 items-center justify-center rounded-md text-xs font-bold tracking-tight">{identity.initials}</span>} />
          <div>
            <h1 className="text-base leading-tight font-semibold">{identity.name}</h1>
            <p className="text-muted-foreground text-[13px]">{msg("Sign in to see the numbers.")}</p>
          </div>
        </div>
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
