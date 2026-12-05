"use client";

import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { HardDrive } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { msg } from "@/i18n";
import { cn } from "@/lib/utils";
import { backupNow, saveBackupSettings, type BackupActionState } from "./backup-actions";

const FREQUENCIES = [
  { value: "off", label: msg("Off") },
  { value: "daily", label: msg("Daily") },
  { value: "weekly", label: msg("Weekly") },
  { value: "monthly", label: msg("Monthly") },
];

const initial: BackupActionState = {};

function Notice({ state }: { state: BackupActionState }) {
  if (!state.message) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={cn("text-[13px]", state.ok ? "text-good" : "text-bad")}>
      {state.message}
    </p>
  );
}

export function BackupSettingsForm({ frequency, retention }: { frequency: string; retention: number }) {
  const [state, action, pending] = useActionState(saveBackupSettings, initial);
  return (
    <form action={action} key={`${frequency}:${retention}:${state.ok ? "saved" : "editing"}`} className="mt-3 flex max-w-xl flex-col gap-4">
      <Field>
        <FieldLabel>{msg("Schedule")}</FieldLabel>
        <Select name="frequency" items={FREQUENCIES} defaultValue={frequency}>
          <SelectTrigger className="justify-between">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FREQUENCIES.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
                <SelectItemIndicator />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field name="retention">
        <FieldLabel>{msg("Copies to keep")}</FieldLabel>
        <Input type="number" required min={1} max={365} step={1} defaultValue={String(retention)} />
        <FieldDescription>{msg("From 1 to 365. After a successful backup, older files for this database under the prefix are deleted. Files for another database are left alone.")}</FieldDescription>
      </Field>
      <Notice state={state} />
      <Button type="submit" disabled={pending} className="h-9 self-start">
        {pending ? msg("Saving…") : msg("Save")}
      </Button>
    </form>
  );
}

export function BackupNowButton({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState(backupNow, initial);
  return (
    <form action={action} className="mt-4 flex flex-col items-start gap-3">
      <Notice state={state} />
      <Button type="submit" variant="outline" disabled={disabled || pending} className="h-8 gap-1.5">
        <HardDrive className="size-3.5" aria-hidden="true" />
        {pending ? msg("Backing up…") : msg("Back up now")}
      </Button>
    </form>
  );
}
