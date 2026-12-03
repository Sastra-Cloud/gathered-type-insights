import { msg, uiLocale } from "@/i18n";
import { ExternalLink } from "lucide-react";
import { engagementRate } from "@/data/facebook-view";
import type { BreakdownEntry } from "@/data/queries";
import { formatDay } from "@/data/range";
import { formatNumber, formatValue } from "@/lib/format";

const count = new Intl.NumberFormat(uiLocale);

/** The most engaging posts, each with its Page, day and what people did. Views arrive only with newer collections. */
export function PostTable({ posts, pageNames, showPage }: { posts: BreakdownEntry[]; pageNames: Map<string, string>; showPage: boolean }) {
  if (!posts.length) return <p className="text-muted-foreground py-6 text-center text-[13px]">{msg("No posts were published in this period.")}</p>;
  return (
    <div className="-mx-1 mt-3 overflow-x-auto px-1">
      <table className="w-full text-[13px] tabular-nums">
        <thead className="text-muted-foreground text-xs whitespace-nowrap">
          <tr className="border-border border-b">
            <th scope="col" className="py-2 pr-3 text-left font-medium">{msg("Post")}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{msg("Engagements")}</th>
            <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">{msg("Views")}</th>
            <th scope="col" className="hidden py-2 pl-3 text-right font-medium md:table-cell">{msg("Engagement rate")}</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((post) => {
            const { engagements = 0, views, reactions, comments, shares } = post.values;
            const rate = engagementRate(engagements, views);
            const link = post.key.startsWith("https://") ? post.key : undefined;
            const text = post.label ?? msg("(no text)");
            const details = [
              showPage ? pageNames.get(post.propertyId) : undefined,
              formatDay(post.day),
              reactions !== undefined ? (reactions === 1 ? msg("{count} reaction", { count: count.format(reactions) }) : msg("{count} reactions", { count: count.format(reactions) })) : undefined,
              comments !== undefined ? (comments === 1 ? msg("{count} comment", { count: count.format(comments) }) : msg("{count} comments", { count: count.format(comments) })) : undefined,
              shares !== undefined ? (shares === 1 ? msg("{count} share", { count: count.format(shares) }) : msg("{count} shares", { count: count.format(shares) })) : undefined,
            ].filter(Boolean);
            return (
              <tr key={`${post.propertyId}-${post.key}`} className="border-border border-b align-top last:border-0">
                <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                  {link ? (
                    <a href={link} target="_blank" rel="noreferrer" className="group line-clamp-2 leading-relaxed underline-offset-4 hover:underline" title={text}>
                      {text}
                      <ExternalLink className="text-muted-foreground ml-1 inline size-3.5 align-[-2px] opacity-60 group-hover:opacity-100" aria-label={msg("opens on Facebook")} />
                    </a>
                  ) : (
                    <span className="line-clamp-2 leading-relaxed" title={text}>{text}</span>
                  )}
                  <span className="text-muted-foreground mt-1 block text-xs">
                    {details.join(" · ")}
                    {views !== undefined ? <span className="sm:hidden"> · {(Math.round(views) === 1 ? msg("{count} view", { count: count.format(Math.round(views)) }) : msg("{count} views", { count: count.format(Math.round(views)) }))}</span> : null}
                  </span>
                </th>
                <td className="px-3 py-2.5 text-right font-medium">{formatNumber(engagements)}</td>
                <td className="hidden px-3 py-2.5 text-right sm:table-cell">{views === undefined ? "–" : formatNumber(views)}</td>
                <td className="hidden py-2.5 pl-3 text-right md:table-cell">{rate === undefined ? "–" : formatValue(rate, "percent")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
