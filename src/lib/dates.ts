/** Days are ISO `YYYY-MM-DD` strings in UTC throughout the app. */
export type Day = string;

const DAY_MS = 86_400_000;

export function toDay(date: Date): Day {
  return date.toISOString().slice(0, 10);
}

export function fromDay(day: Day): Date {
  return new Date(`${day}T00:00:00Z`);
}

export function addDays(day: Day, amount: number): Day {
  return toDay(new Date(fromDay(day).getTime() + amount * DAY_MS));
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((fromDay(to).getTime() - fromDay(from).getTime()) / DAY_MS);
}

export function today(now = new Date()): Day {
  return toDay(now);
}

export function yesterday(now = new Date()): Day {
  return addDays(today(now), -1);
}

export function eachDay(from: Day, to: Day): Day[] {
  const days: Day[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Splits an inclusive range into inclusive chunks of at most `size` days. */
export function chunkRange(from: Day, to: Day, size: number): Array<{ from: Day; to: Day }> {
  const chunks: Array<{ from: Day; to: Day }> = [];
  for (let start = from; start <= to; start = addDays(start, size)) {
    const end = addDays(start, size - 1);
    chunks.push({ from: start, to: end < to ? end : to });
  }
  return chunks;
}

export function isDay(value: unknown): value is Day {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(fromDay(value).getTime());
}

/** Monday of the ISO week containing `day`. */
export function weekStart(day: Day): Day {
  const weekday = (fromDay(day).getUTCDay() + 6) % 7;
  return addDays(day, -weekday);
}

export function monthStart(day: Day): Day {
  return `${day.slice(0, 7)}-01`;
}
