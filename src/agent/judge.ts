import type { Constraints, Listing } from "../shared/types.ts";

/** Can the owner take this flat. Pure: same inputs, same answer, so an audit can redo it. */
export function fits(c: Constraints, l: Listing): boolean {
  if (l.share > c.maxShare) return false;
  return !c.dealbreakers.some((d) => l.area === d || l.features.includes(d));
}

/** How much the owner likes a flat, 0 to 10. Only called for flats that fit. */
export function score(c: Constraints, l: Listing): number {
  let v = 5 + (c.prefer[l.area] ?? 0);
  for (const f of l.features) v += c.prefer[f] ?? 0;
  if (c.maxShare - l.share >= 100) v += 1;
  return Math.max(0, Math.min(10, Math.round(v)));
}
