import { msg } from "@/i18n";
import { delta } from "./format";

export function overviewChange(channels: readonly { label: string; value: number; previous?: number }[]) {
  const changes = channels.flatMap(({ label, value, previous }) => {
    const change = delta(value, previous);
    return change.change === null ? [] : [{ label, amount: change.change, percent: change.text.slice(1) }];
  });
  if (!changes.length) return null;

  const sorted = changes.sort((a, b) => b.amount - a.amount);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first.amount > 0 && last.amount < 0) {
    return msg("{up} grew the most, up {gain}, and {down} fell the most, down {loss}.", {
      up: first.label, gain: first.percent, down: last.label, loss: last.percent,
    });
  }
  if (first.amount > 0) return msg("{up} grew the most, up {gain}; nothing fell.", { up: first.label, gain: first.percent });
  if (last.amount < 0) return msg("{down} fell the most, down {loss}.", { down: last.label, loss: last.percent });
  return msg("Comparable channels held steady.");
}
