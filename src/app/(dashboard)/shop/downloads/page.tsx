import { msg, uiLocale } from "@/i18n";
import { readIdentity } from "@/config/identity";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageContent } from "@/components/filter-transition";
import { Button, buttonVariants } from "@/components/ui/button";
import { listDownloadBooks, loadDownloadHistory } from "@/data/download-history";
import { formatDay, formatRange, resolveRange } from "@/data/range";
import { daysBetween, fromDay, isDay, toDay } from "@/lib/dates";
import { requireUser } from "@/lib/guard";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";

export const metadata: Metadata = { title: msg("Download history") };

const field = "border-input bg-background h-9 rounded-md border px-2.5 text-sm";
const number = new Intl.NumberFormat(uiLocale);
const display = (value: number | null) => value === null ? "—" : number.format(value);
const validDay = (value: unknown): value is string => isDay(value) && toDay(fromDay(value)) === value;

export default function DownloadHistoryPage({ searchParams }: PageProps<"/shop/downloads">) {
  return <Suspense fallback={<DashboardSkeleton variant="shop" />}><DownloadHistory searchParams={searchParams} /></Suspense>;
}

async function DownloadHistory({ searchParams }: Pick<PageProps<"/shop/downloads">, "searchParams">) {
  const user = await requireUser();
  const { Section } = resolveKit(user.theme);
  const [params, books] = await Promise.all([searchParams, listDownloadBooks()]);
  const range = resolveRange(undefined);
  const from = validDay(params.from) ? params.from : range.from;
  const to = validDay(params.to) ? params.to : range.to;
  const book = books.find((entry) => entry.id === params.book);
  const validRange = from <= to && daysBetween(from, to) < 366 && to <= range.to;
  const days = validRange ? await loadDownloadHistory(from, to, book?.id) : [];
  const { ebookSourceShort } = readIdentity(process.env);
  const combined = msg("Shop + App + {source}", { source: ebookSourceShort });
  const cleanDays = days.filter((day) => day.total !== null).length;
  const hasDownloadHistory = days.some((day) => day.shop !== null || day.app !== null || day.ccr !== null || day.landing !== null);

  return (
    <PageContent>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{msg("Download history")}</h1>
          {validRange ? <p className="text-muted-foreground mt-1 text-sm">{formatRange(from, to)}</p> : null}
        </div>
        {user.admin ? (
          <Link href="/shop/downloads/links" className={buttonVariants({ variant: "outline", size: "lg" })}>{msg("Book links")}</Link>
        ) : null}
      </div>
      <form action="/shop/downloads" className="mb-5 flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm">{msg("From")}<input name="from" type="date" defaultValue={from} max={range.to} required className={field} /></label>
        <label className="grid gap-1.5 text-sm">{msg("To")}<input name="to" type="date" defaultValue={to} max={range.to} required className={field} /></label>
        <label className="grid min-w-0 gap-1.5 text-sm">{msg("Book")}<select name="book" defaultValue={book?.id ?? ""} className={`${field} max-w-[min(75vw,24rem)]`}>
            <option value="">{msg("All books")}</option>
            {books.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
          </select>
        </label>
        <Button size="lg" type="submit">{msg("Apply")}</Button>
      </form>
      {!validRange ? <p role="alert" className="text-bad text-sm">{msg("Choose up to 366 complete days with the earlier date first.")}</p> : (
        <div className="flex flex-col gap-4">
          <Section title={msg("Full eBook download requests")} description={msg("Dates use Cambodia time. The combined count requires complete daily exports from Shop, App and {source}. A dash means no count is available.", { source: ebookSourceShort })}>
            {hasDownloadHistory ? (
              <>
                <p className="text-sm">{cleanDays === days.length
                  ? msg("{count} {sources} requests in this period", { count: display(days.reduce((sum, day) => sum + (day.total ?? 0), 0)), sources: combined })
                  : msg("{sources} counts available on {count} of {total} days.", { sources: combined, count: display(cleanDays), total: display(days.length) })}</p>
                <HistoryTable columns={["Shop", "App", ebookSourceShort, combined, "Landing pages"]} rows={days.map((day) => ({
                  day: day.day, values: [day.shop, day.app, day.ccr, day.total, day.landing],
                }))} />
              </>
            ) : <p className="text-muted-foreground text-sm">{msg("No complete daily exports are available for this selection.")}</p>}
          </Section>
          <Section title={msg("Historical source counts")} description={msg("Shop clicks include referrals and use Cambodia time. Shop title counts can be partial. App completion events use UTC. A dash means no figure is available, including days without evidence of legacy tracking. {source}’s older data consists of lifetime counters.", { source: ebookSourceShort })}>
            <HistoryTable columns={["Shop download clicks", "App completions"]} rows={days.map((day) => ({
              day: day.day, values: [day.shopClicks, day.appCompletions],
            }))} />
          </Section>
        </div>
      )}
    </PageContent>
  );
}

function HistoryTable({ columns, rows }: { columns: string[]; rows: { day: string; values: (number | null)[] }[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-max text-sm">
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 pr-4 text-left font-medium">{msg("Date")}</th>
            {columns.map((column) => <th key={column} scope="col" className="px-3 py-2 text-right font-medium">{column}</th>)}
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {rows.toReversed().map((row) => (
            <tr key={row.day}>
              <th scope="row" className="py-2 pr-4 text-left font-medium">{formatDay(row.day, true)}</th>
              {columns.map((column, index) => <td key={column} className="px-3 py-2 text-right tabular-nums">{display(row.values[index])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
