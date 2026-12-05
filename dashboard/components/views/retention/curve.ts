import type { RetentionCurve } from "@/lib/api";
import { duration, formatNumber } from "@/lib/format";

export type CurvePoint = RetentionCurve["points"][number];

/** Share still watching at a position, read off the curve between its two nearest points. */
export function interpolate(points: CurvePoint[], x: number): number | null {
  if (!points.length) return null;
  const first = points[0] as CurvePoint;
  const last = points[points.length - 1] as CurvePoint;
  if (x <= first.position) return first.pct;
  if (x >= last.position) return last.pct;
  for (let i = 1; i < points.length; i++) {
    const b = points[i] as CurvePoint;
    if (b.position >= x) {
      const a = points[i - 1] as CurvePoint;
      const t = b.position === a.position ? 0 : (x - a.position) / (b.position - a.position);
      return a.pct + (b.pct - a.pct) * t;
    }
  }
  return last.pct;
}

export interface KeyPoint {
  key: string;
  label: string;
  at: number;
}

/** A position on the curve as a time when the video's length is known, else the raw number Studio sent. */
export const positionFormat = (curve: RetentionCurve) => (s: number) =>
  curve.durationS ? duration(s) : formatNumber(s, 1);

export function keyPoints(curve: RetentionCurve): KeyPoint[] {
  const end = curve.durationS ?? curve.points.at(-1)?.position ?? 0;
  const fmt = positionFormat(curve);
  const list: KeyPoint[] = [{ key: "start", label: `Start (${fmt(0)})`, at: 0 }];
  if (end >= 60) list.push({ key: "30s", label: "30 seconds", at: 30 });
  list.push({ key: "half", label: `Half-way (${fmt(end / 2)})`, at: end / 2 });
  list.push({ key: "end", label: `End (${fmt(end)})`, at: end });
  return list;
}

/** The curve's mean share still watching over its length: the area under it divided by the span of its positions. */
export function averageShare(points: CurvePoint[]): number | null {
  if (points.length < 2) return points[0]?.pct ?? null;
  let area = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as CurvePoint;
    const b = points[i] as CurvePoint;
    area += ((a.pct + b.pct) / 2) * (b.position - a.position);
  }
  const span = (points.at(-1) as CurvePoint).position - (points[0] as CurvePoint).position;
  return span > 0 ? area / span : null;
}
