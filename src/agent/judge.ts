import type { Constraints, Listing } from "../shared/types.ts";

/** Can the owner take this option. Pure: same inputs, same answer, so an audit can redo it. */
export function fits(c: Constraints, l: Listing): boolean {
  if (l.share > c.maxShare) return false;
  return !c.dealbreakers.some((d) => l.area === d || l.features.includes(d));
}

/**
 * How much the owner likes an option, 0 to 10. Only called for options that fit. It never looks at
 * money: the combined score is public, so it must say nothing about anyone's budget.
 */
export function score(c: Constraints, l: Listing): number {
  let v = 5 + (c.prefer[l.area] ?? 0);
  for (const f of l.features) v += c.prefer[f] ?? 0;
  return Math.max(0, Math.min(10, Math.round(v)));
}
