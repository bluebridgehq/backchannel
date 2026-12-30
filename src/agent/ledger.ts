import type { Constraints, Slot } from "../shared/types.ts";
import { MIN_GAP_MINS } from "../shared/slots.ts";

export type Answer = { id: string; ok: boolean; abstained: boolean; reason?: "probe" | "budget" };

/**
 * Decide this round's answers. `truth` is what judge said. The ledger turns a yes into a no when
 * answering would help someone map the owner's week: a start time closer than an hour to one
 * already asked (a probe, sliding a slot in small steps to find where a meeting begins), or more
 * slots in one meeting than the owner allows (the privacy budget).
 * `asked` is every slot this agent already answered in the meeting. Deterministic, so an audit can redo it.
 */
export function decide(c: Constraints, asked: Slot[], round: Slot[], truth: boolean[]): Answer[] {
  const starts: number[] = [];
  let count = 0;
  const one = (s: Slot, ok: boolean): Answer => {
    const a: Answer = { id: s.id, ok, abstained: false };
    const t = Date.parse(s.start);
    if (starts.some((x) => x !== t && Math.abs(x - t) < MIN_GAP_MINS * 60_000)) {
      if (a.ok) Object.assign(a, { ok: false, abstained: true, reason: "probe" });
      return a;
    }
    if (!starts.includes(t)) starts.push(t);
    count++;
    if (count > c.maxAnswers && a.ok) Object.assign(a, { ok: false, abstained: true, reason: "budget" });
    return a;
  };
  for (const s of asked) one(s, false);
  return round.map((s, i) => one(s, truth[i]));
}
