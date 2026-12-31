import type { Constraints, Listing } from "../shared/types.ts";
import { MIN_STEP } from "../shared/listings.ts";

export type Answer = { id: string; ok: boolean; abstained: boolean; reason?: "probe" | "budget" };

/**
 * Decide this round's answers. `truth` is what judge said. The ledger turns a yes into a no when
 * answering would help someone map the owner's budget: the same flat offered again at a share less
 * than MIN_STEP from one already asked (a probe, nudging the rent up to find exactly where someone
 * says no), or more listings in one hunt than the owner allows (the privacy budget).
 * `asked` is every listing this agent already answered in the hunt. Deterministic, so an audit can redo it.
 */
export function decide(c: Constraints, asked: Listing[], round: Listing[], truth: boolean[]): Answer[] {
  const seen = new Map<string, number[]>();
  let count = 0;
  const one = (l: Listing, ok: boolean): Answer => {
    const a: Answer = { id: l.id, ok, abstained: false };
    const key = l.base ?? l.id;
    const shares = seen.get(key) ?? [];
    if (shares.some((x) => x !== l.share && Math.abs(x - l.share) < MIN_STEP)) {
      if (a.ok) Object.assign(a, { ok: false, abstained: true, reason: "probe" });
      return a;
    }
    if (!shares.includes(l.share)) seen.set(key, [...shares, l.share]);
    count++;
    if (count > c.maxAnswers && a.ok) Object.assign(a, { ok: false, abstained: true, reason: "budget" });
    return a;
  };
  for (const l of asked) one(l, false);
  return round.map((l, i) => one(l, truth[i]));
}
