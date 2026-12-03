"use client";

import { msg } from "@/i18n";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { BookSource } from "@/collectors/ebook-downloads";
import type { SourceTitle } from "@/data/download-history";
import { saveBookLinks } from "./actions";

const inputStyle = "border-input bg-background h-9 w-full rounded-md border px-2.5 text-sm";

export function BookLinkForm({ books, sources }: {
  books: { id: string; title: string }[];
  sources: { id: BookSource; label: string; titles: SourceTitle[] }[];
}) {
  const [state, action, pending] = useActionState(saveBookLinks, {});
  return (
    <form action={action} className="grid max-w-2xl gap-4 sm:grid-cols-2">
      <label className="grid gap-1.5 text-sm">{msg("Existing book")}<select name="bookId" className={inputStyle}>
          <option value="">{msg("Create a new book")}</option>
          {books.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
        </select>
      </label>
      <label className="grid gap-1.5 text-sm">{msg("New book title")}<input name="title" maxLength={500} className={inputStyle} />
      </label>
      {sources.map(({ id, label, titles }) => (
        <label key={id} className="grid gap-1.5 text-sm">
          {label}{" "}{msg("ID")}<input name={id} list={id} maxLength={200} autoComplete="off" className={inputStyle} />
          <datalist id={id}>
            {titles.map((title) => <option key={title.sourceBookId} value={title.sourceBookId}>{title.title}</option>)}
          </datalist>
        </label>
      ))}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" size="lg" disabled={pending}>{pending ? msg("Saving…") : msg("Save book links")}</Button>
        {state.message ? <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-good text-sm" : "text-bad text-sm"}>{state.message}</p> : null}
      </div>
    </form>
  );
}

export function ConfirmBookLinks({ entries, labels }: { entries: SourceTitle[]; labels: Record<BookSource, string> }) {
  const [state, action, pending] = useActionState(saveBookLinks, {});
  return (
    <li className="border-border flex flex-wrap items-center justify-between gap-3 border-b py-3 last:border-0">
      <div className="min-w-0 space-y-1">
        {entries.map((entry) => (
          <p key={entry.source} className="text-sm">
            {entry.title} <span className="text-muted-foreground">· {labels[entry.source]}</span>
          </p>
        ))}
      </div>
      <form action={action} className="space-y-1">
        <input type="hidden" name="title" value={entries[0].title} />
        {entries.map((entry) => <input key={entry.source} type="hidden" name={entry.source} value={entry.sourceBookId} />)}
        <Button type="submit" variant="outline" disabled={pending}>{pending ? msg("Linking…") : msg("Confirm match")}</Button>
        {state.message ? <p role={state.ok ? "status" : "alert"} className="text-sm">{state.message}</p> : null}
      </form>
    </li>
  );
}
