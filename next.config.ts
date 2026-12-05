import { readFileSync } from "node:fs";
import { join } from "node:path";
import { english, validatePack } from "./src/i18n/pack";
import type { NextConfig } from "next";

const production = process.env.NODE_ENV === "production";

// Nothing loads from, or sends to, another origin. Next's own inline bootstrap needs 'unsafe-inline'.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${production ? "" : " ws:"}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(production ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  ...(production ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
];

const [locale] = Intl.getCanonicalLocales(process.env.INSIGHTS_UI_LOCALE?.trim() || "en");
const pack = locale === "en" ? english
  : validatePack(JSON.parse(readFileSync(join(process.cwd(), "locales", locale + ".json"), "utf8")), locale);

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_INSIGHTS_LANGUAGE_PACK: JSON.stringify(pack) },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // A self-contained server bundle, so the Docker image carries no node_modules.
  output: "standalone",
  // The AWS SDK is loaded only on the server, when a backup runs.
  serverExternalPackages: ["@aws-sdk/client-s3", "@aws-sdk/lib-storage"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
