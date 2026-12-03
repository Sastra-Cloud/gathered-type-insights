"use client";

import { msg } from "@/i18n";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input";
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { Trash2 } from "lucide-react";
import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { addPerson, changePassword, removePerson, type FormState } from "./actions";

const initial: FormState = {};

function Notice({ state }: { state: FormState }) {
  if (!state.message) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={cn("text-[13px]", state.ok ? "text-good" : "text-bad")}>
      {state.message}
    </p>
  );
}

export function ChangePasswordForm({ minLength }: { minLength: number }) {
  const [state, action, pending] = useActionState(changePassword, initial);
  return (
    // Remounting on success clears both fields.
    <form action={action} key={state.ok ? "done" : "editing"} className="flex max-w-sm flex-col gap-4">
      <Field>
        <FieldLabel>{msg("Current password")}</FieldLabel>
        <PasswordInput name="currentPassword" required autoComplete="current-password">
          <PasswordInputControl />
          <PasswordInputToggle aria-label={msg("Show current password")} />
        </PasswordInput>
      </Field>
      <Field>
        <FieldLabel>{msg("New password")}</FieldLabel>
        <PasswordInput name="newPassword" required autoComplete="new-password">
          <PasswordInputControl />
          <PasswordInputToggle aria-label={msg("Show new password")} />
        </PasswordInput>
        <FieldDescription>{msg("At least")}{" "}{minLength}{" "}{msg("characters. A few unrelated words work well.")}</FieldDescription>
      </Field>
      <Notice state={state} />
      <Button type="submit" disabled={pending} className="h-9 self-start">
        {pending ? msg("Changing…") : msg("Change password")}
      </Button>
    </form>
  );
}

const ROLES = [
  { value: "user", label: msg("Can view") },
  { value: "admin", label: msg("Admin: can also manage people") },
];

export function AddPersonForm({ minLength }: { minLength: number }) {
  const [state, action, pending] = useActionState(addPerson, initial);
  return (
    <form action={action} key={state.ok ? state.message : "editing"} className="grid max-w-2xl gap-4 sm:grid-cols-2">
      <Field name="name">
        <FieldLabel>{msg("Name")}</FieldLabel>
        <Input autoComplete="off" required />
      </Field>
      <Field name="email">
        <FieldLabel>{msg("Email")}</FieldLabel>
        <Input type="email" autoComplete="off" required />
      </Field>
      <Field>
        <FieldLabel>{msg("Starting password")}</FieldLabel>
        <PasswordInput name="password" required autoComplete="new-password">
          <PasswordInputControl />
          <PasswordInputToggle aria-label={msg("Show starting password")} />
        </PasswordInput>
        <FieldDescription>{msg("At least")}{" "}{minLength}{" "}{msg("characters. They can change it after signing in.")}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel>{msg("Access")}</FieldLabel>
        <Select name="role" items={ROLES} defaultValue="user">
          <SelectTrigger className="justify-between">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((role) => (
              <SelectItem key={role.value} value={role.value}>
                {role.label}
                <SelectItemIndicator />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="flex flex-col gap-3 sm:col-span-2">
        <Notice state={state} />
        <Button type="submit" disabled={pending} className="h-9 self-start">
          {pending ? msg("Adding…") : msg("Add person")}
        </Button>
      </div>
    </form>
  );
}

export function RemovePersonButton({ userId, name }: { userId: string; name: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <AlertDialog>
      <AlertDialogTrigger
        aria-label={msg("Remove {name}", { name })}
        disabled={pending}
        className="text-muted-foreground hover:bg-muted hover:text-bad flex size-8 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent transition-colors"
      >
        <Trash2 className="size-4" aria-hidden="true" />
      </AlertDialogTrigger>
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>{msg("Remove")}{" "}{name}?</AlertDialogTitle>
        <AlertDialogDescription>{msg("They are signed out everywhere and can no longer sign in.")}</AlertDialogDescription>
        {error ? (
          <p role="alert" className="text-bad text-[13px]">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <AlertDialogClose>{msg("Keep")}</AlertDialogClose>
          <AlertDialogClose
            data-variant="solid"
            value="confirm"
            onClick={() =>
              startTransition(async () => {
                const result = await removePerson(userId);
                setError(result.ok ? null : (result.message ?? msg("That person could not be removed.")));
              })
            }
          >{msg("Remove")}</AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
