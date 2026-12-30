import type { Constraints, Plan } from "../shared/types.ts";

export type Outcome = { plan: Plan; everyone: boolean };
export type Answer = { id: string; ok: boolean; abstained: boolean; reason?: "floor" | "probe" };

const groupKey = (p: Plan) => `${p.place.toLowerCase()}|${p.date}`;

/** Public bounds on the group's smallest budget, from public outcomes only. */
export function bounds(history: Outcome[]): { lower: number; upper: number } {
  let lower = 0;
  let upper = Infinity;
  for (const o of history) {
    if (o.everyone) lower = Math.max(lower, o.plan.cost);
    else upper = Math.min(upper, o.plan.cost);
  }
  return { lower, upper };
}

/**
 * Decide this round's answers. `truth` is what judge said. The ledger may turn a yes into a no
 * (abstain) when answering would pin the owner's budget, or when it sees a price probe.
 * Deterministic given the same inputs, so an audit can redo it.
 */
export function decide(c: Constraints, history: Outcome[], seen: Plan[], round: Plan[], truth: boolean[]): Answer[] {
  const prices = new Map<string, Set<number>>();
  for (const p of seen) {
    const k = groupKey(p);
    if (!prices.has(k)) prices.set(k, new Set());
  }
  const noteSeen = (p: Plan) => {
    const k = groupKey(p);
    if (!prices.has(k)) prices.set(k, new Set());
    prices.get(k)!.add(p.cost);
  };
  for (const o of history) noteSeen(o.plan);

  let { lower, upper } = bounds(history);
  const floor = c.privacyFloor * c.budget;
  const order = round.map((p, i) => i).sort((a, b) => round[a].cost - round[b].cost || a - b);
  const out: Answer[] = round.map((p, i) => ({ id: p.id, ok: truth[i], abstained: false }));

  for (const i of order) {
    const p = round[i];
    const k = groupKey(p);
    const known = prices.get(k) ?? new Set<number>();
    const isNewPrice = !known.has(p.cost);
    if (isNewPrice && known.size >= 2) {
      if (out[i].ok) Object.assign(out[i], { ok: false, abstained: true, reason: "probe" });
      noteSeen(p);
      upper = Math.min(upper, p.cost);
      continue;
    }
    noteSeen(p);
    if (out[i].ok) {
      const nextLower = Math.max(lower, p.cost);
      const pinned = upper - nextLower < floor && nextLower <= c.budget && c.budget <= upper;
      if (pinned) {
        Object.assign(out[i], { ok: false, abstained: true, reason: "floor" });
        upper = Math.min(upper, p.cost);
      } else {
        lower = nextLower;
      }
    } else {
      upper = Math.min(upper, p.cost);
    }
  }
  return out;
}
