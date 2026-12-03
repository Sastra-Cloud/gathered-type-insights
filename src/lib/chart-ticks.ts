/** Round the domain outwards to roughly four even intervals. */
export function chartTicks(minimum: number, maximum: number) {
  const span = maximum - minimum || 4;
  const rawStep = span / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = Math.max(1, ([1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= rawStep) ?? 10) * magnitude);
  const start = Math.floor(minimum / step);
  const end = Math.max(start + 1, Math.ceil(maximum / step));
  return Array.from({ length: end - start + 1 }, (_, index) => (start + index) * step);
}
