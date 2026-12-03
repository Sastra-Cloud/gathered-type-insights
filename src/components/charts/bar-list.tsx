import { msg } from "@/i18n";
import { ExternalLink } from "lucide-react";
import { formatValue, type ValueFormat } from "@/lib/format";

export interface BarListItem {
  key: string;
  label: string;
  value: number;
  href?: string;
}

/** A ranked list with an inline bar behind each row: one hue, since the rows share one measure. */
export function BarList({ items, format = "number", empty = "No data in this period." }: { items: BarListItem[]; format?: ValueFormat; empty?: string }) {
  if (!items.length) return <p className="text-muted-foreground py-6 text-center text-[13px]">{empty}</p>;
  const max = Math.max(...items.map((item) => item.value), 1);
  return (
    <ol className="flex flex-col gap-1">
      {items.map((item) => (
        <li key={item.key} className="group relative flex min-h-8 items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-[13px]">
          <span
            className="rank-bar bg-chart-1/12 dark:bg-chart-1/20 absolute inset-0 origin-left rounded-r-[4px] rounded-l-[2px]"
            style={{ scale: `${Math.max(item.value / max, 0.01)} 1` }}
            aria-hidden="true"
          />
          <span className="relative flex min-w-0 items-center gap-1.5" title={item.label}>
            <span className="truncate">{item.label}</span>
            {item.href ? (
              <a
                href={item.href}
                target="_blank"
                rel="noreferrer"
                className="text-muted-foreground hover:text-foreground shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                aria-label={msg("Open {label}", { label: item.label })}
              >
                <ExternalLink className="size-3.5" />
              </a>
            ) : null}
          </span>
          <span className="text-ink-2 relative shrink-0 font-medium tabular-nums">{formatValue(item.value, format)}</span>
        </li>
      ))}
    </ol>
  );
}

export function ListCard({ title, measure, children }: { title: string; measure?: string; children: React.ReactNode }) {
  return (
    <section className="bg-card flex flex-col gap-3 rounded-xl p-4 elevation-panel sm:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base leading-snug font-semibold">{title}</h2>
        {measure ? <span className="text-muted-foreground text-xs">{measure}</span> : null}
      </div>
      {children}
    </section>
  );
}
