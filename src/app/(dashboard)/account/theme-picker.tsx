"use client";

import { msg } from "@/i18n";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import Image from "next/image";
import { useState, useTransition } from "react";
import type { ThemeId } from "@/themes/types";
import { chooseTheme } from "./theme-action";

export function ThemePicker({ current, options }: {
  current: ThemeId;
  options: { id: ThemeId; name: string; description: string }[];
}) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");

  return (
    <>
      <RadioGroup
        aria-label={msg("Theme")}
        aria-busy={pending}
        value={current}
        className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3"
        onValueChange={(value, details) => {
          if (pending || !value) {
            details.cancel();
            return;
          }
          setMessage("");
          startTransition(async () => {
            try {
              const result = await chooseTheme(value);
              if (result.message) setMessage(result.message);
            } catch {
              setMessage("Could not change your theme. Try again.");
            }
          });
        }}
      >
        {options.map(({ id, name, description }) => (
          <label key={id} className="border-border flex cursor-pointer items-start gap-3 rounded-lg border p-3">
            <Radio value={id} aria-label={name} aria-describedby={`theme-description-${id}`} className="border-muted-foreground mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border">
              <RadioIndicator className="bg-foreground size-2 rounded-full" />
            </Radio>
            <span className="grid min-w-0 flex-1 gap-1">
              <span className="text-sm font-medium">{name}</span>
              <span id={`theme-description-${id}`} className="text-muted-foreground text-[13px]">{description}</span>
            </span>
            {/* A small picture of the theme's Overview. Decorative: the name and description say what it is. */}
            <Image src={`/themes/${id}.jpg`} alt="" width={112} height={70} unoptimized
              className="border-border hidden shrink-0 rounded-md border min-[420px]:block" />
          </label>
        ))}
      </RadioGroup>
      {message ? <p role="alert" className="text-bad mt-2 text-[13px]">{message}</p> : null}
    </>
  );
}
