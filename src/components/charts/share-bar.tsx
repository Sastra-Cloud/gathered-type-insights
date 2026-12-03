import { formatNumber } from "@/lib/format";

export interface SharePart {
  key: string;
  label: string;
  value: number;
  color: string;
}

/** One whole split into its parts, with each share printed inside when it fits. */
export function ShareBar({ parts, label }: { parts: SharePart[]; label: string }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const shown = parts.filter((part) => part.value > 0);
  if (!total) return null;
  const summary = shown.map((part) => `${part.label} ${formatNumber(part.value)} (${Math.round((part.value / total) * 100)}%)`).join(", ");
  return (
    <div role="img" aria-label={`${label}: ${summary}`} className="flex h-7 w-full gap-0.5">
      {shown.map((part) => {
        const share = part.value / total;
        return (
          <div
            key={part.key}
            title={`${part.label}: ${formatNumber(part.value)} (${Math.round(share * 100)}%)`}
            className="share-segment flex min-w-0 items-center justify-center overflow-hidden rounded-[4px] text-xs font-semibold text-black tabular-nums"
            style={{ width: `${share * 100}%`, background: part.color }}
          >
            {share >= 0.07 ? `${Math.round(share * 100)}%` : null}
          </div>
        );
      })}
    </div>
  );
}
