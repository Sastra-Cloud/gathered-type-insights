import { readIdentity } from "@/config/identity";
import "server-only";
import { BOOK_SOURCES, EBOOK_DOWNLOADS, type BookSource } from "@/collectors/ebook-downloads";
import { db, pool } from "@/db/client";
import { downloadBooks, downloadBookLinks } from "@/db/schema";
import { eachDay, type Day } from "@/lib/dates";

export const BOOK_SOURCE_NAMES: Record<BookSource, string> = {
  book_shop: readIdentity(process.env).shop,
  reader_app: readIdentity(process.env).app,
  ccr_downloads: readIdentity(process.env).ebookSource,
  landing_downloads: "Landing pages",
};

export type SourceTitle = { source: BookSource; sourceBookId: string; title: string };

export function listDownloadBooks() {
  return db().select().from(downloadBooks).orderBy(downloadBooks.title);
}

export async function loadBookLinks() {
  const [books, links, catalog] = await Promise.all([
    listDownloadBooks(),
    db().select().from(downloadBookLinks).orderBy(downloadBookLinks.source, downloadBookLinks.sourceBookId),
    pool().query<SourceTitle>(`
      select distinct on (p.source, b.key) p.source, b.key as "sourceBookId", b.label as title
      from breakdowns_daily b join properties p on p.id = b.property_id
      where not p.demo and p.source = any($1) and b.label is not null
        and ((b.dimension = 'book' and b.metric in ($2, 'book_views', 'ebook_opens', 'audio_starts', 'ebook_downloads_undated'))
          or (b.dimension = 'product' and b.metric in ('downloads', 'product_views', 'units')))
      order by p.source, b.key, b.day desc, p.id
    `, [BOOK_SOURCES, EBOOK_DOWNLOADS]),
  ]);
  return { books, links, catalog: catalog.rows };
}

type Tally = { source: BookSource; metric: string; day: Day; value: number | null };

export async function loadDownloadHistory(from: Day, to: Day, bookId?: string) {
  const { rows } = await pool().query<Tally>(`
      with links as (
        select source, source_book_id from download_book_links where book_id = $5
      ), book_counts as (
        select b.property_id, b.metric, b.day, sum(b.value)::float8 as value
        from breakdowns_daily b join properties p on p.id=b.property_id
        join links l on l.source=p.source and l.source_book_id=b.key
        where not p.demo and b.day between $2 and $3
          and ((b.dimension = 'book' and b.metric = $4)
            or (p.source = 'book_shop' and b.dimension = 'product' and b.metric = 'downloads'))
        group by b.property_id, b.metric, b.day
      )
      select p.source, m.metric, m.day::text,
        case when m.metric = 'downloads' and m.value = 0 and not exists (
            select 1 from metrics_daily activity
            where activity.property_id = m.property_id and activity.day = m.day and activity.value > 0
              and activity.metric = case p.source when 'book_shop' then 'visits' else 'active_installs' end
          ) then null
          when $5::uuid is null then m.value
          when b.value is not null then b.value
          when m.metric = $4 and exists (select 1 from links l where l.source = p.source) then 0
        end as value
      from metrics_daily m join properties p on p.id = m.property_id
      left join book_counts b on b.property_id=m.property_id and b.metric=m.metric and b.day=m.day
      where not p.demo and p.source = any($1) and m.day between $2 and $3
        and m.metric in ('downloads', $4)
    `, [BOOK_SOURCES, from, to, EBOOK_DOWNLOADS, bookId ?? null]);
  const days = new Map<string, number | null>();
  for (const row of rows) {
    const sourceDay = JSON.stringify([row.source, row.metric, row.day]);
    // Two hostnames can have overlapping collections for the same channel. Never add them.
    days.set(sourceDay, days.has(sourceDay) ? null : row.value);
  }
  const value = (source: BookSource, metric: string, day: Day) => days.get(JSON.stringify([source, metric, day])) ?? null;
  return eachDay(from, to).map((day) => {
    const shop = value("book_shop", EBOOK_DOWNLOADS, day);
    const app = value("reader_app", EBOOK_DOWNLOADS, day);
    const ccr = value("ccr_downloads", EBOOK_DOWNLOADS, day);
    return {
      day, shop, app, ccr,
      landing: value("landing_downloads", EBOOK_DOWNLOADS, day),
      total: shop !== null && app !== null && ccr !== null ? shop + app + ccr : null,
      shopClicks: value("book_shop", "downloads", day),
      appCompletions: value("reader_app", "downloads", day),
    };
  });
}
