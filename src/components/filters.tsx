"use client";

import { msg } from "@/i18n";
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFilterTransition } from "@/components/filter-transition";
import { PeriodBar } from "@/components/period-bar";
import type { RangeId } from "@/data/range";

/** The period picker for section pages; the theme styles it through its filters container. */
export function RangeSwitch({ range, latest }: { range: { id: RangeId; from: string; to: string }; latest: string }) {
  return <PeriodBar value={range.id} from={range.from} to={range.to} latest={latest} />;
}

export interface SiteOption {
  value: string;
  label: string;
}

/** Narrows a section to one site. Writes `site` into the URL and drops it for "all". */
export function SiteSelect({ value, options, label = msg("Site") }: { value: string; options: SiteOption[]; label?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [, startTransition] = useFilterTransition();
  const set = (next: string) => {
    const query = new URLSearchParams(params);
    if (next === "all") query.delete("site");
    else query.set("site", next);
    const text = query.toString();
    startTransition(() => router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false }));
  };
  return (
    <Select
      items={options}
      value={value}
      onValueChange={(next) => {
        if (typeof next === "string") set(next);
      }}
    >
      <SelectTrigger aria-label={label} data-slot="site-select" className="site-select justify-between">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
            <SelectItemIndicator />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
