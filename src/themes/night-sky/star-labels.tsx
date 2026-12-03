import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

type Point = { x: number; y: number };
type Star = Point & { key: string; rank: number; item: { label: string } };
type Box = { left: number; top: number; right: number; bottom: number };

function intersects(box: Box, start: Point, end: Point) {
  // Clip the segment to the rectangle one axis at a time.
  let first = 0;
  let last = 1;
  for (const [origin, delta, low, high] of [
    [start.x, end.x - start.x, box.left, box.right],
    [start.y, end.y - start.y, box.top, box.bottom],
  ]) {
    if (delta === 0) {
      if (origin < low || origin > high) return false;
      continue;
    }
    const a = (low - origin) / delta;
    const b = (high - origin) / delta;
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return false;
  }
  return true;
}

export function StarLabels({ stars }: { stars: Star[] }) {
  const layer = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = layer.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { width, height } = size;
  const points = stars.map(({ x, y }) => ({ x: x * width / 100, y: y * height / 100 }));
  const boxes: Box[] = [];
  const labelWidth = Math.floor(Math.min(220, width * 0.32));
  const placements = stars.flatMap((star, index) => {
    if (star.rank >= 3 || labelWidth < 48) return [];
    const { x, y } = points[index];
    const sides = x > width / 2 ? [-1, 1] : [1, -1];
    for (const offset of [-11, -27, 5]) {
      for (const side of sides) {
        const left = side === 1 ? x + 17 : x - 17 - labelWidth;
        const top = y + offset;
        const box = { left: left - 3, top: top - 2, right: left + labelWidth + 3, bottom: top + 24 };
        if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > height) continue;
        if (boxes.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
        if (points.some((point, i) =>
          intersects({ left: box.left - 10, right: box.right + 10, top: box.top - 10, bottom: box.bottom + 10 }, point, point)
          || (i > 0 && intersects(box, points[i - 1], point)))) continue;
        boxes.push(box);
        return [{ star, left, top }];
      }
    }
    return [];
  });

  return <div ref={layer} aria-hidden="true" className="nightAtlas-labelLayer">
    {placements.map(({ star, left, top }) => <span key={star.key} className="nightAtlas-starName"
      style={{ left, top, width: labelWidth } as CSSProperties}>{star.item.label}</span>)}
  </div>;
}
