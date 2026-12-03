"use client";

import { msg } from "@/i18n";
import { RefreshCw } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { collectNow, type CollectState } from "./actions";

const initial: CollectState = {};

export function CollectButton() {
  const [state, action, pending] = useActionState(collectNow, initial);
  return (
    <form action={action} className="flex items-center gap-3">
      {state.message ? (
        <p className="text-muted-foreground text-[13px]" role="status">
          {state.message}
        </p>
      ) : null}
      <Button type="submit" variant="outline" disabled={pending} className="h-8 gap-1.5">
        <RefreshCw className={pending ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden="true" />
        {pending ? msg("Collecting…") : msg("Collect now")}
      </Button>
    </form>
  );
}
