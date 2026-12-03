"use client";

import { msg } from "@/i18n";
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input";
import { useSearchParams } from "next/navigation";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

import { safeDestination } from "./destination";

const subscribe = () => () => {};

export function LoginForm() {
  const next = useSearchParams().get("next");
  // False on the server and until the page is interactive.
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const result = await authClient.signIn.email({
        email: String(form.get("email") ?? "").trim(),
        password: String(form.get("password") ?? ""),
      });
      if (result.error) {
        setPending(false);
        setError(result.error.status === 429 ? msg("Too many attempts. Try again in a few minutes.") : msg("That email or password is not right."));
        return;
      }
    } catch {
      setPending(false);
      setError(msg("Could not sign in. Try again."));
      return;
    }
    // A full navigation, so the server renders with the new session cookie.
    window.location.assign(safeDestination(next, window.location.origin));
  }

  return (
    // method="post" and the disabled button mean a submit before the script loads can never
    // put the email and password in the address bar.
    <form onSubmit={submit} method="post" className="flex flex-col gap-4">
      <Field name="email">
        <FieldLabel>{msg("Email")}</FieldLabel>
        <Input type="email" autoComplete="username" autoFocus required />
      </Field>
      <Field invalid={Boolean(error)}>
        <FieldLabel>{msg("Password")}</FieldLabel>
        <PasswordInput name="password" required>
          <PasswordInputControl />
          <PasswordInputToggle aria-label={msg("Show password")} />
        </PasswordInput>
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
      <Button type="submit" disabled={pending || !ready} className="h-9">
        {pending ? msg("Signing in…") : msg("Sign in")}
      </Button>
    </form>
  );
}
