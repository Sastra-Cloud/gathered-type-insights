"use client";

import { msg } from "@/i18n";
import { History } from "lucide-react";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { backfill, type CollectState } from "./actions";

const initial: CollectState = {};

/** Re-reads one source's history, after asking once: a backfill calls the source's API for every day again. */
export function BackfillButton({ source, label, days }: { source: string; label: string; days: number }) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState(async (previous: CollectState, form: FormData) => {
    setConfirming(false);
    return backfill(previous, form);
  }, initial);
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="source" value={source} />
      {state.message && !confirming ? (
        <p className="text-muted-foreground max-w-72 text-right text-xs" role="status">
          {state.message}
        </p>
      ) : null}
      {confirming && !pending ? (
        <>
          <span className="text-ink-2 text-xs">{msg("Re-read the last {days} days of {source}?", { days, source: label })}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>{msg("Cancel")}</Button>
          <Button type="submit" variant="outline" size="sm">{msg("Start backfill")}</Button>
        </>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setConfirming(true)} className="gap-1.5">
          <History className="size-3.5" aria-hidden="true" />
          {pending ? msg("Starting…") : msg("Backfill")}
        </Button>
      )}
    </form>
  );
}
