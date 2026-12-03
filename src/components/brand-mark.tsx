import { msg } from "@/i18n";
import type { ReactNode } from "react";
import type { Identity } from "@/config/identity";

export function BrandMark({ identity, fallback }: { identity: Identity; fallback: ReactNode }) {
  if (!identity.logo) return fallback;
  // Deployment-provided assets are served locally under the existing image CSP.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={identity.logo} width={28} height={28} className="size-7 shrink-0 object-contain" alt="" />;
}

/** The editorial shells give the standard Insights suffix its own typography. */
export function BrandTitle({ identity }: { identity: Identity }) {
  return identity.name === `${identity.organization} Insights`
    ? <>{identity.organization} <span>{msg("Insights")}</span></>
    : identity.name;
}
