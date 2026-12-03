import { msg } from "@/i18n";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { DeltaLabel, Sparkline } from "@/components/charts/stat-tile";
import { CHANNELS } from "@/config/channels";
import type { PageRow } from "@/data/facebook-view";
import { formatNumber, formatValue } from "@/lib/format";

const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatNumber(Math.abs(value))}`;

/**
 * Every Facebook Page side by side for the period. The bar under each name is its share of the
 * most viewed Page's views, in the one Facebook color; rows never get colors of their own.
 */
export function PageTable({ rows, hrefFor }: { rows: PageRow[]; hrefFor: (id: string) => string }) {
  const most = Math.max(1, ...rows.map((row) => row.views));
  return (
    <div className="-mx-1 mt-3 overflow-x-auto px-1">
      <table className="w-full min-w-[19rem] text-[13px] tabular-nums">
        <thead className="text-muted-foreground text-xs whitespace-nowrap">
          <tr className="border-border border-b">
            <th scope="col" className="py-2 pr-3 text-left font-medium">{msg("Page")}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{msg("Followers")}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{msg("Content views")}</th>
            <th scope="col" className="hidden px-3 py-2 text-right font-medium md:table-cell">{msg("Engagements")}</th>
            <th scope="col" className="hidden px-3 py-2 text-right font-medium lg:table-cell">{msg("Posts")}</th>
            <th scope="col" className="hidden py-2 pl-3 text-right font-medium sm:table-cell">
              <span className="sr-only">{msg("Content views over the period")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-border border-b align-top last:border-0">
              <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                <div className="leading-snug">
                  <Link href={hrefFor(row.id)} scroll={false} className="font-medium underline-offset-4 hover:underline" title={msg("Show only {name}", { name: row.name })}>
                    {row.name}
                  </Link>
                  {row.url ? (
                    <a href={row.url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground ml-1.5 inline-block align-[-2px]" aria-label={msg("Open {name} on Facebook", { name: row.name })}>
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
                <div className="bg-muted mt-2 h-1 max-w-48 overflow-hidden rounded-full" aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${Math.max(row.views / most, 0.02) * 100}%`, background: CHANNELS.facebook.color }} />
                </div>
              </th>
              <td className="px-3 py-2.5 text-right">
                <div className="font-medium">{row.followers === undefined ? "–" : formatNumber(row.followers)}</div>
                <div className="text-muted-foreground mt-0.5 text-xs whitespace-nowrap">
                  {row.followersChange !== undefined ? msg("{count} in period", { count: signed(row.followersChange) }) : msg("{count} new", { count: formatNumber(row.newFollows) })}
                </div>
              </td>
              <td className="px-3 py-2.5 text-right">
                <div className="font-medium">{formatNumber(row.views)}</div>
                {row.viewsPrevious ? <DeltaLabel current={row.views} previous={row.viewsPrevious} className="mt-0.5 whitespace-nowrap" /> : null}
              </td>
              <td className="hidden px-3 py-2.5 text-right md:table-cell">
                <div className="font-medium">{formatNumber(row.engagements)}</div>
                <div className="text-muted-foreground mt-0.5 text-xs whitespace-nowrap">{row.rate === undefined ? msg("no views") : msg("{percent} of views", { percent: formatValue(row.rate, "percent") })}</div>
              </td>
              <td className="hidden px-3 py-2.5 text-right lg:table-cell">
                <div className="font-medium">{formatNumber(row.posts)}</div>
                {row.postsPrevious !== undefined ? <div className="text-muted-foreground mt-0.5 text-xs whitespace-nowrap">{formatNumber(row.postsPrevious)}{" "}{msg("before")}</div> : null}
              </td>
              <td className="hidden py-2.5 pl-3 text-right sm:table-cell">
                <Sparkline values={row.trend} className="ml-auto" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
