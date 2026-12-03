import { msg } from "@/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BOOK_SOURCES, type BookSource } from "@/collectors/ebook-downloads";
import { PageContent } from "@/components/filter-transition";
import { Button } from "@/components/ui/button";
import { BOOK_SOURCE_NAMES, loadBookLinks } from "@/data/download-history";
import { suggestBookLinks } from "@/lib/book-links";
import { requireAdmin } from "@/lib/guard";
import { resolveKit } from "@/themes";
import { DashboardSkeleton } from "@/themes/dashboard-skeleton";
import { removeBookLink } from "./actions";
import { BookLinkForm, ConfirmBookLinks } from "./link-forms";

export const metadata: Metadata = { title: msg("Book links") };

export default function BookLinksPage() {
  return <Suspense fallback={<DashboardSkeleton variant="account" />}><BookLinks /></Suspense>;
}

async function BookLinks() {
  const user = await requireAdmin();
  const { Section } = resolveKit(user.theme);
  const { books, links, catalog } = await loadBookLinks();
  const sourceKey = (source: string, id: string) => JSON.stringify([source, id]);
  const catalogTitles = new Map(catalog.map((entry) => [sourceKey(entry.source, entry.sourceBookId), entry.title]));
  const assigned = new Set(links.map((link) => sourceKey(link.source, link.sourceBookId)));
  const unlinked = catalog.filter((entry) => !assigned.has(sourceKey(entry.source, entry.sourceBookId)));
  const suggestions = suggestBookLinks(unlinked);

  return (
    <PageContent>
      <div className="mb-6">
        <Link href="/shop/downloads" className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4">{msg("Download history")}</Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">{msg("Book links")}</h1>
        <p className="text-muted-foreground mt-1 text-sm">{msg("Confirm which source titles belong to the same book.")}</p>
      </div>
      <div className="flex flex-col gap-4">
        <Section title={msg("Suggested matches")} description={msg("Review the titles and editions before confirming a match.")}>
          {suggestions.length ? (
            <ul>{suggestions.map((entries) => (
              <ConfirmBookLinks key={entries.map((entry) => sourceKey(entry.source, entry.sourceBookId)).join()} entries={entries} labels={BOOK_SOURCE_NAMES} />
            ))}</ul>
          ) : <p className="text-muted-foreground text-sm">{msg("No unambiguous title matches among the collected records.")}</p>}
        </Section>
        <Section title={msg("Link by source ID")} description={msg("Choose a collected title or enter its ID. You can add another edition or listing to an existing book.")}>
          <BookLinkForm books={books} sources={BOOK_SOURCES.map((id) => ({
            id, label: BOOK_SOURCE_NAMES[id], titles: unlinked.filter((entry) => entry.source === id),
          }))} />
        </Section>
        <Section title={msg("Confirmed links")} description={msg("Removing a link keeps its source history available.")}>
          {links.length ? <ul className="divide-border divide-y">{books.map((book) => {
            const attached = links.filter((link) => link.bookId === book.id);
            if (!attached.length) return null;
            return (
              <li key={book.id} className="py-3">
                <h3 className="text-sm font-semibold">{book.title}</h3>
                <ul className="mt-2 space-y-2">
                  {attached.map((link) => (
                    <li key={sourceKey(link.source, link.sourceBookId)} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 break-words">
                        {BOOK_SOURCE_NAMES[link.source as BookSource]} · {catalogTitles.get(sourceKey(link.source, link.sourceBookId)) ?? link.sourceBookId}
                      </span>
                      <form action={removeBookLink}>
                        <input type="hidden" name="source" value={link.source} />
                        <input type="hidden" name="sourceBookId" value={link.sourceBookId} />
                        <input type="hidden" name="bookId" value={book.id} />
                        <Button size="sm" variant="outline" type="submit">{msg("Remove link")}</Button>
                      </form>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}</ul> : <p className="text-muted-foreground text-sm">{msg("No books have been linked yet.")}</p>}
        </Section>
      </div>
    </PageContent>
  );
}
