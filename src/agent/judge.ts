import type { Constraints, Plan } from "../shared/types.ts";

/** Does this plan fit the owner. Pure: same inputs, same answer, so an audit can redo it. */
export function fits(c: Constraints, p: Plan): boolean {
  if (p.cost > c.budget) return false;
  if (!c.dates.includes(p.date)) return false;
  if (p.tags.some((t) => c.avoidTags.includes(t))) return false;
  return true;
}

/** How much the owner likes a plan, 0 to 10. Only called for plans that fit. */
export function score(c: Constraints, p: Plan): number {
  let s = 5;
  for (const t of p.tags) s += c.likeTags[t] ?? 0;
  const slack = c.budget > 0 ? (c.budget - p.cost) / c.budget : 0;
  if (slack > 0.3) s += 1;
  return Math.max(0, Math.min(10, Math.round(s)));
}
